import { describe, it, expect } from 'vitest'
import { isShown, setGlobal, setForProject, fromLegacy, emptyPrefs } from '../src/navPrefs.js'

describe('sidebar show/hide', () => {
  it('always shows the core items', () => {
    const p = setGlobal(emptyPrefs(), 'issues', false)
    expect(isShown(p, 'issues', 'a')).toBe(true)
    expect(isShown(p, 'today')).toBe(true)
  })
  it('hides for every project, and a project can override', () => {
    let p = setGlobal(emptyPrefs(), 'news', false)
    expect(isShown(p, 'news', 'a')).toBe(false)
    p = setForProject(p, 'a', 'news', true)
    expect(isShown(p, 'news', 'a')).toBe(true)
    expect(isShown(p, 'news', 'b')).toBe(false)
    p = setForProject(p, 'a', 'news', null)
    expect(isShown(p, 'news', 'a')).toBe(false)
    expect(p.projects.a).toBeUndefined()
  })
  it('hides software-only items by default', () => {
    expect(isShown(emptyPrefs(), 'files', 'a')).toBe(false)
    expect(isShown(emptyPrefs(), 'notes', 'a')).toBe(true)
  })
  it('turns the old per-project lists into overrides', () => {
    const p = fromLegacy({ a: ['news', 'board'], b: [] })
    expect(isShown(p, 'news', 'a')).toBe(false)
    expect(isShown(p, 'news', 'b')).toBe(true)
  })
})
