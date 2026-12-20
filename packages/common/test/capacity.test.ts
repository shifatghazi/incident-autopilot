import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Capacity } from '../src/service-kit.ts';

test('capacity never admits more concurrent work than its limit', async () => {
  const c = new Capacity(2, 1);
  let peak = 0;
  const job = async () => {
    await c.acquire();
    peak = Math.max(peak, c.inflight);
    await new Promise((r) => setTimeout(r, 5));
    c.release();
  };
  await Promise.all(Array.from({ length: 40 }, job));
  assert.equal(peak, 2);
  assert.equal(c.inflight, 0);
  assert.equal(c.queued, 0);
});

test('scaling up admits queued work immediately', async () => {
  const c = new Capacity(1, 1);
  await c.acquire();
  let admitted = false;
  const p = c.acquire().then(() => (admitted = true));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(admitted, false);
  c.setReplicas(2);
  await p;
  assert.equal(admitted, true);
  assert.equal(c.inflight, 2);
});
