import { describe, it, expect } from 'vitest'
import { afterWork, lastFocusEnd } from '../src/pomodoroCycle.js'

const T = (h, m = 0) => Date.UTC(2026, 11, 1, h, m)
const s = (endH, endM, r = {}) => ({ session_type: 'work', subtype: 'focus', completed_at: new Date(T(endH, endM)).toISOString(), ...r })

describe('afterWork', () => {
  it('gives a long break after 4 in a row', () => {
    expect(afterWork(0, T(9), T(8, 55))).toEqual({ type: 'short_break', done: 1 })
    expect(afterWork(3, T(11), T(10, 55))).toEqual({ type: 'long_break', done: 0 })
  })
  it('starts counting again after a long gap (3 in the morning, 1 in the evening)', () => {
    expect(afterWork(3, T(18), T(11))).toEqual({ type: 'short_break', done: 1 })
    expect(afterWork(2, T(12), null)).toEqual({ type: 'short_break', done: 1 })
  })
  it('keeps the run going across a normal 5-minute break', () => {
    expect(afterWork(2, T(10, 0), T(9, 55))).toEqual({ type: 'short_break', done: 3 })
  })
})

describe('lastFocusEnd', () => {
  it('finds the last focus before a start, ignoring pauses and meetings', () => {
    const list = [s(9, 25), s(9, 55), s(10, 30, { subtype: 'waiting' }), s(11, 0, { subtype: 'meeting' }), s(12, 0)]
    expect(lastFocusEnd(list, T(11, 30))).toBe(T(9, 55))
    expect(lastFocusEnd([], T(11))).toBeNull()
  })
})
