// Journal helpers shared by Today, the Journal page and the tests
export const ymdLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const EMPTY_ENTRY = { in_control: [], might_go_wrong: "", did_well: "", fell_short: "", do_better: "" };
export const hasMorning = (e) => !!e && ((e.in_control || []).some(s => s.trim()) || !!e.might_go_wrong?.trim());
export const hasEvening = (e) => !!e && !!(e.did_well?.trim() || e.fell_short?.trim() || e.do_better?.trim());
