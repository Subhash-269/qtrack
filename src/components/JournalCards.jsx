// Journal pieces shared by Today and the Journal page: the daily quote, the morning check-in
// (what's in my control, what might go wrong) and the evening review (Seneca's three questions).
import { useState, useEffect } from "react";
import * as db from "../storage";
import { quoteFor, QUOTE_SOURCES } from "../quotes";
import { hasMorning, hasEvening } from "../journal";
import { useJournalEntry, useQuoteSource } from "../useJournal";

const card = { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, padding: "14px 16px", minWidth: 0 };
const field = { width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 6, fontSize: 13, background: "var(--bg)", color: "var(--text)", border: "1px solid var(--line)", outline: "none", fontFamily: "inherit", lineHeight: 1.5, resize: "vertical" };
const qLabel = { fontSize: 12.5, fontWeight: 600, color: "var(--soft)", display: "block", marginBottom: 5 };
const small = { padding: "4px 9px", borderRadius: 6, fontSize: 11.5, background: "transparent", color: "var(--soft)", border: "1px solid var(--dim)", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" };
const ghost = { ...small, border: "1px solid transparent", color: "var(--muted)" };

export function SourcePicker({ source, onChange, id }) {
  return (
    <select id={id} aria-label="Quotes from" value={source} onChange={e => onChange(e.target.value)} style={{ ...small, padding: "3px 6px", background: "var(--bg)" }}>
      {QUOTE_SOURCES.map(s => <option key={s.value} value={s.value}>Quotes: {s.label}</option>)}
    </select>
  );
}

export function Quote({ date, source, when, size = 16 }) {
  const q = quoteFor(date, source, when);
  if (!q) return null;
  return (
    <figure style={{ margin: 0, borderLeft: "2px solid var(--amber)", padding: "2px 0 2px 12px" }}>
      <blockquote style={{ margin: 0, fontFamily: "Georgia, 'Times New Roman', serif", fontStyle: "italic", fontSize: size, lineHeight: 1.45, color: "var(--text)" }}>“{q.text.replace(/[;,:]$/, "…")}”</blockquote>
      <figcaption style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>{q.by}, {q.ref}{q.tr ? ` · tr. ${q.tr}` : ""}</figcaption>
    </figure>
  );
}

export function MorningFields({ entry, update, onAddTask, compact }) {
  const lines = [...(entry.in_control || [])];
  while (lines.length < 2) lines.push("");
  const [added, setAdded] = useState({});
  const setLine = (i, v) => { const next = [...lines]; next[i] = v; update({ in_control: next.filter((s, j) => s.trim() || j < 2).slice(0, 3) }); };
  return (<>
    <div>
      <label style={qLabel} htmlFor="j-ctrl-0">What's in my control today? <span style={{ fontWeight: 400, color: "var(--muted)" }}>One or two things</span></label>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {lines.slice(0, 2).map((v, i) => (
          <div key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input id={`j-ctrl-${i}`} value={v} onChange={e => setLine(i, e.target.value)} maxLength={200} placeholder={i === 0 ? "e.g. Write two pages of chapter 4" : ""} style={{ ...field, flex: 1, minWidth: 0 }} />
            {onAddTask && v.trim() && (added[i] === v
              ? <span style={{ fontSize: 11.5, color: "var(--green)", whiteSpace: "nowrap" }}>✓ In today</span>
              : <button onClick={async () => { if (await onAddTask(v.trim())) setAdded(a => ({ ...a, [i]: v })); }} style={small}>+ Add to today</button>)}
          </div>
        ))}
      </div>
    </div>
    <div>
      <label style={qLabel} htmlFor="j-wrong">What might go wrong, and how will I respond?</label>
      <input id="j-wrong" value={entry.might_go_wrong} onChange={e => update({ might_go_wrong: e.target.value })} maxLength={1000} style={field} placeholder={compact ? "" : "e.g. The review drags on. I'll timebox it to one pomodoro."} />
    </div>
  </>);
}

export function EveningFields({ entry, update }) {
  const q = (key, label, ph) => (
    <div>
      <label style={qLabel} htmlFor={`j-${key}`}>{label}</label>
      <textarea id={`j-${key}`} rows={2} value={entry[key]} onChange={e => update({ [key]: e.target.value })} maxLength={2000} placeholder={ph} style={field} />
    </div>
  );
  return (<>
    {q("did_well", "What did I do well?", "")}
    {q("fell_short", "Where did I fall short?", "")}
    {q("do_better", "What will I do better tomorrow?", "")}
  </>);
}

const hideKey = (date, part) => `qtrack_journal_hide_${part}_${date}`;
const isHidden = (date, part) => { try { return localStorage.getItem(hideKey(date, part)) === "1"; } catch { return false; } };

// Morning card at the top of Today. Shrinks to one line once written in, or when hidden for the day.
export function MorningCard({ date, onAddTask, onOpenJournal }) {
  const { entry, update: save, status, flush } = useJournalEntry(date);
  const [source, setSource] = useQuoteSource();
  const [open, setOpen] = useState(null); // null = decide from content
  const [hidden, setHidden] = useState(() => isHidden(date, "morning"));
  if (!entry) return null;
  const update = (p) => { if (open === null) setOpen(true); save(p); }; // stay open while typing
  const written = hasMorning(entry);
  const expanded = open ?? (!written && !hidden);
  if (!expanded) {
    const summary = written ? (entry.in_control || []).filter(s => s.trim()).join(" · ") || entry.might_go_wrong : null;
    return (
      <div style={{ ...card, padding: "9px 14px", display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--soft)" }}>Morning</span>
        <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: "var(--sub)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{summary || "Not written today"}</span>
        <button onClick={() => setOpen(true)} style={ghost}>{written ? "Edit" : "Write"}</button>
      </div>
    );
  }
  return (
    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <b style={{ fontSize: 14, fontWeight: 600, color: "var(--title)" }}>Morning</b>
        <span style={{ flex: 1 }} />
        <SourcePicker id="j-src-today" source={source} onChange={setSource} />
        {written
          ? <button onClick={() => { flush(); setOpen(false); }} style={ghost}>Done</button>
          : <button onClick={() => { try { localStorage.setItem(hideKey(date, "morning"), "1"); } catch { /* storage blocked */ } setHidden(true); setOpen(false); }} style={ghost}>Hide for today</button>}
      </div>
      <Quote date={date} source={source} when="morning" />
      <MorningFields entry={entry} update={update} onAddTask={onAddTask} />
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--muted)" }}>
        <span>{status}</span>
        {onOpenJournal && <button onClick={onOpenJournal} style={{ ...ghost, padding: 0 }}>Open journal →</button>}
      </div>
    </div>
  );
}

const fmtFocus = (s) => { const m = Math.round(s / 60); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };

// Evening review on Today (shown from 5 pm): three questions, with the day beside them
export function EveningCard({ date, leftovers, onReplan, onOpenJournal, mobile }) {
  const { entry, update: save, status, flush } = useJournalEntry(date);
  const [source] = useQuoteSource();
  const [day, setDay] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    const start = new Date(date + "T00:00:00"), end = new Date(start.getTime() + 86400000);
    db.getDayReview(start.toISOString(), end.toISOString()).then(setDay).catch(() => setDay({ done: [], focusSeconds: 0, pomodoros: 0 }));
  }, [date]);
  if (!entry) return null;
  const update = (p) => { if (open === null) setOpen(true); save(p); }; // stay open while typing
  const written = hasEvening(entry);
  const expanded = open ?? !written;
  if (!expanded) return (
    <div style={{ ...card, padding: "9px 14px", display: "flex", alignItems: "center", gap: 10 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: "var(--soft)" }}>Evening</span>
      <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: "var(--sub)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.did_well || entry.do_better || entry.fell_short}</span>
      <button onClick={() => setOpen(true)} style={ghost}>Edit</button>
    </div>
  );
  const sideH = { fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--muted)", fontWeight: 600 };
  return (
    <div style={{ ...card, padding: 0, display: "grid", gridTemplateColumns: mobile ? "minmax(0,1fr)" : "minmax(0,1.4fr) minmax(0,1fr)", overflow: "hidden" }}>
      <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <b style={{ fontSize: 14, fontWeight: 600, color: "var(--title)" }}>Evening review</b>
          <span style={{ flex: 1 }} />
          {written && <button onClick={() => { flush(); setOpen(false); }} style={ghost}>Done</button>}
        </div>
        <EveningFields entry={entry} update={update} />
        <Quote date={date} source={source} when="evening" size={14} />
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--muted)" }}>
          <span>{status}</span>
          {onOpenJournal && <button onClick={onOpenJournal} style={{ ...ghost, padding: 0 }}>Open journal →</button>}
        </div>
      </div>
      <div style={{ padding: "14px 16px", background: "var(--bg)", borderLeft: mobile ? "none" : "1px solid var(--line)", borderTop: mobile ? "1px solid var(--line)" : "none", display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
        <span style={sideH}>Your day</span>
        {day && <div style={{ fontSize: 13 }}><b style={{ fontSize: 20, fontWeight: 500, fontVariantNumeric: "tabular-nums" }}>{fmtFocus(day.focusSeconds)}</b> <span style={{ color: "var(--muted)", fontSize: 12 }}>focus · {day.pomodoros} pomodoro{day.pomodoros === 1 ? "" : "s"}</span></div>}
        {day?.done.length > 0 && day.done.slice(0, 6).map(t => <div key={t.id} style={{ fontSize: 12.5, display: "flex", gap: 6, minWidth: 0 }}><span style={{ color: "var(--green)" }}>✓</span><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.title}</span></div>)}
        {day && day.done.length === 0 && <div style={{ fontSize: 12, color: "var(--muted)" }}>No tasks marked done today.</div>}
        {leftovers.length > 0 && (<>
          <span style={{ ...sideH, marginTop: 6 }}>Left over</span>
          {leftovers.slice(0, 5).map(t => <div key={t.kind + t.id} style={{ fontSize: 12.5, display: "flex", gap: 6, minWidth: 0 }}><span style={{ color: "var(--amber)" }}>○</span><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.title}</span></div>)}
          <button onClick={onReplan} style={{ ...small, alignSelf: "flex-start", marginTop: 2 }}>Replan leftovers</button>
        </>)}
      </div>
    </div>
  );
}
