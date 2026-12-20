import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchJson, urls, type Scenario } from '@autopilot/common';
import type { Platform } from '../platform.ts';

/** Loading and injecting failure scenarios (the "breaker"). */

const SCENARIO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../scenarios');

export function loadScenarios(dir = SCENARIO_DIR): Scenario[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Scenario);
}

export async function inject(s: Scenario, platform: Platform) {
  for (const step of s.inject) {
    if (step.kind === 'deploy') await platform.deploy(step.service, { version: step.version, env: step.env, detail: step.detail }, 'chaos');
    else if (step.kind === 'fault') await platform.injectFault(step.service, step.fault);
    else if (step.kind === 'load') await fetchJson(`${urls.loadgen()}/rate`, { body: { rps: step.rps } });
  }
}

/** Undo everything: baseline versions/config, 1 replica each, faults cleared, normal traffic. */
export async function resetEnvironment(platform: Platform) {
  await fetchJson(`${urls.loadgen()}/reset`, { body: {} }).catch(() => undefined);
  await platform.reset();
}
