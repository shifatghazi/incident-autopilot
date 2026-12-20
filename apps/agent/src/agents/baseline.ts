import type { AgentStep, Alert, FailureCategory, IncidentRecord, RemediationAction, Span } from '@autopilot/common';
import { templatePostmortem } from '../postmortem.ts';
import { errorOrigin, toolByName, type ToolContext } from '../tools.ts';
import type { IncidentAgent, Investigation } from './types.ts';

/**
 * Non-AI baseline: the simple runbook many teams start with.
 *   1. Suspect = a crash-looping service, else the most common error origin in
 *      traces, else the service with the highest latency increase.
 *   2. If the suspect changed (deploy/config) in the last 10 minutes, roll back.
 *   3. Otherwise restart it.
 * It never escalates and never scales. It exists so the benchmark can show
 * what the AI agent adds over a sensible script.
 */
export class BaselineAgent implements IncidentAgent {
  readonly kind = 'baseline' as const;
  readonly model = 'rule-based runbook';

  async investigate(alert: Alert, ctx: ToolContext, onStep: (s: AgentStep) => void): Promise<Investigation> {
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await toolByName(name)!.run(args, ctx);
      onStep({ t: Date.now(), type: 'tool_call', tool: name, args, summary: r.summary });
      return r;
    };
    await call('get_overview');
    const states = await ctx.platform.services().catch(() => []);
    const events = (await ctx.telemetry.events(Math.max(ctx.notBefore, Date.now() - 600_000))).filter((e) => e.kind !== 'reset');
    await call('get_recent_changes', { minutes: 10 });
    await call('get_error_traces');

    let suspect: string | undefined;
    let why = '';
    const crashing = states.find((s) => s.status === 'crashloop' || s.recentCrashes >= 2);
    if (crashing) {
      suspect = crashing.name;
      why = `${suspect} is crash-looping`;
    }
    if (!suspect) {
      const traces: Span[][] = await ctx.telemetry.errorTraces(Math.max(ctx.notBefore, Date.now() - 120_000), 80);
      const counts = new Map<string, number>();
      for (const t of traces) {
        const o = errorOrigin(t);
        if (o) counts.set(o.service, (counts.get(o.service) ?? 0) + 1);
      }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      if (top) {
        suspect = top[0];
        why = `${suspect} is the most common error origin (${top[1]} traces)`;
      }
    }
    if (!suspect) {
      // Latency-only incident: pick the service the alert names with the biggest slowdown.
      const m = alert.signals.map((s) => s.match(/^(\w+) p95 latency (\d+)ms \(baseline (\d+)ms\)/)).filter(Boolean) as RegExpMatchArray[];
      const worst = m.sort((a, b) => Number(b[2]) / Math.max(1, Number(b[3])) - Number(a[2]) / Math.max(1, Number(a[3])))[0];
      suspect = worst?.[1] ?? alert.services[0];
      why = `${suspect} has the largest latency increase`;
    }

    const change = events
      .filter((e) => e.service === suspect && (e.kind === 'deploy' || e.kind === 'config'))
      .sort((a, b) => b.ts - a.ts)[0];
    let action: RemediationAction = 'restart';
    let category: FailureCategory = crashing ? 'crash_loop' : 'resource_exhaustion';
    if (change) {
      action = 'rollback';
      if (!crashing) category = change.kind === 'deploy' ? 'bad_deploy' : 'config_error';
    }
    onStep({ t: Date.now(), type: 'reasoning', summary: `Runbook: ${why}; ${change ? `it changed ${Math.round((Date.now() - change.ts) / 1000)}s ago → rollback` : 'no recent change → restart'}.` });
    return {
      diagnosis: {
        rootCauseService: suspect!,
        category,
        summary: `${why}.`,
        evidence: [why, change ? `recent ${change.kind}: ${change.detail}` : 'no recent change to this service'],
        confidence: 0.5,
      },
      proposal: { action, target: suspect, rationale: change ? 'Revert the most recent change to the failing service.' : 'Restart the failing service.' },
    };
  }

  async writePostmortem(incident: IncidentRecord): Promise<string> {
    return templatePostmortem(incident);
  }
}
