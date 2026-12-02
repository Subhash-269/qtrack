// Meeting page (side panel, bottom sheet on phones): the one place for a meeting's notes, its
// series' action items (real tasks), and notes from earlier meetings in the series.
import { useState, useEffect, useRef } from "react";
import * as db from "../storage";

const h4 = { fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--muted)", fontWeight: 600, margin: 0 };
const field = { width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 6, fontSize: 13, background: "var(--bg)", color: "var(--text)", border: "1px solid var(--line)", outline: "none", fontFamily: "inherit", lineHeight: 1.5 };
const ghost = { background: "none", border: "1px solid var(--dim)", borderRadius: 6, padding: "3px 9px", fontSize: 12, color: "var(--soft)", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" };
const fmtDate = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const fmtTime = (t) => { const [h, m] = (t || "00:00").split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${h < 12 ? " AM" : " PM"}`; };

export default function MeetingPanel({ meetingId, projects, mobile, onClose, onChanged, onFocusMeeting }) {
  const [m, setM] = useState(null);
  const [err, setErr] = useState(null);
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("");
  const [title, setTitle] = useState(null); // non-null while renaming
  const [item, setItem] = useState("");
  const timer = useRef(null), pending = useRef(null);

  const load = () => db.getMeetingDetail(meetingId).then(d => { setM(d); setNotes(d.notes || ""); setErr(null); }).catch(e => setErr(e.message || String(e)));
  useEffect(() => { load(); }, [meetingId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Notes save a moment after typing stops, and on close
  const flush = async () => {
    clearTimeout(timer.current);
    if (pending.current === null) return;
    const text = pending.current; pending.current = null;
    setStatus("Saving…");
    try { await db.updateMeeting(meetingId, { meeting_notes: text }); setStatus("Saved"); onChanged?.(); } catch (e) { setStatus("Couldn't save: " + (e.message || e)); }
  };
  useEffect(() => () => { flush(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const typeNotes = (v) => { setNotes(v); pending.current = v; setStatus(""); clearTimeout(timer.current); timer.current = setTimeout(flush, 800); };

  const rename = async () => {
    const t = (title || "").trim(); setTitle(null);
    if (!t || t === m.title) return;
    try { await db.renameMeetingSeries(meetingId, t); await load(); onChanged?.(); } catch (e) { alert("Couldn't rename: " + (e.message || e)); }
  };
  const addItem = async () => {
    const t = item.trim(); if (!t) return; setItem("");
    try { await db.addMeetingActionItem(m, t); await load(); onChanged?.(); } catch (e) { alert("Couldn't add it: " + (e.message || e)); }
  };
  const toggleDone = async (a) => {
    try { await db.updateIssueStatus(a.task_id, a.done ? "todo" : "done"); await load(); onChanged?.(); } catch (e) { alert("Couldn't update it: " + (e.message || e)); }
  };

  const close = async () => { await flush(); onClose(); };
  const panel = mobile
    ? { position: "fixed", left: 0, right: 0, bottom: 0, maxHeight: "85vh", borderRadius: "14px 14px 0 0", borderTop: "1px solid var(--dim)" }
    : { position: "fixed", top: 0, right: 0, bottom: 0, width: 400, borderLeft: "1px solid var(--line)" };
  const pname = m && projects.find(p => p.id === m.project_id)?.name;
  const open = m ? m.action_items.filter(a => !a.done) : [], done = m ? m.action_items.filter(a => a.done) : [];

  return (
    <div role="dialog" aria-label="Meeting" style={{ ...panel, zIndex: 120, background: "var(--surface)", overflowY: "auto", boxShadow: "0 0 32px rgba(0,0,0,0.35)", display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "14px 16px", borderBottom: "1px solid var(--line)", position: "sticky", top: 0, background: "var(--surface)" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          {!m ? <span style={{ color: "var(--muted)", fontSize: 13 }}>{err || "Loading…"}</span> : title !== null
            ? <input id="meeting-title" autoFocus value={title} onChange={e => setTitle(e.target.value)} onBlur={rename} onKeyDown={e => { if (e.key === "Enter") rename(); if (e.key === "Escape") setTitle(null); }} maxLength={200} style={{ ...field, fontSize: 15, fontWeight: 600 }} />
            : <button onClick={() => setTitle(m.title)} title="Rename (renames every meeting in this series)" style={{ background: "none", border: "none", padding: 0, cursor: "text", fontSize: 15, fontWeight: 600, color: "var(--title)", textAlign: "left", fontFamily: "inherit" }}>{m.title}</button>}
          {m && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>{fmtDate(m.date)} · {fmtTime(m.start)}–{fmtTime(m.end)}{pname ? ` · ${pname}` : ""}{m.cancelled ? " · cancelled" : m.attended ? " · attended" : ""}</div>}
        </div>
        {m && onFocusMeeting && !m.cancelled && <button onClick={() => onFocusMeeting(m)} style={ghost} title="Full-screen meeting mode with a timer">◎ Meeting mode</button>}
        <button aria-label="Close" onClick={close} style={{ ...ghost, border: "none", fontSize: 16, padding: "0 4px" }}>×</button>
      </div>

      {m && (
        <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 18 }}>
          <section style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}><h4 style={h4}>Notes</h4><span style={{ fontSize: 11, color: "var(--muted)" }}>{status}</span></div>
            <textarea id="meeting-notes" rows={7} value={notes} onChange={e => typeNotes(e.target.value)} placeholder="Agenda before, notes during. Saves as you type." style={{ ...field, resize: "vertical" }} />
          </section>

          <section style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <h4 style={h4}>Action items</h4>
            {open.length === 0 && done.length === 0 && <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Things to do after this meeting. They show on Today and in Tasks.</span>}
            {[...open, ...done].map(a => (
              <div key={a.task_id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, minWidth: 0 }}>
                <button aria-label={a.done ? `Reopen "${a.title}"` : `Mark "${a.title}" done`} onClick={() => toggleDone(a)} style={{ width: 16, height: 16, borderRadius: "50%", border: "1.5px solid var(--dim)", background: a.done ? "var(--green)" : "transparent", cursor: "pointer", flexShrink: 0, padding: 0 }} />
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: a.done ? "var(--muted)" : "var(--text)", textDecoration: a.done ? "line-through" : "none" }}>{a.title}</span>
                {a.due_date && !a.done && <span style={{ fontSize: 11, color: "var(--muted)" }}>due {fmtDate(a.due_date)}</span>}
              </div>
            ))}
            <div style={{ display: "flex", gap: 6 }}>
              <input id="meeting-item" value={item} onChange={e => setItem(e.target.value)} onKeyDown={e => { if (e.key === "Enter") addItem(); }} placeholder="Add an action item" maxLength={200} style={field} />
              <button onClick={addItem} disabled={!item.trim()} style={ghost}>Add</button>
            </div>
          </section>

          {m.earlier.length > 0 && (
            <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <h4 style={h4}>Earlier in this series</h4>
              {m.earlier.map(e => (
                <details key={e.meeting_id} style={{ fontSize: 12.5 }}>
                  <summary style={{ cursor: "pointer", color: "var(--soft)" }}>{fmtDate(e.date)} · <span style={{ color: "var(--muted)" }}>{e.notes.split("\n")[0].slice(0, 60)}</span></summary>
                  <div style={{ whiteSpace: "pre-wrap", color: "var(--text)", padding: "6px 0 0 14px", lineHeight: 1.5 }}>{e.notes}</div>
                </details>
              ))}
            </section>
          )}

          {m.linked_notes.length > 0 && (
            <section style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h4 style={h4}>Linked notes</h4>
              {m.linked_notes.map((n, i) => <div key={i} style={{ fontSize: 12.5 }}><b style={{ fontWeight: 600 }}>{n.title || "Note"}</b><div style={{ whiteSpace: "pre-wrap", color: "var(--sub)" }}>{n.content.slice(0, 400)}</div></div>)}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
