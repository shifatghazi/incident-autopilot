export const dynamic = 'force-static';

function Box({ x, y, w, title, sub, tone }: { x: number; y: number; w: number; title: string; sub: string; tone: 'ours' | 'infra' }) {
  const stroke = tone === 'ours' ? '#7aa7ff' : '#323b4b';
  const fill = tone === 'ours' ? 'rgba(122,167,255,0.08)' : '#12161d';
  return (
    <g>
      <rect x={x} y={y} width={w} height={56} rx={8} fill={fill} stroke={stroke} />
      <text x={x + w / 2} y={y + 23} textAnchor="middle" fill="#e6e9ef" fontSize="14" fontWeight="600">{title}</text>
      <text x={x + w / 2} y={y + 41} textAnchor="middle" fill="#8a93a6" fontSize="12">{sub}</text>
    </g>
  );
}

const arrow = { stroke: '#5d6678', strokeWidth: 1.5, markerEnd: 'url(#ah)' } as const;

export default function Architecture() {
  return (
    <>
      <h1>How it works</h1>
      <p className="lede">Three parts: a system to break, an agent that fixes it, and a harness that grades the agent.</p>

      <div className="panel" style={{ marginTop: 28 }}>
        <svg viewBox="0 0 760 330" width="100%" role="img" aria-label="Architecture: chaos injector breaks the shop, telemetry feeds the detector and agent, a human approves the fix, the benchmark scores it">
          <defs>
            <marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#5d6678" />
            </marker>
          </defs>
          <Box x={20} y={30} w={150} title="Chaos injector" sub="breaks things" tone="ours" />
          <Box x={210} y={30} w={170} title="Shop (6 services)" sub="gateway → checkout → …" tone="infra" />
          <Box x={420} y={30} w={150} title="Collector" sub="metrics · logs · traces" tone="infra" />
          <Box x={610} y={30} w={130} title="Detector" sub="z-score alerts" tone="ours" />
          <line x1={170} y1={58} x2={206} y2={58} {...arrow} />
          <line x1={380} y1={58} x2={416} y2={58} {...arrow} />
          <line x1={570} y1={58} x2={606} y2={58} {...arrow} />

          <Box x={570} y={150} w={170} title="AI agent" sub="tools → root cause" tone="ours" />
          <Box x={330} y={150} w={190} title="Guardrails + approval" sub="human clicks approve" tone="ours" />
          <Box x={20} y={150} w={250} title="Platform" sub="rollback · restart · scale" tone="infra" />
          <line x1={675} y1={86} x2={675} y2={146} {...arrow} />
          <line x1={570} y1={178} x2={524} y2={178} {...arrow} />
          <line x1={330} y1={178} x2={274} y2={178} {...arrow} />
          <line x1={240} y1={150} x2={260} y2={90} {...arrow} />

          <Box x={20} y={260} w={720} title="Benchmark harness" sub="ground truth per scenario → accuracy, harmful-action rate, time to detect / diagnose / recover" tone="ours" />
          <line x1={655} y1={206} x2={655} y2={256} {...arrow} />
        </svg>
        <p className="small faint" style={{ marginBottom: 0 }}>Blue: the parts this project implements. Grey: the system being operated.</p>
      </div>

      <div className="grid grid-2" style={{ marginTop: 14 }}>
        <div className="panel">
          <h3>The shop</h3>
          <p className="small muted">
            Six TypeScript services with real HTTP calls between them, distributed tracing (trace IDs propagated across hops), per-second metrics and structured logs.
            Versions carry real bugs: deploying <code>payments 1.4.0</code> ships an actual regression. A capacity model makes overload show up as queueing.
          </p>
        </div>
        <div className="panel">
          <h3>The platform</h3>
          <p className="small muted">
            Locally, a supervisor runs each service as a process with revisions, rollback, restarts, crash-loop backoff and replica scaling. The same interface has a
            Kubernetes implementation (<code>kubectl rollout undo / restart / scale</code>) for running on a real cluster.
          </p>
        </div>
        <div className="panel">
          <h3>The agent</h3>
          <p className="small muted">
            A tool-calling loop over any LLM (IBM watsonx.ai, Ollama with IBM Granite, or any OpenAI-compatible API). Tools return compact summaries: error origins from
            traces, grouped log messages, latency self-time, change history. A rule-based runbook agent runs the same scenarios as a baseline.
          </p>
        </div>
        <div className="panel">
          <h3>Safety</h3>
          <p className="small muted">
            The model never touches the platform directly. Its proposal is reduced to an allow-listed action, checked by guardrails (no external targets, no scale-down,
            replica caps, rollback only if a previous revision exists), and executed only after human approval. Telemetry is wrapped as untrusted data and scanned for
            prompt-injection text.
          </p>
        </div>
      </div>
    </>
  );
}
