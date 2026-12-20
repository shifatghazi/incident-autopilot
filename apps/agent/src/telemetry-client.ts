import { fetchJson, urls, type ChangeEvent, type LogLevel, type LogRecord, type MetricPoint, type Span } from '@autopilot/common';

/** Typed client for the collector's query API. */
export class TelemetryClient {
  constructor(private base = urls.collector()) {}

  services() {
    return fetchJson<string[]>(`${this.base}/api/services`);
  }
  metrics(service: string, fromSec: number, toSec = Date.now() / 1000) {
    return fetchJson<MetricPoint[]>(`${this.base}/api/metrics?service=${service}&from=${fromSec}&to=${toSec}`);
  }
  logs(q: { service?: string; level?: LogLevel; contains?: string; fromMs: number; limit?: number }) {
    const p = new URLSearchParams({ from: String(q.fromMs), limit: String(q.limit ?? 1000) });
    if (q.service) p.set('service', q.service);
    if (q.level) p.set('level', q.level);
    if (q.contains) p.set('contains', q.contains);
    return fetchJson<LogRecord[]>(`${this.base}/api/logs?${p}`);
  }
  errorTraces(fromMs: number, limit = 60) {
    return fetchJson<Span[][]>(`${this.base}/api/traces/errors?from=${fromMs}&limit=${limit}`);
  }
  recentTraces(fromMs: number, limit = 80) {
    return fetchJson<Span[][]>(`${this.base}/api/traces/recent?from=${fromMs}&limit=${limit}`);
  }
  events(fromMs: number, toMs = Date.now()) {
    return fetchJson<ChangeEvent[]>(`${this.base}/api/events?from=${fromMs}&to=${toMs}`);
  }
  reset() {
    return fetchJson(`${this.base}/api/reset`, { body: {} });
  }
}
