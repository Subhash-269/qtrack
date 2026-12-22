// Tasks > Matrix: the Eisenhower matrix over your open tasks. Importance is the task's priority;
// urgency follows the due date until you drag the card (saved on the task). Overdue stays urgent.
// Scope: Today, This week, the current project, or all projects.
import { useState, useEffect, useRef } from "react";
import * as db from "../storage";
import TaskDetailsPanel from "../components/TaskDetailsPanel";
import { BOXES, BOX_NAME, boxOf, moveTo, isOverdue } from "../../supabase/functions/_shared/matrix.js";
import { ymdLocal } from "../journal";

const TINT = { ui: "red", in: "blue", un: "amber", nn: null };
const ACTION = { ui: "Plan all for today", in: "Plan on Week", un: "Start 5 min", nn: "Hide for a week" };
const SCOPES = [["today", "Today"], ["week", "This week"], ["project", "This project"], ["all", "All projects"]];
const btn = { padding: "5px 11px", borderRadius: 7, fontSize: 12.5, background: "var(--surface)", color: "var(--soft)", border: "1px solid var(--dim)", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" };
const addDays = (ymd, n) => { const d = new Date(ymd + "T00:00:00"); d.setDate(d.getDate() + n); return ymdLocal(d); };
const daysTo = (ymd, today) => Math.round((new Date(ymd + "T00:00:00") - new Date(today + "T00:00:00")) / 86400000);
const dueText = (ymd, today) => { const n = daysTo(ymd, today); return n < 0 ? `${-n}d over` : n === 0 ? "today" : n === 1 ? "tomorrow" : n < 7 ? new Date(ymd + "T00:00:00").toLocaleDateString("en-US", { weekday: "short" }) : new Date(ymd + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
const readScope = () => { try { return localStorage.getItem("qtrack_matrix_scope") || "all"; } catch { return "all"; } };

export default function MatrixView({ projects, activeProjectId, urgentDays = 2, mobile, onOpenWeek, onQuickStart, onStart, onOpenItem, onChanged }) {
  const today = ymdLocal();
  const [tasks, setTasks] = useState(null);
  const [scope, setScopeState] = useState(readScope);
  const [toast, setToast] = useState(null); // { text, undo }
  const [open, setOpen] = useState(null);
  const [over, setOver] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [claude, setClaude] = useState(false);
  const dragRef = useRef(null);
  const load = () => db.getOpenTasks().then(setTasks).catch(e => { console.error("Matrix:", e); setTasks([]); });
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 7000); return () => clearTimeout(t); }, [toast]);
  const setScope = (s) => { setScopeState(s); try { localStorage.setItem("qtrack_matrix_scope", s); } catch { /* storage blocked */ } };

  const pname = Object.fromEntries(projects.map(p => [p.id, p.name]));
  const live = new Set(projects.filter(p => !p.archived_at).map(p => p.id));
  const weekEnd = addDays(today, 6);
  const inScope = (t) => {
    if (!live.has(t.project_id) || (t.snooze_until && t.snooze_until > today)) return false;
    if (scope === "project") return t.project_id === activeProjectId;
    if (scope === "today") return t.planned_for === today || (t.due_date && t.due_date <= today);
    if (scope === "week") return (t.planned_for && t.planned_for <= weekEnd) || (t.due_date && t.due_date <= weekEnd);
    return true;
  };
  const shown = (tasks || []).filter(inScope);
  const by = (b) => shown.filter(t => boxOf(t, today, urgentDays) === b);

  const changed = () => { load(); onChanged?.(); };
  const save = async (t, values, text) => {
    const before = Object.fromEntries(Object.keys(values).map(k => [k, t[k] ?? null]));
    setTasks(list => list.map(x => x.id === t.id ? { ...x, ...values } : x));
    try { await db.updateIssue(t.id, values); setToast({ text, undo: async () => { setToast(null); await db.updateIssue(t.id, before); changed(); } }); onChanged?.(); }
    catch (e) { alert("Couldn't move it: " + (e.message || e)); load(); }
  };
  const move = (id, box) => {
    const t = (tasks || []).find(x => x.id === id); if (!t || boxOf(t, today, urgentDays) === box || box === "tray") return;
    const v = moveTo(t, box, today);
    if (!v) { setToast({ text: "Overdue tasks stay urgent. Replan it or change its due date to move it." }); return; }
    save(t, v, `Moved to ${BOX_NAME[box]}${v.priority ? ` · priority ${v.priority}` : ""}. Due date unchanged.`);
  };
  const markDone = async (t) => {
    setTasks(list => list.filter(x => x.id !== t.id));
    try { await db.updateIssueStatus(t.id, "done"); setToast({ text: `Done: ${t.title}`, undo: async () => { setToast(null); await db.updateIssueStatus(t.id, t.status); changed(); } }); onChanged?.(); }
    catch (e) { alert("Couldn't mark it done: " + (e.message || e)); load(); }
  };
  const boxAction = async (b) => {
    const list = by(b); if (!list.length && b !== "in") return;
    try {
      if (b === "ui") { await Promise.all(list.map(t => db.setPlannedFor("issue", t.id, today))); setToast({ text: `Planned ${list.length} for today`, undo: async () => { setToast(null); await Promise.all(list.map(t => db.setPlannedFor("issue", t.id, t.planned_for))); changed(); } }); changed(); }
      if (b === "in") onOpenWeek?.();
      if (b === "un") onQuickStart?.("issue", list[0]);
      if (b === "nn") { const until = addDays(today, 7); await Promise.all(list.map(t => db.updateIssue(t.id, { snooze_until: until }))); setToast({ text: `Hidden ${list.length} until ${new Date(until + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}`, undo: async () => { setToast(null); await Promise.all(list.map(t => db.updateIssue(t.id, { snooze_until: null }))); changed(); } }); changed(); }
    } catch (e) { alert("Couldn't do that: " + (e.message || e)); }
  };

  // Drag with mouse or touch: press a card, move past a few pixels, drop on a box
  const onDown = (e, t) => {
    if (e.button > 0 || e.target.closest("button")) return;
    const r = e.currentTarget.getBoundingClientRect();
    dragRef.current = { id: t.id, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, w: r.width, ghost: null, title: t.title };
    const moveFn = (ev) => {
      const d = dragRef.current; if (!d) return;
      if (!d.ghost) {
        if (Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) < 6) return;
        d.ghost = document.createElement("div");
        Object.assign(d.ghost.style, { position: "fixed", pointerEvents: "none", zIndex: 200, width: d.w + "px", padding: "7px 10px", borderRadius: "9px", background: "var(--surface)", border: "1px solid var(--dim)", boxShadow: "0 12px 28px rgba(0,0,0,.3)", fontSize: "13px", color: "var(--text)", transform: "rotate(1.5deg)" });
        d.ghost.textContent = d.title; document.body.appendChild(d.ghost); setDragId(d.id);
      }
      d.ghost.style.left = ev.clientX - d.ox + "px"; d.ghost.style.top = ev.clientY - d.oy + "px";
      setOver(document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-box]")?.getAttribute("data-box") || null);
    };
    const upFn = (ev) => {
      window.removeEventListener("pointermove", moveFn); window.removeEventListener("pointerup", upFn);
      const d = dragRef.current; dragRef.current = null; setOver(null); setDragId(null);
      if (!d) return;
      if (!d.ghost) { const t2 = (tasks || []).find(x => x.id === d.id); if (t2) setOpen(t2); return; } // a click opens details
      d.ghost.remove();
      const box = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-box]")?.getAttribute("data-box");
      if (box) move(d.id, box);
    };
    window.addEventListener("pointermove", moveFn); window.addEventListener("pointerup", upFn);
  };

  const card = (t) => {
    const late = isOverdue(t, today), soon = t.due_date && !late && daysTo(t.due_date, today) <= urgentDays;
    return (
      <div key={t.id} onPointerDown={e => onDown(e, t)} title="Drag to another box, or click to open"
        style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 9, padding: "7px 9px", display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "grab", touchAction: "none", userSelect: "none", opacity: dragId === t.id ? 0.4 : 1, minWidth: 0 }}>
        <button aria-label={`Mark "${t.title}" done`} onClick={() => markDone(t)} style={{ width: 15, height: 15, borderRadius: "50%", border: "1.5px solid var(--dim)", background: "transparent", cursor: "pointer", flexShrink: 0, padding: 0 }} />
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--title)" }}>{t.title}</span>
        {projects.length > 1 && scope !== "project" && <span style={{ fontSize: 10.5, color: "var(--muted)", whiteSpace: "nowrap", maxWidth: 90, overflow: "hidden", textOverflow: "ellipsis" }}>{pname[t.project_id]}</span>}
        {t.due_date && <span style={{ fontSize: 10.5, padding: "0 6px", borderRadius: 999, whiteSpace: "nowrap", border: "1px solid", color: late ? "var(--pink)" : soon ? "var(--amber)" : "var(--muted)", borderColor: late ? "var(--tint-red-bd)" : soon ? "var(--tint-amber-bd)" : "var(--line)", background: late ? "var(--tint-red-bg)" : soon ? "var(--tint-amber-bg)" : "transparent" }}>{dueText(t.due_date, today)}</span>}
        {(t.estimated_pomodoros || 0) > 0 && <span aria-label={`${t.estimated_pomodoros} pomodoros`} style={{ fontSize: 8, letterSpacing: 1, color: "var(--red)", whiteSpace: "nowrap" }}>{"●".repeat(Math.min(5, t.estimated_pomodoros))}</span>}
      </div>
    );
  };
  const boxEl = (b) => {
    const list = by(b), tint = TINT[b], poms = list.reduce((a, t) => a + (t.estimated_pomodoros || 0), 0);
    return (
      <div key={b} data-box={b} style={{ borderRadius: 12, padding: 12, display: "flex", flexDirection: "column", gap: 7, minHeight: mobile ? 0 : 230, minWidth: 0,
        background: tint ? `var(--tint-${tint}-bg)` : "var(--raise, var(--surface))", border: `1px solid ${tint ? `var(--tint-${tint}-bd)` : "var(--line)"}`, outline: over === b ? "2px solid var(--text)" : "none", outlineOffset: -2 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
          <b style={{ fontSize: 13.5, fontWeight: 600, color: tint ? `var(--${tint === "red" ? "pink" : tint})` : "var(--soft)" }}>{BOX_NAME[b]}</b>
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{list.length}{poms ? ` · ${poms} pom` : ""}</span>
        </div>
        {list.map(card)}
        {list.length === 0 && <span style={{ fontSize: 12, color: "var(--muted)" }}>Drop tasks here</span>}
        <div style={{ marginTop: "auto", paddingTop: 4 }}><button onClick={() => boxAction(b)} style={btn} disabled={!list.length && b !== "in"}>{ACTION[b]}</button></div>
      </div>
    );
  };
  const tray = by("tray");
  const ax = { fontSize: 10.5, letterSpacing: "0.06em", color: "var(--muted)", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center" };
  const prompt = "Sort my open QTrack tasks into the Urgent / Important matrix and plan the urgent and important ones for today.";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 1240, paddingRight: open && !mobile ? 400 : 0 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <div role="tablist" aria-label="Show tasks for" style={{ display: "inline-flex", border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
          {SCOPES.map(([id, label]) => <button key={id} role="tab" aria-selected={scope === id} onClick={() => setScope(id)}
            style={{ padding: "5px 11px", fontSize: 12.5, border: "none", background: scope === id ? "var(--surface)" : "transparent", color: scope === id ? "var(--text)" : "var(--muted)", fontWeight: scope === id ? 600 : 400, cursor: "pointer", fontFamily: "inherit", boxShadow: scope === id ? "inset 0 0 0 1px var(--dim)" : "none" }}>{id === "project" ? (pname[activeProjectId] || label) : label}</button>)}
        </div>
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Urgent = due within {urgentDays} day{urgentDays === 1 ? "" : "s"}</span>
        <button onClick={() => setClaude(true)} style={btn}>✦ Sort with Claude</button>
      </div>

      {tasks === null ? <div style={{ fontSize: 13, color: "var(--muted)" }}>Loading…</div> : (<>
        <div data-box="tray" style={{ border: "1px dashed var(--line)", borderRadius: 10, padding: "8px 10px", display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", background: "var(--surface)" }}>
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Not sorted yet · {tray.length}</span>
          {tray.length === 0 ? <span style={{ fontSize: 11.5, color: "var(--muted)" }}>· all sorted</span> : tray.slice(0, 20).map(t => <div key={t.id} style={{ flex: mobile ? "1 1 100%" : "0 1 280px", minWidth: 0 }}>{card(t)}</div>)}
        </div>
        {mobile ? <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>{BOXES.map(boxEl)}</div> : (
          <div style={{ display: "grid", gridTemplateColumns: "22px minmax(0,1fr) minmax(0,1fr)", gridTemplateRows: "18px auto auto", gap: 10 }}>
            <span /><span style={ax}>URGENT</span><span style={ax}>NOT URGENT</span>
            <span style={{ ...ax, writingMode: "vertical-rl", transform: "rotate(180deg)" }}>IMPORTANT</span>{boxEl("ui")}{boxEl("in")}
            <span style={{ ...ax, writingMode: "vertical-rl", transform: "rotate(180deg)" }}>NOT IMPORTANT</span>{boxEl("un")}{boxEl("nn")}
          </div>
        )}
        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Drag cards between boxes: Important sets the priority; Urgent is saved on the task and never changes its due date. Overdue tasks stay urgent.</span>
      </>)}

      {claude && (
        <div role="dialog" aria-label="Sort with Claude" style={{ position: "fixed", top: 0, right: 0, bottom: 0, width: mobile ? "100%" : 380, zIndex: 120, background: "var(--surface)", borderLeft: "1px solid var(--line)", boxShadow: "0 0 32px rgba(0,0,0,.35)", padding: 16, display: "flex", flexDirection: "column", gap: 12, overflowY: "auto" }}>
          <div style={{ display: "flex", alignItems: "center" }}><b style={{ flex: 1, fontSize: 15 }}>Sort with Claude</b><button aria-label="Close" onClick={() => setClaude(false)} style={{ ...btn, border: "none", fontSize: 16 }}>×</button></div>
          <span style={{ fontSize: 13, color: "var(--sub)" }}>With QTrack connected to Claude (Settings → Assistant), say:</span>
          <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 12, background: "var(--bg)", fontSize: 13.5, userSelect: "all" }}>{prompt}</div>
          <button onClick={async (e) => { try { await navigator.clipboard.writeText(prompt); e.currentTarget.textContent = "Copied"; } catch { e.currentTarget.textContent = "Select the text above to copy"; } }} style={{ ...btn, alignSelf: "flex-start" }}>Copy</button>
          <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Claude reads your tasks, suggests a box for each and what to plan for today. When you accept, it moves them here (one undo reverses all of it), and this page shows the result after a refresh.</span>
        </div>
      )}

      {open && <TaskDetailsPanel key={open.id} item={{ ...open, kind: "issue" }} projects={projects} mobile={mobile} inQueue={false} focusing={false}
        onMoved={(t, p, undo) => setToast({ text: `Moved to ${p?.name}`, undo: async () => { setToast(null); await undo(); } })} onMerged={(text, undo) => setToast({ text, undo: async () => { setToast(null); await undo(); } })}
        onClose={() => setOpen(null)} onStart={(kind, item) => onStart?.(kind, item)} onQuick={(kind, item) => onQuickStart?.(kind, item)}
        onFinish={() => { setOpen(null); changed(); }} onChanged={changed} onOpenInProject={(kind, item) => { setOpen(null); onOpenItem?.(kind, item); }} />}

      {toast && <div role="status" style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: mobile ? 132 : 56, zIndex: 130, display: "flex", alignItems: "center", gap: 12, background: "var(--raise2)", border: "1px solid var(--dim)", borderRadius: 8, padding: "9px 14px", fontSize: 12.5, color: "var(--text)", boxShadow: "0 8px 24px rgba(0,0,0,0.4)", maxWidth: "calc(100vw - 32px)" }}>
        <span>{toast.text}</span>{toast.undo && <button onClick={toast.undo} style={{ background: "none", border: "none", color: "var(--blue)", fontSize: 12.5, fontWeight: 500, cursor: "pointer", padding: 0 }}>Undo</button>}
      </div>}
    </div>
  );
}
