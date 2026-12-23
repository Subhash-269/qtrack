// Two tabs (or a laptop and a phone) both reach 0:00 on the same synced timer. Only one may log the
// pomodoro: they used to log it twice, doubling the day's focus.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mockSupabase, resetDemo } from '../src/demo/mockSupabase.js'

vi.mock('../src/supabaseClient', () => ({ supabase: mockSupabase, isDemo: true }))
const db = await import('../src/storage.js')

const startedAt = new Date(Date.now() - 25 * 60 * 1000).toISOString()
const running = { st: 'running', type: 'work', done: 1, total: 1500, left: 0, startedAt, tType: null, tId: null }
const next = { st: 'idle', type: 'short_break', done: 2, total: 300, left: 300, startedAt: null }

beforeEach(async () => { resetDemo(); await db.saveTimerState(running) })

describe('claimTimerFinish', () => {
  it('lets the first tab log the session and stops the second', async () => {
    expect(await db.claimTimerFinish(startedAt, next)).toBe(true)
    expect(await db.claimTimerFinish(startedAt, next)).toBe(false)
  })

  it('writes the next timer state, so every tab ends up on the break', async () => {
    await db.claimTimerFinish(startedAt, next)
    const row = (await mockSupabase.from('timer_state').select('*').maybeSingle()).data
    expect(row).toMatchObject({ state: 'idle', session_type: 'short_break', sessions_completed: 2, started_at: null })
  })

  it('still logs when the shared row is stale (this tab was offline when it started)', async () => {
    const later = new Date(Date.parse(startedAt) + 60_000).toISOString()
    expect(await db.claimTimerFinish(later, next)).toBe(true)
  })

  it('skips when a newer session has already started elsewhere', async () => {
    const older = new Date(Date.parse(startedAt) - 30 * 60_000).toISOString()
    expect(await db.claimTimerFinish(older, next)).toBe(false)
  })
})
