import { hourAngle, hourText, splitAt, clipToWindow, fmtRange, WAKE_DEFAULT } from "./focusDialData";

// Clock-style focus charts. Each session is a block on a ring at the time it happened, colored by
// project. Day: 24 hours round one ring (or only waking hours, open at the bottom). Clock: a
// 12-hour face, morning on the inner ring and afternoon on the outer. Week: seven day rings.
// All colors come from theme variables, so every theme works.

const CX = 160, GAP = 0.7;

function pt(r, deg) { const a = (deg - 90) * Math.PI / 180; return [CX + r * Math.cos(a), CX + r * Math.sin(a)]; }
function arcPath(r, d0, d1) {
  if (d1 - d0 >= 359.9) d1 = d0 + 359.9;
  const [x0, y0] = pt(r, d0), [x1, y1] = pt(r, d1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
// A block with a hairline gap on each side, never thinner than a sliver
function blockAngles(a0, a1) {
  const mid = (a0 + a1) / 2, half = Math.max(0.6, (a1 - a0) / 2 - GAP);
  return [mid - half, mid + half];
}

function Block({ r, w, a0, a1, color, k, sel, onPick, span, label }) {
  const [d0, d1] = blockAngles(a0, a1);
  const pick = onPick ? () => onPick(sel === k ? null : { ...span, key: k }) : undefined;
  return (
    <path d={arcPath(r, d0, d1)} fill="none" stroke={color} strokeWidth={w}
      opacity={sel && sel !== k ? 0.4 : 1} style={{ cursor: onPick ? "pointer" : "default", outline: "none" }}
      {...(onPick ? { role: "button", tabIndex: 0, "aria-label": label, onClick: pick, onKeyDown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } } } : {})}>
      <title>{label}</title>
    </path>
  );
}

const tick = (r1, r2, deg, major) => {
  const [x0, y0] = pt(r1, deg), [x1, y1] = pt(r2, deg);
  return <line key={`t${deg}`} x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--dim)" strokeWidth={major ? 1.5 : 1} />;
};
const label = (r, deg, text, size = 12) => {
  const [x, y] = pt(r, deg);
  return <text key={`l${deg}-${text}`} x={x} y={y} fontSize={size} fill="var(--muted)" fontWeight="600" textAnchor="middle" dominantBaseline="middle">{text}</text>;
};
const hand = (r1, r2, deg) => {
  const [x0, y0] = pt(r1, deg), [x1, y1] = pt(r2, deg);
  return <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--text)" strokeWidth={2.2} strokeLinecap="round" />;
};

// mode: "day" | "clock". wake: { on, from, to }. nowH: hour of day for the "now" mark, or null.
// live: { from, to } for a session that is running. center: { big, small } text in the middle.
export function FocusDial({ spans, mode = "day", wake = { on: false, ...WAKE_DEFAULT }, colorOf, nameOf = {}, titleOf, nowH = null, live = null, size = 300, compact = false, center, selected, onPick, ariaLabel }) {
  const describe = (s) => `${fmtRange(s)} · ${nameOf[s.project_id] || "Project"}${titleOf?.(s) ? ` · ${titleOf(s)}` : ""}`;
  const body = [];
  let outside = 0;

  if (mode === "clock") {
    const ri = 86, ro = 116, w = 16;
    body.push(<circle key="ti" cx={CX} cy={CX} r={ri} fill="none" stroke="var(--line)" strokeWidth={w} />);
    body.push(<circle key="to" cx={CX} cy={CX} r={ro} fill="none" stroke="var(--line)" strokeWidth={w} />);
    splitAt(spans, 12).forEach((s, i) => {
      const base = s.from < 12 ? 0 : 12, r = base ? ro : ri;
      body.push(<Block key={`b${i}`} k={`c${i}`} r={r} w={w} a0={hourAngle(s.from, "clock", null, base)} a1={hourAngle(s.to, "clock", null, base)} color={colorOf[s.project_id] || "var(--sub)"} sel={selected} onPick={onPick} span={s} label={describe(s)} />);
    });
    if (live) for (const s of splitAt([live], 12)) {
      const base = s.from < 12 ? 0 : 12;
      body.push(<path key={`lv${base}`} d={arcPath(base ? ro : ri, hourAngle(s.from, "clock", null, base) + GAP, hourAngle(s.to, "clock", null, base))} fill="none" stroke="var(--amber)" strokeWidth={16} />);
    }
    if (!compact) {
      for (let i = 0; i < 12; i++) body.push(tick(ri - 14, ri - (i % 3 ? 11 : 9), i * 30, i % 3 === 0));
      [[0, "12"], [3, "3"], [6, "6"], [9, "9"]].forEach(([i, t]) => body.push(label(ri - 26, i * 30, t, 13)));
    }
    if (nowH != null) {
      const [hx, hy] = pt(compact ? 30 : 40, (nowH % 12) * 30), [mx, my] = pt(compact ? 46 : 56, (nowH % 1) * 360);
      body.push(<line key="hh" x1={CX} y1={CX} x2={hx} y2={hy} stroke="var(--text)" strokeWidth={3} strokeLinecap="round" />);
      body.push(<line key="mh" x1={CX} y1={CX} x2={mx} y2={my} stroke="var(--text)" strokeWidth={1.6} strokeLinecap="round" />);
      body.push(<circle key="hc" cx={CX} cy={CX} r={3.5} fill="var(--text)" />);
    }
  } else {
    const r = 112, w = 22, waking = wake.on, win = { from: wake.from, to: wake.to };
    const m = waking ? "waking" : "day", ang = (h) => hourAngle(h, m, win);
    let shown = spans;
    if (waking) { const c = clipToWindow(spans, win); shown = c.spans; outside = c.outsideMinutes; }
    if (waking) {
      body.push(<path key="track" d={arcPath(r, ang(win.from), ang(win.to))} fill="none" stroke="var(--line)" strokeWidth={w} strokeLinecap="round" />);
    } else {
      body.push(<circle key="track" cx={CX} cy={CX} r={r} fill="none" stroke="var(--line)" strokeWidth={w} />);
      // Hours outside your waking window are shaded so the day reads at a glance
      if (win.from > 0) body.push(<path key="n1" d={arcPath(r, 0, ang(win.from))} fill="none" stroke="var(--line2)" strokeWidth={w} />);
      if (win.to < 24) body.push(<path key="n2" d={arcPath(r, ang(win.to), 360)} fill="none" stroke="var(--line2)" strokeWidth={w} />);
    }
    shown.forEach((s, i) => body.push(<Block key={`b${i}`} k={`d${i}`} r={r} w={w} a0={ang(s.from)} a1={ang(s.to)} color={colorOf[s.project_id] || "var(--sub)"} sel={selected} onPick={onPick} span={s} label={describe(s)} />));
    if (live) {
      const l = waking ? clipToWindow([live], win).spans[0] : live;
      if (l) body.push(<path key="live" d={arcPath(r, ang(l.from) + GAP, ang(l.to))} fill="none" stroke="var(--amber)" strokeWidth={w} />);
    }
    if (!compact) {
      if (waking) {
        for (let h = win.from; h <= win.to; h++) body.push(tick(r + 15, r + ((h - win.from) % 3 ? 18 : 21), ang(h), (h - win.from) % 3 === 0));
        for (let h = win.from; h <= win.to; h += 3) body.push(label(r + 34, ang(h), hourText(h)));
      } else {
        for (let h = 0; h < 24; h++) body.push(tick(r + 15, r + (h % 6 ? 18 : 21), ang(h), h % 6 === 0));
        [0, 6, 12, 18].forEach(h => body.push(label(r + 34, ang(h), hourText(h))));
      }
    }
    if (nowH != null && (!waking || (nowH >= win.from && nowH <= win.to))) body.push(<g key="now">{hand(r - 17, r + 12, ang(nowH))}</g>);
    if (center && !compact) {
      body.push(<text key="cb" x={CX} y={CX - 9} fontSize={30} fontWeight="600" fill="var(--text)" textAnchor="middle" dominantBaseline="middle" style={{ fontFamily: "'SF Mono', monospace" }}>{center.big}</text>);
      body.push(<text key="cs" x={CX} y={CX + 19} fontSize={12.5} fill="var(--muted)" textAnchor="middle" dominantBaseline="middle">{center.small}</text>);
    }
    if (waking && outside > 0 && !compact) body.push(<text key="out" x={CX} y={CX + r - 4} fontSize={11.5} fill="var(--muted)" textAnchor="middle">+{outside}m outside these hours</text>);
  }

  // Always a square centred on the dial's middle, cropped to what is drawn: the clock face has no
  // outer labels, so it gets a tighter box and comes out the same size as the day dial.
  const half = compact ? 124 : mode === "clock" ? 130 : 160;
  const vb = `${CX - half} ${CX - half} ${half * 2} ${half * 2}`;
  return (
    <svg viewBox={vb} role="img" aria-label={ariaLabel || "Focus by time of day"} style={{ display: "block", width: size, height: size, maxWidth: "100%", flexShrink: 0 }}>
      {body}
    </svg>
  );
}

// days: [{ key, label, spans }], oldest first; the last one is the outer ring.
export function WeekRings({ days, colorOf, nameOf = {}, titleOf, size = 300, selected, onPick, center }) {
  const n = days.length, step = 11, w = 8, r0 = 120 - (n - 1) * step; // leaves a hole wide enough for the total
  const body = [];
  days.forEach((d, i) => {
    const r = r0 + i * step;
    body.push(<circle key={`ring${i}`} cx={CX} cy={CX} r={r} fill="none" stroke="var(--line)" strokeWidth={w} />);
    d.spans.forEach((s, j) => body.push(<Block key={`b${i}-${j}`} k={`w${i}-${j}`} r={r} w={w} a0={hourAngle(s.from, "day")} a1={hourAngle(s.to, "day")}
      color={colorOf[s.project_id] || "var(--sub)"} sel={selected} onPick={onPick} span={{ ...s, dayLabel: d.label }}
      label={`${d.label}, ${fmtRange(s)} · ${nameOf[s.project_id] || "Project"}${titleOf?.(s) ? ` · ${titleOf(s)}` : ""}`} />));
  });
  const rmax = r0 + (n - 1) * step;
  for (let h = 0; h < 24; h++) body.push(tick(rmax + 9, rmax + (h % 6 ? 12 : 15), h * 15, h % 6 === 0));
  [0, 6, 12, 18].forEach(h => body.push(label(rmax + 29, h * 15, hourText(h), 11.5)));
  if (center) {
    body.push(<text key="cb" x={CX} y={CX - 7} fontSize={17} fontWeight="600" fill="var(--text)" textAnchor="middle" dominantBaseline="middle" style={{ fontFamily: "'SF Mono', monospace" }}>{center.big}</text>);
    body.push(<text key="cs" x={CX} y={CX + 11} fontSize={10} fill="var(--muted)" textAnchor="middle" dominantBaseline="middle">{center.small}</text>);
  }
  return (
    <svg viewBox="0 0 320 320" role="img" aria-label="Focus by time of day, one ring per day, today on the outside" style={{ display: "block", width: size, height: size, maxWidth: "100%", flexShrink: 0 }}>
      {body}
    </svg>
  );
}
