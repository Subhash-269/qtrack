// Week planning, shared by the web app (Week view), the MCP server (get_week / plan_week) and tests.
// A task or test case can have `planned_for` (the day you mean to work on it), separate from
// `due_date` (the deadline). Weeks start on Monday unless the user picked Sunday
// (user_settings.week_starts_on: 1 = Monday, 0 = Sunday). Plain JS, no npm imports.

import { isTaskDone } from './status.js'

const unwrap = (res) => { if (res.error) throw res.error; return res.data || [] }
const pad = (n) => String(n).padStart(2, '0')
export const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
const parse = (s) => new Date(s + 'T00:00:00Z')
export const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d) }

// The 7-day week containing `date` (YYYY-MM-DD), starting on Monday (1) or Sunday (0)
export function weekOf(date, startsOn = 1) {
  const dow = (parse(date).getUTCDay() - (startsOn === 0 ? 0 : 1) + 7) % 7 // days since week start
  const start = addDays(date, -dow)
  return { start, end: addDays(start, 6), days: Array.from({ length: 7 }, (_, i) => addDays(start, i)) }
}

const isOpen = (r) => (r.kind === 'test' ? r.status !== 'pass' : !isTaskDone(r.status))

// Everything the Week view and get_week show for one week. Archived projects are left out.
// Returns { start, end, days: [{ date, items }], unplanned, deadlines, meetings }
export async function getWeek(client, userId, { date, startsOn = 1 }) {
  const wk = weekOf(date, startsOn)
  const q = (t) => client.from(t).select('*').eq('user_id', userId)
  const [projects, tasks, tests, meetings] = await Promise.all([
    q('projects').then(unwrap),
    q('issues').then(unwrap),
    q('test_cases').then(unwrap),
    q('meetings').gte('meeting_date', wk.start).lte('meeting_date', wk.end).then(unwrap),
  ])
  const archived = new Set(projects.filter(p => p.archived_at).map(p => p.id))
  const all = [...tasks.map(r => ({ ...r, kind: 'issue' })), ...tests.map(r => ({ ...r, kind: 'test' }))].filter(r => !archived.has(r.project_id))
  const inWeek = (d) => d && d >= wk.start && d <= wk.end
  const byDue = (a, b) => ((a.due_date || '9999') < (b.due_date || '9999') ? -1 : (a.due_date || '9999') > (b.due_date || '9999') ? 1 : 0)
  return {
    start: wk.start,
    end: wk.end,
    days: wk.days.map(d => ({ date: d, items: all.filter(r => r.planned_for === d && (isOpen(r) || inWeek(r.planned_for))) })),
    unplanned: all.filter(r => isOpen(r) && !r.planned_for).sort(byDue),
    deadlines: all.filter(r => isOpen(r) && inWeek(r.due_date)),
    meetings: meetings.filter(m => !m.cancelled && !archived.has(m.project_id)),
  }
}

export { isOpen }

// Meetings take their share of a day's focus goal: each 30 minutes (a pomodoro and its break) uses one
const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0) }
export const meetingMinutes = (meetings) => meetings.filter(m => !m.cancelled).reduce((a, m) => a + Math.max(0, toMin(m.end_time) - toMin(m.start_time)), 0)
export const meetingPomodoros = (meetings) => Math.round(meetingMinutes(meetings) / 30)
// How many pomodoros of tasks still fit: goal minus meeting time, never below zero
export const dayCapacity = (goal, meetings) => Math.max(0, goal - meetingPomodoros(meetings))

// The user's week start (1 Monday, 0 Sunday); Monday if not set or the table is missing
export async function getWeekStart(client, userId) {
  const { data, error } = await client.from('user_settings').select('week_starts_on').eq('user_id', userId).maybeSingle()
  if (error) return 1
  return data?.week_starts_on === 0 ? 0 : 1
}
