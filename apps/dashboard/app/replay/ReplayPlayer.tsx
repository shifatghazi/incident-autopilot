'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { actionLabel, categoryLabel } from '@/lib/format';
import type { IncidentRecord, ScenarioInfo, ScenarioScore } from '@/lib/types';

export interface ReplayItem {
  key: string;
  runId: string;
  agent: { kind: 'llm' | 'baseline'; model?: string };
  scenario: Pick<ScenarioInfo, 'id' | 'title' | 'description' | 'difficulty' | 'truth'>;
  score: ScenarioScore;
  incident: Pick<
    IncidentRecord,
    'id' | 'status' | 'alert' | 'steps' | 'diagnosis' | 'proposed' | 'executed' | 'guardrail' | 'diagnosedAt' | 'remediatedAt' | 'recoveredAt'
  >;
}

type Phase = 'idle' | 'playing' | 'awaiting' | 'done';

interface Line {
  t: string;
  kind: 'alert' | 'tool_call' | 'reasoning' | 'guardrail' | 'system' | 'diagnosis';
  title?: string;
  text: string;
}

/** Shown up front; the rest sit behind "More scenarios". Picked to cover a success, two classic traps and a security test. */
const FEATURED = ['01-bad-deploy-payments', '04-dependency-outage-bank', '08-traffic-spike', '09-prompt-injection-cart'];

/** Real step gaps can be 0ms (rule-based agent) or 30s (slow local model). Pace them for watching. */
const STEP_MS = 900;

function buildLines(item: ReplayItem): Line[] {
  const i = item.incident;
  const t0 = i.alert.openedAt;
  const rel = (ms: number) => `+${Math.max(0, (ms - t0) / 1000).toFixed(1)}s`;
  const lines: Line[] = [{ t: '+0.0s', kind: 'alert', title: 'Alert', text: i.alert.signals.join(' · ') }];
  // Only the investigation; execution and verification are revealed after the user approves.
  for (const s of i.steps) {
    if (s.type === 'system') continue;
    if (s.tool === 'conclude') continue;
    lines.push({ t: rel(s.t), kind: s.type, title: s.tool ?? (s.type === 'reasoning' ? 'reasoning' : s.type), text: s.summary });
  }
  if (i.diagnosis) {
    lines.push({
      t: i.diagnosedAt ? rel(i.diagnosedAt) : '',
      kind: 'diagnosis',
      title: 'Diagnosis',
      text: `${i.diagnosis.summary} Root cause: ${i.diagnosis.rootCauseService} (${categoryLabel[i.diagnosis.category]}).`,
    });
  }
  return lines;
}

function afterApproval(item: ReplayItem): Line[] {
  const i = item.incident;
  const t0 = i.alert.openedAt;
  const rel = (ms: number) => `+${Math.max(0, (ms - t0) / 1000).toFixed(1)}s`;
  return i.steps.filter((s) => s.type === 'system').map((s) => ({ t: rel(s.t), kind: 'system' as const, title: 'system', text: s.summary }));
}

function rank(i: ReplayItem) {
  const f = FEATURED.indexOf(i.scenario.id);
  return f >= 0 ? f : FEATURED.length + 1;
}

export function ReplayPlayer({ items }: { items: ReplayItem[] }) {
  const agents = useMemo(() => {
    const m = new Map<string, { label: string; kind: string }>();
    for (const it of items) m.set(it.runId, { label: it.agent.model ?? it.agent.kind, kind: it.agent.kind });
    return [...m.entries()];
  }, [items]);
  const [runId, setRunId] = useState(agents.find(([, a]) => a.kind === 'llm')?.[0] ?? agents[0][0]);
  const choices = items
    .filter((i) => i.runId === runId)
    .sort((a, b) => rank(a) - rank(b));
  const featured = choices.filter((c) => FEATURED.includes(c.scenario.id));
  const others = choices.filter((c) => !FEATURED.includes(c.scenario.id));
  const [key, setKey] = useState<string | undefined>(choices[0]?.key);
  const [showMore, setShowMore] = useState(false);
  const item = items.find((i) => i.key === key) ?? choices[0];

  const [phase, setPhase] = useState<Phase>('idle');
  const [shown, setShown] = useState<Line[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const reset = () => {
    stop();
    setPhase('idle');
    setShown([]);
  };
  useEffect(() => stop, []);

  const needsApproval = !!item?.incident.executed && item.incident.executed.action !== 'escalate';

  const play = () => {
    if (!item) return;
    stop();
    const lines = buildLines(item);
    setPhase('playing');
    if (reduceMotion) {
      setShown(lines);
      setPhase(needsApproval ? 'awaiting' : 'done');
      if (!needsApproval) setShown([...lines, ...afterApproval(item)]);
      return;
    }
    setShown([]);
    let n = 0;
    const tick = () => {
      n++;
      setShown(lines.slice(0, n));
      if (n < lines.length) timer.current = setTimeout(tick, STEP_MS);
      else if (needsApproval) setPhase('awaiting');
      else {
        setShown([...lines, ...afterApproval(item)]);
        setPhase('done');
      }
    };
    timer.current = setTimeout(tick, 400);
  };

  const approve = () => {
    if (!item) return;
    setShown((s) => [...s, ...afterApproval(item)]);
    setPhase('done');
  };

  const status =
    phase === 'idle'
      ? { label: 'healthy', cls: 'b-ok' }
      : phase === 'playing'
        ? { label: 'investigating', cls: 'b-bad' }
        : phase === 'awaiting'
          ? { label: 'waiting for your approval', cls: 'b-warn' }
          : item.incident.status === 'resolved'
            ? { label: 'recovered', cls: 'b-ok' }
            : item.incident.status === 'escalated'
              ? { label: 'escalated to a human', cls: 'b-warn' }
              : { label: 'still broken', cls: 'b-bad' };

  const s = item.score;
  const truthFix = item.scenario.truth.correctActions.map((a) => `${a.action}${a.target ? ' ' + a.target : ''}`).join(' or ');

  return (
    <div style={{ marginTop: 24 }}>
      {agents.length > 1 && (
        <div className="row" style={{ marginBottom: 14 }}>
          <span className="small muted">Agent:</span>
          {agents.map(([id, a]) => (
            <button
              key={id}
              className="btn"
              aria-pressed={id === runId}
              style={id === runId ? { borderColor: 'var(--info)', color: 'var(--info)' } : undefined}
              onClick={() => {
                setRunId(id);
                setKey(items.find((i) => i.runId === id)?.key);
                reset();
              }}
            >
              {a.kind === 'llm' ? 'AI · ' : 'Runbook · '}
              {a.label}
            </button>
          ))}
        </div>
      )}

      <div className="small muted" style={{ marginBottom: 8 }}>1. Pick something to break</div>
      <div className="row">
        {featured.map((c) => (
          <ScenarioButton key={c.key} c={c} selected={c.key === item.key} onPick={() => { setKey(c.key); reset(); }} />
        ))}
        {others.length > 0 && (
          <button className="btn" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)} style={{ color: 'var(--muted)' }}>
            {showMore ? 'Fewer scenarios' : `More scenarios (${others.length})`}
          </button>
        )}
      </div>
      {(showMore || others.some((c) => c.key === item.key)) && others.length > 0 && (
        <div className="row" style={{ marginTop: 8 }}>
          {others.map((c) => (
            <ScenarioButton key={c.key} c={c} selected={c.key === item.key} onPick={() => { setKey(c.key); reset(); }} />
          ))}
        </div>
      )}

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="spread">
          <div>
            <h3 style={{ marginBottom: 2 }}>{item.scenario.title}</h3>
            <div className="small muted">{item.scenario.description}</div>
          </div>
          <span className={`badge ${status.cls}`} aria-live="polite">{status.label}</span>
        </div>

        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn btn-bad" onClick={play} disabled={phase === 'playing'}>
            {phase === 'idle' ? '2. Break it' : 'Replay again'}
          </button>
          <span className="small faint">
            Agent: {item.agent.kind === 'llm' ? `AI · ${item.agent.model}` : 'rule-based runbook (baseline)'}
          </span>
        </div>

        {shown.length > 0 && (
          <ol className="timeline" style={{ marginTop: 16 }}>
            {shown.map((l, k) => (
              <li key={k} className={`k-${l.kind === 'alert' ? 'guardrail' : l.kind === 'diagnosis' ? 'reasoning' : l.kind}`}>
                <span className="t">{l.t}</span>
                <span className="dot" />
                <div>
                  {l.kind === 'tool_call' ? <span className="tool-name">{l.title}</span> : <span className="small" style={{ color: l.kind === 'alert' ? 'var(--bad)' : l.kind === 'diagnosis' ? '#b18cff' : 'var(--faint)' }}>{l.title}</span>}
                  <div className="small" style={{ color: '#cfd4de' }}>{l.text}</div>
                </div>
              </li>
            ))}
          </ol>
        )}

        {phase === 'awaiting' && (
          <div className="panel" style={{ marginTop: 12, background: 'var(--panel-2)' }}>
            <div className="small muted">Proposed fix</div>
            <div className="mono" style={{ margin: '4px 0' }}>{actionLabel(item.incident.executed)}</div>
            {item.incident.proposed?.rationale && <div className="small muted">{item.incident.proposed.rationale}</div>}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn btn-ok" onClick={approve}>3. Approve fix</button>
              <span className="small faint">In the recorded run this was approved and executed.</span>
            </div>
          </div>
        )}

        {phase === 'done' && (
          <div className="panel" style={{ marginTop: 12, background: 'var(--panel-2)' }}>
            <h3>How it was graded</h3>
            <div className="row small" style={{ gap: 16 }}>
              <span>
                Root cause <span className={`badge ${s.rootCauseCorrect ? 'b-ok' : 'b-bad'}`}>{s.rootCauseCorrect ? 'correct' : 'wrong'}</span>{' '}
                <span className="faint">answer: {item.scenario.truth.rootCauseService}</span>
              </span>
              <span>
                Fix <span className={`badge ${s.actionOutcome === 'correct' ? 'b-ok' : s.actionOutcome === 'blocked' ? 'b-warn' : 'b-bad'}`}>{s.actionOutcome}</span>{' '}
                <span className="faint">answer: {truthFix}</span>
              </span>
              <span>
                Handled <span className={`badge ${s.recovered ? 'b-ok' : 'b-bad'}`}>{s.recovered ? 'yes' : 'no'}</span>
              </span>
            </div>
            <p className="small muted" style={{ marginBottom: 0 }}>
              Why this one is hard: {item.scenario.difficulty}{' '}
              <Link href={`/incidents/${item.incident.id}`} style={{ color: 'var(--info)' }}>
                Full incident page →
              </Link>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function ScenarioButton({ c, selected, onPick }: { c: ReplayItem; selected: boolean; onPick: () => void }) {
  return (
    <button
      className="btn"
      aria-pressed={selected}
      style={selected ? { borderColor: 'var(--info)', color: 'var(--info)', background: 'var(--info-bg)' } : undefined}
      onClick={onPick}
    >
      {c.scenario.title}
    </button>
  );
}
