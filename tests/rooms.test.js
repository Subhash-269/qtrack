import { describe, it, expect } from 'vitest'
import { roomClock, nextPhase, focusSeconds, skewFrom, codeFromPath, ROOM_DUR } from '../src/roomClock.js'

const base = { phase: 'work', state: 'idle', phase_seconds: 1500, left_seconds: 1500, ends_at: null, round: 1 }

describe('roomClock', () => {
  it('shows the stored time while idle or paused', () => {
    expect(roomClock(base)).toEqual({ left: 1500, total: 1500, running: false })
    expect(roomClock({ ...base, state: 'paused', left_seconds: 600 }).left).toBe(600)
  })
  it('counts down to ends_at while running, corrected for clock drift', () => {
    const now = Date.parse('2026-11-29T10:00:00Z')
    const room = { ...base, state: 'running', ends_at: '2026-11-29T10:10:00Z' }
    expect(roomClock(room, now).left).toBe(600)
    expect(roomClock(room, now, 60_000).left).toBe(540) // server is a minute ahead
    expect(roomClock(room, now + 20 * 60_000).left).toBe(0)
  })
  it('returns null without a room', () => { expect(roomClock(null)).toBeNull() })
})

describe('nextPhase', () => {
  it('goes focus → short break → next focus, and a long break after the fourth', () => {
    expect(nextPhase({ phase: 'work', round: 1 })).toEqual({ phase: 'short_break', round: 1 })
    expect(nextPhase({ phase: 'short_break', round: 1 })).toEqual({ phase: 'work', round: 2 })
    expect(nextPhase({ phase: 'work', round: 4 })).toEqual({ phase: 'long_break', round: 4 })
    expect(nextPhase({ phase: 'long_break', round: 4 })).toEqual({ phase: 'work', round: 1 })
  })
})

describe('helpers', () => {
  it('caps logged focus at the block length', () => {
    expect(focusSeconds(0, 90_000)).toBe(90)
    expect(focusSeconds(0, 40 * 60_000)).toBe(ROOM_DUR.work)
    expect(focusSeconds(5000, 0)).toBe(0)
  })
  it('measures server clock drift', () => {
    expect(skewFrom({ server_now: '2026-11-29T10:00:05Z' }, Date.parse('2026-11-29T10:00:00Z'))).toBe(5000)
    expect(skewFrom({})).toBe(0)
  })
  it('reads invite codes from paths', () => {
    expect(codeFromPath('/room/AB12cd34')).toBe('ab12cd34')
    expect(codeFromPath('/room/ab12cd34/')).toBe('ab12cd34')
    expect(codeFromPath('/room/../x')).toBeNull()
    expect(codeFromPath('/today')).toBeNull()
  })
})
