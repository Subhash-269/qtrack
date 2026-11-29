// Pure focus-room helpers (no app imports), shared by the app and the tests
export const ROOM_DUR = { work: 1500, short_break: 300, long_break: 900 }
export const PHASE_LABEL = { work: 'Focus', short_break: 'Break', long_break: 'Long break' }
export const REACTIONS = ['👋', '🔥', '👏']
export const MIN_LOG_SECONDS = 60

export const codeFromPath = (path) => (path.match(/^\/room\/([a-z0-9]{4,16})\/?$/i) || [])[1]?.toLowerCase() || null

// Server clock minus local clock, from a row the database just returned
export const skewFrom = (row, localNow = Date.now()) => row?.server_now ? new Date(row.server_now).getTime() - localNow : 0

// Seconds left in the current phase
export function roomClock(room, now = Date.now(), skew = 0) {
  if (!room) return null
  const total = room.phase_seconds || ROOM_DUR[room.phase] || ROOM_DUR.work
  if (room.state === 'running' && room.ends_at) {
    const left = Math.max(0, Math.ceil((new Date(room.ends_at).getTime() - (now + skew)) / 1000))
    return { left, total, running: true }
  }
  return { left: room.left_seconds ?? total, total, running: false }
}

// What comes after this phase (same rules as focus_room_action in the migration)
export function nextPhase(room) {
  if (room.phase === 'work') return { phase: room.round >= 4 ? 'long_break' : 'short_break', round: room.round }
  return { phase: 'work', round: room.phase === 'long_break' ? 1 : Math.min(room.round + 1, 4) }
}

// Focus time to log for a stretch spent in a running focus phase
export const focusSeconds = (startMs, endMs, cap = ROOM_DUR.work) => Math.max(0, Math.min(cap, Math.round((endMs - startMs) / 1000)))
