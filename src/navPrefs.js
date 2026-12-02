// Which sidebar items show. One list for every project, plus per-project overrides.
// Shape: { hidden: [id], projects: { [projectId]: { [id]: true | false } } }
export const ALWAYS_SHOWN = ['today', 'week', 'issues', 'focus']
export const DEFAULT_HIDDEN = ['tests', 'files', 'board']
// Settings > Sidebar lists these, in this order
export const NAV_CHOICES = [
  { id: 'journal', label: 'Journal', hint: 'Morning check-in and evening review', scope: 'global' },
  { id: 'rooms', label: 'Focus rooms', hint: 'Focus with friends on one timer', scope: 'global' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'calendar', label: 'Calendar', hint: 'Meetings and classes' },
  { id: 'notes', label: 'Notes' },
  { id: 'news', label: 'News', hint: 'Articles Claude finds for your topics' },
  { id: 'tests', label: 'Test cases', hint: 'For software projects' },
  { id: 'files', label: 'Files', hint: 'For software projects' },
  { id: 'board', label: 'Board', hint: 'Kanban columns' },
  { id: 'people', label: 'People', hint: 'Workshop projects' },
]

export const emptyPrefs = () => ({ hidden: [...DEFAULT_HIDDEN], projects: {} })
export const normalizePrefs = (p) => (p && Array.isArray(p.hidden) ? { hidden: p.hidden, projects: p.projects || {} } : emptyPrefs())

export function isShown(prefs, id, projectId) {
  if (ALWAYS_SHOWN.includes(id)) return true
  const p = normalizePrefs(prefs)
  const o = projectId ? p.projects[projectId]?.[id] : undefined
  return o !== undefined ? !!o : !p.hidden.includes(id)
}

export function setGlobal(prefs, id, show) {
  const p = normalizePrefs(prefs)
  const hidden = show ? p.hidden.filter(x => x !== id) : [...new Set([...p.hidden, id])]
  return { ...p, hidden }
}

// value: true (show), false (hide) or null (use the default for all projects)
export function setForProject(prefs, projectId, id, value) {
  const p = normalizePrefs(prefs)
  const cur = { ...(p.projects[projectId] || {}) }
  if (value === null) delete cur[id]; else cur[id] = value
  const projects = { ...p.projects, [projectId]: cur }
  if (!Object.keys(cur).length) delete projects[projectId]
  return { ...p, projects }
}

// The old per-project hidden lists (browser only) become per-project overrides
export function fromLegacy(map) {
  const p = { hidden: [], projects: {} }
  for (const [pid, list] of Object.entries(map || {})) {
    if (!Array.isArray(list) || !list.length) continue
    p.projects[pid] = Object.fromEntries(list.map(id => [id, false]))
  }
  return p
}
