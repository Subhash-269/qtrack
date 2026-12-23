import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import * as db from "../storage";

// Deleting a task. Focus time can't be recreated, so when the task has some the user chooses:
// keep the time (the task is marked done and holds it) or delete the task and its time together.
// onChoose("keep" | "delete") runs the choice; the caller closes the dialog.
export function DeleteTaskDialog({ task, alreadyDone, onCancel, onChoose }) {
  const [focus, setFocus] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { db.getIssueFocus(task.id).then(setFocus).catch(() => setFocus({ count: 0, minutes: 0 })); }, [task.id]);
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onCancel(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onCancel]);

  const has = focus?.count > 0;
  const time = focus ? (focus.minutes >= 60 ? `${Math.floor(focus.minutes / 60)}h ${focus.minutes % 60}m` : `${focus.minutes} min`) : "";
  const sessions = focus ? `${focus.count} focus session${focus.count === 1 ? "" : "s"}` : "";
  const go = (c) => { setBusy(true); onChoose(c); };
  const btn = { flex: "1 1 auto", whiteSpace: "nowrap", padding: "9px 14px", borderRadius: 7, fontSize: 12, fontWeight: 600, background: "transparent", border: "1px solid var(--dim)", color: "var(--soft)", cursor: busy ? "default" : "pointer", fontFamily: "inherit" };
  const danger = { ...btn, background: "var(--tint-red-bg)", border: "1px solid var(--tint-red-bd)", color: "var(--pink)" };

  return createPortal(
    <div onClick={(e) => { e.stopPropagation(); onCancel(); }} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 130, padding: 16 }}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Delete ${task.title}`} style={{ width: 440, maxWidth: "100%", fontFamily: "'DM Sans', -apple-system, sans-serif", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 12, padding: 18 }}>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 8, color: "var(--text)", overflowWrap: "anywhere" }}>Delete "{task.title}"?</div>
        <div style={{ fontSize: 12.5, color: "var(--soft)", lineHeight: 1.55, marginBottom: 16 }}>
          {!focus ? "Checking its focus time…"
            : !has ? "This can't be undone."
              : alreadyDone ? <>It has <b style={{ color: "var(--text)" }}>{sessions} ({time})</b>. Keep it to hold that time, or delete it and remove the time from your totals.</>
                : <>It has <b style={{ color: "var(--text)" }}>{sessions} ({time})</b>. Keep the time and mark the task done, or delete both. Deleted time comes off your focus totals.</>}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button autoFocus onClick={onCancel} disabled={busy} style={btn}>Cancel</button>
          {has && !alreadyDone && <button onClick={() => go("keep")} disabled={busy} style={btn}>Keep time, mark done</button>}
          <button onClick={() => go("delete")} disabled={busy || !focus} style={{ ...danger, opacity: focus ? 1 : 0.5 }}>{has ? "Delete task and time" : "Delete"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
