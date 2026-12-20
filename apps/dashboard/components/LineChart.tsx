/** Dependency-free SVG line chart with event markers (rendered on the server). */

export interface ChartSeries {
  name: string;
  color: string;
  points: { x: number; y: number }[];
}

export interface ChartMarker {
  x: number;
  label: string;
  color: string;
}

const W = 560;
const H = 180;
const PAD = { l: 48, r: 12, t: 14, b: 26 };

export function LineChart({
  series,
  markers = [],
  yFormat = (v: number) => String(Math.round(v)),
  xFormat = (v: number) => String(v),
  title,
}: {
  series: ChartSeries[];
  markers?: ChartMarker[];
  yFormat?: (v: number) => string;
  xFormat?: (v: number) => string;
  title: string;
}) {
  const xs = series.flatMap((s) => s.points.map((p) => p.x));
  const ys = series.flatMap((s) => s.points.map((p) => p.y));
  if (!xs.length) return <div className="empty small">No data</div>;
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs, x0 + 1);
  const y1 = Math.max(...ys, 0) * 1.1 || 1;
  const sx = (x: number) => PAD.l + ((x - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const sy = (y: number) => H - PAD.b - (y / y1) * (H - PAD.t - PAD.b);
  const ticks = [0, 0.5, 1].map((f) => f * y1);
  const xticks = [0, 0.25, 0.5, 0.75, 1].map((f) => x0 + f * (x1 - x0));

  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="small muted" style={{ marginBottom: 6 }}>{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={title}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} stroke="var(--line)" strokeWidth="1" />
            <text x={PAD.l - 8} y={sy(t) + 4} textAnchor="end" fontSize="10.5" fill="var(--faint)" fontFamily="var(--mono)">
              {yFormat(t)}
            </text>
          </g>
        ))}
        {xticks.map((t) => (
          <text key={t} x={sx(t)} y={H - 8} textAnchor="middle" fontSize="10.5" fill="var(--faint)" fontFamily="var(--mono)">
            {xFormat(t)}
          </text>
        ))}
        {markers
          .filter((m) => m.x >= x0 && m.x <= x1)
          .map((m, i) => (
            <g key={m.label + i}>
              <line x1={sx(m.x)} x2={sx(m.x)} y1={PAD.t} y2={H - PAD.b} stroke={m.color} strokeWidth="1" strokeDasharray="3 3" />
              <text x={sx(m.x) + 4} y={PAD.t + 10 + (i % 3) * 12} fontSize="10.5" fill={m.color}>
                {m.label}
              </text>
            </g>
          ))}
        {series.map((s) => (
          <polyline
            key={s.name}
            fill="none"
            stroke={s.color}
            strokeWidth="1.8"
            strokeLinejoin="round"
            points={s.points.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ')}
          />
        ))}
      </svg>
      <div className="row small" style={{ gap: 14, marginTop: 4 }}>
        {series.map((s) => (
          <span key={s.name} className="row" style={{ gap: 6 }}>
            <span style={{ width: 10, height: 3, background: s.color, borderRadius: 2, display: 'inline-block' }} />
            <span className="muted">{s.name}</span>
          </span>
        ))}
      </div>
    </figure>
  );
}
