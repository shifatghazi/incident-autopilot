import type { Remediation } from './types';

export const pct = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
export const secs = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${x < 10 ? x.toFixed(1) : Math.round(x)}s`);
export const clock = (ms: number) => new Date(ms).toISOString().slice(11, 19);
export const date = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
export const rel = (ms: number, from: number) => `+${((ms - from) / 1000).toFixed(1)}s`;

export function actionLabel(r?: Remediation) {
  if (!r) return '—';
  if (r.action === 'escalate') return 'escalate';
  return `${r.action} ${r.target ?? ''}${r.action === 'scale' && r.replicas ? ` → ${r.replicas}` : ''}`.trim();
}

export const categoryLabel: Record<string, string> = {
  bad_deploy: 'Bad deploy',
  config_error: 'Config error',
  dependency_outage: 'Dependency outage',
  resource_exhaustion: 'Resource exhaustion',
  capacity: 'Capacity',
  crash_loop: 'Crash loop',
  unknown: 'Unknown',
};
