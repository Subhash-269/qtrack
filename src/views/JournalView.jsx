// Journal page: a month calendar of the days you wrote (no streaks), search, "on this day last
// month", the chosen day's morning and evening, and your recent entries.
import { useState, useEffect, useMemo } from "react";
import * as db from "../storage";
import { MorningFields, EveningFields, Quote, SourcePicker } from "../components/JournalCards";
import { ymdLocal, hasMorning, hasEvening } from "../journal";
import { useJournalEntry, useQuoteSource } from "../useJournal";

const card = { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, minWidth: 0 };
const small = { padding: "4px 9px", borderRadius: 6, fontSize: 12, background: "transparent", color: "var(--soft)", border: "1px solid transparent", cursor: "pointer", fontFamily: "inherit" };
const field = { width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 6, fontSize: 13, background: "var(--bg)", color: "var(--text)", border: "1px solid var(--line)", outline: "none", fontFamily: "inherit" };
const longDate = (ymd, opts = { weekday: "short", month: "short", day: "numeric" }) => new Date(ymd + "T00:00:00").toLocaleDateString("en-US", opts);
const LINES = [["in_control", "In my control"], ["might_go_wrong", "Might go wrong"], ["did_well", "Did well"], ["fell_short", "Fell short"], ["do_better", "Tomorrow"]];
const text = (e, k) => Array.isArray(e[k]) ? e[k].filter(s => s.trim()).join(" · ") : (e[k] || "").trim();

function DayEditor({ date, today, onSaved }) {
  const { entry, update, status } = useJournalEntry(date);
  const [source, setSource] = useQuoteSource();
  if (!entry) return <div style={{ ...card, padding: 16, color: "var(--muted)", fontSize: 13 }}>Loading…</div>;
  const upd = (p) => { update(p); onSaved({ ...entry, ...p, entry_date: date }); };
  const head = { fontSize: 13, fontWeight: 600, color: "var(--title)" };
  return (
    <div style={{ ...card, padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <b style={{ fontSize: 15, fontWeight: 600, color: "var(--title)" }}>{date === today ? "Today" : longDate(date, { weekday: "long", month: "long", day: "numeric" })}</b>
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{status}</span>
        <SourcePicker id="j-src-page" source={source} onChange={setSource} />
      </div>
      <Quote date={date} source={source} when="morning" size={15} />
      <span style={head}>Morning</span>
      <MorningFields entry={entry} update={upd} compact />
      <span style={{ ...head, marginTop: 4 }}>Evening</span>
      <EveningFields entry={entry} update={upd} />
    </div>
  );
}

function EntryCard({ e, onOpen }) {
  return (
    <button onClick={() => onOpen(e.entry_date)} style={{ textAlign: "left", background: "none", border: "none", borderBottom: "1px solid var(--line)", padding: "10px 2px 12px", cursor: "pointer", fontFamily: "inherit", color: "var(--text)", display: "flex", flexDirection: "column", gap: 4 }}>
      <b style={{ fontSize: 13, fontWeight: 600 }}>{longDate(e.entry_date)}</b>
      {LINES.map(([k, l]) => text(e, k) && <span key={k} style={{ fontSize: 13, lineHeight: 1.45 }}><span style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600, marginRight: 6 }}>{l}</span>{text(e, k)}</span>)}
    </button>
  );
}

export default function JournalView({ mobile }) {
  const today = ymdLocal();
  const [entries, setEntries] = useState([]);
  const [sel, setSel] = useState(today);
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [q, setQ] = useState("");
  useEffect(() => { db.getJournalEntries().then(setEntries).catch(e => console.error("Journal:", e)); }, []);

  // Keep the calendar and list in step with edits to the open day
  const onSaved = (row) => setEntries(list => [row, ...list.filter(x => x.entry_date !== row.entry_date)].sort((a, b) => b.entry_date.localeCompare(a.entry_date)));
  const byDate = useMemo(() => Object.fromEntries(entries.map(e => [e.entry_date, e])), [entries]);

  const first = month, startPad = (first.getDay() + 6) % 7, daysIn = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells = [...Array(startPad).fill(null), ...Array.from({ length: daysIn }, (_, i) => ymdLocal(new Date(first.getFullYear(), first.getMonth(), i + 1)))];
  const shade = (d) => { const e = byDate[d]; const m = hasMorning(e), ev = hasEvening(e); return m && ev ? "both" : m || ev ? "one" : null; };

  const lastMonth = (() => { const d = new Date(today + "T00:00:00"); d.setMonth(d.getMonth() - 1); return ymdLocal(d); })();
  const otd = byDate[lastMonth];
  const otdLine = otd && (text(otd, "did_well") || text(otd, "in_control") || text(otd, "do_better"));
  const needle = q.trim().toLowerCase();
  const shown = (needle ? entries.filter(e => LINES.some(([k]) => text(e, k).toLowerCase().includes(needle))) : entries.filter(e => e.entry_date !== sel))
    .filter(e => LINES.some(([k]) => text(e, k))).slice(0, needle ? 50 : 10);

  return (
    <div style={{ maxWidth: 1000, display: "grid", gridTemplateColumns: mobile ? "minmax(0,1fr)" : "280px minmax(0,1fr)", gap: 16, alignItems: "start" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ ...card, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <button aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} style={small}>‹</button>
            <b style={{ fontSize: 13, fontWeight: 600 }}>{month.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</b>
            <button aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} style={small}>›</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0,1fr))", gap: 3, textAlign: "center" }}>
            {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} style={{ fontSize: 10.5, color: "var(--muted)" }}>{d}</span>)}
            {cells.map((d, i) => d ? (
              <button key={d} onClick={() => setSel(d)} disabled={d > today} aria-label={longDate(d)} aria-pressed={d === sel}
                style={{ aspectRatio: "1", maxWidth: "100%", borderRadius: 6, border: d === today ? "1.5px solid var(--text)" : "1.5px solid transparent", cursor: d > today ? "default" : "pointer", fontFamily: "inherit", fontSize: 12, fontVariantNumeric: "tabular-nums", opacity: d > today ? 0.35 : 1,
                  background: shade(d) === "both" ? "var(--amber)" : shade(d) === "one" ? "color-mix(in srgb, var(--amber) 38%, transparent)" : "transparent",
                  color: shade(d) === "both" ? "var(--bg)" : "var(--text)", fontWeight: d === sel ? 700 : 400, boxShadow: d === sel ? "inset 0 0 0 1px var(--dim)" : "none" }}>
                {+d.slice(8)}
              </button>
            ) : <span key={"p" + i} />)}
          </div>
          <div style={{ display: "flex", gap: 12, fontSize: 11, color: "var(--muted)", flexWrap: "wrap" }}>
            <span><i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, marginRight: 4, background: "color-mix(in srgb, var(--amber) 38%, transparent)" }} />Morning or evening</span>
            <span><i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, marginRight: 4, background: "var(--amber)" }} />Both</span>
          </div>
        </div>
        <input id="j-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search your journal" style={field} />
        <div style={{ fontSize: 11.5, color: "var(--muted)" }}>Only you can read your journal.</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
        {otdLine && !needle && (
          <button onClick={() => setSel(lastMonth)} style={{ textAlign: "left", background: "color-mix(in srgb, var(--amber) 12%, var(--surface))", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px", cursor: "pointer", fontFamily: "inherit", color: "var(--text)" }}>
            <span style={{ display: "block", fontSize: 10.5, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--muted)", fontWeight: 600 }}>On this day last month · {longDate(lastMonth, { month: "short", day: "numeric" })}</span>
            <span style={{ fontSize: 13 }}>“{otdLine}”</span>
          </button>
        )}
        {!needle && <DayEditor key={sel} date={sel} today={today} onSaved={onSaved} />}
        <div style={{ ...card, padding: "4px 14px 6px", display: "flex", flexDirection: "column" }}>
          <span style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", padding: "10px 0 2px" }}>{needle ? `${shown.length} match${shown.length === 1 ? "" : "es"}` : "Earlier entries"}</span>
          {shown.map(e => <EntryCard key={e.entry_date} e={e} onOpen={(d) => { setQ(""); setSel(d); setMonth(new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, 1)); }} />)}
          {shown.length === 0 && <span style={{ fontSize: 12.5, color: "var(--muted)", padding: "8px 0 10px" }}>{needle ? "Nothing matches." : "Your past entries will show here."}</span>}
        </div>
      </div>
    </div>
  );
}
