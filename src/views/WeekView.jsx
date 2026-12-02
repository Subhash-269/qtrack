import { useState, useEffect } from "react";
import { meetingPomodoros, dayCapacity } from "../../supabase/functions/_shared/week.js";
import * as db from "../storage";
import TaskDetailsPanel from "../components/TaskDetailsPanel";
import { projectColor } from "../components/projectColors";
import { addDays, weekOf } from "../../supabase/functions/_shared/week.js";

// Week: plan tasks onto days. Each task can have a planned day (when to work on it), separate
// from its deadline. Drag cards between days (desktop) or set "Plan for" in the task panel.
// Each day shows planned pomodoros against the daily goal. See docs/proposals/week-plan.

const pad = (n) => String(n).padStart(2, "0");
const localYmd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayParts = (s) => { const d = new Date(s + "T00:00:00"); return { dow: DOW[d.getDay()], day: d.getDate(), mon: MON[d.getMonth()] }; };
const est = (r) => r.estimated_pomodoros || 0;
const isDone = (r) => (r.kind === "test" ? r.status === "pass" : ["done", "skipped", "fixed", "verified", "wont_fix"].includes(r.status));
const fmtTime = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${pad(m)}`; };

const card = { background: "var(--raise2)", border: "1px solid var(--line)", borderRadius: 6, padding: "6px 8px", display: "flex", flexDirection: "column", gap: 4, cursor: "pointer", minWidth: 0 };
const meta = { display: "flex", alignItems: "center", gap: 5, fontSize: 10.5, color: "var(--muted)", minWidth: 0 };
const btn = { border: "1px solid var(--dim)", borderRadius: 6, padding: "3px 10px", fontSize: 12, color: "var(--soft)", background: "transparent", cursor: "pointer", fontFamily: "inherit" };

export default function WeekView({ onOpenMeeting, projects, activeProjectId, dailyGoal, weekStart, mobile, onStart, onOpenItem, onReload, refreshOn }) {
  const today = localYmd();
  const [anchor, setAnchor] = useState(today);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(null);         // item shown in the details panel
  const [adding, setAdding] = useState(null);     // day (or "none") with an open quick-add box
  const [draft, setDraft] = useState("");
  const [dragId, setDragId] = useState(null);
  const [over, setOver] = useState(null);

  const load = () => db.getWeekData(anchor, weekStart).then(d => { setData(d); setErr(null); }).catch(e => { console.error("Week:", e); setErr(e.message || "Couldn't load the week"); });
  useEffect(() => { load(); }, [anchor, weekStart, ...(refreshOn || [])]); // eslint-disable-line react-hooks/exhaustive-deps

  const goal = dailyGoal || 8;
  const pname = Object.fromEntries(projects.map(p => [p.id, p.name]));
  const pcolor = Object.fromEntries(projects.map(p => [p.id, projectColor(p)]));
  const wk = weekOf(anchor, weekStart);
  const isThisWeek = today >= wk.start && today <= wk.end;
  const all = data ? [...data.unplanned, ...data.days.flatMap(d => d.items)] : [];
  const totalPlanned = data ? data.days.reduce((a, d) => a + d.items.reduce((x, r) => x + est(r), 0), 0) : 0;
  const changed = () => { load(); onReload?.(); };

  const move = async (key, day) => {
    const it = all.find(r => r.kind + r.id === key);
    if (!it || (it.planned_for || null) === (day || null)) return;
    // Optimistic: move the card now, then save
    setData(d => {
      const strip = (list) => list.filter(r => r.kind + r.id !== key);
      const moved = { ...it, planned_for: day };
      return { ...d, unplanned: day ? strip(d.unplanned) : [moved, ...strip(d.unplanned)], days: d.days.map(x => ({ ...x, items: x.date === day ? [...strip(x.items), moved] : strip(x.items) })) };
    });
    try { await db.setPlannedFor(it.kind, it.id, day); changed(); } catch (e) { alert("Couldn't move it: " + (e.message || e)); load(); }
  };

  const addTask = async (day) => {
    const t = draft.trim(); setDraft(""); setAdding(null);
    if (!t || !activeProjectId) return;
    try { await db.createQuickTask(activeProjectId, t, day === "none" ? null : day); changed(); } catch (e) { alert("Couldn't add the task: " + (e.message || e)); }
  };

  // Render helpers (plain functions, not components, so inputs keep focus between renders)
  const cardEl = (r) => (
    <div key={r.kind + r.id} draggable={!mobile} onDragStart={(e) => { setDragId(r.kind + r.id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { setDragId(null); setOver(null); }}
      onClick={() => setOpen(r)} title={r.title}
      style={{ ...card, opacity: isDone(r) ? 0.5 : dragId === r.kind + r.id ? 0.4 : 1 }}>
      <span style={{ fontSize: 12, color: "var(--title)", lineHeight: 1.3, textDecoration: isDone(r) ? "line-through" : "none", wordBreak: "break-word" }}>{r.title}</span>
      <span style={meta}>
        <i style={{ width: 6, height: 6, borderRadius: "50%", background: pcolor[r.project_id] || "var(--sub)", flexShrink: 0 }} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pname[r.project_id] || ""}</span>
        {r.kind === "test" && <span>· test</span>}
        <span style={{ marginLeft: "auto", fontFamily: "'SF Mono', monospace" }}>{est(r) || ""}</span>
      </span>
      {r.due_date && !isDone(r) && r.due_date <= wk.end && <span style={{ fontSize: 10.5, color: "var(--amber)" }}>{r.due_date < today ? "overdue" : r.due_date === today ? "due today" : `due ${dayParts(r.due_date).dow}`}</span>}
    </div>
  );

  const addBox = (day) => adding === day
    ? <input autoFocus value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter") addTask(day); if (e.key === "Escape") { setAdding(null); setDraft(""); } }} onBlur={() => addTask(day)}
        placeholder={`New task in ${pname[activeProjectId] || "project"}…`} style={{ fontSize: 12, padding: "5px 7px", borderRadius: 6, border: "1px solid var(--dim)", background: "var(--surface)", color: "var(--text)", outline: "none", fontFamily: "inherit", minWidth: 0 }} />
    : <button onClick={() => { setAdding(day); setDraft(""); }} style={{ fontSize: 11, color: "var(--muted)", border: "1px dashed var(--line)", borderRadius: 6, padding: "4px 7px", background: "transparent", cursor: "pointer", textAlign: "left", fontFamily: "inherit" }}>+ Add</button>;

  const dropProps = (day) => mobile ? {} : {
    onDragOver: (e) => { if (dragId) { e.preventDefault(); setOver(day); } },
    onDragLeave: () => setOver(o => (o === day ? null : o)),
    onDrop: (e) => { e.preventDefault(); const k = dragId; setDragId(null); setOver(null); move(k, day === "none" ? null : day); },
  };

  const dayEl = (d) => {
    const p = dayParts(d.date);
    const planned = d.items.reduce((a, r) => a + est(r), 0);
    const doneN = d.items.filter(isDone).length;
    const meets = (data?.meetings || []).filter(m => m.meeting_date === d.date);
    // Meetings take their share of the goal first (30 min each = 1 pomodoro)
    const meetP = Math.min(goal, meetingPomodoros(meets)), room = dayCapacity(goal, meets);
    const overBy = planned - room;
    const isToday = d.date === today, past = d.date < today;
    const dues = (data?.deadlines || []).filter(r => r.due_date === d.date && r.planned_for !== d.date);
    return (
      <div key={d.date} {...dropProps(d.date)} style={{ background: over === d.date ? "var(--raise2)" : "var(--surface)", border: `1px solid ${over === d.date ? "var(--dim)" : isToday ? "var(--dim)" : "var(--line)"}`, boxShadow: isToday ? "inset 0 2px 0 var(--red)" : "none", borderRadius: 8, padding: 8, display: "flex", flexDirection: "column", gap: 6, minWidth: 0, opacity: past && !isToday ? 0.7 : 1 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <b style={{ fontSize: 12.5, fontWeight: 600, color: "var(--title)" }}>{p.dow} {p.day}</b>
          <span style={{ fontSize: 10.5, color: "var(--muted)" }}>{isToday ? "today" : past && d.items.length && doneN === d.items.length ? "done" : ""}</span>
        </div>
        <div title={meetP ? `Meetings use ${meetP} of your ${goal} pomodoros, leaving room for ${room}` : undefined} style={{ height: 5, borderRadius: 3, background: "var(--line)", overflow: "hidden", display: "flex" }}>
          {meetP > 0 && <i style={{ display: "block", height: "100%", width: `${(meetP / goal) * 100}%`, background: "var(--purple)" }} />}
          <i style={{ display: "block", height: "100%", width: `${Math.min(100 - (meetP / goal) * 100, (planned / goal) * 100)}%`, background: overBy > 0 ? "var(--amber)" : "var(--green)" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "'SF Mono', monospace", fontSize: 10.5, color: overBy > 0 ? "var(--amber)" : "var(--muted)" }}>
          <span>{planned} of {room}{meetP > 0 ? " free" : ""}</span><span>{overBy > 0 ? `over by ${overBy}` : doneN ? `${doneN} done` : ""}</span>
        </div>
        {meets.map(m => <span key={m.id} role="button" tabIndex={0} onClick={() => onOpenMeeting?.(m.id)} onKeyDown={e => { if (e.key === "Enter") onOpenMeeting?.(m.id); }} style={{ cursor: "pointer", fontSize: 10.5, color: "var(--purple)", background: "var(--tint-purple-bg)", border: "1px solid var(--tint-purple-bd)", borderRadius: 5, padding: "3px 6px" }}>◎ {fmtTime(m.start_time)} {m.title}</span>)}
        {d.items.map(cardEl)}
        {addBox(d.date)}
        {dues.length > 0 && <div style={{ marginTop: "auto", borderTop: "1px dashed var(--line)", paddingTop: 5, display: "flex", flexDirection: "column", gap: 2 }}>
          {dues.map(r => <span key={r.kind + r.id} style={{ fontSize: 10.5, color: "var(--amber)" }}>⚑ due: {r.title}{r.planned_for ? "" : " (not planned)"}</span>)}
        </div>}
      </div>
    );
  };

  const tray = data && (
    <div {...dropProps("none")} style={{ background: over === "none" ? "var(--raise2)" : "var(--surface)", border: `1px solid ${over === "none" ? "var(--dim)" : "var(--line)"}`, borderRadius: 8, padding: 8, display: "flex", flexDirection: "column", gap: 6, minWidth: 0, overflowY: mobile ? "visible" : "auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><b style={{ fontSize: 12.5, fontWeight: 600, color: "var(--soft)" }}>Not planned</b><span style={{ fontSize: 10.5, color: "var(--muted)" }}>{data.unplanned.length}</span></div>
      {!mobile && <span style={{ fontSize: 10.5, color: "var(--muted)", lineHeight: 1.4 }}>Drag onto a day. Sorted by deadline.</span>}
      {addBox("none")}
      {data.unplanned.map(cardEl)}
    </div>
  );

  const range = `${dayParts(wk.start).mon} ${dayParts(wk.start).day} – ${dayParts(wk.end).mon} ${dayParts(wk.end).day}`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, height: mobile ? "auto" : "calc(100vh - 150px)", minHeight: mobile ? 0 : 480, paddingRight: open && !mobile ? 400 : 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", gap: 4 }}>
          <button aria-label="Previous week" onClick={() => setAnchor(addDays(wk.start, -7))} style={btn}>‹</button>
          <button onClick={() => setAnchor(today)} disabled={isThisWeek} style={{ ...btn, opacity: isThisWeek ? 0.5 : 1 }}>This week</button>
          <button aria-label="Next week" onClick={() => setAnchor(addDays(wk.start, 7))} style={btn}>›</button>
        </span>
        <span style={{ fontSize: 12.5, color: "var(--sub)" }}>{range}</span>
        <span style={{ flex: 1 }} />
        <span style={{ fontFamily: "'SF Mono', monospace", fontSize: 12, color: "var(--sub)" }}>planned <b style={{ color: "var(--text)", fontWeight: 500 }}>{totalPlanned}</b> / {goal * 7} pomodoros</span>
        <button onClick={() => { setAdding("none"); setDraft(""); }} style={{ ...btn, background: "var(--title)", color: "var(--surface)", borderColor: "var(--title)", fontWeight: 500 }}>+ Task</button>
      </div>
      {err && <div style={{ fontSize: 12, color: "var(--pink)" }}>{err} <button onClick={load} style={btn}>Retry</button></div>}
      {!data ? <div style={{ fontSize: 12, color: "var(--muted)" }}>Loading…</div> : mobile ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {data.days.map(dayEl)}
          {tray}
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "200px repeat(7, minmax(0, 1fr))", gap: 8, alignItems: "stretch" }}>
          {tray}
          {data.days.map(dayEl)}
        </div>
      )}

      {open && <TaskDetailsPanel key={open.kind + open.id} item={open} projects={projects} mobile={mobile}
        onClose={() => setOpen(null)} onStart={(kind, item) => onStart(kind, item)} onChanged={changed}
        onFinish={() => { setOpen(null); changed(); }}
        onOpenInProject={(kind, item) => { setOpen(null); onOpenItem(kind, item); }} />}
    </div>
  );
}
