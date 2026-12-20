import type { ChangeEvent, LogLevel, LogRecord, MetricPoint, Span } from '@autopilot/common';

/**
 * In-memory telemetry store with fixed retention. Plays the role Prometheus,
 * Loki and Tempo play in production, behind one small query API.
 */
export class TelemetryStore {
  private metrics = new Map<string, MetricPoint[]>();
  private logs: LogRecord[] = [];
  private spans = new Map<string, Span[]>(); // traceId -> spans
  private traceOrder: string[] = [];
  private events: ChangeEvent[] = [];

  constructor(private retentionSec = 900, private maxLogs = 50_000, private maxTraces = 20_000) {}

  ingest(batch: { metrics?: MetricPoint[]; logs?: LogRecord[]; spans?: Span[]; events?: ChangeEvent[] }) {
    for (const m of batch.metrics ?? []) {
      const arr = this.metrics.get(m.service) ?? [];
      arr.push(m);
      this.metrics.set(m.service, arr);
    }
    if (batch.logs?.length) this.logs.push(...batch.logs);
    for (const s of batch.spans ?? []) {
      let arr = this.spans.get(s.traceId);
      if (!arr) {
        arr = [];
        this.spans.set(s.traceId, arr);
        this.traceOrder.push(s.traceId);
      }
      arr.push(s);
    }
    if (batch.events?.length) this.events.push(...batch.events);
    this.trim();
  }

  private trim() {
    const cutoffSec = Date.now() / 1000 - this.retentionSec;
    for (const [svc, arr] of this.metrics) {
      const i = arr.findIndex((p) => p.ts >= cutoffSec);
      if (i > 0) this.metrics.set(svc, arr.slice(i));
    }
    if (this.logs.length > this.maxLogs) this.logs.splice(0, this.logs.length - this.maxLogs);
    while (this.traceOrder.length > this.maxTraces) this.spans.delete(this.traceOrder.shift()!);
    const cutoffMs = cutoffSec * 1000;
    if (this.events.length && this.events[0].ts < cutoffMs) this.events = this.events.filter((e) => e.ts >= cutoffMs);
  }

  services(): string[] {
    return [...this.metrics.keys()].sort();
  }

  queryMetrics(service: string, fromSec: number, toSec: number): MetricPoint[] {
    return (this.metrics.get(service) ?? []).filter((p) => p.ts >= fromSec && p.ts <= toSec);
  }

  lastPoint(service: string): MetricPoint | undefined {
    const arr = this.metrics.get(service);
    return arr?.[arr.length - 1];
  }

  queryLogs(q: { service?: string; level?: LogLevel; contains?: string; fromMs: number; toMs: number; limit: number }): LogRecord[] {
    const needle = q.contains?.toLowerCase();
    const out: LogRecord[] = [];
    for (let i = this.logs.length - 1; i >= 0 && out.length < q.limit; i--) {
      const l = this.logs[i];
      if (l.ts < q.fromMs) break;
      if (l.ts > q.toMs) continue;
      if (q.service && l.service !== q.service) continue;
      if (q.level && l.level !== q.level) continue;
      if (needle && !l.message.toLowerCase().includes(needle)) continue;
      out.push(l);
    }
    return out.reverse();
  }

  /** Traces that contain at least one error span, newest first. */
  errorTraces(fromMs: number, limit: number): Span[][] {
    const out: Span[][] = [];
    for (let i = this.traceOrder.length - 1; i >= 0 && out.length < limit; i--) {
      const spans = this.spans.get(this.traceOrder[i]);
      if (!spans?.length) continue;
      if (spans[0].start < fromMs) break;
      if (spans.some((s) => s.status === 'error')) out.push(spans);
    }
    return out;
  }

  /** Recent traces (any status), newest first, for latency analysis. */
  recentTraces(fromMs: number, limit: number): Span[][] {
    const out: Span[][] = [];
    for (let i = this.traceOrder.length - 1; i >= 0 && out.length < limit; i--) {
      const spans = this.spans.get(this.traceOrder[i]);
      if (!spans?.length) continue;
      if (spans[0].start < fromMs) break;
      out.push(spans);
    }
    return out;
  }

  trace(traceId: string): Span[] | undefined {
    return this.spans.get(traceId);
  }

  queryEvents(fromMs: number, toMs: number, service?: string): ChangeEvent[] {
    return this.events.filter((e) => e.ts >= fromMs && e.ts <= toMs && (!service || e.service === service));
  }

  clear() {
    this.metrics.clear();
    this.logs = [];
    this.spans.clear();
    this.traceOrder = [];
    this.events = [];
  }
}
