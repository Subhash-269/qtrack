// Clock-style focus charts: sessions as spans of the day, the noon split, the waking window, angles.
import { describe, it, expect, beforeEach } from 'vitest'
import { sessionSpans, splitAt, clipToWindow, hourAngle, clockTime, chartSettings, saveChartPrefs, loadChartPrefs } from '../src/components/focusDialData.js'

const day = new Date(2026, 11, 22)
const at = (h, m = 0, d = 22) => new Date(2026, 11, d, h, m).toISOString()
const s = (completed_at, mins, project_id = 'a', extra = {}) => ({ completed_at, duration_seconds: mins * 60, session_type: 'work', subtype: 'focus', project_id, ...extra })

describe('sessionSpans', () => {
  it('starts a session duration before it ended, and keeps only focus', () => {
    const spans = sessionSpans([s(at(9, 25), 25), s(at(10), 5, 'a', { session_type: 'short_break' }), s(at(11), 30, 'a', { subtype: 'meeting' })], day)
    expect(spans).toHaveLength(1)
    expect(spans[0].from).toBeCloseTo(9)
    expect(spans[0].to).toBeCloseTo(9 + 25 / 60)
  })

  it('clips a session that began before midnight to the day', () => {
    const [sp] = sessionSpans([s(at(0, 20), 50)], day)
    expect(sp.from).toBe(0)
    expect(sp.to).toBeCloseTo(20 / 60)
    expect(sessionSpans([s(at(23, 50, 21), 25)], day)).toHaveLength(0)
  })

  it('filters by project and sorts by start', () => {
    const spans = sessionSpans([s(at(15), 25, 'b'), s(at(9), 25, 'a'), s(at(12), 25, 'c')], day, { projectIds: ['a', 'b'] })
    expect(spans.map(x => x.project_id)).toEqual(['a', 'b'])
  })
})

describe('splitAt and clipToWindow', () => {
  it('cuts a session that crosses noon into a morning and an afternoon part', () => {
    const parts = splitAt(sessionSpans([s(at(12, 20), 50)], day), 12)
    expect(parts).toHaveLength(2)
    expect(parts[0].to).toBe(12)
    expect(parts[1].from).toBe(12)
  })

  it('keeps the waking window and counts the minutes outside it', () => {
    const r = clipToWindow(sessionSpans([s(at(6, 10), 30), s(at(10), 25)], day), { from: 6, to: 24 })
    expect(r.spans).toHaveLength(2)
    expect(r.spans[0].from).toBe(6)
    expect(r.outsideMinutes).toBe(20)
  })
})

describe('hourAngle', () => {
  it('maps the day, the waking window and the clock rings', () => {
    expect(hourAngle(0, 'day')).toBe(0)
    expect(hourAngle(12, 'day')).toBe(180)
    expect(hourAngle(6, 'waking', { from: 6, to: 24 })).toBe(-135)
    expect(hourAngle(24, 'waking', { from: 6, to: 24 })).toBe(135)
    expect(hourAngle(12, 'clock', undefined, 0)).toBe(360)
    expect(hourAngle(15, 'clock', undefined, 12)).toBe(90)
  })

  it('writes times the way the app does', () => {
    expect(clockTime(13.5)).toBe('1:30 pm')
    expect(clockTime(0)).toBe('12:00 am')
    expect(clockTime(12)).toBe('12:00 pm')
  })
})

describe('chart settings', () => {
  beforeEach(() => {
    const store = {}
    globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v) }, removeItem: k => { delete store[k] } }
  })

  it('defaults to bars, 6 am to midnight, small dial on', () => {
    expect(chartSettings({})).toEqual({ view: 'bars', waking: false, wake: { from: 6, to: 24 }, todayDial: true })
  })

  it('remembers a choice without losing the range and filter already saved', () => {
    localStorage.setItem('qtrack_focus_chart', JSON.stringify({ range: 'week', projects: ['a'] }))
    saveChartPrefs({ view: 'clock', wakeFrom: 7, wakeTo: 23 })
    expect(loadChartPrefs()).toMatchObject({ range: 'week', projects: ['a'], view: 'clock' })
    expect(chartSettings().wake).toEqual({ from: 7, to: 23 })
  })

  it('ignores an unknown view and a backwards window', () => {
    expect(chartSettings({ view: 'pie', wakeFrom: 22, wakeTo: 8 })).toMatchObject({ view: 'bars', wake: { from: 6, to: 24 } })
  })
})

describe('fmtRange', () => {
  it('shows am/pm once when both ends share it', async () => {
    const { fmtRange } = await import('../src/components/focusDialData.js')
    expect(fmtRange({ from: 13, to: 13 + 50 / 60 })).toBe('1:00 – 1:50 pm')
    expect(fmtRange({ from: 11 + 40 / 60, to: 12 + 5 / 60 })).toBe('11:40 am – 12:05 pm')
  })
})
