import { describe, it, expect } from 'vitest'
import { boxOf, moveTo, isUrgent } from '../supabase/functions/_shared/matrix.js'

const today = '2026-12-06'
const t = (r) => ({ priority: 'medium', due_date: null, urgent_override: null, matrix_sorted: false, ...r })

describe('priority matrix', () => {
  it('puts tasks in boxes from priority and due date', () => {
    expect(boxOf(t({ priority: 'high', due_date: '2026-12-07' }), today)).toBe('ui')
    expect(boxOf(t({ priority: 'critical', due_date: '2026-12-20' }), today)).toBe('in')
    expect(boxOf(t({ priority: 'low', due_date: '2026-12-06' }), today)).toBe('un')
    expect(boxOf(t({ priority: 'low' }), today)).toBe('nn')
  })
  it('keeps undecided tasks in the tray until placed', () => {
    expect(boxOf(t({}), today)).toBe('tray')
    expect(boxOf(t({ matrix_sorted: true }), today)).toBe('nn')
  })
  it('lets a drag override urgency, except for overdue tasks', () => {
    expect(isUrgent(t({ due_date: '2026-12-06', urgent_override: false }), today)).toBe(false)
    expect(isUrgent(t({ urgent_override: true }), today)).toBe(true)
    expect(isUrgent(t({ due_date: '2026-12-01', urgent_override: false }), today)).toBe(true)
    expect(isUrgent(t({ due_date: '2026-12-10' }), today, 5)).toBe(true)
  })
  it('works out the changes for a move', () => {
    expect(moveTo(t({ priority: 'low' }), 'ui', today)).toEqual({ matrix_sorted: true, urgent_override: true, priority: 'high' })
    expect(moveTo(t({ priority: 'critical' }), 'in', today)).toEqual({ matrix_sorted: true, urgent_override: false })
    expect(moveTo(t({ priority: 'high' }), 'nn', today)).toEqual({ matrix_sorted: true, urgent_override: false, priority: 'medium' })
    expect(moveTo(t({ due_date: '2026-12-01' }), 'in', today)).toBeNull()
  })
})
