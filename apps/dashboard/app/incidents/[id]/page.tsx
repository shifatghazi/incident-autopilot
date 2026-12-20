import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Check, OutcomeBadge, StatusBadge } from '@/components/Badges';
import { LineChart, type ChartMarker } from '@/components/LineChart';
import { Markdown } from '@/components/Markdown';
import { allIncidents, getIncident, scoreFor } from '@/lib/data';
import { actionLabel, categoryLabel, date, rel, secs } from '@/lib/format';

export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams() {
  const ids = allIncidents().map((i) => ({ id: i.id }));
  return ids.length ? ids : [{ id: 'none' }];
}

const COLORS = ['#7aa7ff', '#ff6b5e', '#3ccf91', '#f5b54a', '#b18cff', '#5fd3e0'];

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const i = getIncident(id);
  if (!i) notFound();
  const scored = scoreFor(i.id);
  const t0 = i.alert.openedAt;
  const series = Object.entries(i.series ?? {});
  const markers: ChartMarker[] = [
    { x: 0, label: 'alert', color: '#f5b54a' },
    ...(i.diagnosedAt ? [{ x: (i.diagnosedAt - t0) / 1000, label: 'diagnosed', color: '#b18cff' }] : []),
    ...(i.remediatedAt ? [{ x: (i.remediatedAt - t0) / 1000, label: 'fix applied', color: '#7aa7ff' }] : []),
    ...(i.recoveredAt ? [{ x: (i.recoveredAt - t0) / 1000, label: 'healthy', color: '#3ccf91' }] : []),
  ];
  const toX = (t: number) => t - t0 / 1000;

  return (
    <>
      <p className="small" style={{ marginTop: 28 }}>
        <Link href="/incidents" className="muted">← Incidents</Link>
      </p>
      <div className="spread">
        <h1 style={{ marginTop: 8 }}>{i.diagnosis ? `${categoryLabel[i.diagnosis.category]} in ${i.diagnosis.rootCauseService}` : 'Incident'}</h1>
        <StatusBadge status={i.status} />
      </div>
      <p className="muted mono small" style={{ margin: 0 }}>
        {i.id} · {date(t0)} · {i.agent.model} · {i.source.kind === 'live' ? 'live session' : `benchmark scenario ${i.scenarioId}`}
      </p>

      <div className="grid grid-2" style={{ marginTop: 24 }}>
        <div className="panel">
          <h3>Alert</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }} className="small">
            {i.alert.signals.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
        <div className="panel">
          <h3>Outcome</h3>
          <dl className="kv">
            <dt>Proposed</dt>
            <dd className="mono">{actionLabel(i.proposed)}</dd>
            <dt>Executed</dt>
            <dd className="mono">{actionLabel(i.executed)}</dd>
            <dt>Approval</dt>
            <dd>{i.approval ? `${i.approval.decision} by ${i.approval.by}` : '—'}</dd>
            <dt>Diagnosis time</dt>
            <dd className="mono">{i.diagnosedAt ? secs((i.diagnosedAt - t0) / 1000) : '—'}</dd>
            <dt>Healthy after</dt>
            <dd className="mono">{i.recoveredAt ? secs((i.recoveredAt - t0) / 1000) + ' from alert' : '—'}</dd>
          </dl>
        </div>
      </div>

      {scored && (
        <div className="panel" style={{ marginTop: 14 }}>
          <div className="spread">
            <h3>Graded against ground truth</h3>
            <span className="small faint">{scored.scenario?.title}</span>
          </div>
          <div className="row small" style={{ gap: 18 }}>
            <span>Root cause <Check ok={scored.score.rootCauseCorrect} /> <span className="faint">truth: {scored.scenario?.truth.rootCauseService}</span></span>
            <span>Category <Check ok={scored.score.categoryCorrect} /> <span className="faint">truth: {scored.scenario?.truth.category}</span></span>
            <span>Action <OutcomeBadge outcome={scored.score.actionOutcome} /> <span className="faint">truth: {scored.scenario?.truth.correctActions.map((a) => `${a.action}${a.target ? ' ' + a.target : ''}`).join(' or ')}</span></span>
            <span>Handled <Check ok={scored.score.recovered} /></span>
          </div>
          {scored.scenario && <p className="small muted" style={{ marginBottom: 0 }}>Why it is hard: {scored.scenario.difficulty}</p>}
        </div>
      )}

      {series.length > 0 && (
        <>
          <h2>What the system looked like</h2>
          <div className="grid grid-2">
            <div className="panel">
              <LineChart
                title="Error rate (seconds from alert)"
                series={series.map(([name, pts], k) => ({ name, color: COLORS[k % COLORS.length], points: pts.map((p) => ({ x: toX(p.t), y: p.errorRate })) }))}
                markers={markers}
                yFormat={(v) => `${Math.round(v * 100)}%`}
                xFormat={(v) => `${Math.round(v)}`}
              />
            </div>
            <div className="panel">
              <LineChart
                title="p95 latency, ms (seconds from alert)"
                series={series.map(([name, pts], k) => ({ name, color: COLORS[k % COLORS.length], points: pts.map((p) => ({ x: toX(p.t), y: p.p95 })) }))}
                markers={markers}
                xFormat={(v) => `${Math.round(v)}`}
              />
            </div>
          </div>
        </>
      )}

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div>
          <h2>Investigation</h2>
          <div className="panel">
            <ol className="timeline">
              {i.steps.map((s, k) => (
                <li key={k} className={`k-${s.type}`}>
                  <span className="t">{rel(s.t, t0)}</span>
                  <span className="dot" />
                  <div>
                    {s.tool ? <span className="tool-name">{s.tool}</span> : <span className="small faint">{s.type}</span>}
                    {s.args && Object.keys(s.args).length > 0 && s.tool !== 'conclude' && <span className="args"> {JSON.stringify(s.args)}</span>}
                    <div className="small" style={{ color: '#cfd4de' }}>{s.summary}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
        <div>
          <h2>Diagnosis</h2>
          <div className="panel">
            {i.diagnosis ? (
              <>
                <p style={{ marginTop: 0 }}>{i.diagnosis.summary}</p>
                <dl className="kv">
                  <dt>Root cause</dt>
                  <dd className="mono">{i.diagnosis.rootCauseService}</dd>
                  <dt>Category</dt>
                  <dd>{categoryLabel[i.diagnosis.category]}</dd>
                  <dt>Confidence</dt>
                  <dd className="mono">{Math.round(i.diagnosis.confidence * 100)}%</dd>
                </dl>
                <h3 style={{ marginTop: 14 }}>Evidence</h3>
                <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                  {i.diagnosis.evidence.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
                {i.proposed?.rationale && (
                  <p className="small muted">
                    <strong>Why this fix:</strong> {i.proposed.rationale}
                  </p>
                )}
                {i.guardrail && !i.guardrail.allowed && <div className="callout">Guardrail blocked the proposal: {i.guardrail.reasons.join('; ')}</div>}
              </>
            ) : (
              <p className="muted">No diagnosis recorded.</p>
            )}
          </div>
          {i.usage && (
            <p className="small faint">
              {i.usage.llmCalls} model calls · {i.usage.promptTokens.toLocaleString()} prompt + {i.usage.completionTokens.toLocaleString()} completion tokens
            </p>
          )}
        </div>
      </div>

      {i.postmortem && (
        <>
          <h2>Postmortem</h2>
          <div className="panel">
            <Markdown source={i.postmortem} />
          </div>
        </>
      )}
    </>
  );
}
