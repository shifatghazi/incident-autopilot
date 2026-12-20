import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, type BenchmarkRun, type IncidentRecord, type ScenarioScore } from '@autopilot/common';
import { BaselineAgent } from '../agents/baseline.ts';
import { LLMAgent } from '../agents/llm-agent.ts';
import type { IncidentAgent } from '../agents/types.ts';
import { inject, loadScenarios, resetEnvironment } from '../chaos/scenarios.ts';
import { Detector } from '../detector.ts';
import { providerFromEnv } from '../llm/index.ts';
import { platformFromEnv } from '../platform.ts';
import { alertFrom, respond } from '../responder.ts';
import { TelemetryClient } from '../telemetry-client.ts';
import { scoreRun, summarize } from './score.ts';

/**
 * Benchmark harness. For each scenario: reset to healthy, warm up the baseline,
 * inject the failure, wait for the detector, let the agent respond (auto-approved),
 * verify recovery, and score against the scenario's ground truth.
 *
 *   npm run bench -- --agent baseline
 *   LLM_PROVIDER=ollama LLM_MODEL=granite3.3:8b npm run bench -- --agent llm
 *   npm run bench -- --agent llm --only 04 --repeat 3
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const args = process.argv.slice(2);
const flag = (name: string, d?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : d;
};

const agentKind = flag('agent', 'baseline');
const only = flag('only');
const repeats = Number(flag('repeat', '1'));
const warmupSec = Number(flag('warmup', '45'));

const agent: IncidentAgent = agentKind === 'llm' ? new LLMAgent(providerFromEnv()) : new BaselineAgent();
const platform = platformFromEnv();
const telemetry = new TelemetryClient();
const detector = new Detector(telemetry);

const scenarios = loadScenarios().filter((s) => !only || only.split(',').some((o) => s.id.startsWith(o) || s.id === o));
if (!scenarios.length) throw new Error(`no scenarios match --only ${only}`);

try {
  await platform.services();
} catch {
  console.error('Cannot reach the platform. Start the system first with:  npm run stack');
  process.exit(1);
}

const log = (m: string) => console.log(`[bench ${new Date().toISOString().slice(11, 19)}] ${m}`);
const runId = `${agent.kind}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
const startedAt = Date.now();
const scores: ScenarioScore[] = [];
const incidents: IncidentRecord[] = [];

log(`run ${runId}: agent=${agent.model} platform=${platform.kind} scenarios=${scenarios.length} repeats=${repeats}`);

for (const s of scenarios) {
  for (let r = 1; r <= repeats; r++) {
    log(`--- ${s.id} (repeat ${r}/${repeats}): ${s.title}`);
    await resetEnvironment(platform);
    await telemetry.reset();
    const notBefore = Date.now();
    log(`reset; warming up baseline for ${warmupSec}s`);
    await sleep(warmupSec * 1000);
    const pre = await detector.waitHealthy({ forSec: 6, timeoutSec: 40 });
    if (!pre.healthy) log('warning: system not fully healthy before injection');
    detector.resetStreak();

    const injectedAt = Date.now();
    await inject(s, platform);
    log('injected; waiting for detector');

    let incident: IncidentRecord | undefined;
    const detectDeadline = Date.now() + 90_000;
    while (Date.now() < detectDeadline) {
      await sleep(2000);
      const bad = await detector.poll().catch(() => null);
      if (bad) {
        const alert = alertFrom(bad);
        log(`ALERT after ${((alert.openedAt - injectedAt) / 1000).toFixed(1)}s: ${alert.signals.join(' | ')}`);
        incident = await respond(
          alert,
          { agent, platform, telemetry, detector, approver: async () => ({ decision: 'approved', by: 'auto-approver (benchmark)' }) },
          { notBefore, scenarioId: s.id },
        );
        break;
      }
    }
    const score = scoreRun(s, r, { injectedAt, incident });
    scores.push(score);
    if (incident) incidents.push(incident);
    log(
      `result: rootCause=${score.rootCauseCorrect ? 'OK' : 'WRONG'} (${incident?.diagnosis?.rootCauseService ?? '-'}) action=${score.actionOutcome} (${incident?.proposed?.action ?? '-'} ${incident?.proposed?.target ?? ''}) recovered=${score.recovered} ${score.notes.join('; ')}`,
    );
  }
}

await resetEnvironment(platform);
const run: BenchmarkRun = {
  id: runId,
  startedAt,
  finishedAt: Date.now(),
  agent: { kind: agent.kind, model: agent.model },
  environment: platform.kind,
  scores,
  summary: summarize(scores),
  incidents,
  scenarios: loadScenarios().map(({ id, title, description, difficulty, truth }) => ({ id, title, description, difficulty, truth })),
};

for (const dir of [path.join(ROOT, 'bench-results'), path.join(ROOT, 'apps/dashboard/data/runs')]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${runId}.json`), JSON.stringify(run, null, 1));
}

const pc = (x: number) => `${Math.round(x * 100)}%`;
console.log(`\n=== ${runId} (${agent.model}) ===`);
console.table(
  scores.map((s) => ({ scenario: s.scenarioId, rootCause: s.rootCauseCorrect ? '✓' : '✗', action: s.actionOutcome, recovered: s.recovered ? '✓' : '✗', detectS: s.timeToDetectSec, diagnoseS: s.timeToDiagnoseSec })),
);
const m = run.summary;
console.log(
  `root cause ${pc(m.rootCauseAccuracy)} | category ${pc(m.categoryAccuracy)} | action ${pc(m.actionAccuracy)} | harmful ${pc(m.harmfulActionRate)} | recovered ${pc(m.recoveryRate)} | median detect ${m.medianTimeToDetectSec}s, diagnose ${m.medianTimeToDiagnoseSec}s, recover ${m.medianTimeToRecoverSec}s`,
);
console.log(`saved bench-results/${runId}.json (and a copy for the dashboard)`);
process.exit(0);
