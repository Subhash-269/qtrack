import { describe, it, expect } from 'vitest'
import { quoteFor } from '../src/quotes.js'
import { hasMorning, hasEvening, ymdLocal } from '../src/journal.js'
import QUOTES from '../src/data/quotes.json'

const list = [
  { source: 'stoic', when: 'morning', text: 's-m1' }, { source: 'stoic', when: 'morning', text: 's-m2' },
  { source: 'stoic', when: 'evening', text: 's-e1' }, { source: 'gita', when: 'any', text: 'g-a1' },
]

describe('quoteFor', () => {
  it('is the same all day and changes from day to day', () => {
    expect(quoteFor('2026-12-01', 'stoic', 'morning', list)).toBe(quoteFor('2026-12-01', 'stoic', 'morning', list))
    expect(quoteFor('2026-12-01', 'stoic', 'morning', list)).not.toBe(quoteFor('2026-12-02', 'stoic', 'morning', list))
  })
  it('keeps to the chosen source and time of day', () => {
    expect(quoteFor('2026-12-01', 'stoic', 'evening', list).text).toBe('s-e1')
    expect(quoteFor('2026-12-01', 'gita', 'evening', list).text).toBe('g-a1')
  })
  it('alternates sources day by day when mixed', () => {
    const a = quoteFor('2026-12-01', 'mixed', 'morning', list).source, b = quoteFor('2026-12-02', 'mixed', 'morning', list).source
    expect(a).not.toBe(b)
  })
  it('returns null with no quotes', () => { expect(quoteFor('2026-12-01', 'stoic', 'morning', [])).toBeNull() })
})

describe('quote data', () => {
  it('every quote names its source, author, reference and translator', () => {
    for (const q of QUOTES) {
      expect(['stoic', 'gita']).toContain(q.source)
      expect(['morning', 'evening', 'any']).toContain(q.when)
      expect(q.text.length).toBeGreaterThan(10)
      expect(q.by && q.ref && q.tr).toBeTruthy()
    }
  })
})

describe('journal helpers', () => {
  it('knows which halves of a day were written', () => {
    expect(hasMorning({ in_control: [' ', ''], might_go_wrong: '' })).toBe(false)
    expect(hasMorning({ in_control: ['Write'], might_go_wrong: '' })).toBe(true)
    expect(hasEvening({ did_well: '', fell_short: ' ', do_better: '' })).toBe(false)
    expect(hasEvening({ did_well: 'Shipped', fell_short: '', do_better: '' })).toBe(true)
    expect(hasMorning(null)).toBe(false)
  })
  it('formats local dates', () => { expect(ymdLocal(new Date(2026, 0, 5))).toBe('2026-01-05') })
})

import { unseenNews } from '../src/whatsNew.js'
describe("what's new", () => {
  const list = [{ id: '2026-12-02', items: ['c', 'd'] }, { id: '2026-12-01', items: ['b'] }, { id: '2026-11-29', items: ['a'] }]
  it('shows notes newer than the last one seen', () => {
    expect(unseenNews('2026-11-29', list)).toEqual(['c', 'd', 'b'])
    expect(unseenNews('2026-12-02', list)).toEqual([])
  })
  it('shows only the newest on a first visit', () => { expect(unseenNews(null, list)).toEqual(['c', 'd']) })
})

import { farFutureNote } from '../src/dueCheck.js'
describe('due date check', () => {
  const today = new Date(2026, 11, 2)
  it('flags dates more than a year away', () => {
    expect(farFutureNote('2027-07-30', today)).toBeNull()
    expect(farFutureNote('2028-01-05', today)).toMatch(/2028, over a year away/)
    expect(farFutureNote('', today)).toBeNull()
  })
})
