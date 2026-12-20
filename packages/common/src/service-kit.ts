import type http from 'node:http';
import { serviceUrl, type ShopServiceName } from './config.ts';
import { HttpError, Router, serve, type Req, type Res } from './http.ts';
import { newId, Telemetry } from './telemetry.ts';
import type { FaultSpec } from './types.ts';

/**
 * Everything a shop service needs: tracing, metrics, logs, a capacity model,
 * chaos fault hooks and traced calls to other services.
 */

export interface TraceCtx {
  traceId: string;
  spanId: string;
}

export interface ServiceContext {
  name: ShopServiceName;
  version: string;
  telemetry: Telemetry;
  router: Router;
  log: (level: 'info' | 'warn' | 'error', msg: string, ctx?: TraceCtx) => void;
  /** Call another shop service with trace propagation and a timeout. */
  call: <T = any>(target: ShopServiceName, path: string, opts: CallOpts) => Promise<T>;
  /** Simulated work that occupies one capacity slot (see Capacity). */
  work: (ms: number) => Promise<void>;
  faults: FaultState;
}

interface CallOpts {
  ctx: TraceCtx;
  method?: string;
  body?: unknown;
  timeoutMs: number;
  /** Override the base URL (used by the config-error scenario). */
  baseUrl?: string;
}

/** Fault state injected by the chaos tool through the admin endpoint. Cleared on restart. */
export class FaultState {
  spec: FaultSpec = {};
  private leak: Buffer[] = [];
  private leakTimer?: NodeJS.Timeout;

  set(spec: FaultSpec, onLeakTick: (mb: number) => void) {
    this.spec = { ...spec };
    if (spec.leakMbPerSec) {
      clearInterval(this.leakTimer);
      this.leakTimer = setInterval(() => {
        this.leak.push(Buffer.alloc(Math.round(spec.leakMbPerSec! * 1e6), 1));
        onLeakTick(this.leakedMb());
      }, 1000);
      this.leakTimer.unref();
    }
  }

  clear() {
    this.spec = {};
    clearInterval(this.leakTimer);
    this.leak = [];
  }

  leakedMb() {
    return this.leak.reduce((a, b) => a + b.length, 0) / 1e6;
  }
}

/**
 * Capacity model: each replica can process `slotsPerReplica` requests at once.
 * Extra requests queue, which is how overload shows up as rising latency.
 * Locally, "scaling" raises the slot count; in Kubernetes, real pods are added.
 */
export class Capacity {
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(private slotsPerReplica: number, public replicas: number) {}

  get limit() {
    return this.slotsPerReplica * this.replicas;
  }
  get queued() {
    return this.waiting.length;
  }
  get inflight() {
    return this.active;
  }

  async acquire() {
    if (this.active < this.limit) {
      this.active++;
      return;
    }
    // The releasing request hands its slot over (and counts it) before waking us,
    // so slots can never be over-allocated between the wake-up and this line.
    await new Promise<void>((r) => this.waiting.push(r));
  }

  release() {
    this.active--;
    this.admit();
  }

  setReplicas(n: number) {
    this.replicas = n;
    this.admit();
  }

  private admit() {
    while (this.active < this.limit && this.waiting.length) {
      this.active++;
      this.waiting.shift()!();
    }
  }
}

export interface ServiceOptions {
  name: ShopServiceName;
  port: number;
  version: string;
  slotsPerReplica?: number;
  replicas?: number;
}

export async function startService(opts: ServiceOptions, register: (ctx: ServiceContext) => void): Promise<http.Server> {
  const telemetry = new Telemetry(opts.name, opts.version);
  telemetry.start();
  const router = new Router();
  const faults = new FaultState();
  const capacity = new Capacity(opts.slotsPerReplica ?? 50, opts.replicas ?? 1);
  telemetry.gauges.replicas = capacity.replicas;

  const log: ServiceContext['log'] = (level, msg, ctx) => telemetry.log(level, msg, ctx?.traceId);

  const call: ServiceContext['call'] = async (target, path, c) => {
    const base = c.baseUrl ?? serviceUrl(target);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), c.timeoutMs);
    try {
      const res = await fetch(base + path, {
        method: c.method ?? (c.body ? 'POST' : 'GET'),
        headers: { 'content-type': 'application/json', 'x-trace-id': c.ctx.traceId, 'x-parent-span-id': c.ctx.spanId },
        body: c.body ? JSON.stringify(c.body) : undefined,
        signal: ctrl.signal,
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) throw new HttpError(502, `${target} returned ${res.status}: ${data?.error ?? 'unknown error'}`);
      return data;
    } catch (e) {
      if (e instanceof HttpError) throw e;
      const err = e as Error & { cause?: { code?: string } };
      if (err.name === 'AbortError') throw new HttpError(504, `timeout after ${c.timeoutMs}ms calling ${target}${path}`);
      throw new HttpError(502, `cannot reach ${target} at ${base}: ${err.cause?.code ?? err.message}`);
    } finally {
      clearTimeout(timer);
    }
  };

  const work = async (ms: number) => {
    await capacity.acquire();
    telemetry.gauges.inflight = capacity.inflight;
    try {
      await new Promise((r) => setTimeout(r, ms));
    } finally {
      capacity.release();
    }
  };

  const ctx: ServiceContext = { name: opts.name, version: opts.version, telemetry, router, log, call, work, faults };

  // ---- admin endpoints (chaos + platform control). Not traced. ----
  router.get('/healthz', () => ({ ok: true, service: opts.name, version: opts.version }));
  router.get('/metrics', () => ({
    status: 200,
    headers: { 'content-type': 'text/plain; version=0.0.4' },
    body: [
      `# TYPE http_requests_total counter`,
      `http_requests_total{service="${opts.name}"} ${telemetry.totals.requests}`,
      `# TYPE http_errors_total counter`,
      `http_errors_total{service="${opts.name}"} ${telemetry.totals.errors}`,
      `# TYPE inflight_requests gauge`,
      `inflight_requests{service="${opts.name}"} ${capacity.inflight}`,
      `# TYPE queued_requests gauge`,
      `queued_requests{service="${opts.name}"} ${capacity.queued}`,
      '',
    ].join('\n'),
  }));
  router.post('/_admin/fault', (req) => {
    faults.set(req.body ?? {}, (mb) => {
      if (mb > 40) log('warn', `heap usage high: ${Math.round(mb)} MB retained, GC pressure increasing`);
    });
    return { ok: true, fault: faults.spec };
  });
  router.delete('/_admin/fault', () => {
    faults.clear();
    return { ok: true };
  });
  router.post('/_admin/capacity', (req) => {
    const n = Number(req.body?.replicas);
    if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'replicas must be a positive integer');
    capacity.setReplicas(n);
    telemetry.gauges.replicas = n;
    return { ok: true, replicas: n };
  });

  // ---- tracing + fault middleware for business routes ----
  const wrap = async (req: Req, run: () => Promise<Res>): Promise<Res> => {
    if (req.path.startsWith('/_admin') || req.path === '/healthz' || req.path === '/metrics') return run();
    const traceId = (req.headers['x-trace-id'] as string) || newId(16);
    const parentId = req.headers['x-parent-span-id'] as string | undefined;
    const spanId = newId(8);
    (req as Req & { trace: TraceCtx }).trace = { traceId, spanId };
    const start = Date.now();
    telemetry.gauges.queued = capacity.queued;

    let result: Res;
    const f = faults.spec;
    const leakPenalty = faults.leakedMb() > 30 ? (faults.leakedMb() - 30) * 25 : 0;
    if (f.latencyMs || leakPenalty) {
      if (f.warnMessage) log('warn', f.warnMessage, { traceId, spanId });
      await new Promise((r) => setTimeout(r, (f.latencyMs ?? 0) + leakPenalty));
    }
    if (faults.leakedMb() > 120) {
      log('error', `FATAL: JavaScript heap out of memory (${Math.round(faults.leakedMb())} MB retained)`, { traceId, spanId });
      setTimeout(() => process.exit(137), 50);
    }
    if (f.errorRate && Math.random() < f.errorRate) {
      const msg = f.errorMessage ?? 'internal error';
      log('error', msg, { traceId, spanId });
      result = { status: 500, body: { error: msg } };
    } else {
      result = await run();
    }

    const durationMs = Date.now() - start;
    const isError = result.status >= 500;
    if (isError && !(f.errorRate && result.body && (result.body as any).error === f.errorMessage)) {
      log('error', `${req.method} ${req.path} failed: ${(result.body as any)?.error ?? result.status}`, { traceId, spanId });
    }
    telemetry.recordRequest(durationMs, isError);
    telemetry.span({
      traceId,
      spanId,
      parentId,
      service: opts.name,
      name: `${req.method} ${req.path.replace(/\/[0-9a-f-]{6,}$/i, '/:id')}`,
      start,
      durationMs,
      status: isError ? 'error' : 'ok',
      error: isError ? String((result.body as any)?.error ?? result.status) : undefined,
    });
    telemetry.gauges.inflight = capacity.inflight;
    telemetry.gauges.queued = capacity.queued;
    return result;
  };

  register(ctx);
  const server = await serve(router, opts.port, { name: `${opts.name}@${opts.version}`, wrap, quiet: process.env.QUIET === '1' });
  log('info', `${opts.name} ${opts.version} started on :${opts.port}`);
  return server;
}

export function traceOf(req: Req): TraceCtx {
  return (req as Req & { trace: TraceCtx }).trace;
}
