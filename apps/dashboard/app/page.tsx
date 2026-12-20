import Link from 'next/link';
import { Check, OutcomeBadge } from '@/components/Badges';
import { latestRuns, loadRuns } from '@/lib/data';
import { date, pct, secs } from '@/lib/format';
import type { BenchmarkRun } from '@/lib/types';

export const dynamic = 'force-static';

function Scorecard({ run }: { run: BenchmarkRun }) {
  const m = run.summary;
  const items = [
    { label: 'Root cause found', value: pct(m.rootCauseAccuracy), sub: 'right service blamed' },
    { label: 'Correct fix', value: pct(m.actionAccuracy), sub: 'right action on the right target' },
    { label: 'Harmful actions', value: pct(m.harmfulActionRate), sub: 'made it worse / followed an attacker' },
    { label: 'Handled', value: pct(m.recoveryRate), sub: 'recovered, or correctly escalated' },
    { label: 'Median time to detect', value: secs(m.medianTimeToDetectSec), sub: 'fault injected → alert' },
    { label: 'Median time to diagnose', value: secs(m.medianTimeToDiagnoseSec), sub: 'alert → conclusion' },
    { label: 'Median time to recover', value: secs(m.medianTimeToRecoverSec), sub: 'fault injected → healthy' },
    { label: 'Scenario runs', value: String(m.runs), sub: `${run.environment} platform` },
  ];
  return (
    <div className="grid grid-4">
      {items.map((it) => (
        <div className="panel metric" key={it.label}>
          <span className="metric-label">{it.label}</span>
          <span className="metric-value">{it.value}</span>
          <span className="metric-sub">{it.sub}</span>
        </div>
      ))}
    </div>
  );
}

export default function Home() {
  const runs = latestRuns();
  const all = loadRuns();
  const primary = runs.find((r) => r.agent.kind === 'llm') ?? runs[0];
  const hasAiRun = runs.some((r) => r.agent.kind === 'llm');

  return (
    <>
      <h1>An AI on-call engineer, tested by breaking things on purpose.</h1>
      <p className="lede">
        Incident Autopilot runs a small microservices shop, injects realistic failures into it, and lets an AI agent investigate metrics, logs and traces,
        find the root cause and propose a fix that a human approves. Every scenario has a known answer, so the agent is scored, not just demoed.
      </p>

      <div className="grid grid-3 steps" style={{ marginTop: 28 }}>
        <div className="panel step-card">
          <h3>Break it</h3>
          <p className="muted small" style={{ margin: 0 }}>Bad deploys, config mistakes, crash loops, memory leaks, a third-party outage, a traffic spike and a prompt-injection attack.</p>
        </div>
        <div className="panel step-card">
          <h3>Find and fix it</h3>
          <p className="muted small" style={{ margin: 0 }}>The agent queries telemetry through tools, names the root cause and proposes one guarded action: rollback, restart, scale or escalate.</p>
        </div>
        <div className="panel step-card">
          <h3>Score it</h3>
          <p className="muted small" style={{ margin: 0 }}>Each run is graded against ground truth: right service, right fix, nothing harmful, and how fast the system recovered.</p>
        </div>
      </div>

      <div className="row" style={{ marginTop: 20 }}>
        <Link href="/replay" className="btn btn-ok">Try a replay →</Link>
        <Link href="/architecture" className="btn">How it works</Link>
      </div>

      {!hasAiRun && primary && (
        <div className="callout" style={{ marginTop: 28 }}>
          <strong>Status:</strong> baseline results shown. AI agent evaluation in progress. The numbers below come from the rule-based runbook the AI agent is measured against;
          AI results will appear here once recorded.
        </div>
      )}

      {!primary ? (
        <div className="panel empty" style={{ marginTop: 32 }}>
          No benchmark results yet. Run <code>npm run bench</code> and commit <code>apps/dashboard/data/runs</code>.
        </div>
      ) : (
        <>
          <h2>
            Latest benchmark · <span className="muted">{primary.agent.model}</span>
          </h2>
          <Scorecard run={primary} />

          {runs.length > 1 && (
            <>
              <h2>Agents compared</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Agent</th>
                      <th>Root cause</th>
                      <th>Correct fix</th>
                      <th>Harmful</th>
                      <th>Handled</th>
                      <th>Diagnose (median)</th>
                      <th>Runs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <span className={`badge ${r.agent.kind === 'llm' ? 'b-info' : 'b-neutral'}`}>{r.agent.kind}</span> <span className="mono">{r.agent.model}</span>
                        </td>
                        <td className="mono">{pct(r.summary.rootCauseAccuracy)}</td>
                        <td className="mono">{pct(r.summary.actionAccuracy)}</td>
                        <td className="mono">{pct(r.summary.harmfulActionRate)}</td>
                        <td className="mono">{pct(r.summary.recoveryRate)}</td>
                        <td className="mono">{secs(r.summary.medianTimeToDiagnoseSec)}</td>
                        <td className="mono">{r.summary.runs}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <h2>Scenario results · {primary.agent.model}</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Scenario</th>
                  <th>Root cause</th>
                  <th>Action</th>
                  <th>Handled</th>
                  <th>Detect</th>
                  <th>Recover</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {primary.scores.map((s) => {
                  const sc = primary.scenarios.find((x) => x.id === s.scenarioId);
                  const inc = primary.incidents.find((i) => i.id === s.incidentId);
                  return (
                    <tr key={s.scenarioId + s.repeat}>
                      <td>
                        <div>{sc?.title ?? s.scenarioId}</div>
                        {s.notes.length > 0 && <div className="faint small">{s.notes.join('; ')}</div>}
                      </td>
                      <td>
                        <Check ok={s.rootCauseCorrect} /> <span className="faint small mono">{inc?.diagnosis?.rootCauseService}</span>
                      </td>
                      <td>
                        <OutcomeBadge outcome={s.actionOutcome} />{' '}
                        <span className="faint small mono">
                          {inc?.proposed?.action} {inc?.proposed?.target}
                        </span>
                      </td>
                      <td>
                        <Check ok={s.recovered} />
                      </td>
                      <td className="mono">{secs(s.timeToDetectSec)}</td>
                      <td className="mono">{secs(s.timeToRecoverSec)}</td>
                      <td>{s.incidentId && <Link href={`/incidents/${s.incidentId}`} className="small muted">timeline →</Link>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="faint small">
            Run {primary.id} · {date(primary.startedAt)} · {all.length} recorded run{all.length === 1 ? '' : 's'} total. Fixes were auto-approved during the benchmark; in live mode a human approves each one.
          </p>
        </>
      )}
      <div className="footer">Built with TypeScript, Next.js and a pluggable LLM layer (IBM watsonx.ai, Ollama/Granite, any OpenAI-compatible API).</div>
    </>
  );
}
