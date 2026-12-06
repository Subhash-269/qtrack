// "Plan your day": the morning journal and choosing Up next, as one short step.
// Step 1: what's in my control (each line can become a task for today) and what might go wrong.
// Step 2: pick from leftovers and unplanned tasks what goes into today.
import { useState } from "react";
import { MorningFields, Quote } from "./JournalCards";
import { useJournalEntry } from "../useJournal";
import { hasMorning } from "../journal";
import { boxOf } from "../../supabase/functions/_shared/matrix.js";

const btn = (primary) => ({ padding: "6px 14px", borderRadius: 7, fontSize: 12.5, fontWeight: 500, background: primary ? "var(--title)" : "transparent", color: primary ? "var(--surface)" : "var(--soft)", border: primary ? "1px solid transparent" : "1px solid var(--dim)", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" });

export default function PlanDay({ date, source, candidates, plannedCount, pname, onAddTask, onPlan, mobile, existingTitles }) {
  const { entry, update, flush } = useJournalEntry(date);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [picked, setPicked] = useState({});
  if (!entry) return null;
  const done = hasMorning(entry);
  const summary = (entry.in_control || []).filter(s => s.trim()).join(" · ");
  const finish = async () => {
    await flush();
    const ids = candidates.filter(c => picked[c.kind + c.id]);
    if (ids.length) await onPlan(ids);
    setOpen(false); setStep(1); setPicked({});
  };

  return (<>
    <div style={{ background: "var(--surface)", border: `1px ${done ? "solid" : "dashed"} var(--line)`, borderRadius: 8, padding: "9px 14px", display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
      <b style={{ fontSize: 12.5, fontWeight: 600, color: "var(--title)", whiteSpace: "nowrap" }}>{done ? "Day planned ✓" : "Plan your day"}</b>
      <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: "var(--sub)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {done ? (summary || entry.might_go_wrong) : mobile ? "2 minutes" : "2 minutes: what's in your control, then pick what's up next."}
      </span>
      <button onClick={() => { setPicked(Object.fromEntries(candidates.filter(c => c.kind !== "test" && boxOf(c, date) === "ui").map(c => [c.kind + c.id, true]))); setOpen(true); }} style={btn(!done)}>{done ? "Edit" : "Start"}</button>
    </div>

    {open && (
      <div role="dialog" aria-label="Plan your day" style={{ position: "fixed", inset: 0, zIndex: 125, background: "rgba(0,0,0,0.45)", display: "grid", placeItems: mobile ? "end stretch" : "center", padding: mobile ? 0 : 16 }} onClick={e => { if (e.target === e.currentTarget) finish(); }}>
        <div style={{ background: "var(--surface)", border: "1px solid var(--dim)", borderRadius: mobile ? "14px 14px 0 0" : 12, width: mobile ? "100%" : 560, maxWidth: "100%", maxHeight: "88vh", overflowY: "auto", padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <b style={{ fontSize: 15, fontWeight: 600, color: "var(--title)" }}>Plan your day</b>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Step {step} of 2</span>
          </div>
          {step === 1 ? (<>
            <Quote date={date} source={source} when="morning" size={14} />
            <MorningFields entry={entry} update={update} onAddTask={onAddTask} existing={existingTitles} />
          </>) : (<>
            <span style={{ fontSize: 12.5, color: "var(--sub)" }}>Tick what you'll work on today. Urgent & important ones are ticked for you. {plannedCount} already planned.</span>
            {candidates.length === 0 && <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Nothing else waiting. You're set.</span>}
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {candidates.slice(0, 40).map(c => (
                <label key={c.kind + c.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, padding: "6px 2px", borderBottom: "1px solid var(--line)", cursor: "pointer", minWidth: 0 }}>
                  <input type="checkbox" checked={!!picked[c.kind + c.id]} onChange={e => setPicked(p => ({ ...p, [c.kind + c.id]: e.target.checked }))} style={{ accentColor: "var(--green)" }} />
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.title}</span>
                  <span style={{ fontSize: 11, color: c.reason === "from earlier" ? "var(--amber)" : "var(--muted)", whiteSpace: "nowrap" }}>{c.reason}</span>
                  {pname[c.project_id] && <span style={{ fontSize: 11, color: "var(--muted)", whiteSpace: "nowrap", maxWidth: 110, overflow: "hidden", textOverflow: "ellipsis" }}>{pname[c.project_id]}</span>}
                </label>
              ))}
            </div>
          </>)}
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            {step === 2 ? <button onClick={() => setStep(1)} style={btn(false)}>Back</button> : <button onClick={finish} style={{ ...btn(false), border: "none" }}>Close</button>}
            {step === 1 ? <button onClick={() => setStep(2)} style={btn(true)}>Next: pick tasks</button> : <button onClick={finish} style={btn(true)}>Done{Object.values(picked).filter(Boolean).length ? ` · plan ${Object.values(picked).filter(Boolean).length}` : ""}</button>}
          </div>
        </div>
      </div>
    )}
  </>);
}
