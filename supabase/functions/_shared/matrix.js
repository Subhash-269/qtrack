// Priority matrix rules, shared by the app, the MCP server and the tests.
// Boxes: ui = urgent & important, in = important not urgent, un = urgent not important, nn = neither,
// tray = not sorted yet (never placed, medium priority, no due date).
export const BOXES = ['ui', 'in', 'un', 'nn']
export const BOX_NAME = { ui: 'Urgent & important', in: 'Important, not urgent', un: 'Urgent, not important', nn: 'Not urgent or important', tray: 'Not sorted yet' }
export const BOX_KEY = { ui: 'urgent_important', in: 'important', un: 'urgent', nn: 'neither' }
export const KEY_BOX = Object.fromEntries(Object.entries(BOX_KEY).map(([b, k]) => [k, b]))

const dayDiff = (a, b) => Math.round((Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10)) - Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10))) / 86400000)
export const isImportant = (t) => t.priority === 'critical' || t.priority === 'high'
export const isOverdue = (t, today) => !!t.due_date && t.due_date < today
export function isUrgent(t, today, urgentDays = 2) {
  if (isOverdue(t, today)) return true
  if (t.urgent_override === true || t.urgent_override === false) return t.urgent_override
  return !!t.due_date && dayDiff(t.due_date, today) <= urgentDays
}
export function boxOf(t, today, urgentDays = 2) {
  if (!t.matrix_sorted && t.urgent_override == null && (t.priority || 'medium') === 'medium' && !t.due_date) return 'tray'
  const imp = isImportant(t), urg = isUrgent(t, today, urgentDays)
  return imp ? (urg ? 'ui' : 'in') : (urg ? 'un' : 'nn')
}

// The changes that put a task in a box. null = it can't go there (an overdue task leaving Urgent).
export function moveTo(t, box, today) {
  const wantImp = box === 'ui' || box === 'in', wantUrg = box === 'ui' || box === 'un'
  if (!wantUrg && isOverdue(t, today)) return null
  const v = { matrix_sorted: true, urgent_override: wantUrg }
  if (wantImp && !isImportant(t)) v.priority = 'high'
  if (!wantImp && isImportant(t)) v.priority = 'medium'
  return v
}
