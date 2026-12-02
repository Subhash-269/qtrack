// A due date more than a year away is usually a typo in the year (e.g. 2027 for 2026)
export function farFutureNote(ymd, today = new Date()) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null
  const d = new Date(ymd + 'T00:00:00'), limit = new Date(today); limit.setFullYear(limit.getFullYear() + 1)
  return d > limit ? `That's ${d.getFullYear()}, over a year away. Is the year right?` : null
}
