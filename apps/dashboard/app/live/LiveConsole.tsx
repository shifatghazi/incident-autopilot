'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { StatusBadge } from '@/components/Badges';
import { actionLabel } from '@/lib/format';
import type { IncidentRecord } from '@/lib/types';

interface Health {
  service: string;
  rps: number;
  errorRate: number;
  p95: number;
  baseline: { errorRate: number; p95: number };
  signals: string[];
}

interface Status {
  agent: { kind: string; model: string };
  platform: string;
  activeIncident: string | null;
  health: Health[];
}

export function LiveConsole({ agentUrl }: { agentUrl: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [scenarios, setScenarios] = useState<{ id: string; title: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [s, inc] = await Promise.all([fetch(`${agentUrl}/api/status`).then((r) => r.json()), fetch(`${agentUrl}/api/incidents`).then((r) => r.json())]);
      setStatus(s);
      setIncidents(inc);
      setError(null);
    } catch {
      setError(`Cannot reach the agent at ${agentUrl}. Is "npm run stack -- --agent" running?`);
    }
  }, [agentUrl]);

  useEffect(() => {
    fetch(`${agentUrl}/api/scenarios`).then((r) => r.json()).then(setScenarios).catch(() => undefined);
    void refresh();
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [agentUrl, refresh]);

  const post = async (path: string) => {
    setBusy(true);
    try {
      const r = await fetch(`${agentUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ by: 'dashboard user' }) });
      if (!r.ok) setError((await r.json()).error ?? `HTTP ${r.status}`);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const active = incidents.find((i) => i.id === status?.activeIncident) ?? incidents.find((i) => !i.closedAt);

  return (
    <>
      {error && <div className="callout" style={{ marginTop: 20 }}>{error}</div>}
      {status && (
        <p className="small muted" style={{ marginTop: 16 }}>
          Agent: <span className="mono">{status.agent.model}</span> · platform: {status.platform}
        </p>
      )}

      <h2>Service health</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Service</th><th>Req/s</th><th>Error rate</th><th>p95</th><th>State</th></tr>
          </thead>
          <tbody>
            {(status?.health ?? []).map((h) => (
              <tr key={h.service}>
                <td className="mono">{h.service}</td>
                <td className="mono">{h.rps}</td>
                <td className="mono">{(h.errorRate * 100).toFixed(1)}% <span className="faint">/ {(h.baseline.errorRate * 100).toFixed(1)}%</span></td>
                <td className="mono">{h.p95}ms <span className="faint">/ {h.baseline.p95}ms</span></td>
                <td>{h.signals.length ? <span className="badge b-bad">{h.signals[0]}</span> : <span className="badge b-ok">healthy</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Active incident</h2>
      {active ? (
        <div className="panel">
          <div className="spread">
            <strong>{active.alert.signals[0]}</strong>
            <StatusBadge status={active.status} />
          </div>
          <ol className="timeline" style={{ marginTop: 10 }}>
            {active.steps.slice(-8).map((s, k) => (
              <li key={k} className={`k-${s.type}`}>
                <span className="t">{new Date(s.t).toISOString().slice(14, 19)}</span>
                <span className="dot" />
                <div>
                  {s.tool && <span className="tool-name">{s.tool} </span>}
                  <span className="small">{s.summary}</span>
                </div>
              </li>
            ))}
          </ol>
          {active.diagnosis && (
            <p className="small">
              <strong>Diagnosis:</strong> {active.diagnosis.summary} <span className="faint">({active.diagnosis.rootCauseService}, {active.diagnosis.category})</span>
            </p>
          )}
          {active.status === 'awaiting_approval' && (
            <div className="row" style={{ marginTop: 10 }}>
              <span className="small">Proposed fix: <span className="mono">{actionLabel(active.proposed)}</span> — {active.proposed?.rationale}</span>
              <button className="btn btn-ok" disabled={busy} onClick={() => post(`/api/incidents/${active.id}/approve`)}>Approve</button>
              <button className="btn btn-bad" disabled={busy} onClick={() => post(`/api/incidents/${active.id}/reject`)}>Reject</button>
            </div>
          )}
        </div>
      ) : (
        <div className="panel muted small">No open incident. Break something below.</div>
      )}

      <h2>Break something</h2>
      <div className="row">
        {scenarios.map((s) => (
          <button key={s.id} className="btn" disabled={busy || !!active} onClick={() => post(`/api/chaos/${s.id}`)} title={s.id}>
            {s.title}
          </button>
        ))}
        <button className="btn" disabled={busy} onClick={() => post('/api/chaos/reset')}>Reset everything</button>
      </div>

      <h2>Recent</h2>
      <div className="table-wrap">
        <table>
          <tbody>
            {incidents.filter((i) => i.closedAt).slice(0, 10).map((i) => (
              <tr key={i.id}>
                <td className="mono small">{i.id}</td>
                <td className="small">{i.diagnosis?.summary}</td>
                <td className="mono small">{actionLabel(i.executed)}</td>
                <td><StatusBadge status={i.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small faint">Closed live incidents are saved to <code>apps/dashboard/data/live</code>; rebuild the dashboard to see their full pages under <Link href="/incidents">Incidents</Link>.</p>
    </>
  );
}
