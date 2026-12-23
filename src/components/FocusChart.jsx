import { useState, useEffect } from "react";
import * as db from "../storage";
import { projectColor } from "./projectColors";
import { rangeWindow, bucketFocus, niceMax, fmtDuration, ymd } from "./focusChartData";
import { VIEWS, VIEW_LABEL, chartSettings, saveChartPrefs, sessionSpans, fmtRange } from "./focusDialData";
import { FocusDial, WeekRings } from "./FocusDial";

// Today's focus chart: focus time per hour (Today) or per day (Week, Month, Custom), split by
// project color, across all projects or a chosen few. Range and filter are remembered per device.
// Views: Bars (this chart), Day (24-hour dial), Clock (12-hour face, two rings), Week (day rings).
// See docs/proposals/today-focus-chart.

const C = { side: "var(--side)", raise: "var(--surface)", line: "var(--line)", line2: "var(--line2)", dim: "var(--dim)", muted: "var(--muted)", sub: "var(--sub)", soft: "var(--soft)", title: "var(--title)", text: "var(--text)" };
const RANGE_LABEL = { today: "Today", week: "Week", month: "Month", custom: "Custom" };
const AXIS = 18; // room under the bars for labels

const loadPrefs = () => { try { return JSON.parse(localStorage.getItem("qtrack_focus_chart")) || {}; } catch { return {}; } };
const savePrefs = (p) => saveChartPrefs(p); // merges, so the view and waking-hours choices stay
const DAY_MS = 86400000;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

const pill = { padding: "3px 9px", fontSize: 11.5, color: C.soft, border: `1px solid ${C.line}`, borderRadius: 6, background: "transparent", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap", fontFamily: "inherit" };
const dateInput = { minWidth: 132, background: "transparent", border: `1px solid ${C.line}`, borderRadius: 6, color: C.soft, fontSize: 11.5, padding: "3px 8px", colorScheme: "dark", fontFamily: "'SF Mono', monospace", outline: "none" };

export default function FocusChart({ projects, mobile, refreshKey }) {
  const [prefs, setPrefs] = useState(() => {
    const p = loadPrefs(), today = ymd(new Date());
    return { range: p.range || "today", projects: Array.isArray(p.projects) ? p.projects : null, from: p.from || today, to: p.to || today };
  });
  const [sessions, setSessions] = useState(null);
  const [err, setErr] = useState(null);
  const [hover, setHover] = useState(null);
  const [picking, setPicking] = useState(false);
  const [dial, setDial] = useState(() => chartSettings());          // view, waking, wake
  const [back, setBack] = useState(0);                               // days before today, for the dial views
  const [picked, setPicked] = useState(null);                        // the block tapped on a dial
  const [titles, setTitles] = useState({});
  const view = dial.view, isDial = view !== "bars";
  const setView = (v) => { saveChartPrefs({ view: v }); setDial(d => ({ ...d, view: v })); setPicked(null); setHover(null); };
  const setWaking = (on) => { saveChartPrefs({ waking: on }); setDial(d => ({ ...d, waking: on })); setPicked(null); };

  const update = (patch) => setPrefs(p => { const n = { ...p, ...patch }; savePrefs(n); return n; });
  const live = projects.filter(p => !p.archived_at);
  const liveIds = new Set(live.map(p => p.id));
  // Ticked projects that were since deleted or archived drop out; nothing left means "all"
  const chosen = prefs.projects ? prefs.projects.filter(id => liveIds.has(id)) : null;
  const selected = chosen && chosen.length ? chosen : null;

  // The dial views show one day (or the 7 days ending on it); Bars uses the range
  const dayStart = new Date(startOfDay(new Date()).getTime() - back * DAY_MS);
  const dialDays = Array.from({ length: view === "week" ? 7 : 1 }, (_, i) => new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate() - (view === "week" ? 6 - i : 0)));
  const win = isDial
    ? { start: dialDays[0], end: new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate() + 1), days: dialDays, hourly: view !== "week" }
    : rangeWindow(prefs.range, { from: prefs.from, to: prefs.to });
  const startISO = win.start.toISOString(), endISO = win.end.toISOString();
  useEffect(() => {
    let alive = true;
    db.getFocusSessionsBetween(startISO, endISO)
      .then(rows => { if (alive) { setSessions(rows); setErr(null); } })
      .catch(e => { console.error("Focus chart:", e); if (alive) setErr(e.message || "Couldn't load focus time"); });
    return () => { alive = false; };
  }, [startISO, endISO, refreshKey]);
  // Task names for "tap a block", only when a dial is showing
  useEffect(() => {
    if (!isDial || !sessions) return;
    let alive = true;
    const iIds = sessions.map(s => s.issue_id).filter(Boolean), tIds = sessions.map(s => s.test_case_id).filter(Boolean);
    if (!iIds.length && !tIds.length) return;
    db.getTaskTitles(iIds, tIds).then(t => { if (alive) setTitles(t); }).catch(() => {});
    return () => { alive = false; };
  }, [isDial, sessions]);

  // Archived projects stay out of the chart, like the rest of Today
  const rows = (sessions || []).filter(s => liveIds.has(s.project_id));
  const all = bucketFocus(rows, win);                               // for the picker's per-project times
  const b = selected ? bucketFocus(rows, win, { projectIds: selected }) : all;
  const top = niceMax(Math.max(0, ...b.slots.map(s => s.seconds)), b.hourly);
  const colorOf = Object.fromEntries(live.map(p => [p.id, projectColor(p)]));
  const nameOf = Object.fromEntries(live.map(p => [p.id, p.name]));
  const legend = Object.entries(b.byProject).filter(([, s]) => s > 0).sort((x, y) => y[1] - x[1]);
  const n = b.slots.length;
  const barMax = b.hourly ? 14 : n <= 7 ? 28 : n <= 31 ? 9 : 5;
  const gap = n > 40 ? 1 : n > 20 ? 2 : 4;
  const height = b.hourly ? 112 : 132;
  const days = win.days.length;
  const sub = [
    `${b.pomodoros} ${mobile ? "poms" : "pomodoros"}`,
    !isDial && !b.hourly && `${fmtDay(win.days[0])} – ${fmtDay(win.days[days - 1])}`,
    !b.hourly && days > 7 && b.totalSeconds > 0 && `avg ${fmtDuration(b.totalSeconds / days)}/day`,
  ].filter(Boolean).join(" · ");
  const pickLabel = selected ? (selected.length === 1 ? nameOf[selected[0]] : `${selected.length} projects`) : mobile ? "All" : "All projects";

  const toggleProject = (id) => {
    const cur = selected || [];
    const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
    update({ projects: next.length && next.length < live.length ? next : null });
  };

  const hovered = hover != null ? b.slots[hover] : null;
  const titleOf = (s) => (s.issue_id && titles["i:" + s.issue_id]) || (s.test_case_id && titles["t:" + s.test_case_id]) || "";
  const spansFor = (d) => sessionSpans(rows, d, { projectIds: selected });
  const now = new Date(), nowH = back === 0 ? now.getHours() + now.getMinutes() / 60 : null;
  const dayLabel = back === 0 ? "Today" : back === 1 ? "Yesterday" : fmtDay(dayStart);
  const dialLabel = view === "week" ? `${fmtDay(dialDays[0])} – ${back === 0 ? "today" : fmtDay(dayStart)}` : dayLabel;
  const step = view === "week" ? 7 : 1;

  const viewButtons = (
    <div role="radiogroup" aria-label="Chart style" style={{ display: "inline-flex", border: `1px solid ${C.line}`, borderRadius: 6, overflow: "hidden" }}>
      {VIEWS.map((v, i) => (
        <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)}
          style={{ padding: "3px 9px", fontSize: 11.5, border: "none", borderLeft: i ? `1px solid ${C.line}` : "none", background: view === v ? C.line : "transparent", color: view === v ? C.text : C.sub, cursor: "pointer", fontFamily: "inherit" }}>{VIEW_LABEL[v]}</button>
      ))}
    </div>
  );
  const dayStepper = (
    <span style={{ display: "inline-flex", alignItems: "center", border: `1px solid ${C.line}`, borderRadius: 6, overflow: "hidden" }}>
      <button aria-label={view === "week" ? "Earlier week" : "Day before"} onClick={() => { setBack(x => x + step); setPicked(null); }} style={stepBtn}>‹</button>
      <span style={{ padding: "3px 8px", fontSize: 11.5, color: C.soft, whiteSpace: "nowrap", borderLeft: `1px solid ${C.line}`, borderRight: `1px solid ${C.line}` }}>{dialLabel}</span>
      <button aria-label={view === "week" ? "Later week" : "Day after"} disabled={back === 0} onClick={() => { setBack(x => Math.max(0, x - step)); setPicked(null); }} style={{ ...stepBtn, opacity: back === 0 ? 0.35 : 1, cursor: back === 0 ? "default" : "pointer" }}>›</button>
    </span>
  );

  const rangeButtons = (
    <div style={{ display: mobile ? "flex" : "inline-flex", border: `1px solid ${C.line}`, borderRadius: 6, overflow: "hidden", marginTop: mobile ? 10 : 0 }}>
      {Object.keys(RANGE_LABEL).map((r, i) => (
        <button key={r} onClick={() => { update({ range: r }); setHover(null); }}
          style={{ flex: mobile ? 1 : "none", padding: "3px 9px", fontSize: 11.5, border: "none", borderLeft: i ? `1px solid ${C.line}` : "none", background: prefs.range === r ? C.line : "transparent", color: prefs.range === r ? C.text : C.sub, cursor: "pointer", fontFamily: "inherit" }}>{RANGE_LABEL[r]}</button>
      ))}
    </div>
  );

  const picker = (
    <span style={{ position: "relative" }}>
      <button onClick={() => setPicking(v => !v)} style={pill} aria-expanded={picking}>
        {selected && selected.length > 1 && <span style={{ display: "inline-flex", gap: 2 }}>{selected.slice(0, 4).map(id => <i key={id} style={{ width: 6, height: 6, borderRadius: "50%", background: colorOf[id] }} />)}</span>}
        {pickLabel}<span style={{ fontSize: 9, color: C.muted }}>▾</span>
      </button>
      {picking && <>
        <div onClick={() => setPicking(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
        <div role="menu" style={{ position: "absolute", right: 0, top: 28, width: 230, zIndex: 41, background: C.side, border: `1px solid ${C.dim}`, borderRadius: 8, padding: 6, boxShadow: "0 10px 30px rgba(0,0,0,0.5)", maxHeight: 320, overflowY: "auto" }}>
          <Option on={!selected} onClick={() => update({ projects: null })} label="All projects" />
          <div style={{ borderTop: `1px solid ${C.line}`, margin: "4px 2px" }} />
          {live.map(p => <Option key={p.id} on={!!selected?.includes(p.id)} onClick={() => toggleProject(p.id)} color={colorOf[p.id]} label={p.name} value={all.byProject[p.id] ? fmtDuration(all.byProject[p.id]) : "—"} />)}
        </div>
      </>}
    </span>
  );

  // Dial views: the chart on the left, project totals and the tapped block on the right
  let dialBody = null;
  if (isDial) {
    const total = fmtDuration(b.totalSeconds);
    const pickProps = { colorOf, nameOf, titleOf, selected: picked?.key, onPick: setPicked };
    const chart = view === "week"
      ? <WeekRings {...pickProps} size={mobile ? 260 : 290} days={dialDays.map(d => ({ key: ymd(d), label: fmtWeekday(d), spans: spansFor(d) }))} center={{ big: total, small: back === 0 ? "last 7 days" : "these 7 days" }} />
      : <FocusDial {...pickProps} size={mobile ? 260 : 290} mode={view} spans={spansFor(dayStart)} nowH={nowH}
          wake={{ on: view === "day" && dial.waking, ...dial.wake }} center={{ big: total, small: back === 0 ? "focused today" : "focused" }}
          ariaLabel={view === "clock" ? "Focus on a clock face: morning inside, afternoon and evening outside" : "Focus across the day"} />;
    dialBody = (
      // Desktop: a three-column grid keeps the dial dead centre in the card (lined up with the timer
      // below it), with the legend in the right column. Mobile: dial centred, legend underneath.
      <div style={mobile
        ? { display: "flex", flexDirection: "column", alignItems: "center", gap: 12, marginTop: 14 }
        : { display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", columnGap: 36, marginTop: 14 }}>
        {!mobile && <span />}
        {err ? <div style={{ fontSize: 12, color: "var(--pink)", padding: 20 }}>{err}</div> : chart}
        <div style={{ minWidth: 0, width: "100%", maxWidth: mobile ? "none" : 300, display: "flex", flexDirection: "column", gap: 9 }}>
          {legend.length === 0 && sessions && <div style={{ fontSize: 12, color: C.muted }}>{back === 0 && view !== "week" ? "No focus yet today." : "No focus here."}</div>}
          {legend.map(([pid, v]) => (
            <div key={pid} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 12.5, color: C.soft }}>
              <i style={{ width: 9, height: 9, borderRadius: 3, background: colorOf[pid], flexShrink: 0 }} />
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nameOf[pid]}</span>
              <em style={{ fontStyle: "normal", fontFamily: "'SF Mono', monospace", color: C.muted, fontSize: 11.5 }}>{fmtDuration(v)}</em>
            </div>
          ))}
          {picked ? (
            <div style={{ marginTop: 4, padding: "9px 11px", background: "var(--raise2)", border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 12, color: C.soft, lineHeight: 1.5 }}>
              <div style={{ color: C.text, fontWeight: 500 }}>{picked.dayLabel ? `${picked.dayLabel}, ` : ""}{fmtRange(picked)} · {nameOf[picked.project_id] || "Project"}</div>
              {titleOf(picked) || "No task linked"} · {fmtDuration(picked.seconds)}
            </div>
          ) : legend.length > 0 && <div style={{ fontSize: 11, color: C.muted }}>Tap a block to see its task</div>}
          <div style={{ fontSize: 11, color: C.muted }}>
            {view === "clock" ? "Inner ring: morning · outer ring: afternoon and evening" : view === "week" ? "One ring per day, today on the outside" : null}
            {view === "day" && (
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={dial.waking} onChange={e => setWaking(e.target.checked)} style={{ accentColor: "var(--blue)", margin: 0 }} />
                Waking hours only ({hourWord(dial.wake.from)}–{hourWord(dial.wake.to)})
              </label>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ background: C.raise, border: `1px solid ${C.line}`, borderRadius: 8, padding: "12px 14px", minWidth: 0 }}>
      {/* Header: total on the left, filter and range on the right */}
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 0.6 }}>Focus</span>
        {!mobile && <><span style={totalStyle}>{sessions ? fmtDuration(b.totalSeconds) : "–"}</span><span style={{ fontSize: 12, color: C.muted }}>{sessions ? sub : ""}</span></>}
        <span style={{ flex: 1 }} />
        <span style={{ display: "inline-flex", gap: 6, alignItems: "center", alignSelf: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>{!mobile && viewButtons}{picker}{!mobile && (isDial ? dayStepper : rangeButtons)}</span>
      </div>
      {mobile && <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 4 }}><span style={totalStyle}>{sessions ? fmtDuration(b.totalSeconds) : "–"}</span><span style={{ fontSize: 12, color: C.muted }}>{sessions ? sub : ""}</span></div>}
      {mobile && <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap", alignItems: "center" }}>{viewButtons}{isDial && dayStepper}</div>}
      {mobile && !isDial && rangeButtons}

      {isDial && dialBody}

      {!isDial && prefs.range === "custom" && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
          <input type="date" value={prefs.from} max={prefs.to} onChange={e => e.target.value && update({ from: e.target.value })} style={dateInput} aria-label="From" />
          <span style={{ color: C.muted, fontSize: 11 }}>→</span>
          <input type="date" value={prefs.to} min={prefs.from} max={ymd(new Date())} onChange={e => e.target.value && update({ to: e.target.value })} style={dateInput} aria-label="To" />
        </div>
      )}

      {/* Bars */}
      {!isDial && <div onMouseLeave={() => setHover(null)} style={{ position: "relative", height, marginTop: 14, display: "flex", alignItems: "flex-end", gap, paddingBottom: AXIS }}>
        <div style={{ position: "absolute", left: 0, right: 0, bottom: AXIS, borderTop: `1px solid ${C.line}` }} />
        {[top / 2, top].map(g => (
          <div key={g} style={{ position: "absolute", left: 0, right: 0, bottom: AXIS + (g / top) * (height - AXIS - 4), borderTop: `1px dashed ${C.line2}` }}>
            <span style={{ position: "absolute", right: 0, top: -13, fontSize: 9.5, color: C.muted, fontFamily: "'SF Mono', monospace" }}>{fmtDuration(g)}</span>
          </div>
        ))}
        {err && <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontSize: 12, color: "var(--pink)" }}>{err}</div>}
        {sessions && !err && b.totalSeconds === 0 && <div style={{ position: "absolute", left: 0, right: 0, top: "35%", textAlign: "center", fontSize: 12, color: C.muted }}>{prefs.range === "today" ? "No focus yet today." : "No focus in this range."}</div>}
        {b.slots.map((s, i) => {
          const segs = Object.entries(s.byProject).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
          return (
            <div key={s.key} onMouseEnter={() => setHover(i)} onClick={() => setHover(h => (h === i ? null : i))}
              style={{ flex: 1, minWidth: 0, height: "100%", position: "relative", display: "flex", flexDirection: "column-reverse", alignItems: "center", cursor: s.seconds ? "default" : "auto" }}>
              {s.isNow && b.hourly && <div style={{ position: "absolute", top: 0, bottom: 0, left: `${(new Date().getMinutes() / 60) * 100}%`, borderLeft: "1px solid rgba(226,75,74,0.35)" }} />}
              {segs.map(([pid, v], j) => (
                <i key={pid} style={{ display: "block", width: "100%", maxWidth: barMax, height: Math.max(2, (Math.min(v, top) / top) * (height - AXIS - 4)), background: colorOf[pid] || C.sub, opacity: hover == null || hover === i ? 1 : 0.55, marginBottom: j ? 1 : 0, borderRadius: j === segs.length - 1 ? "3px 3px 1px 1px" : 1, flexShrink: 0 }} />
              ))}
              {s.label && <span style={{ position: "absolute", bottom: -AXIS + 1, left: "50%", transform: "translateX(-50%)", fontSize: 9.5, color: s.isNow && !b.hourly ? C.soft : C.muted, fontFamily: "'SF Mono', monospace", whiteSpace: "nowrap" }}>{s.label}</span>}
            </div>
          );
        })}
        {hovered && hovered.seconds > 0 && (
          <div style={{ position: "absolute", bottom: height - 8, left: `${Math.min(80, Math.max(0, ((hover + 0.5) / n) * 100 - 10))}%`, zIndex: 3, background: "var(--raise2)", border: `1px solid ${C.dim}`, borderRadius: 6, padding: "6px 9px", fontSize: 11, color: C.text, whiteSpace: "nowrap", boxShadow: "0 6px 18px rgba(0,0,0,0.4)", lineHeight: 1.5, pointerEvents: "none" }}>
            <span style={{ display: "block", fontSize: 10, color: C.muted }}>{hovered.title}</span>
            <b style={{ fontWeight: 500, fontFamily: "'SF Mono', monospace" }}>{fmtDuration(hovered.seconds)}</b>
            {" · "}{Object.entries(hovered.byProject).sort((x, y) => y[1] - x[1]).map(([pid, v]) => `${nameOf[pid] || "Project"} ${fmtDuration(v)}`).join(", ")}
          </div>
        )}
      </div>}

      {!isDial && legend.length > 0 && (
        <div style={{ display: "flex", gap: mobile ? 10 : 14, marginTop: 10, flexWrap: "wrap" }}>
          {legend.map(([pid, v]) => (
            <span key={pid} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, color: C.sub }}>
              <i style={{ width: 7, height: 7, borderRadius: 2, background: colorOf[pid] }} />{nameOf[pid]}
              {!mobile && <em style={{ fontStyle: "normal", fontFamily: "'SF Mono', monospace", color: C.soft, fontSize: 10.5 }}>{fmtDuration(v)}</em>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

const totalStyle = { fontFamily: "'SF Mono', monospace", fontSize: 20, fontWeight: 500, letterSpacing: -0.3, color: "var(--text)" };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDay = (d) => `${MON[d.getMonth()]} ${d.getDate()}`;
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const fmtWeekday = (d) => `${WD[d.getDay()]} ${MON[d.getMonth()]} ${d.getDate()}`;
const hourWord = (h) => (h % 24 === 0 ? "12 am" : h < 12 ? `${h} am` : h === 12 ? "12 pm" : `${h - 12} pm`);
const stepBtn = { padding: "3px 8px", fontSize: 12, border: "none", background: "transparent", color: "var(--soft)", cursor: "pointer", fontFamily: "inherit", lineHeight: 1.2 };

function Option({ on, onClick, label, color, value }) {
  return (
    <button role="menuitemcheckbox" aria-checked={on} onClick={onClick}
      style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "6px 8px", borderRadius: 5, fontSize: 12, color: on ? C.text : C.soft, background: "transparent", border: "none", cursor: "pointer", textAlign: "left", fontFamily: "inherit" }}
      onMouseEnter={e => { e.currentTarget.style.background = C.line2; }} onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}>
      <span style={{ width: 13, height: 13, borderRadius: 3, border: `1px solid ${on ? C.title : C.dim}`, background: on ? C.title : "transparent", display: "grid", placeItems: "center", fontSize: 9, color: "var(--bg)", flexShrink: 0 }}>{on ? "✓" : ""}</span>
      {color && <i style={{ width: 7, height: 7, borderRadius: "50%", background: color, flexShrink: 0 }} />}
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
      {value && <em style={{ fontStyle: "normal", fontFamily: "'SF Mono', monospace", fontSize: 10.5, color: C.muted }}>{value}</em>}
    </button>
  );
}
