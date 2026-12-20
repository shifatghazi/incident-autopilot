import { randomBytes } from 'node:crypto';
import { urls } from './config.ts';
import type { ChangeEvent, LogLevel, LogRecord, MetricPoint, Span } from './types.ts';

/**
 * Telemetry client used by every service. Buffers logs and spans, aggregates
 * request metrics per second, and ships everything to the collector once a second.
 * Shipping is fire-and-forget: telemetry problems must never break the service.
 */
export class Telemetry {
  private logs: LogRecord[] = [];
  private spans: Span[] = [];
  private latencies: number[] = [];
  private requests = 0;
  private errors = 0;
  private timer?: NodeJS.Timeout;
  /** Totals for the Prometheus /metrics endpoint. */
  readonly totals = { requests: 0, errors: 0 };
  gauges = { inflight: 0, queued: 0, replicas: 1 };

  constructor(public readonly service: string, public version: string) {}

  start() {
    this.timer = setInterval(() => void this.flush(), 1000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  recordRequest(durationMs: number, isError: boolean) {
    this.requests++;
    this.totals.requests++;
    if (isError) {
      this.errors++;
      this.totals.errors++;
    }
    this.latencies.push(durationMs);
  }

  log(level: LogLevel, message: string, traceId?: string) {
    const rec: LogRecord = { ts: Date.now(), service: this.service, level, message, traceId };
    this.logs.push(rec);
    if (this.logs.length > 2000) this.logs.splice(0, this.logs.length - 2000);
    if (process.env.LOG_STDOUT === '1') console.log(JSON.stringify(rec));
  }

  span(s: Span) {
    this.spans.push(s);
    if (this.spans.length > 5000) this.spans.splice(0, this.spans.length - 5000);
  }

  private async flush() {
    const lat = this.latencies.sort((a, b) => a - b);
    const point: MetricPoint = {
      service: this.service,
      ts: Math.floor(Date.now() / 1000),
      requests: this.requests,
      errors: this.errors,
      p50: pct(lat, 0.5),
      p95: pct(lat, 0.95),
      p99: pct(lat, 0.99),
      inflight: this.gauges.inflight,
      queued: this.gauges.queued,
      memoryMb: Math.round(process.memoryUsage().rss / 1e6),
      version: this.version,
      replicas: this.gauges.replicas,
    };
    this.latencies = [];
    this.requests = 0;
    this.errors = 0;
    const logs = this.logs.splice(0);
    const spans = this.spans.splice(0);
    await postQuietly('/ingest', { metrics: [point], logs, spans });
  }
}

export async function emitChange(ev: Omit<ChangeEvent, 'ts'> & { ts?: number }) {
  await postQuietly('/ingest', { events: [{ ts: Date.now(), ...ev }] });
}

async function postQuietly(path: string, body: unknown) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2000);
    await fetch(urls.collector() + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    clearTimeout(t);
  } catch {
    /* collector unavailable: drop telemetry rather than fail */
  }
}

export function pct(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(q * sorted.length));
  return Math.round(sorted[idx]);
}

export const newId = (bytes = 8) => randomBytes(bytes).toString('hex');
