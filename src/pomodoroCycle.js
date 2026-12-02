// When does a long break come? After 4 pomodoros in a row. A gap longer than a long break
// (e.g. three in the morning, one in the evening) means you already rested, so the count starts again.
export const LONG_BREAK_GAP_MS = 15 * 60 * 1000

const counts = (s) => s.session_type === 'work' && !['waiting', 'interrupted', 'meeting'].includes(s.subtype)

// End of the last focus stretch that finished before startMs (ms), from logged sessions
export function lastFocusEnd(sessions, startMs) {
  let end = null
  for (const s of sessions || []) {
    if (!counts(s) || !s.completed_at) continue
    const t = new Date(s.completed_at).getTime()
    if (t <= startMs + 60_000 && (end === null || t > end)) end = t
  }
  return end
}

// What follows a finished focus block. done = pomodoros in the current run before this one.
export function afterWork(done, startMs, prevEndMs) {
  const rested = prevEndMs == null || startMs - prevEndMs > LONG_BREAK_GAP_MS
  const n = (rested ? 0 : done) + 1
  return n >= 4 ? { type: 'long_break', done: 0 } : { type: 'short_break', done: n }
}
