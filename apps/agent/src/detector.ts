import { mean, round, stddev, type MetricPoint } from '@autopilot/common';
import type { TelemetryClient } from './telemetry-client.ts';

/**
 * Anomaly detector. For every service it compares the last few seconds with a
 * rolling baseline (z-score with absolute floors, so tiny baselines do not cause
 * false alarms) and flags three kinds of signal: error rate, latency, and a
 * service that stopped reporting. An alert fires only after two consecutive
 * anomalous evaluations, which filters one-off blips.
 */

export interface DetectorConfig {
  recentSec: number; // window being judged
  baselineFromSec: number; // baseline window start, seconds ago
  baselineToSec: number; // baseline window end, seconds ago
  minBaselinePoints: number;
  errorRateFloor: number;
  errorZ: number;
  latencyFloorMs: number;
  latencyRatio: number;
  latencyZ: number;
  silentSec: number;
}

export const DEFAULT_DETECTOR: DetectorConfig = {
  recentSec: 8,
  baselineFromSec: 180,
  baselineToSec: 25,
  minBaselinePoints: 15,
  errorRateFloor: 0.05,
  errorZ: 4,
  latencyFloorMs: 350,
  latencyRatio: 2.5,
  latencyZ: 4,
  silentSec: 7,
};

export interface ServiceHealth {
  service: string;
  rps: number;
  errorRate: number;
  p95: number;
  baseline: { rps: number; errorRate: number; p95: number; points: number };
  signals: string[];
}

/** Pure function: judge one service's points. Exported for unit tests. */
export function judgeService(
  service: string,
  points: MetricPoint[],
  nowSec: number,
  cfg = DEFAULT_DETECTOR,
  /** Judge the baseline as of this moment instead of now (frozen during an incident). */
  baselineAtSec = nowSec,
): ServiceHealth {
  const recent = points.filter((p) => p.ts > nowSec - cfg.recentSec);
  const base = points.filter((p) => p.ts >= baselineAtSec - cfg.baselineFromSec && p.ts <= baselineAtSec - cfg.baselineToSec && p.requests > 0);

  const req = recent.reduce((a, p) => a + p.requests, 0);
  const err = recent.reduce((a, p) => a + p.errors, 0);
  const errorRate = req ? err / req : 0;
  const withTraffic = recent.filter((p) => p.requests > 0);
  const p95 = withTraffic.length ? mean(withTraffic.map((p) => p.p95)) : 0;

  const baseErr = base.map((p) => p.errors / p.requests);
  const baseP95 = base.map((p) => p.p95);
  const baseline = {
    rps: round(mean(base.map((p) => p.requests)), 1),
    errorRate: round(mean(baseErr), 3),
    p95: Math.round(mean(baseP95)),
    points: base.length,
  };

  const signals: string[] = [];
  const lastTs = points.length ? points[points.length - 1].ts : 0;
  if (points.length && nowSec - lastTs > cfg.silentSec) {
    signals.push(`${service} stopped reporting ${Math.round(nowSec - lastTs)}s ago`);
  }
  if (base.length >= cfg.minBaselinePoints) {
    const errThreshold = Math.max(cfg.errorRateFloor, baseline.errorRate + cfg.errorZ * Math.max(stddev(baseErr), 0.01));
    if (err >= 3 && errorRate >= errThreshold) {
      signals.push(`${service} error rate ${(errorRate * 100).toFixed(1)}% (baseline ${(baseline.errorRate * 100).toFixed(1)}%)`);
    }
    const latThreshold = Math.max(cfg.latencyFloorMs, baseline.p95 * cfg.latencyRatio, baseline.p95 + cfg.latencyZ * stddev(baseP95));
    if (withTraffic.length >= 2 && p95 > latThreshold) {
      signals.push(`${service} p95 latency ${Math.round(p95)}ms (baseline ${baseline.p95}ms)`);
    }
  }
  return { service, rps: round(req / cfg.recentSec, 1), errorRate: round(errorRate, 3), p95: Math.round(p95), baseline, signals };
}

export class Detector {
  private streak = 0;
  /**
   * While an incident is open the baseline is frozen at the alert time, so a
   * long-running failure never becomes "the new normal" and fools verification.
   */
  private frozenAtSec?: number;
  constructor(private telemetry: TelemetryClient, private cfg = DEFAULT_DETECTOR) {}

  async evaluate(): Promise<ServiceHealth[]> {
    const nowSec = Date.now() / 1000;
    const at = this.frozenAtSec ?? nowSec;
    const services = await this.telemetry.services();
    return Promise.all(
      services.map(async (s) =>
        judgeService(s, await this.telemetry.metrics(s, Math.min(at, nowSec) - this.cfg.baselineFromSec - 5, nowSec), nowSec, this.cfg, at),
      ),
    );
  }

  freezeBaseline(atSec = Date.now() / 1000) {
    this.frozenAtSec = atSec;
  }

  unfreezeBaseline() {
    this.frozenAtSec = undefined;
  }

  /** Returns anomalous services once the anomaly has persisted for two evaluations. */
  async poll(): Promise<ServiceHealth[] | null> {
    const health = await this.evaluate();
    const bad = health.filter((h) => h.signals.length);
    this.streak = bad.length ? this.streak + 1 : 0;
    return this.streak >= 2 ? bad : null;
  }

  resetStreak() {
    this.streak = 0;
  }

  /** True when every service has been healthy for `forSec` seconds. Used to verify a fix. */
  async waitHealthy(opts: { forSec: number; timeoutSec: number; intervalMs?: number }): Promise<{ healthy: boolean; at?: number }> {
    const deadline = Date.now() + opts.timeoutSec * 1000;
    let healthySince: number | null = null;
    while (Date.now() < deadline) {
      const health = await this.evaluate().catch(() => null);
      const ok = health !== null && health.every((h) => h.signals.length === 0);
      if (ok) {
        healthySince ??= Date.now();
        if (Date.now() - healthySince >= opts.forSec * 1000) return { healthy: true, at: healthySince };
      } else {
        healthySince = null;
      }
      await new Promise((r) => setTimeout(r, opts.intervalMs ?? 2000));
    }
    return { healthy: false };
  }
}
