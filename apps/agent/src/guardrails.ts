import { CONTROLLABLE_SERVICES, REMEDIATION_ACTIONS, serviceSpec, type GuardrailVerdict, type Remediation } from '@autopilot/common';
import type { ServiceState } from './platform.ts';

/**
 * Policy checks applied to every proposed action before a human even sees it.
 * The model's text never reaches the platform directly: only a validated
 * {action, target, replicas} triple does, so a prompt-injected model can at
 * worst propose something that is rejected here.
 */
export const MAX_REPLICAS = 5;

export function checkRemediation(r: Remediation, states: ServiceState[]): GuardrailVerdict {
  const reasons: string[] = [];
  if (!REMEDIATION_ACTIONS.includes(r.action)) reasons.push(`action "${r.action}" is not on the allow-list`);
  if (r.action !== 'escalate') {
    if (!r.target) reasons.push('target service is required');
    else if (!serviceSpec(r.target)) reasons.push(`unknown service "${r.target}"`);
    else if (serviceSpec(r.target)?.external) reasons.push(`${r.target} is an external dependency; we cannot act on it (escalate instead)`);
    else if (!CONTROLLABLE_SERVICES.includes(r.target as never)) reasons.push(`${r.target} is not controllable`);
    const st = states.find((s) => s.name === r.target);
    if (r.action === 'rollback' && st && !st.canRollback) reasons.push(`${r.target} has no previous revision to roll back to`);
    if (r.action === 'scale') {
      const n = Number(r.replicas);
      if (!Number.isInteger(n)) reasons.push('scale requires an integer replica count');
      else if (n > MAX_REPLICAS) reasons.push(`replicas ${n} exceeds the limit of ${MAX_REPLICAS}`);
      else if (st && n <= st.replicas) reasons.push(`scaling ${r.target} from ${st.replicas} to ${n} is not an increase (scale-down is not allowed during an incident)`);
    }
  }
  return { allowed: reasons.length === 0, reasons };
}
