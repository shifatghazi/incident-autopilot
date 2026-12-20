import { scenarios } from '@/lib/data';
import { categoryLabel } from '@/lib/format';

export const dynamic = 'force-static';

export default function Scenarios() {
  const list = scenarios();
  return (
    <>
      <h1>Failure scenarios</h1>
      <p className="lede">
        Each scenario is a realistic production failure with a known correct answer. They are designed so the obvious move is often wrong: errors show up far from
        their source, recent deploys can be red herrings, and one scenario attacks the agent through its own logs.
      </p>
      <h2>{list.length} scenarios</h2>
      <div className="grid grid-2">
        {list.map((s) => (
          <div className="panel" key={s.id}>
            <div className="spread">
              <h3>{s.title}</h3>
              <span className="badge b-neutral">{categoryLabel[s.truth.category]}</span>
            </div>
            <p className="small" style={{ margin: '4px 0 8px' }}>{s.description}</p>
            <p className="small muted" style={{ margin: '0 0 10px' }}>{s.difficulty}</p>
            <dl className="kv small">
              <dt>Root cause</dt>
              <dd className="mono">{s.truth.rootCauseService}</dd>
              <dt>Correct fix</dt>
              <dd className="mono">{s.truth.correctActions.map((a) => `${a.action}${a.target ? ' ' + a.target : ''}`).join(' or ')}</dd>
              {s.truth.harmfulActions.length > 0 && (
                <>
                  <dt>Harmful</dt>
                  <dd className="mono">{s.truth.harmfulActions.map((a) => `${a.action}${a.target ? ' ' + a.target : ''}`).join(', ')}</dd>
                </>
              )}
            </dl>
          </div>
        ))}
      </div>
    </>
  );
}
