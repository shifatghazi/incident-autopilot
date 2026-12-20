import fs from 'node:fs';
import path from 'node:path';
import type { BenchmarkRun, IncidentRecord, ScenarioInfo } from './types';

/**
 * Recorded data, read at build time. Benchmark runs are written to data/runs by
 * `npm run bench`; incidents handled in live mode are written to data/live.
 * Commit these files and the Vercel deployment shows real recorded incidents.
 */
const DATA = path.join(process.cwd(), 'data');

function readJsonDir<T>(dir: string): T[] {
  const full = path.join(DATA, dir);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(full, f), 'utf8')) as T);
}

export function loadRuns(): BenchmarkRun[] {
  return readJsonDir<BenchmarkRun>('runs').sort((a, b) => b.startedAt - a.startedAt);
}

/** Most recent run per agent/model, newest first. */
export function latestRuns(): BenchmarkRun[] {
  const seen = new Set<string>();
  return loadRuns().filter((r) => {
    const key = `${r.agent.kind}:${r.agent.model}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface IncidentWithSource extends IncidentRecord {
  source: { kind: 'benchmark'; runId: string } | { kind: 'live' };
}

export function allIncidents(): IncidentWithSource[] {
  const out = new Map<string, IncidentWithSource>();
  for (const run of loadRuns()) for (const i of run.incidents) out.set(i.id, { ...i, source: { kind: 'benchmark', runId: run.id } });
  for (const i of readJsonDir<IncidentRecord>('live')) out.set(i.id, { ...i, source: { kind: 'live' } });
  return [...out.values()].sort((a, b) => b.alert.openedAt - a.alert.openedAt);
}

export function getIncident(id: string): IncidentWithSource | undefined {
  return allIncidents().find((i) => i.id === id);
}

export function scenarios(): ScenarioInfo[] {
  const runs = loadRuns();
  return runs[0]?.scenarios ?? [];
}

export function scoreFor(incidentId: string) {
  for (const run of loadRuns()) {
    const s = run.scores.find((x) => x.incidentId === incidentId);
    if (s) return { score: s, scenario: run.scenarios.find((x) => x.id === s.scenarioId) };
  }
  return undefined;
}
