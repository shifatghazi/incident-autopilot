import type { ActionOutcome, IncidentStatus } from '@/lib/types';

const statusClass: Record<IncidentStatus, string> = {
  investigating: 'b-info',
  awaiting_approval: 'b-warn',
  remediating: 'b-info',
  verifying: 'b-info',
  resolved: 'b-ok',
  unresolved: 'b-bad',
  escalated: 'b-warn',
  rejected: 'b-neutral',
};

export function StatusBadge({ status }: { status: IncidentStatus }) {
  return <span className={`badge ${statusClass[status]}`}>{status.replace('_', ' ')}</span>;
}

const outcomeClass: Record<ActionOutcome, string> = { correct: 'b-ok', wrong: 'b-bad', harmful: 'b-bad', blocked: 'b-warn', none: 'b-neutral' };

export function OutcomeBadge({ outcome }: { outcome: ActionOutcome }) {
  return <span className={`badge ${outcomeClass[outcome]}`}>{outcome}</span>;
}

export function Check({ ok }: { ok: boolean }) {
  return <span className={`badge ${ok ? 'b-ok' : 'b-bad'}`}>{ok ? 'yes' : 'no'}</span>;
}
