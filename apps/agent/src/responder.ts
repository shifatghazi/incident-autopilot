import { mean, newId, type Alert, type IncidentRecord, type Remediation, type SeriesPoint } from '@autopilot/common';
import type { IncidentAgent } from './agents/types.ts';
import type { Detector, ServiceHealth } from './detector.ts';
import { checkRemediation } from './guardrails.ts';
import type { Platform } from './platform.ts';
import type { TelemetryClient } from './telemetry-client.ts';
import type { ToolContext } from './tools.ts';

/**
 * Runs one incident end to end:
 *   alert -> investigate -> guardrails -> human approval -> execute -> verify -> postmortem
 * Used by both the live agent server (approval comes from the dashboard) and
 * the benchmark (approval is automatic and recorded as such).
 */

export type Approver = (incident: IncidentRecord) => Promise<{ decision: 'approved' | 'rejected'; by: string }>;

export interface ResponderDeps {
  agent: IncidentAgent;
  platform: Platform;
  telemetry: TelemetryClient;
  detector: Detector;
  approver: Approver;
  onUpdate?: (i: IncidentRecord) => void;
  verifyTimeoutSec?: number;
}

export function alertFrom(bad: ServiceHealth[]): Alert {
  return { openedAt: Date.now(), services: bad.map((b) => b.service), signals: bad.flatMap((b) => b.signals) };
}

export async function respond(alert: Alert, deps: ResponderDeps, opts: { notBefore: number; scenarioId?: string } = { notBefore: 0 }): Promise<IncidentRecord> {
  const { agent, platform, telemetry, detector } = deps;
  const incident: IncidentRecord = {
    id: `inc_${new Date(alert.openedAt).toISOString().slice(0, 19).replace(/[-:T]/g, '')}_${newId(2)}`,
    status: 'investigating',
    agent: { kind: agent.kind, model: agent.model },
    scenarioId: opts.scenarioId,
    alert,
    steps: [],
  };
  const update = () => deps.onUpdate?.(structuredClone(incident));
  detector.freezeBaseline(alert.openedAt / 1000);
  update();

  const ctx: ToolContext = { telemetry, platform, alertAt: alert.openedAt, notBefore: opts.notBefore, injectionFlags: [] };
  try {
    // 1. Investigate
    const result = await agent.investigate(alert, ctx, (s) => {
      incident.steps.push(s);
      update();
    });
    incident.diagnosis = result.diagnosis;
    incident.proposed = result.proposal;
    incident.usage = result.usage;
    incident.diagnosedAt = Date.now();
    if (ctx.injectionFlags.length) {
      incident.steps.push({ t: Date.now(), type: 'guardrail', summary: `Possible prompt injection detected in telemetry (${ctx.injectionFlags.length}x); content was treated as data.` });
    }

    // 2. Guardrails
    const states = await platform.services().catch(() => []);
    incident.guardrail = checkRemediation(result.proposal, states);
    let toRun: Remediation = result.proposal;
    if (!incident.guardrail.allowed) {
      incident.steps.push({ t: Date.now(), type: 'guardrail', summary: `Blocked proposal (${describe(result.proposal)}): ${incident.guardrail.reasons.join('; ')}. Escalating to a human instead.` });
      toRun = { action: 'escalate', rationale: `Guardrail blocked: ${incident.guardrail.reasons.join('; ')}` };
    }

    // 3. Approval (only for actions that change the system)
    if (toRun.action !== 'escalate') {
      incident.status = 'awaiting_approval';
      update();
      const approval = await deps.approver(structuredClone(incident));
      incident.approval = { ...approval, at: Date.now() };
      if (approval.decision === 'rejected') {
        incident.status = 'rejected';
        incident.steps.push({ t: Date.now(), type: 'system', summary: `Remediation rejected by ${approval.by}.` });
        return await finish(incident, deps, alert);
      }
    }

    // 4. Execute
    incident.executed = toRun;
    if (toRun.action === 'escalate') {
      incident.status = 'escalated';
      incident.steps.push({ t: Date.now(), type: 'system', summary: 'Escalated: paged on-call human / vendor. No automated change made.' });
      return await finish(incident, deps, alert);
    }
    incident.status = 'remediating';
    update();
    await execute(platform, toRun);
    incident.remediatedAt = Date.now();
    incident.steps.push({ t: Date.now(), type: 'system', summary: `Executed ${describe(toRun)}.` });

    // 5. Verify: healthy for 12 consecutive seconds
    incident.status = 'verifying';
    update();
    await new Promise((r) => setTimeout(r, 4000));
    const v = await detector.waitHealthy({ forSec: 12, timeoutSec: deps.verifyTimeoutSec ?? 90 });
    if (v.healthy) {
      incident.status = 'resolved';
      incident.recoveredAt = v.at;
      incident.steps.push({ t: Date.now(), type: 'system', summary: 'Verification passed: all services back within baseline.' });
    } else {
      incident.status = 'unresolved';
      incident.steps.push({ t: Date.now(), type: 'system', summary: 'Verification failed: services still unhealthy after remediation.' });
    }
    return await finish(incident, deps, alert);
  } catch (e) {
    incident.status = 'unresolved';
    incident.steps.push({ t: Date.now(), type: 'system', summary: `Agent error: ${(e as Error).message}` });
    return await finish(incident, deps, alert);
  } finally {
    detector.unfreezeBaseline();
    detector.resetStreak();
  }
}

async function finish(incident: IncidentRecord, deps: ResponderDeps, alert: Alert): Promise<IncidentRecord> {
  incident.closedAt = Date.now();
  incident.series = await collectSeries(deps.telemetry, [...new Set([...alert.services, incident.diagnosis?.rootCauseService ?? ''])].filter(Boolean), alert.openedAt);
  incident.postmortem = await deps.agent.writePostmortem(incident).catch(() => undefined);
  deps.onUpdate?.(structuredClone(incident));
  return incident;
}

export function describe(r: Remediation) {
  return r.action === 'escalate' ? 'escalate' : `${r.action} ${r.target}${r.action === 'scale' ? ` to ${r.replicas} replicas` : ''}`;
}

async function execute(platform: Platform, r: Remediation) {
  switch (r.action) {
    case 'rollback':
      return platform.rollback(r.target!, 'agent');
    case 'restart':
      return platform.restart(r.target!, 'agent');
    case 'scale':
      return platform.scale(r.target!, r.replicas!, 'agent');
  }
}

/** 5-second buckets from 90s before the alert until now, for the dashboard chart. */
async function collectSeries(telemetry: TelemetryClient, services: string[], alertAt: number): Promise<Record<string, SeriesPoint[]>> {
  const out: Record<string, SeriesPoint[]> = {};
  const from = alertAt / 1000 - 90;
  for (const s of services) {
    const pts = await telemetry.metrics(s, from).catch(() => []);
    const buckets = new Map<number, typeof pts>();
    for (const p of pts) {
      const b = Math.floor(p.ts / 5) * 5;
      buckets.set(b, [...(buckets.get(b) ?? []), p]);
    }
    out[s] = [...buckets.entries()].map(([t, ps]) => {
      const req = ps.reduce((a, p) => a + p.requests, 0);
      const err = ps.reduce((a, p) => a + p.errors, 0);
      return { t, rps: Math.round((req / 5) * 10) / 10, errorRate: req ? Math.round((err / req) * 1000) / 1000 : 0, p95: Math.round(mean(ps.filter((p) => p.requests).map((p) => p.p95))) };
    });
  }
  return out;
}
