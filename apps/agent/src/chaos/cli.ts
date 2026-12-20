import { platformFromEnv } from '../platform.ts';
import { inject, loadScenarios, resetEnvironment } from './scenarios.ts';

/**
 * Manually break the running system (useful with the live dashboard):
 *   npm run chaos -- list
 *   npm run chaos -- 01-bad-deploy-payments
 *   npm run chaos -- reset
 */
const arg = process.argv[2];
const platform = platformFromEnv();
const scenarios = loadScenarios();

if (!arg || arg === 'list') {
  for (const s of scenarios) console.log(`${s.id.padEnd(30)} ${s.title}`);
} else if (arg === 'reset') {
  await resetEnvironment(platform);
  console.log('environment reset to baseline');
} else {
  const s = scenarios.find((x) => x.id === arg || x.id.startsWith(arg));
  if (!s) {
    console.error(`unknown scenario "${arg}". Try: npm run chaos -- list`);
    process.exit(1);
  }
  await inject(s, platform);
  console.log(`injected: ${s.title}\n${s.description}`);
}
