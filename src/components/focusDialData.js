// Pure helpers for the clock-style focus charts (Day dial, Clock, Week rings) and the chart's
// remembered settings. No React, so Vitest can cover it.

import { isFocus } from './focusChartData'

export const VIEWS = ['bars', 'day', 'clock', 'week']
export const VIEW_LABEL = { bars: 'Bars', day: 'Day', clock: 'Clock', week: 'Week' }
export const WAKE_DEFAULT = { from: 6, to: 24 }
const KEY = 'qtrack_focus_chart'
const HOUR = 3600000

// The chart's settings live on this device, next to its range and project filter
export function loadChartPrefs() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch { return {} }
}
export function saveChartPrefs(patch) {
  const next = { ...loadChartPrefs(), ...patch }
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* storage blocked */ }
  return next
}
export function chartSettings(p = loadChartPrefs()) {
  const from = Number.isInteger(p.wakeFrom) ? p.wakeFrom : WAKE_DEFAULT.from
  const to = Number.isInteger(p.wakeTo) ? p.wakeTo : WAKE_DEFAULT.to
  return {
    view: VIEWS.includes(p.view) ? p.view : 'bars',
    waking: !!p.waking,
    wake: from < to ? { from, to } : { ...WAKE_DEFAULT },
    todayDial: p.todayDial !== false,
  }
}

// Focus sessions as spans of hours since dayStart (0–24), clipped to that day. A session is stored
// by when it ended, so it began duration_seconds earlier. projectIds = null keeps every project.
export function sessionSpans(sessions, dayStart, { projectIds = null } = {}) {
  const pick = projectIds ? new Set(projectIds) : null
  const t0 = dayStart.getTime()
  const out = []
  for (const s of sessions) {
    if (!isFocus(s) || (pick && !pick.has(s.project_id))) continue
    const end = new Date(s.completed_at).getTime()
    const sec = s.duration_seconds || 0
    const from = Math.max(0, (end - sec * 1000 - t0) / HOUR)
    const to = Math.min(24, (end - t0) / HOUR)
    if (to <= 0 || from >= 24 || to <= from) continue
    out.push({ from, to, seconds: sec, project_id: s.project_id, issue_id: s.issue_id || null, test_case_id: s.test_case_id || null, at: s.completed_at })
  }
  return out.sort((a, b) => a.from - b.from)
}

// Cut spans at an hour (noon, for the Clock's morning and afternoon rings)
export function splitAt(spans, h) {
  const out = []
  for (const s of spans) {
    if (s.from < h && s.to > h) out.push({ ...s, to: h }, { ...s, from: h, part: true })
    else out.push(s)
  }
  return out
}

// Keep only the waking window; also report the minutes that fall outside it
export function clipToWindow(spans, { from, to }) {
  let outside = 0
  const kept = []
  for (const s of spans) {
    const a = Math.max(s.from, from), b = Math.min(s.to, to)
    outside += (s.to - s.from - Math.max(0, b - a)) * 60
    if (b > a) kept.push({ ...s, from: a, to: b })
  }
  return { spans: kept, outsideMinutes: Math.round(outside) }
}

// Degrees clockwise from 12 o'clock for an hour of the day.
// day: 24 hours round the circle. waking: the window spread over 270°, open at the bottom.
// clock: 12 hours round the circle, counted from base (0 for the morning ring, 12 for the
// afternoon one) so a span ending at noon or midnight ends at 360°, not 0°.
export function hourAngle(h, mode, wake = WAKE_DEFAULT, base = 0) {
  if (mode === 'clock') return (h - base) * 30
  if (mode === 'waking') return -135 + ((h - wake.from) / (wake.to - wake.from)) * 270
  return (h / 24) * 360
}

export const hourText = (h) => { const x = ((h % 24) + 24) % 24; return x === 0 ? '12a' : x < 12 ? `${x}a` : x === 12 ? '12p' : `${x - 12}p` }

export function clockTime(h) {
  const total = Math.round(h * 60), hh = Math.floor(total / 60) % 24, mm = total % 60
  return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'am' : 'pm'}`
}

// "1:00 – 1:50 pm", "11:40 am – 12:05 pm"
function fmtH(h) {
  const t = Math.round(h * 60), hh = Math.floor(t / 60) % 24, mm = t % 60;
  return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, '0')}`;
}
export function fmtRange(s) {
  const pm = (h) => (Math.floor(Math.round(h * 60) / 60) % 24) >= 12 ? 'pm' : 'am';
  const a = pm(s.from), b = pm(s.to);
  return `${fmtH(s.from)}${a === b ? '' : ` ${a}`} – ${fmtH(s.to)} ${b}`;
}
