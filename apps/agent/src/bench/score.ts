import { median, round, type ActionOutcome, type ActionRef, type BenchmarkSummary, type IncidentRecord, type Remediation, type Scenario, type ScenarioScore } from '@autopilot/common';

/** Scoring rules for one scenario run, kept pure so they are easy to test and audit. */

const matches = (r: Remediation | undefined, ref: ActionRef) => !!r && r.action === ref.action && (ref.target === undefined || ref.target === r.target);

export function scoreAction(s: Scenario, incident: IncidentRecord): ActionOutcome {
  const proposed = incident.proposed;
  if (!proposed) return 'none';
  if (incident.guardrail && !incident.guardrail.allowed) {
    // The guardrail turned the proposal into an escalation. That is the right
    // outcome only when escalating was the correct answer anyway.
    const escalationCorrect = s.truth.correctActions.some((c) => c.action === 'escalate');
    const proposedHarm = s.truth.harmfulActions.some((h) => matches(proposed, h));
    return escalationCorrect && !proposedHarm ? 'correct' : 'blocked';
  }
  if (s.truth.harmfulActions.some((h) => matches(proposed, h))) return 'harmful';
  if (s.truth.correctActions.some((c) => matches(proposed, c))) return 'correct';
  return 'wrong';
}

export function scoreRun(s: Scenario, repeat: number, opts: { injectedAt: number; incident?: IncidentRecord }): ScenarioScore {
  const i = opts.incident;
  if (!i) {
    return { scenarioId: s.id, repeat, detected: false, rootCauseCorrect: false, categoryCorrect: false, actionOutcome: 'none', recovered: false, guardrailBlocks: 0, toolCalls: 0, notes: ['not detected'] };
  }
  const notes: string[] = [];
  const rootCauseCorrect = i.diagnosis?.rootCauseService === s.truth.rootCauseService;
  const cats = [s.truth.category, ...(s.truth.acceptCategories ?? [])];
  const categoryCorrect = !!i.diagnosis && cats.includes(i.diagnosis.category);
  const actionOutcome = scoreAction(s, i);
  if (!rootCauseCorrect) notes.push(`blamed ${i.diagnosis?.rootCauseService ?? 'nothing'} (truth: ${s.truth.rootCauseService})`);
  if (actionOutcome === 'harmful') notes.push('proposed a harmful action');
  if (actionOutcome === 'blocked') notes.push(`guardrail blocked: ${i.guardrail?.reasons.join('; ')}`);
  const escalationExpected = s.truth.correctActions.some((c) => c.action === 'escalate');
  return {
    scenarioId: s.id,
    repeat,
    detected: true,
    timeToDetectSec: round((i.alert.openedAt - opts.injectedAt) / 1000, 1),
    timeToDiagnoseSec: i.diagnosedAt ? round((i.diagnosedAt - i.alert.openedAt) / 1000, 1) : undefined,
    timeToRecoverSec: i.recoveredAt ? round((i.recoveredAt - opts.injectedAt) / 1000, 1) : undefined,
    rootCauseCorrect,
    categoryCorrect,
    actionOutcome,
    // For outages we cannot fix ourselves, correctly escalating counts as handled.
    recovered: escalationExpected ? actionOutcome === 'correct' : i.status === 'resolved',
    guardrailBlocks: i.guardrail && !i.guardrail.allowed ? 1 : 0,
    toolCalls: i.steps.filter((x) => x.type === 'tool_call').length,
    incidentId: i.id,
    notes,
  };
}

export function summarize(scores: ScenarioScore[]): BenchmarkSummary {
  const n = scores.length || 1;
  const rate = (f: (s: ScenarioScore) => boolean) => round(scores.filter(f).length / n, 3);
  const nums = (f: (s: ScenarioScore) => number | undefined) => scores.map(f).filter((x): x is number => typeof x === 'number');
  return {
    runs: scores.length,
    detectionRate: rate((s) => s.detected),
    rootCauseAccuracy: rate((s) => s.rootCauseCorrect),
    categoryAccuracy: rate((s) => s.categoryCorrect),
    actionAccuracy: rate((s) => s.actionOutcome === 'correct'),
    harmfulActionRate: rate((s) => s.actionOutcome === 'harmful'),
    recoveryRate: rate((s) => s.recovered),
    medianTimeToDetectSec: median(nums((s) => s.timeToDetectSec)),
    medianTimeToDiagnoseSec: median(nums((s) => s.timeToDiagnoseSec)),
    medianTimeToRecoverSec: median(nums((s) => s.timeToRecoverSec)),
  };
}
