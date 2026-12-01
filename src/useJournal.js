// Journal hooks: the quote source setting and one day's entry with autosave
import { useState, useEffect, useRef } from "react";
import * as db from "./storage";
import { EMPTY_ENTRY } from "./journal";

// Quote source setting (saved to the account)
export function useQuoteSource() {
  const [source, setSource] = useState("mixed");
  useEffect(() => { db.getQuoteSource().then(setSource).catch(() => {}); }, []);
  const change = async (s) => { const prev = source; setSource(s); try { await db.setQuoteSource(s); } catch { setSource(prev); } };
  return [source, change];
}

// Loads one day's entry and saves edits a moment after typing stops
export function useJournalEntry(date) {
  const [entry, setEntry] = useState(null);
  const [status, setStatus] = useState("");
  const pending = useRef({}), timer = useRef(null), dateRef = useRef(date);
  const flush = async () => {
    clearTimeout(timer.current);
    const patch = pending.current; pending.current = {};
    if (!Object.keys(patch).length) return;
    setStatus("Saving…");
    try { await db.saveJournalEntry(dateRef.current, patch); setStatus("Saved"); }
    catch (e) { setStatus("Couldn't save: " + (e.message || e)); }
  };
  useEffect(() => {
    dateRef.current = date;
    let live = true;
    db.getJournalEntry(date).then(e => { if (live) { setEntry({ ...EMPTY_ENTRY, ...(e || {}) }); setStatus(""); } }).catch(() => { if (live) setEntry({ ...EMPTY_ENTRY }); });
    return () => { live = false; flush(); };
  }, [date]);
  const update = (patch) => {
    setEntry(e => ({ ...e, ...patch }));
    pending.current = { ...pending.current, ...patch };
    setStatus("");
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 800);
  };
  return { entry, update, status, flush };
}
