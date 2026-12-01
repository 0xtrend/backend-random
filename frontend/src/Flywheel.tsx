/** Animated flywheel: four stages on a ring, value particles circulating clockwise. */
const R = 150, C = 210;
const STAGES = [
  { label: "Trade", sub: "fees paid", angle: -90 },
  { label: "Collect", sub: "into treasury", angle: 0 },
  { label: "Deploy", sub: "buyback · LP", angle: 90 },
  { label: "Prizes", sub: "50% · every 15 min", angle: 180 },
];
const pos = (deg: number, r = R) => [C + r * Math.cos((deg * Math.PI) / 180), C + r * Math.sin((deg * Math.PI) / 180)];
// circle path starting at top, clockwise
const RING = `M ${C} ${C - R} A ${R} ${R} 0 1 1 ${C - 0.01} ${C - R} Z`;

export default function Flywheel() {
  return (
    <svg className="flywheel" viewBox="-80 -10 580 440" role="img" aria-label="Flywheel: trade, collect, liquidity, prizes">
      <defs>
        <radialGradient id="fw-core">
          <stop offset="0" stopColor="#5ee0b0" stopOpacity="0.35" />
          <stop offset="1" stopColor="#5ee0b0" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fw-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5ee0b0" />
          <stop offset="1" stopColor="#7a6eff" />
        </linearGradient>
        <filter id="fw-glow"><feGaussianBlur stdDeviation="3" /></filter>
      </defs>

      {/* outer tick ring, slowly rotating */}
      <g className="fw-spin">
        {Array.from({ length: 72 }, (_, i) => {
          const [x1, y1] = pos(i * 5, R + 26), [x2, y2] = pos(i * 5, R + (i % 6 === 0 ? 36 : 31));
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(255,255,255,0.18)" strokeWidth="1" />;
        })}
      </g>

      {/* core */}
      <circle cx={C} cy={C} r={95} fill="url(#fw-core)" className="fw-breathe" />
      <circle cx={C} cy={C} r={R - 46} fill="none" stroke="rgba(255,255,255,0.08)" strokeDasharray="2 6" className="fw-spin-rev" />

      {/* main ring */}
      <circle cx={C} cy={C} r={R} fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth="1" />
      <circle cx={C} cy={C} r={R} fill="none" stroke="url(#fw-ring)" strokeWidth="1.5" strokeDasharray="60 882" strokeLinecap="round" className="fw-dash" />

      {/* spokes */}
      {STAGES.map((s) => {
        const [x, y] = pos(s.angle, R - 8);
        return <line key={s.label} x1={C} y1={C} x2={x} y2={y} stroke="rgba(122,110,255,0.18)" strokeDasharray="3 5" />;
      })}

      {/* particles flowing along the ring */}
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <g key={i}>
          <circle r="5" fill={i % 2 ? "#7a6eff" : "#5ee0b0"} filter="url(#fw-glow)">
            <animateMotion dur="9s" begin={`${-i * 1.5}s`} repeatCount="indefinite" path={RING} />
          </circle>
          <circle r="1.8" fill="#fff">
            <animateMotion dur="9s" begin={`${-i * 1.5}s`} repeatCount="indefinite" path={RING} />
          </circle>
        </g>
      ))}

      {/* stage nodes */}
      {STAGES.map((s, i) => {
        const [x, y] = pos(s.angle);
        const side = s.angle === 0 ? 1 : s.angle === 180 ? -1 : 0;
        const [lx, ly] = side ? [x + side * 52, y] : pos(s.angle, R + 62);
        const anchor = side === 1 ? "start" : side === -1 ? "end" : "middle";
        return (
          <g key={s.label}>
            <circle cx={x} cy={y} r="16" fill="#050505" stroke="rgba(255,255,255,0.35)" />
            <circle cx={x} cy={y} r="16" fill="none" stroke="#5ee0b0" className="fw-ping" style={{ animationDelay: `${i * 2.25}s` }} />
            <text x={x} y={y + 4} textAnchor="middle" className="fw-num">{["I", "II", "III", "IV"][i]}</text>
            <text x={lx} y={ly - 2} textAnchor={anchor} className="fw-label">{s.label}</text>
            <text x={lx} y={ly + 13} textAnchor={anchor} className="fw-sub">{s.sub}</text>
          </g>
        );
      })}

      <text x={C} y={C - 4} textAnchor="middle" className="fw-center">Treasury</text>
      <text x={C} y={C + 14} textAnchor="middle" className="fw-sub">protocol-owned</text>
    </svg>
  );
}
