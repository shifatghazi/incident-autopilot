import { serviceSpec, startService, type ShopServiceName } from '@autopilot/common';
import { services } from './services.ts';

/**
 * Entry point for every shop service. The supervisor (or a Kubernetes pod) sets
 * SERVICE, PORT and VERSION; the version decides which code paths are active,
 * which is how the "bad deploy" scenarios ship real bugs.
 */
const name = process.env.SERVICE as ShopServiceName;
const spec = serviceSpec(name);
if (!spec) {
  console.error(`unknown SERVICE=${name}`);
  process.exit(2);
}

const def = services[name];
await startService(
  {
    name,
    port: Number(process.env.PORT ?? spec.port),
    version: process.env.VERSION ?? spec.baselineVersion,
    slotsPerReplica: def.slotsPerReplica,
    replicas: Number(process.env.REPLICAS ?? '1'),
  },
  (ctx) => def.register(ctx),
);
