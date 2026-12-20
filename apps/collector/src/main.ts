import { HttpError, ports, Router, serve, type LogLevel } from '@autopilot/common';
import { TelemetryStore } from './store.ts';

const store = new TelemetryStore(Number(process.env.RETENTION_SEC ?? 900));
const router = new Router();

const num = (v: string | null, d: number) => (v === null || v === '' ? d : Number(v));

router.post('/ingest', (req) => {
  store.ingest(req.body ?? {});
  return { status: 202, body: { ok: true } };
});

router.get('/api/services', () => store.services());

router.get('/api/metrics', (req) => {
  const service = req.query.get('service');
  if (!service) throw new HttpError(400, 'service is required');
  const now = Date.now() / 1000;
  return store.queryMetrics(service, num(req.query.get('from'), now - 300), num(req.query.get('to'), now));
});

router.get('/api/metrics/latest', () => Object.fromEntries(store.services().map((s) => [s, store.lastPoint(s)])));

router.get('/api/logs', (req) => {
  const now = Date.now();
  return store.queryLogs({
    service: req.query.get('service') ?? undefined,
    level: (req.query.get('level') as LogLevel) ?? undefined,
    contains: req.query.get('contains') ?? undefined,
    fromMs: num(req.query.get('from'), now - 300_000),
    toMs: num(req.query.get('to'), now),
    limit: Math.min(num(req.query.get('limit'), 500), 5000),
  });
});

router.get('/api/traces/errors', (req) => store.errorTraces(num(req.query.get('from'), Date.now() - 120_000), Math.min(num(req.query.get('limit'), 50), 500)));
router.get('/api/traces/recent', (req) => store.recentTraces(num(req.query.get('from'), Date.now() - 60_000), Math.min(num(req.query.get('limit'), 50), 500)));
router.get('/api/traces/:id', (req) => store.trace(req.params.id) ?? { status: 404, body: { error: 'trace not found' } });

router.get('/api/events', (req) => {
  const now = Date.now();
  return store.queryEvents(num(req.query.get('from'), now - 900_000), num(req.query.get('to'), now), req.query.get('service') ?? undefined);
});

router.post('/api/reset', () => {
  store.clear();
  return { ok: true };
});

await serve(router, ports.collector, { name: 'collector' });
