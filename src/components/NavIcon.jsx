// Navigation icons: one line-icon set (24px grid, 1.8px stroke, round caps) so every item has a
// distinct, recognisable shape. Replaces the old text symbols (≡ and ☰ looked the same).
const P = {
  today: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></>,
  week: <><rect x="3" y="4.5" width="18" height="16" rx="2.5" /><path d="M3 9h18M9 9v11.5M15 9v11.5" /></>,
  journal: <><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z" /><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3" /><path d="M9 7.5h6M9 11h4" /></>,
  focus: <><circle cx="12" cy="13.5" r="7.5" /><path d="M12 13.5V10M10 2.5h4M12 2.5v3.5" /></>,
  dashboard: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
  issues: <><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><path d="M8 12.2l2.8 2.8L16.5 9" /></>,
  tests: <><path d="M9.5 3h5M10.5 3v6L5 19a1.5 1.5 0 0 0 1.3 2.2h11.4A1.5 1.5 0 0 0 19 19l-5.5-10V3" /><path d="M7.8 15h8.4" /></>,
  files: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /><circle cx="8.5" cy="14.5" r="0.6" /><circle cx="12" cy="14.5" r="0.6" /></>,
  notes: <><path d="M15 20.5H6A2.5 2.5 0 0 1 3.5 18V6A2.5 2.5 0 0 1 6 3.5h12A2.5 2.5 0 0 1 20.5 6v9z" /><path d="M15 20.5V17a2 2 0 0 1 2-2h3.5" /><path d="M7.5 8.5h9M7.5 12h5" /></>,
  news: <><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h11A1.5 1.5 0 0 1 18 5.5V19a1.5 1.5 0 0 0 1.5 1.5H6A2 2 0 0 1 4 18.5z" /><path d="M18 9h2v9.5a2 2 0 0 1-.5 2" /><path d="M7.5 7.5h7" /><rect x="7.5" y="10.5" width="3.5" height="4.5" rx="0.6" /><path d="M13 11h1.5M13 14.5h1.5" /></>,
  board: <><rect x="3.5" y="3.5" width="17" height="17" rx="2.5" /><path d="M8.5 7v8M12 7v4.5M15.5 7v10" /></>,
  people: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14a6.5 6.5 0 0 1 3 6" /></>,
  log: <><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" /><path d="M3.5 3.5V8H8" /><path d="M12 7.5V12l3 2" /></>,
  room: <><circle cx="8" cy="9" r="3" /><circle cx="16" cy="9" r="3" /><path d="M2.5 19a5.5 5.5 0 0 1 11 0M10.5 19a5.5 5.5 0 0 1 11 0" /></>,
  __more: <><circle cx="5.5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18.5" cy="12" r="1.2" /></>,
};

export default function NavIcon({ id, size = 17, fallback }) {
  const shape = P[id];
  if (!shape) return <span style={{ width: size, textAlign: "center", display: "inline-block" }}>{fallback}</span>;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
      {shape}
    </svg>
  );
}
