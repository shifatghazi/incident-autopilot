import Link from 'next/link';
import { StatusBadge } from '@/components/Badges';
import { allIncidents } from '@/lib/data';
import { actionLabel, date, secs } from '@/lib/format';

export const dynamic = 'force-static';

export default function Incidents() {
  const incidents = allIncidents();
  return (
    <>
      <h1>Incidents</h1>
      <p className="lede">Every incident the agent handled, from benchmark runs and live sessions. Open one to see the full investigation.</p>
      <h2>{incidents.length} incidents</h2>
      {incidents.length === 0 ? (
        <div className="panel empty">No incidents recorded yet.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Opened</th>
                <th>Alert</th>
                <th>Root cause</th>
                <th>Action</th>
                <th>Status</th>
                <th>Diagnosis time</th>
                <th>Agent</th>
              </tr>
            </thead>
            <tbody>
              {incidents.map((i) => (
                <tr key={i.id}>
                  <td className="mono small">
                    <Link href={`/incidents/${i.id}`}>{date(i.alert.openedAt)}</Link>
                    <div className="faint">{i.source.kind === 'live' ? 'live' : i.scenarioId}</div>
                  </td>
                  <td className="small">
                    <Link href={`/incidents/${i.id}`}>{i.alert.signals[0]}</Link>
                    {i.alert.signals.length > 1 && <span className="faint"> +{i.alert.signals.length - 1} more</span>}
                  </td>
                  <td className="mono small">{i.diagnosis?.rootCauseService ?? '—'}</td>
                  <td className="mono small">{actionLabel(i.executed ?? i.proposed)}</td>
                  <td>
                    <StatusBadge status={i.status} />
                  </td>
                  <td className="mono small">{i.diagnosedAt ? secs((i.diagnosedAt - i.alert.openedAt) / 1000) : '—'}</td>
                  <td className="small muted">{i.agent.model}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
