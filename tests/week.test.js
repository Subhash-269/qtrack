// Week planning: week bounds (Monday or Sunday start), getWeek, get_week / plan_week tools,
// and Today picking up planned tasks.
import { describe, it, expect, beforeEach } from 'vitest'
import { mockSupabase as client, resetDemo } from '../src/demo/mockSupabase.js'
import { DEMO_USER } from '../src/demo/seed.js'
import { callTool } from '../supabase/functions/mcp/tools.js'
import { weekOf, getWeek, addDays } from '../supabase/functions/_shared/week.js'
import { getToday } from '../supabase/functions/_shared/today.js'

const userId = DEMO_USER.id
const call = (name, args) => callTool(name, { client, userId, clientId: 'test' }, args)
const openTasks = async () => (await client.from('issues').select('*').eq('user_id', userId)).data.filter(i => !['done', 'skipped'].includes(i.status))

beforeEach(() => resetDemo())

describe('weekOf', () => {
  it('starts on Monday by default and on Sunday when asked', () => {
    expect(weekOf('2026-11-29')).toMatchObject({ start: '2026-11-23', end: '2026-11-29' }) // a Sunday ends a Monday week
    expect(weekOf('2026-11-30')).toMatchObject({ start: '2026-11-30', end: '2026-12-06' })
    expect(weekOf('2026-11-29', 0)).toMatchObject({ start: '2026-11-29', end: '2026-12-05' })
    expect(weekOf('2026-12-31').days).toHaveLength(7)
  })
})

describe('plan_week and get_week', () => {
  beforeEach(() => client.from('mcp_settings').insert({ user_id: userId, allow_writes: true }))

  it('plans tasks onto days, shows them per day with pomodoros, and one undo reverses all', async () => {
    const [a, b] = await openTasks()
    // Future days only (plan_week skips past days), so the test works on any day of the week
    const d1 = addDays(new Date().toISOString().slice(0, 10), 1), d2 = addDays(d1, 1)
    const { data, summary } = await call('plan_week', { moves: [{ task_id: a.id, day: d1 }, { task_id: b.id, day: d2 }] })
    expect(summary).toMatch(/^Planned 2 tasks across 2 days/)
    const day = async (d) => (await call('get_week', { date: d })).data.days.find(x => x.date === d)
    const wk = await call('get_week', { date: d1 })
    expect(wk.data.week_starts_on).toBe('monday')
    expect((await day(d1)).items.map(i => i.id)).toContain(a.id)
    expect((await day(d2)).items.map(i => i.id)).toContain(b.id)
    expect((await day(d1)).planned_pomodoros).toBeGreaterThan(0)
    expect(wk.data.unplanned.map(i => i.id)).not.toContain(a.id)
    // deadlines don't change
    expect((await openTasks()).find(t => t.id === a.id).due_date ?? null).toBe(a.due_date ?? null)
    await call('undo', { undo_id: data.undo_id })
    expect((await openTasks()).find(t => t.id === a.id).planned_for ?? null).toBeNull()
  })

  it('honours a Sunday week start', async () => {
    await client.from('user_settings').insert({ user_id: userId, week_starts_on: 0, daily_goal_pomodoros: 6 })
    const wk = await call('get_week', { date: '2026-11-29' })
    expect(wk.data).toMatchObject({ start: '2026-11-29', week_starts_on: 'sunday', daily_goal_pomodoros: 6 })
  })

  it('Today lists tasks planned for today, and plans from earlier days that did not happen', async () => {
    const [a, b] = await openTasks()
    const today = new Date().toISOString().slice(0, 10)
    await call('plan_week', { moves: [{ task_id: a.id, day: today }, { task_id: b.id, day: addDays(today, -2) }] })
    const t = await getToday(client, userId, { date: today, startOfDayISO: new Date(today + 'T00:00:00Z').toISOString() })
    expect(t.planned.map(r => r.id)).toContain(a.id)
    expect(t.slipped.map(r => r.id)).toContain(b.id)
    const w = await getWeek(client, userId, { date: today })
    expect(w.days.flatMap(d => d.items).map(r => r.id)).toContain(a.id)
  })
})

import { meetingMinutes, meetingPomodoros, dayCapacity } from '../supabase/functions/_shared/week.js'
describe('meeting time in the week', () => {
  const m = (s, e, r = {}) => ({ start_time: s, end_time: e, cancelled: false, ...r })
  it('takes 1 pomodoro per 30 minutes of meetings from the goal', () => {
    const wed = [m('17:50:00', '19:00:00'), m('20:00', '21:00')]
    expect(meetingMinutes(wed)).toBe(130)
    expect(meetingPomodoros(wed)).toBe(4)
    expect(dayCapacity(6, wed)).toBe(2)
    expect(dayCapacity(6, [m('09:00', '11:00', { cancelled: true })])).toBe(6)
    expect(dayCapacity(2, [m('08:00', '12:00')])).toBe(0)
  })
})
