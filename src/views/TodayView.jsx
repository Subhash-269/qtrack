import { useState, useEffect, useRef } from "react";
import * as db from "../storage";
import TaskDetailsPanel from "../components/TaskDetailsPanel";
import ReplanDialog from "../components/ReplanDialog";
import { EveningCard } from "../components/JournalCards";
import PlanDay from "../components/PlanDay";
import { meetingPomodoros, dayCapacity } from "../../supabase/functions/_shared/week.js";
import { ymdLocal } from "../journal";
import { FocusDial } from "../components/FocusDial";
import { chartSettings, sessionSpans } from "../components/focusDialData";
import { projectColor } from "../components/projectColors";

// Today: the default screen. What's running, what's next, what's due, today's meetings
// and quick scribbles, across every project.

const FMT = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
const SC = { work: "#E24B4A", short_break: "#5DCAA5", long_break: "#378ADD" };
const KIND = {
  bug: { label: "bug", bg: "var(--tint-red-bg)", text: "var(--pink)", border: "var(--tint-red-bd)" },
  todo: { label: "todo", bg: "var(--surface)", text: "var(--soft)", border: "var(--line)" },
  test: { label: "test", bg: "var(--tint-blue-bg)", text: "var(--blue)", border: "var(--tint-blue-bd)" },
};
const kindOf = (item) => item.kind === "test" ? KIND.test : item.type === "bug" ? KIND.bug : KIND.todo;
const daysBetween = (a, b) => Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000);
const fmtTime = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

const card = { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, padding: "12px 14px", minWidth: 0 };
const label = { fontSize: 10, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.6, display: "flex", justifyContent: "space-between", marginBottom: 6 };
const row = { display: "flex", alignItems: "center", gap: 8, padding: "7px 0", borderBottom: "1px solid var(--line2)", fontSize: 12, minWidth: 0 };
const title = { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--title)" };
const iconBtn = { width: 22, height: 22, borderRadius: 5, border: "1px solid var(--line)", background: "transparent", color: "var(--sub)", cursor: "pointer", fontSize: 9, display: "grid", placeItems: "center", flexShrink: 0, padding: 0 };
const btn = (primary) => ({ padding: "6px 14px", borderRadius: 6, fontSize: 12, fontWeight: 500, background: primary ? "var(--title)" : "transparent", color: primary ? "var(--surface)" : "var(--soft)", border: primary ? "none" : "1px solid var(--dim)", cursor: "pointer" });

const Chip = ({ c, children }) => (<span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 4, background: c.bg, color: c.text, border: `1px solid ${c.border}`, whiteSpace: "nowrap", flexShrink: 0 }}>{children}</span>);
const Empty = ({ children }) => (<div style={{ fontSize: 12, color: "var(--muted)", padding: "8px 0" }}>{children}</div>);

function Ring({ size, stroke, left, total, color }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, p = total > 0 ? left / total : 0;
  return (<svg width={size} height={size} style={{ transform: "rotate(-90deg)", flexShrink: 0 }}><circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: "var(--line)" }} strokeWidth={stroke} /><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeDasharray={c} strokeDashoffset={c * (1 - p)} strokeLinecap="round" /></svg>);
}

export default function TodayView({ projects, activeProjectId, tmr, taskName, onStart, onPause, onResume, onDone, onOpenFocus, onFocusMeeting, onAddScribble, onOpenItem, onReload, onQuickStart, onKeepGoing, onQuickStop, onProjectAdded, onOpenJournal, onOpenMeeting, onOpenInbox, quoteSource, showJournal = true, dailyGoal = 8, focusToday, daySessions = [], roomNow, onOpenRoom, mobile, refreshOn }) {
  const [data, setData] = useState(null);
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1180px)").matches);
  useEffect(() => { const mq = window.matchMedia("(min-width: 1180px)"); const on = () => setWide(mq.matches); mq.addEventListener("change", on); return () => mq.removeEventListener("change", on); }, []);
  const [err, setErr] = useState(null);
  const [scribble, setScribble] = useState("");
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(null);   // { list: "queue" | "due", item } shown in the details panel
  const [toast, setToast] = useState(null); // { text, undo }
  const [replanning, setReplanning] = useState(null); // items being replanned
  const [quickAdd, setQuickAdd] = useState(false);
  const [quickText, setQuickText] = useState("");

  const [openTasks, setOpenTasks] = useState([]); // every open task, for "not planned for today"
  const [showOthers, setShowOthers] = useState(false);
  const load = () => {
    db.getTodayAcrossProjects().then(d => { setData(d); setErr(null); }).catch(e => { console.error("Today:", e); setErr(e.message || "Couldn't load today"); });
    db.getOpenTasks().then(setOpenTasks).catch(() => setOpenTasks([]));
  };
  // Refetch when the active project's data reloads or the timer changes task/state
  useEffect(() => { load(); }, refreshOn); // eslint-disable-line react-hooks/exhaustive-deps

  const pname = Object.fromEntries(projects.map(p => [p.id, p.name]));
  const multi = projects.length > 1;
  const proj = (id) => multi && pname[id] ? <span style={{ fontSize: 10, color: "var(--muted)", whiteSpace: "nowrap", flexShrink: 0, maxWidth: 110, overflow: "hidden", textOverflow: "ellipsis" }}>{pname[id]}</span> : null;

  // Toasts disappear on their own
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 8000); return () => clearTimeout(t); }, [toast]);

  // Leftovers: overdue items and plans from earlier days that didn't happen (one entry per item)
  const keyOf = (r) => r.kind + r.id;
  const uniq = (rows) => { const seen = new Set(); return rows.filter(r => !seen.has(keyOf(r)) && seen.add(keyOf(r))); };
  // Planned for today wins: an overdue task you planned for today shows in Up next (marked late), not here
  const earlier = uniq([...(data?.due || []).filter(it => it.due_date < data.today), ...(data?.slipped || [])]).filter(it => it.planned_for !== data?.today);
  const earlierKeys = new Set(earlier.map(keyOf));
  const dueToday = (data?.due || []).filter(it => it.due_date >= data.today || it.planned_for === data.today);
  // Up next: what's planned for today first, then the queue
  // Up next = planned for today (your order first), plus anything due today
  const upNextBase = uniq([...(data?.queue || []).map(q => q.item), ...(data?.planned || []), ...dueToday]).filter(r => !earlierKeys.has(keyOf(r)));
  // Drag ⋮⋮ to reorder (mouse or touch); the new order is saved as the queue
  const [dragOrder, setDragOrder] = useState(null); // keys while dragging or saving
  const [dragKey, setDragKey] = useState(null);
  const dragRef = useRef(null);
  const upNext = dragOrder ? dragOrder.map(k => upNextBase.find(r => keyOf(r) === k)).filter(Boolean) : upNextBase;
  const startDrag = (e, key) => {
    e.preventDefault();
    const keys = upNextBase.slice(0, 12).map(keyOf);
    dragRef.current = { key, keys };
    setDragOrder(keys); setDragKey(key);
    const move = (ev) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-upnext]");
      const d = dragRef.current; if (!el || !d) return;
      const over = el.getAttribute("data-upnext"); if (over === d.key) return;
      const next = d.keys.filter(k => k !== d.key); next.splice(next.indexOf(over) + (d.keys.indexOf(over) > d.keys.indexOf(d.key) ? 1 : 0), 0, d.key);
      d.keys = next; setDragOrder(next);
    };
    const up = async () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      const d = dragRef.current; dragRef.current = null; setDragKey(null);
      const top = d.keys.map(k => upNextBase.find(r => keyOf(r) === k)).filter(Boolean);
      if (top.map(keyOf).join() === upNextBase.slice(0, 12).map(keyOf).join()) { setDragOrder(null); return; }
      const rows = [...top, ...upNextBase.slice(12)]; // the whole list, so nothing keeps an old position
      try { await db.setUpNextOrder(rows, data?.queue); await load(); } catch (err) { alert("Couldn't save the order: " + (err.message || err)); }
      setDragOrder(null);
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const lists = { queue: upNext.slice(0, 12), due: dueToday.slice(0, 8), earlier: earlier.slice(0, 8), others: openTasks };
  const refDate = (it) => (it.due_date && it.due_date < data.today ? it.due_date : it.planned_for || it.due_date);
  const fromText = (d) => { const n = daysBetween(d, data.today); if (n === 1) return "from yesterday"; const dt = new Date(d + "T00:00:00"); return n < 7 ? `from ${dt.toLocaleDateString("en-US", { weekday: "short" })}` : `from ${dt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`; };
  const quickTarget = lists.queue[0] || lists.due[0] || lists.earlier[0] || null;
  const openItem = (list, item) => setOpen({ list, item });
  const isOpen = (list, item) => open && open.list === list && open.item.id === item.id;
  const step = (dir) => {
    if (!open) return null;
    const l = lists[open.list], i = l.findIndex(x => x.id === open.item.id), n = l[i + dir];
    return i >= 0 && n ? () => setOpen({ list: open.list, item: n }) : null;
  };
  const changed = () => { load(); onReload?.(); };
  // ○ at the start of a row: mark done (tasks) or passing (test cases), with Undo
  const markDone = async (it) => {
    const prev = it.status, status = it.kind === "test" ? "pass" : "done";
    try { await (it.kind === "test" ? db.updateTestStatus(it.id, status) : db.updateIssueStatus(it.id, status)); finished(it, status, prev); }
    catch (e) { alert("Couldn't mark it done: " + (e.message || e)); }
  };
  const doneBox = (it) => <button aria-label={`Mark "${it.title}" done`} title="Mark done" onClick={() => markDone(it)} style={{ width: 16, height: 16, borderRadius: "50%", border: "1.5px solid var(--dim)", background: "transparent", cursor: "pointer", flexShrink: 0, padding: 0 }} />;
  // Quick add: a task in the active project, planned for today
  // Quick add goes to the project picked beside the box: the one open in the sidebar unless you change it
  const [quickProj, setQuickProj] = useState(null);
  const addQuick = async () => {
    const t = quickText.trim(); setQuickText(""); setQuickAdd(false);
    if (!t) return;
    try {
      let pid = quickProj || activeProjectId;
      if (!pid) { const inbox = await db.ensureInbox(); if (!projects.some(p => p.id === inbox.id)) onProjectAdded?.(inbox); pid = inbox.id; }
      await db.createQuickTask(pid, t, data?.today || null); changed();
    } catch (e) { alert("Couldn't add the task: " + (e.message || e)); }
  };
  const finished = (row, status, prev) => {
    setOpen(null); changed();
    const word = status === "skipped" ? "Skipped" : status === "pass" ? "Marked as passing" : "Marked done";
    setToast({
      text: `${word}: ${row.title}`,
      undo: async () => {
        setToast(null);
        try { await (row.kind === "test" ? db.updateTestStatus(row.id, prev) : db.updateIssueStatus(row.id, prev)); changed(); }
        catch (e) { alert("Couldn't undo: " + (e.message || e)); }
      },
    });
  };
  const titleBtn = (list, item) => ({ ...title, cursor: "pointer", ...(isOpen(list, item) ? { color: "var(--text)", textDecoration: "underline", textDecorationColor: "var(--dim)", textUnderlineOffset: 3 } : null) });
  const rowStyle = (list, item) => isOpen(list, item) ? { ...row, background: "var(--raise2)", margin: "0 -8px", padding: "7px 8px", borderRadius: 6, boxShadow: "inset 2px 0 0 var(--blue)" } : row;

  const saveScribble = async () => {
    const t = scribble.trim(); if (!t || saving) return;
    setSaving(true);
    try { await onAddScribble(t); setScribble(""); await load(); } catch (e) { console.error(e); alert("Couldn't save the scribble."); }
    setSaving(false);
  };

  const running = tmr.st !== "idle";
  const quick = running && tmr.type === "work" && tmr.total === 300;
  const paused = tmr.st === "paused";
  const color = paused ? "var(--amber)" : SC[tmr.type];
  const nowName = taskName || (tmr.type === "work" ? "Focus session" : "Break");

  // Room timer replaces the idle solo timer in Now while you're in a focus room
  const nowCard = roomNow && tmr.st === "idle" ? (
    <div style={{ ...card, display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
      <div onClick={onOpenRoom} title="Open room" style={{ position: "relative", width: 64, height: 64, cursor: "pointer" }}>
        <Ring size={64} stroke={4} left={roomNow.left} total={roomNow.total} color={roomNow.phase === "work" ? "var(--purple)" : SC.short_break} />
        <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontFamily: "'SF Mono', monospace", fontSize: 13, color: "var(--text)" }}>{FMT(roomNow.left)}</span>
      </div>
      <div style={{ flex: 1, minWidth: 160 }}>
        <div style={label}><span>Now · {roomNow.name} room{roomNow.running ? "" : " · waiting"}</span></div>
        <div style={{ fontSize: 14, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{roomNow.task || (roomNow.phase === "work" ? "Focusing together" : "Break together")}</div>
      </div>
      <button onClick={onOpenRoom} style={btn(false)}>Open room</button>
    </div>
  ) : (
<div style={{ ...card, display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
        {tmr.quickDone && !running ? (<>
          <div onClick={onOpenFocus} title="Open Focus" style={{ position: "relative", width: 64, height: 64, cursor: "pointer" }}>
            <Ring size={64} stroke={4} left={1} total={1} color="var(--green)" />
            <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontFamily: "'SF Mono', monospace", fontSize: 13, color: "var(--green)" }}>5:00</span>
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={label}><span>5 minutes done{taskName ? ` · ${taskName}` : ""}</span></div>
            <div style={{ fontSize: 14, color: "var(--text)" }}>Keep going?</div>
            <div style={{ fontSize: 11.5, color: "var(--sub)", marginTop: 3 }}>You are already in it. Or stop here, 5 min logged.</div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={onKeepGoing} style={btn(true)}>+20 min</button>
            <button onClick={onQuickStop} style={btn(false)}>Stop</button>
          </div>
        </>) : running ? (<>
          <div onClick={onOpenFocus} title="Open Focus" style={{ position: "relative", width: 64, height: 64, cursor: "pointer" }}>
            <Ring size={64} stroke={4} left={tmr.left} total={tmr.total} color={color} />
            <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontFamily: "'SF Mono', monospace", fontSize: 13, color }}>{paused ? "II" : FMT(tmr.left)}</span>
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={label}><span>Now · {quick ? <>just starting <span style={{ fontSize: 10, padding: "0 6px", borderRadius: 10, background: "var(--tint-green-bg)", color: "var(--green)", border: "1px solid var(--tint-green-bd)", textTransform: "none", letterSpacing: 0 }}>5 min</span></> : tmr.type === "work" ? `Focus ${Math.min(tmr.done + 1, 4)} of 4` : "Break"}{paused ? " · paused" : ""}</span></div>
            <div onClick={onOpenFocus} style={{ fontSize: 14, color: "var(--text)", cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nowName}</div>
            {paused && tmr.pauseReason && <div style={{ fontSize: 11, color: "var(--amber)", marginTop: 3 }}>{tmr.pauseReason}</div>}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {paused ? <button onClick={onResume} style={btn(true)}>Resume</button> : <button onClick={onPause} style={btn(true)}>Pause</button>}
            {tmr.type === "work" && tmr.tId && <button onClick={onDone} style={btn(false)}>✓ Done</button>}
            <button onClick={onOpenFocus} style={btn(false)}>Open</button>
          </div>
        </>) : (<>
          <div onClick={onOpenFocus} title="Open Focus" style={{ position: "relative", width: 64, height: 64, cursor: "pointer" }}>
            <Ring size={64} stroke={4} left={0} total={1} color="var(--line)" />
            <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontFamily: "'SF Mono', monospace", fontSize: 13, color: "var(--muted)" }}>{FMT(tmr.total || 1500)}</span>
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={label}><span>Now</span></div>
            <div style={{ fontSize: 13, color: "var(--sub)" }}>{quickTarget ? <>Nothing running. Too much for a full pomodoro? Start <span style={{ color: "var(--title)" }}>{quickTarget.title}</span> for 5 minutes.</> : "Nothing running. Too much for a full pomodoro? Five minutes counts."}</div>
          </div>
          <button onClick={() => onQuickStart(quickTarget?.kind, quickTarget)} style={btn(true)}>Just start · 5 min</button>
        </>)}
      </div>
  );
  const planCandidates = data ? uniq([
    ...earlier.map(it => ({ ...it, reason: "from earlier" })),
    ...openTasks.filter(t => !new Set([...upNextBase, ...earlier].map(keyOf)).has(keyOf(t)) && projects.some(p => p.id === t.project_id && !p.archived_at)).map(t => ({ ...t, reason: t.due_date ? `due ${new Date(t.due_date + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "not planned" })),
  ]) : [];
  const planDay = showJournal && data ? <PlanDay date={ymdLocal()} source={quoteSource} mobile={mobile} candidates={planCandidates} plannedCount={upNextBase.length} pname={pname} existingTitles={new Set(upNextBase.map(r => r.title.trim().toLowerCase()))}
    onAddTask={async (t) => { try { let pid = activeProjectId; if (!pid) { const inbox = await db.ensureInbox(); if (!projects.some(p => p.id === inbox.id)) onProjectAdded?.(inbox); pid = inbox.id; } await db.createQuickTask(pid, t, data?.today || ymdLocal()); changed(); return true; } catch (e) { alert("Couldn't add the task: " + (e.message || e)); return false; } }}
    onPlan={async (items) => { try { await Promise.all(items.map(it => db.setPlannedFor(it.kind, it.id, data.today))); changed(); } catch (e) { alert("Couldn't plan them: " + (e.message || e)); } }} /> : null;
  const dialPrefs = chartSettings();
  const focusBar = !focusToday ? null : dialPrefs.todayDial ? (() => {
    // A small 24-hour dial: each block a session at the time it happened; the running one in amber
    const now = new Date(), dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const nowH = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
    const liveSec = tmr?.st === "running" && tmr.type === "work" ? Math.max(0, tmr.total - tmr.left) : 0;
    const colorOf = Object.fromEntries(projects.map(p => [p.id, projectColor(p)]));
    const nameOf = Object.fromEntries(projects.map(p => [p.id, p.name]));
    const m = Math.round(focusToday.seconds / 60);
    return (
      <div style={card}>
        <div style={label}><span>Today's focus</span></div>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <FocusDial compact size={92} spans={sessionSpans(daySessions, dayStart)} colorOf={colorOf} nameOf={nameOf} nowH={nowH}
            live={liveSec > 30 ? { from: Math.max(0, nowH - liveSec / 3600), to: nowH } : null} wake={{ on: false, ...dialPrefs.wake }} ariaLabel="Today's focus across the day" />
          <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span style={{ fontSize: 20, fontWeight: 500, color: "var(--text)", fontFamily: "'SF Mono', monospace" }}>{m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`}</span>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{focusToday.pomodoros} of {dailyGoal} pomodoros</span>
            {liveSec > 30 && <span style={{ fontSize: 12, color: "var(--amber)" }}>● running: {Math.floor(liveSec / 60)} min so far</span>}
            <button onClick={onOpenFocus} style={{ background: "none", border: "none", padding: 0, marginTop: 2, fontSize: 11, color: "var(--muted)", cursor: "pointer", textAlign: "left", fontFamily: "inherit" }}>See the full chart in Focus →</button>
          </div>
        </div>
      </div>
    );
  })() : (
    <div style={card}>
      <div style={label}><span>Today's focus</span><span style={{ textTransform: "none", letterSpacing: 0 }}>{Math.round(focusToday.seconds / 60)} min · {focusToday.pomodoros} of {dailyGoal}</span></div>
      <div style={{ height: 5, borderRadius: 3, background: "var(--line)", overflow: "hidden" }}><i style={{ display: "block", height: "100%", width: `${Math.min(100, (focusToday.pomodoros / dailyGoal) * 100)}%`, background: "var(--green)" }} /></div>
      <button onClick={onOpenFocus} style={{ background: "none", border: "none", padding: 0, marginTop: 4, fontSize: 11, color: "var(--muted)", cursor: "pointer", textAlign: "left", fontFamily: "inherit" }}>See the full chart in Focus →</button>
    </div>
  );
  const two = wide && !mobile && !open;
  const evening = showJournal && new Date().getHours() >= 17 ? <EveningCard date={ymdLocal()} source={quoteSource} mobile={!two} leftovers={(data?.planned || []).filter(it => !earlierKeys.has(keyOf(it)))} onReplan={() => setReplanning((data?.planned || []).filter(it => !earlierKeys.has(keyOf(it))))} onOpenJournal={onOpenJournal} /> : null;
  const errBox = err ? <div style={{ ...card, color: "var(--pink)", fontSize: 12 }}>Couldn't load Today: {err} <button onClick={load} style={{ ...btn(false), marginLeft: 8, padding: "2px 10px" }}>Retry</button></div> : null;
  const earlierCard = (lists.earlier.length > 0 && (
        <div style={{ ...card, background: "color-mix(in srgb, var(--amber) 6%, var(--surface))", borderColor: "color-mix(in srgb, var(--amber) 22%, var(--surface))" }}>
          <div style={{ ...label, alignItems: "center" }}><span style={{ color: "var(--amber)" }}>From earlier · {earlier.length}</span>
            <button onClick={() => setReplanning(earlier)} style={{ ...btn(false), padding: "3px 10px", fontSize: 11.5, textTransform: "none", letterSpacing: 0 }}>Replan</button></div>
          {lists.earlier.map(it => (<div key={it.kind + it.id} style={rowStyle("earlier", it)}>
            {doneBox(it)}<button title="Start focus" onClick={() => onStart(it.kind, it)} style={iconBtn}>▶</button>
            <span title="Show details" onClick={() => openItem("earlier", it)} style={titleBtn("earlier", it)}>{it.title}</span>
            {proj(it.project_id)}
            <span style={{ fontSize: 10, color: "var(--amber)", whiteSpace: "nowrap" }}>{fromText(refDate(it))}</span>
          </div>))}
        </div>
      ));
  const upNextCard = (<div style={card}>
          <div style={{ ...label, alignItems: "center" }}><span>Up next · planned for today</span>
            <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>{upNext.length || ""}
              <button onClick={() => setQuickAdd(v => !v)} title="Add a task for today" style={{ ...iconBtn, width: "auto", padding: "0 7px", fontSize: 11, textTransform: "none", letterSpacing: 0 }}>+ Task</button></span></div>
          {quickAdd && <div style={{ display: "flex", gap: 6, margin: "2px 0 4px" }}>
            <input autoFocus aria-label="New task for today" value={quickText} onChange={e => setQuickText(e.target.value)} onKeyDown={e => { if (e.key === "Enter") addQuick(); if (e.key === "Escape") { setQuickAdd(false); setQuickText(""); } }}
              placeholder="New task for today… Enter adds" style={{ flex: 1, minWidth: 0, boxSizing: "border-box", padding: "7px 10px", borderRadius: 6, fontSize: 12, background: "var(--bg)", color: "var(--text)", border: "1px solid var(--dim)", outline: "none", fontFamily: "inherit" }} />
            <select aria-label="Project for the new task" value={quickProj || activeProjectId || ""} onChange={e => setQuickProj(e.target.value)} style={{ maxWidth: 140, padding: "6px 8px", borderRadius: 6, fontSize: 12, background: "var(--bg)", color: "var(--soft)", border: "1px solid var(--dim)", fontFamily: "inherit" }}>
              {projects.filter(p => !p.archived_at).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>}
          {!data ? <Empty>Loading…</Empty> : upNext.length === 0 ? <Empty>Nothing lined up. Plan tasks for today in Week, or add one here.</Empty> :
            lists.queue.map(item => {
              const isNow = running && tmr.tId === item.id;
              const dragging = dragKey === keyOf(item);
              return (<div key={item.kind + item.id} data-upnext={keyOf(item)} style={{ ...rowStyle("queue", item), opacity: dragging ? 0.55 : 1 }}>
                <span aria-label="Drag to reorder" title="Drag to reorder" onPointerDown={e => startDrag(e, keyOf(item))} style={{ cursor: "grab", touchAction: "none", color: "var(--muted)", fontSize: 13, padding: "0 2px", userSelect: "none", lineHeight: 1 }}>⋮⋮</span>
                {doneBox(item)}<button title="Start focus" onClick={() => onStart(item.kind, item)} style={{ ...iconBtn, color: isNow ? "var(--red)" : "var(--sub)" }}>{isNow ? "●" : "▶"}</button>
                <span title="Show details" onClick={() => openItem("queue", item)} style={titleBtn("queue", item)}>{item.title}</span>
                {proj(item.project_id)}
                {item.due_date && data && item.due_date <= data.today ? <Chip c={{ bg: "var(--tint-amber-bg)", text: "var(--amber)", border: "var(--tint-amber-bd)" }}>{item.due_date < data.today ? `${daysBetween(item.due_date, data.today)}d over` : "due today"}</Chip> : <Chip c={kindOf(item)}>{kindOf(item).label}</Chip>}
              </div>);
            })}
        </div>);
  const meetingsCard = (<div style={card}>
          <div style={label}><span>Meetings today</span><span>{data?.meetings.length || ""}</span></div>
          {data && data.meetings.length > 0 && (() => {
            const mp = Math.min(dailyGoal, meetingPomodoros(data.meetings)), room = dayCapacity(dailyGoal, data.meetings);
            const planned = upNextBase.reduce((a, r) => a + (r.estimated_pomodoros || 1), 0);
            return (<div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 4 }}>
              <div style={{ height: 5, borderRadius: 3, background: "var(--line)", display: "flex", overflow: "hidden" }}><i style={{ display: "block", width: `${(mp / dailyGoal) * 100}%`, background: "var(--purple)" }} /><i style={{ display: "block", width: `${Math.min(100 - (mp / dailyGoal) * 100, (planned / dailyGoal) * 100)}%`, background: planned > room ? "var(--amber)" : "var(--green)" }} /></div>
              <span style={{ fontSize: 11, color: planned > room ? "var(--amber)" : "var(--muted)" }}>Meetings use {mp} of your {dailyGoal} pomodoros. {planned} planned, {planned > room ? `${planned - room} over` : `room for ${room - planned} more`}.</span>
            </div>);
          })()}
          {!data ? <Empty>Loading…</Empty> : data.meetings.length === 0 ? <Empty>No meetings today.</Empty> :
            data.meetings.map(m => (<div key={m.id} style={{ ...row, opacity: m.attended ? 0.5 : 1 }}>
              <span style={{ fontFamily: "'SF Mono', monospace", fontSize: 11, color: "var(--sub)", width: 64, flexShrink: 0 }}>{fmtTime(m.start_time)}</span>
              <span title="Open meeting" onClick={() => onOpenMeeting?.(m.id)} style={{ ...title, cursor: "pointer" }}>{m.title}</span>
              {proj(m.project_id)}
              <button title="Meeting focus" onClick={() => onFocusMeeting(m)} style={iconBtn}>◎</button>
            </div>))}
        </div>);
  const scribblesCard = (<div style={card}>
          <div style={label}><span>Scribbles</span>{multi && <span style={{ textTransform: "none", letterSpacing: 0 }}>saves to {pname[activeProjectId]}</span>}</div>
          <input value={scribble} onChange={e => setScribble(e.target.value)} onKeyDown={e => { if (e.key === "Enter") saveScribble(); }} placeholder="Jot something… Enter saves it as a scratch note" disabled={saving}
            style={{ width: "100%", boxSizing: "border-box", padding: "7px 10px", borderRadius: 6, fontSize: 12, background: "var(--bg)", color: "var(--text)", border: "1px solid var(--line)", outline: "none", margin: "2px 0 4px" }} />
          {data && data.scribbles.length === 0 && <Empty>Nothing jotted today.</Empty>}
          {data?.scribbles.slice(0, 6).map(n => (<div key={n.id} style={{ ...row, alignItems: "flex-start", flexDirection: "column", gap: 2 }}>
            <span style={{ color: "var(--title)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{n.content || n.title}</span>
            <span style={{ fontSize: 10, color: "var(--muted)" }}>{n.source === "assistant" && <span style={{ color: "var(--purple)", background: "var(--tint-purple-bg)", border: "1px solid var(--tint-purple-bd)", borderRadius: 4, padding: "0 5px", marginRight: 6 }}>via assistant</span>}{new Date(n.created_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}{multi && pname[n.project_id] ? ` · ${pname[n.project_id]}` : ""}</span>
          </div>))}
        </div>);
  const inbox = projects.find(p => !p.archived_at && p.name.trim().toLowerCase() === "inbox");
  const inboxCount = inbox ? openTasks.filter(t => t.project_id === inbox.id).length : 0;
  const inboxCard = inboxCount > 0 && onOpenInbox ? (
    <div style={{ ...card, padding: "8px 14px", display: "flex", alignItems: "center", gap: 10 }}>
      <span style={{ flex: 1, fontSize: 12.5, color: "var(--sub)" }}>{inboxCount} task{inboxCount === 1 ? "" : "s"} in your Inbox</span>
      <button onClick={() => onOpenInbox(inbox.id)} style={{ ...btn(false), padding: "3px 10px", fontSize: 11.5 }}>Sort them</button>
    </div>
  ) : null;
  const othersCard = (() => {
        const shown = new Set([...upNextBase, ...(data?.due || []), ...earlier].map(keyOf));
        const live = new Set(projects.filter(p => !p.archived_at).map(p => p.id));
        const others = openTasks.filter(t => !shown.has(keyOf(t)) && live.has(t.project_id) && !(t.planned_for && data && t.planned_for <= data.today));
        if (!data || others.length === 0) return null;
        return (
          <div style={{ ...card, padding: "8px 14px" }}>
            <button onClick={() => setShowOthers(v => !v)} aria-expanded={showOthers} style={{ background: "none", border: "none", padding: "2px 0", cursor: "pointer", color: "var(--sub)", fontSize: 12, fontFamily: "inherit", width: "100%", textAlign: "left" }}>
              {showOthers ? "▾" : "▸"} {others.length} open task{others.length === 1 ? "" : "s"} not planned for today
            </button>
            {showOthers && others.slice(0, 30).map(t => (
              <div key={t.id} style={row}>
                {doneBox(t)}
                <span title="Show details" onClick={() => openItem("others", t)} style={{ ...title, cursor: "pointer" }}>{t.title}</span>
                {proj(t.project_id)}
                {t.due_date && <span style={{ fontSize: 10, color: "var(--muted)", whiteSpace: "nowrap" }}>due {new Date(t.due_date + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>}
                <button onClick={async () => { try { await db.setPlannedFor("issue", t.id, data.today); changed(); } catch (e) { alert("Couldn't plan it: " + (e.message || e)); } }} style={{ ...btn(false), padding: "2px 8px", fontSize: 11 }}>Plan for today</button>
              </div>
            ))}
          </div>
        );
      })();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: two ? 1280 : 1000, paddingRight: open && !mobile ? 400 : 0, transition: "padding-right 0.15s ease" }}>
      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: -8 }}>
        {new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}{multi ? " · all projects" : ""}
      </div>
      {planDay}
      {errBox}
      {two ? (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.7fr) minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>{nowCard}{earlierCard}{upNextCard}{inboxCard}{othersCard}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>{meetingsCard}{focusBar}{scribblesCard}{evening}</div>
        </div>
      ) : (<>{nowCard}{earlierCard}{upNextCard}{inboxCard}{meetingsCard}{othersCard}{focusBar}{scribblesCard}{evening}</>)}

      {open && <TaskDetailsPanel key={open.item.kind + open.item.id} item={open.item} projects={projects} mobile={mobile}
        onMoved={(t, p, undo) => setToast({ text: `Moved to ${p?.name}`, undo: async () => { setToast(null); await undo(); } })}
        onMerged={(text, undo) => setToast({ text, undo: async () => { setToast(null); await undo(); } })}
        inQueue={!!data?.queue.some(q => q.item?.id === open.item.id)} focusing={running && tmr.tId === open.item.id}
        onClose={() => setOpen(null)} onPrev={step(-1)} onNext={step(1)}
        onStart={(kind, item) => onStart(kind, item)} onQuick={running ? null : (kind, item) => onQuickStart(kind, item)} onFinish={finished} onChanged={changed}
        onOpenInProject={(kind, item) => { setOpen(null); onOpenItem(kind, item); }} />}

      {replanning && <ReplanDialog items={replanning} mobile={mobile} onClose={() => setReplanning(null)}
        onApplied={({ summary, undo }) => { setReplanning(null); changed(); setToast({ text: `Replanned: ${summary}`, undo: async () => { setToast(null); try { await undo(); changed(); } catch (e) { alert("Couldn't undo: " + (e.message || e)); } } }); }} />}

      {toast && <div style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: mobile ? 132 : 56, zIndex: 130, display: "flex", alignItems: "center", gap: 12, background: "var(--raise2)", border: "1px solid var(--dim)", borderRadius: 8, padding: "9px 12px 9px 14px", fontSize: 12, color: "var(--text)", boxShadow: "0 8px 24px rgba(0,0,0,0.4)", maxWidth: "calc(100vw - 32px)" }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{toast.text}</span>
        <button onClick={toast.undo} style={{ background: "none", border: "none", color: "var(--blue)", fontSize: 12, fontWeight: 500, cursor: "pointer", padding: 0 }}>Undo</button>
      </div>}
    </div>
  );
}
