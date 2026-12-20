import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, ports, Router, serve, sleep, type IncidentRecord } from '@autopilot/common';
import { BaselineAgent } from './agents/baseline.ts';
import { LLMAgent } from './agents/llm-agent.ts';
import type { IncidentAgent } from './agents/types.ts';
import { inject, loadScenarios, resetEnvironment } from './chaos/scenarios.ts';
import { Detector, type ServiceHealth } from './detector.ts';
import { providerFromEnv } from './llm/index.ts';
import { platformFromEnv } from './platform.ts';
import { alertFrom, respond } from './responder.ts';
import { TelemetryClient } from './telemetry-client.ts';

/**
 * Live mode: watches the system continuously, opens an incident when the
 * detector fires, and waits for a human to approve the fix from the dashboard.
 *
 *   AGENT=baseline npm run agent
 *   AGENT=llm LLM_PROVIDER=ollama LLM_MODEL=granite3.3:8b npm run agent
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const agent: IncidentAgent = process.env.AGENT === 'llm' ? new LLMAgent(providerFromEnv()) : new BaselineAgent();
const platform = platformFromEnv();
const telemetry = new TelemetryClient();
const detector = new Detector(telemetry);
const scenarios = loadScenarios();

const incidents = new Map<string, IncidentRecord>();
const pendingApprovals = new Map<string, (d: { decision: 'approved' | 'rejected'; by: string }) => void>();
let activeId: string | undefined;
let lastHealth: ServiceHealth[] = [];
let notBefore = Date.now();

const saveDir = path.join(ROOT, 'apps/dashboard/data/live');

function persist(i: IncidentRecord) {
  incidents.set(i.id, i);
  if (i.closedAt && process.env.SAVE_INCIDENTS !== '0') {
    fs.mkdirSync(saveDir, { recursive: true });
    fs.writeFileSync(path.join(saveDir, `${i.id}.json`), JSON.stringify(i, null, 1));
  }
}

async function loop() {
  for (;;) {
    await sleep(2000);
    try {
      lastHealth = await detector.evaluate();
      if (activeId) continue;
      const bad = await detector.poll();
      if (!bad) continue;
      const alert = alertFrom(bad);
      console.log(`[agent] ALERT ${alert.signals.join(' | ')}`);
      const p = respond(
        alert,
        {
          agent,
          platform,
          telemetry,
          detector,
          onUpdate: (i) => {
            activeId ??= i.id;
            persist(i);
          },
          approver: (i) =>
            new Promise((resolve) => {
              console.log(`[agent] ${i.id} awaiting approval: ${i.proposed?.action} ${i.proposed?.target ?? ''}`);
              pendingApprovals.set(i.id, resolve);
              setTimeout(() => {
                if (pendingApprovals.delete(i.id)) resolve({ decision: 'rejected', by: 'timeout (no human response in 15 min)' });
              }, 15 * 60_000).unref();
            }),
        },
        { notBefore },
      );
      const done = await p;
      console.log(`[agent] ${done.id} closed: ${done.status}`);
      activeId = undefined;
    } catch (e) {
      console.error('[agent] loop error:', (e as Error).message);
      activeId = undefined;
    }
  }
}

const router = new Router();
router.get('/api/status', () => ({ agent: { kind: agent.kind, model: agent.model }, platform: platform.kind, activeIncident: activeId ?? null, health: lastHealth }));
router.get('/api/services', () => platform.services());
router.get('/api/incidents', () => [...incidents.values()].sort((a, b) => b.alert.openedAt - a.alert.openedAt));
router.get('/api/incidents/:id', (req) => incidents.get(req.params.id) ?? { status: 404, body: { error: 'not found' } });
router.post('/api/incidents/:id/:decision', (req) => {
  const resolve = pendingApprovals.get(req.params.id);
  if (!resolve) throw new HttpError(409, 'incident is not awaiting approval');
  const decision = req.params.decision === 'approve' ? 'approved' : req.params.decision === 'reject' ? 'rejected' : null;
  if (!decision) throw new HttpError(400, 'decision must be approve or reject');
  pendingApprovals.delete(req.params.id);
  resolve({ decision, by: String(req.body?.by ?? 'dashboard user') });
  return { ok: true, decision };
});
router.get('/api/scenarios', () => scenarios.map(({ id, title, description }) => ({ id, title, description })));
router.post('/api/chaos/reset', async () => {
  await resetEnvironment(platform);
  notBefore = Date.now();
  return { ok: true };
});
router.post('/api/chaos/:id', async (req) => {
  const s = scenarios.find((x) => x.id === req.params.id);
  if (!s) throw new HttpError(404, 'unknown scenario');
  if (activeId) throw new HttpError(409, 'an incident is already open');
  await inject(s, platform);
  return { ok: true, injected: s.title };
});

await serve(router, ports.agent, { name: `agent (${agent.model})` });
void loop();
