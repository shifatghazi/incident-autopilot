import { BASELINE_RPS, HttpError, ports, Router, serve, serviceUrl } from '@autopilot/common';

/**
 * Synthetic traffic. Sends `rps` requests per second (80% checkouts, 20% product
 * listings) and tracks what customers experienced. The rate can be changed at
 * runtime, which is how the traffic-spike scenario works.
 */

let rps = BASELINE_RPS;
const stats = { sent: 0, ok: 0, failed: 0, window: [] as { ts: number; ok: boolean; ms: number }[] };
const gateway = serviceUrl('gateway');

async function one() {
  const start = Date.now();
  const checkout = Math.random() < 0.8;
  const user = `u${Math.floor(Math.random() * 500)}`;
  let ok = false;
  try {
    const res = await fetch(gateway + (checkout ? '/api/checkout' : '/api/products'), {
      method: checkout ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json' },
      body: checkout ? JSON.stringify({ userId: user }) : undefined,
      signal: AbortSignal.timeout(5000),
    });
    await res.arrayBuffer();
    ok = res.ok;
  } catch {
    ok = false;
  }
  stats.sent++;
  ok ? stats.ok++ : stats.failed++;
  stats.window.push({ ts: Date.now(), ok, ms: Date.now() - start });
  if (stats.window.length > 5000) stats.window.splice(0, 1000);
}

// Fire requests on a fine-grained tick so the load is smooth rather than bursty.
let carry = 0;
setInterval(() => {
  carry += rps / 20;
  while (carry >= 1) {
    carry -= 1;
    void one();
  }
}, 50);

const router = new Router();
router.get('/status', () => {
  const recent = stats.window.filter((w) => Date.now() - w.ts < 10_000);
  return {
    rps,
    sent: stats.sent,
    ok: stats.ok,
    failed: stats.failed,
    last10s: { requests: recent.length, successRate: recent.length ? recent.filter((r) => r.ok).length / recent.length : 1 },
  };
});
router.post('/rate', (req) => {
  const n = Number(req.body?.rps);
  if (!Number.isFinite(n) || n < 0 || n > 200) throw new HttpError(400, 'rps must be between 0 and 200');
  rps = n;
  return { rps };
});
router.post('/reset', () => {
  rps = BASELINE_RPS;
  return { rps };
});

await serve(router, ports.loadgen, { name: 'loadgen' });
