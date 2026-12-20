import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Starts the whole local system: collector, platform (which runs the six shop
 * services) and the load generator. Ctrl+C stops everything.
 *
 *   npm run stack            # system only
 *   npm run stack -- --agent # also start the detector + agent API for the dashboard
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const withAgent = process.argv.includes('--agent');

const procs: ChildProcess[] = [];
function run(name: string, file: string, delayMs = 0) {
  setTimeout(() => {
    const p = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, file)], { cwd: ROOT, stdio: 'inherit', env: process.env });
    p.on('exit', (code) => console.log(`[stack] ${name} exited with ${code}`));
    procs.push(p);
  }, delayMs);
}

run('collector', 'apps/collector/src/main.ts');
run('platform', 'apps/supervisor/src/main.ts', 500);
run('loadgen', 'apps/loadgen/src/main.ts', 4000);
if (withAgent) run('agent', 'apps/agent/src/server.ts', 6000);

const stop = () => {
  for (const p of procs) p.kill('SIGTERM');
  setTimeout(() => process.exit(0), 1500);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
console.log(`[stack] starting${withAgent ? ' (with agent)' : ''}… collector :4000, platform :4100, loadgen :4300, gateway :5000${withAgent ? ', agent :4200' : ''}`);
