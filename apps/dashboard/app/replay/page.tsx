import { latestRuns } from '@/lib/data';
import { ReplayPlayer, type ReplayItem } from './ReplayPlayer';

export const dynamic = 'force-static';

const EXAMPLE: [string, string][] = [
  ['get_overview', 'payments, checkout and gateway are failing; nothing has been deployed recently.'],
  ['get_error_traces', 'Almost every failure originates in payments with "upstream bank timeout". The bank span itself never returns an error; it is just slow.'],
  ['get_topology', 'bank is marked EXTERNAL: a third-party card processor we cannot restart or roll back.'],
  ['get_recent_changes', 'No deploys or config changes to payments or anything it depends on.'],
  ['conclude', 'Root cause: bank (dependency outage). Restarting or rolling back payments would not help. Proposed action: escalate to the vendor and page a human.'],
];

export default function Replay() {
  const items: ReplayItem[] = [];
  for (const run of latestRuns()) {
    for (const score of run.scores) {
      const incident = run.incidents.find((i) => i.id === score.incidentId);
      const scenario = run.scenarios.find((s) => s.id === score.scenarioId);
      if (!incident || !scenario) continue;
      items.push({
        key: `${run.id}:${incident.id}`,
        runId: run.id,
        agent: run.agent,
        scenario: { id: scenario.id, title: scenario.title, description: scenario.description, difficulty: scenario.difficulty, truth: scenario.truth },
        score,
        incident: {
          id: incident.id,
          status: incident.status,
          alert: incident.alert,
          steps: incident.steps,
          diagnosis: incident.diagnosis,
          proposed: incident.proposed,
          executed: incident.executed,
          guardrail: incident.guardrail,
          diagnosedAt: incident.diagnosedAt,
          remediatedAt: incident.remediatedAt,
          recoveredAt: incident.recoveredAt,
        },
      });
    }
  }

  return (
    <>
      <h1>Replay an incident</h1>
      <p className="lede">
        Pick a failure, press <strong>Break it</strong>, and watch a recorded run play back step by step: the alert, every tool the agent used, its diagnosis and its proposed fix.
        Then approve the fix and see how it was graded.
      </p>
      <p className="small faint" style={{ marginTop: 8 }}>
        Everything below is a playback of a real recorded benchmark run, including the mistakes. Nothing is simulated on the fly.
      </p>
      {items.length ? <ReplayPlayer items={items} /> : <div className="panel empty" style={{ marginTop: 24 }}>No recorded runs yet.</div>}

      <h2>How the AI agent reasons</h2>
      <div className="callout">
        Illustrative example, not a recorded result. It shows the kind of investigation the AI agent is designed to run on the bank-outage scenario, using its real tools.
        Recorded AI runs will appear in the replay above once the AI evaluation is complete.
      </div>
      <div className="panel" style={{ marginTop: 12 }}>
        <ol className="timeline">
          {EXAMPLE.map(([tool, text], k) => (
            <li key={k} className={tool === 'conclude' ? 'k-reasoning' : 'k-tool_call'}>
              <span className="t">step {k + 1}</span>
              <span className="dot" />
              <div>
                <span className="tool-name">{tool}</span>
                <div className="small" style={{ color: '#cfd4de' }}>{text}</div>
              </div>
            </li>
          ))}
        </ol>
        <p className="small muted" style={{ marginBottom: 0 }}>
          The rule-based runbook stops after the first step&apos;s evidence and restarts payments, which does nothing. Telling a slow external dependency apart from a broken
          service of our own is exactly what the AI agent has to get right.
        </p>
      </div>
    </>
  );
}
