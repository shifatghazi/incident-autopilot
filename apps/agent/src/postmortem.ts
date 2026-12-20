import type { IncidentRecord } from '@autopilot/common';

const time = (ms?: number) => (ms ? new Date(ms).toISOString().slice(11, 19) + 'Z' : '—');
const secs = (a?: number, b?: number) => (a && b ? `${Math.round((b - a) / 1000)}s` : '—');

/** Deterministic postmortem built only from the incident record. LLM agents may rewrite it. */
export function templatePostmortem(i: IncidentRecord): string {
  const d = i.diagnosis;
  const ex = i.executed;
  const lines = [
    `# Incident ${i.id}`,
    '',
    '## Summary',
    d ? `${d.summary} (category: ${d.category}, confidence ${Math.round(d.confidence * 100)}%)` : 'No diagnosis.',
    '',
    '## Impact',
    `Alerted services: ${i.alert.services.join(', ')}.`,
    ...i.alert.signals.map((s) => `- ${s}`),
    '',
    '## Root cause',
    d ? `Root cause service: **${d.rootCauseService}**.` : 'Unknown.',
    ...(d?.evidence ?? []).map((e) => `- ${e}`),
    '',
    '## Remediation',
    ex ? `${ex.action}${ex.target ? ` ${ex.target}` : ''}${ex.replicas ? ` to ${ex.replicas} replicas` : ''} — ${ex.rationale}` : 'None executed.',
    ...(i.guardrail && !i.guardrail.allowed ? [`Guardrail blocked the original proposal: ${i.guardrail.reasons.join('; ')}`] : []),
    '',
    '## Timeline',
    `- ${time(i.alert.openedAt)} alert fired`,
    `- ${time(i.diagnosedAt)} diagnosis complete (${secs(i.alert.openedAt, i.diagnosedAt)} after alert)`,
    ...(i.approval ? [`- ${time(i.approval.at)} ${i.approval.decision} by ${i.approval.by}`] : []),
    ...(i.remediatedAt ? [`- ${time(i.remediatedAt)} remediation executed`] : []),
    ...(i.recoveredAt ? [`- ${time(i.recoveredAt)} service healthy again (${secs(i.alert.openedAt, i.recoveredAt)} after alert)`] : []),
    `- final status: ${i.status}`,
    '',
    '## Action items',
    d?.category === 'bad_deploy' || d?.category === 'crash_loop'
      ? '- Add a canary stage and automatic rollback on error-rate regression.'
      : d?.category === 'config_error'
        ? '- Validate configuration in CI before rollout.'
        : d?.category === 'dependency_outage'
          ? '- Add a circuit breaker and fallback for the external dependency; agree on an SLA with the vendor.'
          : d?.category === 'capacity'
            ? '- Add horizontal autoscaling based on queue depth.'
            : d?.category === 'resource_exhaustion'
              ? '- Find and fix the leak; add memory-based alerts before latency is affected.'
              : '- Improve observability for this failure mode.',
  ];
  return lines.join('\n');
}
