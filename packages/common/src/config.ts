/**
 * Static description of the demo shop and the control plane.
 * Every process reads its addresses from here, overridable by environment
 * variables so the same code runs locally, in Docker Compose and in Kubernetes.
 */

export type ShopServiceName = 'gateway' | 'checkout' | 'cart' | 'inventory' | 'payments' | 'bank';

export interface ServiceSpec {
  name: ShopServiceName;
  port: number;
  /** Services this one calls. Used for the topology tool and trace analysis. */
  dependsOn: ShopServiceName[];
  /** Version deployed when the system is reset to a healthy state. */
  baselineVersion: string;
  /** External services are not ours: the agent may observe them but never act on them. */
  external?: boolean;
  description: string;
}

export const SHOP_SERVICES: ServiceSpec[] = [
  { name: 'gateway', port: 5000, dependsOn: ['checkout', 'inventory'], baselineVersion: '3.0.0', description: 'Public API gateway' },
  { name: 'checkout', port: 5001, dependsOn: ['cart', 'inventory', 'payments'], baselineVersion: '1.8.0', description: 'Orchestrates an order' },
  { name: 'cart', port: 5002, dependsOn: [], baselineVersion: '2.2.0', description: 'Shopping carts' },
  { name: 'inventory', port: 5003, dependsOn: [], baselineVersion: '2.0.3', description: 'Stock levels and reservations' },
  { name: 'payments', port: 5004, dependsOn: ['bank'], baselineVersion: '1.3.2', description: 'Charges cards via the bank' },
  { name: 'bank', port: 5005, dependsOn: [], baselineVersion: 'external', external: true, description: 'Third-party card processor (external)' },
];

export const CONTROLLABLE_SERVICES = SHOP_SERVICES.filter((s) => !s.external).map((s) => s.name);

export function serviceSpec(name: string): ServiceSpec | undefined {
  return SHOP_SERVICES.find((s) => s.name === name);
}

function env(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

export function serviceUrl(name: ShopServiceName): string {
  const spec = serviceSpec(name)!;
  return env(`SVC_${name.toUpperCase()}_URL`, `http://127.0.0.1:${spec.port}`);
}

export const urls = {
  collector: () => env('COLLECTOR_URL', 'http://127.0.0.1:4000'),
  platform: () => env('PLATFORM_URL', 'http://127.0.0.1:4100'),
  agent: () => env('AGENT_URL', 'http://127.0.0.1:4200'),
  loadgen: () => env('LOADGEN_URL', 'http://127.0.0.1:4300'),
};

export const ports = {
  collector: Number(env('COLLECTOR_PORT', '4000')),
  platform: Number(env('PLATFORM_PORT', '4100')),
  agent: Number(env('AGENT_PORT', '4200')),
  loadgen: Number(env('LOADGEN_PORT', '4300')),
};

/** Requests per second the load generator sends in normal conditions. */
export const BASELINE_RPS = Number(env('BASELINE_RPS', '8'));
