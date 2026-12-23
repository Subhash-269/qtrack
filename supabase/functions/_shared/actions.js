// Write actions for the MCP server (P2), plus the undo runner the Settings page also uses.
// Plain JS with no imports from npm: runs in Deno, in the browser and under Vitest.
//
// Every action returns { summary, data, undo } where `undo` is a list of operations that put
// things back the way they were. The caller stores it in mcp_calls.undo.

import { TEST_DONE } from './today.js'
import { getWeek, getWeekStart, weekOf, meetingMinutes, dayCapacity } from './week.js'
import { TASK_STATUSES, TASK_STATUS_LABEL, LEGACY_TASK_STATUS, isTaskDone, normalizeTaskStatus } from './status.js'
import { boxOf, moveTo, BOX_KEY, KEY_BOX } from './matrix.js'

export const UNDO_WINDOW_MS = 10 * 60 * 1000
export const WRITE_LIMIT_PER_HOUR = 60
const POMODORO = 25 * 60
const TIMER_COLS = ['state', 'session_type', 'sessions_completed', 'total_seconds', 'remaining_seconds', 'started_at', 'task_type', 'task_id', 'study_topic', 'project_id', 'pause_reason', 'paused_at']
const IDLE = { state: 'idle', session_type: 'work', sessions_completed: 0, total_seconds: POMODORO, remaining_seconds: POMODORO, started_at: null, task_type: null, task_id: null, study_topic: '', project_id: null, pause_reason: null, paused_at: null }

export class UserError extends Error {}

const one = (res) => { if (res.error) throw res.error; return res.data }
const many = (res) => { if (res.error) throw res.error; return res.data || [] }
const pick = (row, cols) => Object.fromEntries(cols.map(c => [c, row[c] ?? null]))
const iso = (ms) => new Date(ms).toISOString()
const kindName = (t) => (t === 'issue' ? 'task' : t)
const escapeLike = (s) => String(s).replace(/[%_\\]/g, (c) => '\\' + c)

// ---------- lookups ----------

// Active (not archived) projects. select('*') so it works before the archive migration too.
async function projects(client, userId, { includeArchived = false } = {}) {
  const all = many(await client.from('projects').select('*').eq('user_id', userId).order('created_at', { ascending: true }))
  return includeArchived ? all : all.filter(p => !p.archived_at)
}

// A project by (part of) its name, or the one used most recently.
export async function resolveProject(client, userId, name) {
  const list = await projects(client, userId)
  if (!list.length) throw new UserError('You have no active projects in QTrack. Create one, or unarchive one.')
  if (name) {
    const n = name.trim().toLowerCase()
    const archived = (await projects(client, userId, { includeArchived: true })).find(p => p.archived_at && p.name.toLowerCase() === n)
    if (archived && !list.some(p => p.name.toLowerCase() === n)) throw new UserError(`"${archived.name}" is archived. Restore it first (restore_project, or in QTrack).`)
    const exact = list.filter(p => p.name.toLowerCase() === n)
    const partial = exact.length ? exact : list.filter(p => p.name.toLowerCase().includes(n))
    if (partial.length === 1) return partial[0]
    if (!partial.length) throw new UserError(`No project matches "${name}". Projects: ${list.map(p => p.name).join(', ')}.`)
    throw new UserError(`"${name}" matches several projects: ${partial.map(p => p.name).join(', ')}. Use the full name.`)
  }
  const last = many(await client.from('focus_sessions').select('project_id, completed_at').eq('user_id', userId).order('completed_at', { ascending: false }).limit(1))[0]
  return list.find(p => p.id === last?.project_id) || list[list.length - 1]
}

// ---------- projects ----------

export async function listProjects(client, userId, { include_archived } = {}) {
  const all = await projects(client, userId, { includeArchived: true })
  const shown = include_archived ? all : all.filter(p => !p.archived_at)
  const active = all.filter(p => !p.archived_at).length
  return {
    summary: `${active} active project${active === 1 ? '' : 's'}${all.length > active ? `, ${all.length - active} archived` : ''}.`,
    data: { projects: shown.map(p => ({ id: p.id, name: p.name, type: p.type || 'project', archived: !!p.archived_at, archived_at: p.archived_at || null })) },
  }
}

// Find a project by name among all of them (archived included), exact match first.
async function findProjectAny(client, userId, name) {
  const all = await projects(client, userId, { includeArchived: true })
  const n = String(name || '').trim().toLowerCase()
  if (!n) throw new UserError('Say which project, by name.')
  const exact = all.filter(p => p.name.toLowerCase() === n)
  const matches = exact.length ? exact : all.filter(p => p.name.toLowerCase().includes(n))
  if (matches.length === 1) return { project: matches[0], all }
  if (!matches.length) throw new UserError(`No project matches "${name}". Projects: ${all.map(p => p.name + (p.archived_at ? ' (archived)' : '')).join(', ')}.`)
  throw new UserError(`"${name}" matches several projects: ${matches.map(p => p.name).join(', ')}. Use the full name.`)
}

// Archive (hide from the sidebar, Today and the assistant's defaults; data kept) or restore.
export async function setProjectArchived(client, userId, { project }, archive, now = Date.now()) {
  const { project: p, all } = await findProjectAny(client, userId, project)
  if (archive && p.archived_at) return { summary: `"${p.name}" is already archived.`, data: { project: p.name, archived: true }, undo: null }
  if (!archive && !p.archived_at) return { summary: `"${p.name}" isn't archived.`, data: { project: p.name, archived: false }, undo: null }
  if (archive && all.filter(x => !x.archived_at).length <= 1) throw new UserError(`"${p.name}" is the only active project, so it can't be archived.`)
  const archived_at = archive ? iso(now) : null
  one(await client.from('projects').update({ archived_at }).eq('id', p.id).eq('user_id', userId).select().single())
  return {
    summary: archive ? `Archived "${p.name}". Its tasks and history are kept; it's hidden from the sidebar and Today.` : `Restored "${p.name}".`,
    data: { project: p.name, project_id: p.id, archived: archive },
    undo: [{ op: 'update', table: 'projects', id: p.id, values: { archived_at: p.archived_at || null } }],
  }
}

// A task or test case by id, tagged with its kind ('issue' | 'test').
async function findItem(client, userId, id) {
  const t = one(await client.from('issues').select('*').eq('user_id', userId).eq('id', id).maybeSingle())
  if (t) return { ...t, kind: 'issue' }
  const c = one(await client.from('test_cases').select('*').eq('user_id', userId).eq('id', id).maybeSingle())
  if (c) return { ...c, kind: 'test' }
  throw new UserError(`No task or test case with id ${id}.`)
}

// ---------- timer ----------

async function timerRow(client, userId) {
  return one(await client.from('timer_state').select('*').eq('user_id', userId).maybeSingle())
}

async function writeTimer(client, userId, fields) {
  one(await client.from('timer_state').upsert({ user_id: userId, ...fields, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }).select().single())
}

// The timer as it is right now (a running timer counts down from started_at).
export function liveTimer(row, now = Date.now()) {
  if (!row || (row.state !== 'running' && row.state !== 'paused')) return { state: 'idle' }
  const total = row.total_seconds || POMODORO
  if (row.state === 'running') {
    const left = row.started_at ? Math.max(0, total - Math.floor((now - new Date(row.started_at).getTime()) / 1000)) : row.remaining_seconds
    return { state: left > 0 ? 'running' : 'finished', type: row.session_type, total, left, elapsed: total - left }
  }
  return { state: 'paused', type: row.session_type, total, left: row.remaining_seconds, elapsed: total - row.remaining_seconds, pause_reason: row.pause_reason || null, paused_at: row.paused_at || null }
}

async function logSession(client, userId, row, seconds, subtype) {
  const s = one(await client.from('focus_sessions').insert({
    user_id: userId,
    project_id: row.project_id || null,
    issue_id: row.task_type === 'issue' ? row.task_id : null,
    test_case_id: row.task_type === 'test' ? row.task_id : null,
    session_type: 'work',
    duration_seconds: seconds,
    subtype,
    study_topic: row.study_topic || '',
    source: 'assistant',
  }).select().single())
  return { op: 'delete', table: 'focus_sessions', id: s.id }
}

async function timerTitle(client, userId, row) {
  if (!row?.task_type) return null
  if (row.task_type === 'study') return row.study_topic || 'Study session'
  const t = row.task_type === 'issue' ? 'issues' : 'test_cases'
  return one(await client.from(t).select('title').eq('user_id', userId).eq('id', row.task_id).maybeSingle())?.title || null
}

export async function getTimer(client, userId, now = Date.now()) {
  const row = await timerRow(client, userId)
  const live = liveTimer(row, now)
  if (live.state === 'idle') return { summary: 'No timer running.', data: { state: 'idle' } }
  const title = await timerTitle(client, userId, row)
  const mins = Math.ceil(live.left / 60)
  const what = title ? `"${title}"` : live.type === 'work' ? 'a focus session' : 'a break'
  const summary = live.state === 'running' ? `${live.type === 'work' ? 'Focusing on' : 'On'} ${what}, ${mins} min left.`
    : live.state === 'paused' ? `Paused on ${what}${live.pause_reason ? ` (${live.pause_reason})` : ''}, ${mins} min left.`
      : `The session on ${what} has run out.`
  return { summary, data: { ...live, task_type: kindName(row.task_type), task_id: row.task_id, title, project_id: row.project_id } }
}

// Work out what to focus on from an id, a topic, or a title (creating a task if nothing matches).
async function resolveTarget(client, userId, { task_id, kind, title, project }) {
  if (task_id) {
    const item = await findItem(client, userId, task_id)
    return { task_type: item.kind, task_id: item.id, project_id: item.project_id, title: item.title, undo: [] }
  }
  if (!title?.trim()) throw new UserError('Say what to focus on: a task_id from search_tasks, or a title.')
  if (kind === 'topic') {
    const p = await resolveProject(client, userId, project)
    return { task_type: 'study', task_id: null, study_topic: title.trim(), project_id: p.id, title: title.trim(), undo: [] }
  }

  const pattern = `%${escapeLike(title.trim())}%`
  const projectFilter = project ? (await resolveProject(client, userId, project)).id : null
  const q = (t) => { let b = client.from(t).select('*').eq('user_id', userId).ilike('title', pattern); if (projectFilter) b = b.eq('project_id', projectFilter); return b }
  const [tasks, tests] = await Promise.all([q('issues').then(many), kind === 'task' ? [] : q('test_cases').then(many)])
  const open = [
    ...tasks.filter(r => !isTaskDone(r.status)).map(r => ({ ...r, kind: 'issue' })),
    ...(kind === 'task' ? [] : tests.filter(r => !TEST_DONE.includes(r.status)).map(r => ({ ...r, kind: 'test' }))),
  ]
  const exact = open.filter(r => r.title.toLowerCase() === title.trim().toLowerCase())
  const matches = exact.length ? exact : open
  if (matches.length === 1) { const m = matches[0]; return { task_type: m.kind, task_id: m.id, project_id: m.project_id, title: m.title, undo: [] } }
  if (matches.length > 1) {
    throw new UserError(`"${title}" matches ${matches.length} items. Call start_focus again with one task_id:\n` + matches.slice(0, 8).map(m => `- ${m.id}: ${m.title} (${kindName(m.kind)})`).join('\n'))
  }

  // No match: create a task (decision D3) and focus on it
  const p = await resolveProject(client, userId, project)
  const created = await insertTask(client, userId, { project_id: p.id, title: title.trim() })
  return { task_type: 'issue', task_id: created.id, project_id: p.id, title: created.title, created: { id: created.id, project: p.name }, undo: [{ op: 'delete', table: 'issues', id: created.id }] }
}

export async function startFocus(client, userId, args, now = Date.now()) {
  const minutes = args.minutes || 25
  const row = await timerRow(client, userId)
  const live = liveTimer(row, now)
  const target = await resolveTarget(client, userId, args)

  if (live.state === 'running' && row.session_type === 'work' && row.task_type === target.task_type && row.task_id === target.task_id && (target.task_id || row.study_topic === target.study_topic)) {
    return { summary: `Already focusing on "${target.title}", ${Math.ceil(live.left / 60)} min left.`, data: { already_running: true, title: target.title }, undo: null }
  }

  const undo = [{ op: 'timer', row: row ? pick(row, TIMER_COLS) : IDLE }]
  // Switching tasks mid-session: log the time spent on the previous one
  if ((live.state === 'running' || live.state === 'paused') && row.session_type === 'work' && row.task_type && live.elapsed >= 10) {
    undo.push(await logSession(client, userId, row, live.elapsed, row.task_type === 'study' ? 'study' : 'focus'))
  }
  await writeTimer(client, userId, {
    state: 'running', session_type: 'work',
    sessions_completed: row?.session_type === 'work' ? row.sessions_completed || 0 : 0,
    total_seconds: minutes * 60, remaining_seconds: minutes * 60, started_at: iso(now),
    task_type: target.task_type, task_id: target.task_id, study_topic: target.study_topic || '',
    project_id: target.project_id, pause_reason: null, paused_at: null,
  })
  undo.push(...target.undo)

  const ends = new Date(now + minutes * 60000)
  return {
    summary: `${target.created ? `Created task "${target.title}" in ${target.created.project} and started` : 'Started'} a ${minutes}-min focus on "${target.title}".`,
    data: { title: target.title, kind: kindName(target.task_type), task_id: target.task_id, project_id: target.project_id, minutes, started_at: iso(now), ends_at: ends.toISOString(), created_task: target.created || null, link: target.task_id ? `/focus?task=${target.task_id}` : '/focus' },
    undo,
  }
}

export async function pauseFocus(client, userId, { reason }, now = Date.now()) {
  const row = await timerRow(client, userId)
  const live = liveTimer(row, now)
  if (live.state !== 'running') throw new UserError(live.state === 'paused' ? 'The timer is already paused.' : 'No timer is running.')
  await writeTimer(client, userId, { ...pick(row, TIMER_COLS), state: 'paused', remaining_seconds: live.left, started_at: null, pause_reason: reason || null, paused_at: iso(now) })
  const title = await timerTitle(client, userId, row)
  return {
    summary: `Paused${title ? ` "${title}"` : ''}${reason ? ` (${reason})` : ''} with ${Math.ceil(live.left / 60)} min left.`,
    data: { title, reason: reason || null, left_seconds: live.left, focused_seconds: live.elapsed },
    undo: [{ op: 'timer', row: pick(row, TIMER_COLS) }],
  }
}

export async function resumeFocus(client, userId, _args, now = Date.now()) {
  const row = await timerRow(client, userId)
  const live = liveTimer(row, now)
  if (live.state !== 'paused') throw new UserError(live.state === 'running' ? 'The timer is already running.' : 'Nothing is paused.')
  const undo = [{ op: 'timer', row: pick(row, TIMER_COLS) }]
  // Same as the app: a pause with a reason is logged as its own entry
  const pauseSecs = row.paused_at ? Math.round((now - new Date(row.paused_at).getTime()) / 1000) : 0
  if (row.pause_reason && pauseSecs >= 10) undo.push(await logSession(client, userId, row, pauseSecs, row.pause_reason))
  await writeTimer(client, userId, { ...pick(row, TIMER_COLS), state: 'running', started_at: iso(now - (row.total_seconds - row.remaining_seconds) * 1000), pause_reason: null, paused_at: null })
  const title = await timerTitle(client, userId, row)
  return { summary: `Resumed${title ? ` "${title}"` : ''}, ${Math.ceil(row.remaining_seconds / 60)} min left.`, data: { title, left_seconds: row.remaining_seconds, paused_seconds: pauseSecs }, undo }
}

export async function stopFocus(client, userId, { mark_done }, now = Date.now()) {
  const row = await timerRow(client, userId)
  const live = liveTimer(row, now)
  if (live.state === 'idle') throw new UserError('No timer is running.')
  const undo = [{ op: 'timer', row: pick(row, TIMER_COLS) }]
  const title = await timerTitle(client, userId, row)
  const logged = row.session_type === 'work' && live.elapsed >= 10 ? live.elapsed : 0
  if (logged) undo.push(await logSession(client, userId, row, logged, row.task_type === 'study' ? 'study' : 'focus'))
  await writeTimer(client, userId, IDLE)

  let done = false
  if (mark_done && (row.task_type === 'issue' || row.task_type === 'test')) {
    const item = await findItem(client, userId, row.task_id)
    if (item.kind === 'issue') {
      one(await client.from('issues').update({ status: 'done', resolved_at: iso(now) }).eq('id', item.id).eq('user_id', userId).select().single())
      undo.push({ op: 'update', table: 'issues', id: item.id, values: { status: item.status, resolved_at: item.resolved_at ?? null } })
    } else {
      one(await client.from('test_cases').update({ status: 'pass', last_run: iso(now) }).eq('id', item.id).eq('user_id', userId).select().single())
      undo.push({ op: 'update', table: 'test_cases', id: item.id, values: { status: item.status, last_run: item.last_run ?? null } })
    }
    done = true
  }
  const m = Math.round(logged / 60)
  return {
    summary: `Stopped${title ? ` "${title}"` : ''}${logged ? `, logged ${m < 1 ? '<1' : m} min` : ''}${done ? ', marked done' : ''}.`,
    data: { title, logged_seconds: logged, marked_done: done },
    undo,
  }
}

// ---------- tasks, queue, notes ----------

async function insertTask(client, userId, { project_id, title, type = 'todo', priority = 'medium', due_date = null, planned_for = null, description = '' }) {
  return one(await client.from('issues').insert({
    user_id: userId, project_id, file_id: null, title, type, priority, description: description || '',
    estimated_pomodoros: 1, due_date: due_date || null, repo_name: '', branch_name: '', meeting_tag: null, source: 'assistant',
    ...(planned_for ? { planned_for } : {}),
  }).select().single())
}

async function queueItem(client, userId, item) {
  const type = item.kind === 'test' ? 'test' : 'issue'
  const existing = many(await client.from('task_queue').select('*').eq('user_id', userId).eq('project_id', item.project_id).order('position', { ascending: true }))
  if (existing.some(q => q.item_id === item.id)) return null
  const pos = existing.length ? Math.max(...existing.map(q => q.position || 0)) + 1 : 0
  const q = one(await client.from('task_queue').insert({ user_id: userId, project_id: item.project_id, item_type: type, item_id: item.id, position: pos }).select().single())
  return { op: 'delete', table: 'task_queue', id: q.id }
}

export async function addTask(client, userId, { title, project, type, priority, due_date, planned_for, queue, meeting_id, description }) {
  const meeting = meeting_id ? await meetingById(client, userId, meeting_id) : null
  const p = meeting && !project ? (await projects(client, userId, { includeArchived: true })).find(x => x.id === meeting.project_id) || await inboxProject(client, userId) : project ? await resolveProject(client, userId, project) : await inboxProject(client, userId)
  let t = await insertTask(client, userId, { project_id: p.id, title: title.trim(), type, priority, due_date, planned_for, description })
  if (meeting) {
    const sid = meeting.series_id || (await ensureSeries(client, userId, meeting.project_id, meeting.title)).id
    if (!meeting.series_id) one(await client.from('meetings').update({ series_id: sid }).eq('id', meeting.id).eq('user_id', userId))
    t = one(await client.from('issues').update({ meeting_series_id: sid }).eq('id', t.id).eq('user_id', userId).select().single())
  }
  const undo = [{ op: 'delete', table: 'issues', id: t.id }]
  let queued = false
  if (queue) { const op = await queueItem(client, userId, { ...t, kind: 'issue' }); if (op) { undo.push(op); queued = true } }
  return {
    summary: `Added task "${t.title}" to ${p.name}${meeting ? ` as an action item of "${meeting.title}"` : ''}${queued ? ' and queued it' : ''}.`,
    data: { task_id: t.id, title: t.title, project: p.name, type: t.type, priority: t.priority, due_date: t.due_date, queued },
    undo,
  }
}

export async function addToQueue(client, userId, { task_id }) {
  const item = await findItem(client, userId, task_id)
  const op = await queueItem(client, userId, item)
  if (!op) return { summary: `"${item.title}" is already in the queue.`, data: { task_id, already_queued: true }, undo: null }
  return { summary: `Queued "${item.title}".`, data: { task_id, title: item.title, kind: kindName(item.kind) }, undo: [op] }
}

// Delete a task. In the database, deleting a task cascades to its issue_test_links and sets
// focus_sessions.issue_id / notes.linked_issue_id to null; task_queue has no foreign key. So we
// snapshot all of those first, and undo restores the task with the same id and re-links the rest.
// Focus time can't be recreated, so a task with any is only deleted with with_focus (the user chose
// to delete the time too, which takes it off their totals); otherwise it is marked done and keeps it.
export async function deleteTask(client, userId, { task_id, with_focus = false }, now = Date.now()) {
  const task = one(await client.from('issues').select('*').eq('user_id', userId).eq('id', task_id).maybeSingle())
  if (!task) throw new UserError(`No task with id ${task_id}. Use search_tasks to find its id.`)
  const row = await timerRow(client, userId)
  if (row?.task_type === 'issue' && row.task_id === task.id && liveTimer(row, now).state !== 'idle') {
    throw new UserError(`"${task.title}" is being timed right now. Stop the timer first (stop_focus).`)
  }

  const byUser = (t) => client.from(t).select('*').eq('user_id', userId)
  const [links, queue, sessions, notes] = (await Promise.all([
    byUser('issue_test_links').eq('issue_id', task.id),
    byUser('task_queue').eq('item_type', 'issue').eq('item_id', task.id),
    byUser('focus_sessions').eq('issue_id', task.id),
    byUser('notes').eq('linked_issue_id', task.id),
  ])).map(many)

  const focus = sessions.filter(s => s.session_type === 'work')
  if (focus.length && !with_focus) {
    const mins = Math.round(focus.reduce((a, s) => a + (s.duration_seconds || 0), 0) / 60)
    const n = `${focus.length} focus session${focus.length === 1 ? '' : 's'} (${mins} min)`
    if (isTaskDone(task.status)) {
      return { summary: `Kept "${task.title}": it has ${n} and is already done. To delete it and that time, ask the user, then call again with with_focus: true.`, data: { task_id: task.id, title: task.title, kept: true, already_done: true, focus_sessions: focus.length, focus_minutes: mins }, undo: null }
    }
    const resolved_at = new Date(now).toISOString()
    one(await client.from('issues').update({ status: 'done', resolved_at }).eq('id', task.id).eq('user_id', userId))
    for (const q of queue) one(await client.from('task_queue').delete().eq('id', q.id).eq('user_id', userId))
    const undo = [{ op: 'update', table: 'issues', id: task.id, values: { status: task.status, resolved_at: task.resolved_at ?? null } }]
    if (queue.length) undo.unshift({ op: 'insert', table: 'task_queue', rows: queue })
    return {
      summary: `Marked "${task.title}" done instead of deleting it: it has ${n}, which would be lost. If the user wants that time gone too, call again with with_focus: true.`,
      data: { task_id: task.id, title: task.title, kept: true, marked_done: true, removed_from_queue: queue.length > 0, focus_sessions: focus.length, focus_minutes: mins },
      undo,
    }
  }

  if (with_focus && sessions.length) one(await client.from('focus_sessions').delete().eq('issue_id', task.id).eq('user_id', userId))
  for (const q of queue) one(await client.from('task_queue').delete().eq('id', q.id).eq('user_id', userId))
  one(await client.from('issues').delete().eq('id', task.id).eq('user_id', userId))

  // Undo runs these in reverse: task first, then what hangs off it
  const undo = []
  if (notes.length) undo.push({ op: 'relink', table: 'notes', ids: notes.map(n => n.id), values: { linked_issue_id: task.id } })
  // focus_sessions has no UPDATE policy (sessions never change), so swap the unlinked rows for the originals
  if (sessions.length) undo.push(with_focus ? { op: 'insert', table: 'focus_sessions', rows: sessions } : { op: 'replace', table: 'focus_sessions', rows: sessions })
  if (queue.length) undo.push({ op: 'insert', table: 'task_queue', rows: queue })
  if (links.length) undo.push({ op: 'insert', table: 'issue_test_links', rows: links })
  undo.push({ op: 'insert', table: 'issues', rows: [task] })

  const kept = [!with_focus && sessions.length && `${sessions.length} focus session${sessions.length === 1 ? '' : 's'}`, notes.length && `${notes.length} note${notes.length === 1 ? '' : 's'}`].filter(Boolean)
  return {
    summary: `Deleted task "${task.title}"${with_focus && sessions.length ? ` and its ${sessions.length} focus session${sessions.length === 1 ? '' : 's'}` : ''}${kept.length ? ` (its ${kept.join(' and ')} stay, unlinked)` : ''}. Undo within 10 minutes restores it.`,
    data: { task_id: task.id, title: task.title, removed_from_queue: queue.length > 0, deleted_focus_sessions: with_focus ? sessions.length : 0, unlinked: { focus_sessions: with_focus ? 0 : sessions.length, notes: notes.length, test_links: links.length } },
    undo,
  }
}

// Log focus time after the fact (the user worked without the timer). Each pomodoro is its own
// 25-min work session, back to back, ending at ended_at (default now), the way the timer logs them.
export async function logFocus(client, userId, { task_id, pomodoros = 1, minutes, ended_at }, now = Date.now()) {
  const item = await findItem(client, userId, task_id)
  if (item.kind !== 'issue' && item.kind !== 'test') throw new UserError('Pomodoros can only be logged on a task or test case.')
  const end = ended_at ? new Date(ended_at).getTime() : now
  if (Number.isNaN(end)) throw new UserError(`"${ended_at}" isn't a date and time.`)
  if (end > now + 60000) throw new UserError("Can't log focus time in the future.")
  // Exact minutes: split into 25-minute pomodoros plus the remainder, back to back
  if (minutes != null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 480)) throw new UserError('minutes must be a whole number from 1 to 480.')
  const lengths = minutes != null
    ? [...Array(Math.floor(minutes / 25)).fill(POMODORO), ...(minutes % 25 ? [(minutes % 25) * 60] : [])]
    : Array(pomodoros).fill(POMODORO)
  let t = end
  const rows = lengths.slice().reverse().map(secs => { const r = { completed_at: iso(t), duration_seconds: secs }; t -= secs * 1000; return r }).reverse().map(r => ({
    user_id: userId, project_id: item.project_id,
    issue_id: item.kind === 'issue' ? item.id : null, test_case_id: item.kind === 'test' ? item.id : null,
    session_type: 'work', subtype: 'focus', study_topic: '', source: 'assistant', ...r,
  }))
  const saved = many(await client.from('focus_sessions').insert(rows).select())
  const total = Math.round(lengths.reduce((a, s) => a + s, 0) / 60), full = lengths.filter(s => s === POMODORO).length
  return {
    summary: minutes == null
      ? `Logged ${full} pomodoro${full === 1 ? '' : 's'} (${total} min) on "${item.title}".`
      : `Logged ${total} min${full ? ` (${full} pomodoro${full === 1 ? '' : 's'}${total > full * 25 ? ` + ${total - full * 25} min` : ''})` : ''} on "${item.title}".`,
    data: { task_id: item.id, title: item.title, kind: kindName(item.kind), pomodoros: full, minutes: total, ended_at: iso(end) },
    undo: saved.map(s => ({ op: 'delete', table: 'focus_sessions', id: s.id })),
  }
}

// Change a task's status, priority, due date, title or type. The old bug-tracker words (fixed,
// wont_fix, ...) are still accepted. Moving to done/skipped stamps resolved_at (the app's reports
// use it); going back to todo/in_progress clears it.

export async function updateTask(client, userId, { task_id, status, priority, due_date, planned_for, title, type, description, project }, now = Date.now()) {
  const task = one(await client.from('issues').select('*').eq('user_id', userId).eq('id', task_id).maybeSingle())
  if (!task) throw new UserError(`No task with id ${task_id}. Use search_tasks to find its id.`)

  const values = {}
  if (status !== undefined) {
    const s = LEGACY_TASK_STATUS[status] || status
    if (!TASK_STATUSES.includes(s)) throw new UserError(`Unknown status "${status}". Use one of: ${TASK_STATUSES.join(', ')}.`)
    if (s !== normalizeTaskStatus(task.status)) {
      values.status = s
      const wasDone = isTaskDone(task.status), isDone = isTaskDone(s)
      if (isDone && !wasDone) values.resolved_at = iso(now)
      else if (!isDone) values.resolved_at = null
    }
  }
  if (priority !== undefined && priority !== task.priority) values.priority = priority
  if (due_date !== undefined && (due_date || null) !== (task.due_date || null)) values.due_date = due_date || null
  if (planned_for !== undefined && (planned_for || null) !== (task.planned_for || null)) values.planned_for = planned_for || null
  if (title !== undefined && title.trim() && title.trim() !== task.title) values.title = title.trim()
  if (type !== undefined && type !== task.type) values.type = type
  if (description !== undefined && (description || '') !== (task.description || '')) values.description = description || ''
  // Moving to another project takes the task's focus history, notes and queue entry with it
  let moveUndo = [], movedTo = null
  if (project !== undefined && project !== null && project !== '') {
    const p = await resolveProject(client, userId, project)
    if (p.id !== task.project_id) { moveUndo = await moveTaskToProject(client, userId, task, p); movedTo = p.name }
  }

  const fields = Object.keys(values).filter(k => k !== 'resolved_at')
  if (!fields.length && movedTo) return { summary: `Moved "${task.title}" to ${movedTo}, with its focus history and notes.`, data: { task_id: task.id, title: task.title, project: movedTo, changed: ['project'] }, undo: moveUndo }
  if (!fields.length) return { summary: `"${task.title}" already looks like that; nothing changed.`, data: { task_id: task.id, title: task.title, changed: [] }, undo: null }

  const after = one(await client.from('issues').update(values).eq('id', task.id).eq('user_id', userId).select().single())
  const before = pick(task, Object.keys(values))
  const label = (k) => k === 'status' ? (after.status === 'done' ? 'marked done' : after.status === 'skipped' ? 'skipped' : `moved to ${TASK_STATUS_LABEL[after.status].toLowerCase()}`)
    : k === 'due_date' ? (after.due_date ? `due ${after.due_date}` : 'no due date')
    : k === 'planned_for' ? (after.planned_for ? `planned for ${after.planned_for}` : 'not planned')
    : k === 'title' ? `renamed from "${task.title}"`
    : k === 'description' ? (after.description ? 'description updated' : 'description cleared')
    : `${k} ${after[k]}`
  return {
    summary: `"${after.title}": ${fields.map(label).join(', ')}${movedTo ? `, moved to ${movedTo}` : ''}.`,
    data: { task_id: after.id, title: after.title, status: after.status, done: isTaskDone(after.status), priority: after.priority, due_date: after.due_date, type: after.type, ...(movedTo ? { project: movedTo } : {}), changed: movedTo ? [...fields, 'project'] : fields },
    undo: [{ op: 'update', table: 'issues', id: task.id, values: before }, ...moveUndo],
  }
}

// Split a task or test case into small steps: appends them to its checklist (or replaces the
// unticked ones), the same checklist the app shows in Focus and the details panel.
export async function breakDownTask(client, userId, { task_id, steps, replace = false }) {
  const item = await findItem(client, userId, task_id)
  const table = item.kind === 'test' ? 'test_cases' : 'issues'
  const before = Array.isArray(item.scratch_checklist) ? item.scratch_checklist : (() => { try { return JSON.parse(item.scratch_checklist || '[]') } catch { return [] } })()
  const clean = steps.map(s => ({ text: String(s.text).trim(), done: false, ...(s.minutes ? { minutes: s.minutes } : {}) })).filter(s => s.text)
  if (!clean.length) throw new UserError('No steps to add.')
  const kept = replace ? before.filter(c => c.done) : before
  const next = [...kept, ...clean]
  one(await client.from(table).update({ scratch_checklist: next }).eq('id', item.id).eq('user_id', userId))
  const total = clean.reduce((a, s) => a + (s.minutes || 0), 0)
  return {
    summary: `Added ${clean.length} step${clean.length === 1 ? '' : 's'} to "${item.title}"${total ? ` (about ${total} min)` : ''}${replace && before.length !== kept.length ? `, replacing ${before.length - kept.length} unticked` : ''}.`,
    data: { task_id: item.id, title: item.title, kind: kindName(item.kind), checklist: next },
    undo: [{ op: 'update', table, id: item.id, values: { scratch_checklist: before } }],
  }
}

// Replan leftovers: move each task or test case to today (and Up next), tomorrow, later (no date)
// or let it go (Skipped; tasks only). `today` is the user's local date, YYYY-MM-DD.
export const REPLAN_TARGETS = ['today', 'tomorrow', 'later', 'let_go']
const addDay = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

export async function replanDay(client, userId, { moves }, today, now = Date.now()) {
  if (!moves?.length) throw new UserError('Nothing to replan: pass at least one { task_id, to }.')
  const undo = [], done = []
  for (const { task_id, to } of moves) {
    if (!REPLAN_TARGETS.includes(to)) throw new UserError(`Unknown target "${to}". Use one of: ${REPLAN_TARGETS.join(', ')}.`)
    const item = await findItem(client, userId, task_id)
    const table = item.kind === 'test' ? 'test_cases' : 'issues'
    if (to === 'let_go') {
      if (item.kind === 'test') throw new UserError(`"${item.title}" is a test case; only tasks can be let go.`)
      one(await client.from('issues').update({ status: 'skipped', resolved_at: iso(now) }).eq('id', item.id).eq('user_id', userId))
      undo.push({ op: 'update', table, id: item.id, values: { status: item.status, resolved_at: item.resolved_at ?? null } })
    } else {
      // Move the plan; move the deadline only when it has already passed
      const day = to === 'today' ? today : to === 'tomorrow' ? addDay(today, 1) : null
      const overdue = item.due_date && item.due_date < today
      const values = { planned_for: day, ...(overdue ? { due_date: day } : {}) }
      one(await client.from(table).update(values).eq('id', item.id).eq('user_id', userId))
      undo.push({ op: 'update', table, id: item.id, values: { planned_for: item.planned_for ?? null, ...(overdue ? { due_date: item.due_date ?? null } : {}) } })
      if (to === 'today') { const q = await queueItem(client, userId, item); if (q) undo.push(q) }
    }
    done.push({ task_id: item.id, title: item.title, to })
  }
  const count = (k) => done.filter(d => d.to === k).length
  const parts = [['today', 'today'], ['tomorrow', 'tomorrow'], ['later', 'later'], ['let_go', 'let go']].filter(([k]) => count(k)).map(([k, w]) => `${count(k)} ${w}`)
  return { summary: `Replanned ${done.length}: ${parts.join(', ')}.`, data: { moved: done }, undo }
}

// Plan many tasks onto days at once (one undo). day = YYYY-MM-DD, or null to unplan.
export async function planWeek(client, userId, { moves }) {
  if (!moves?.length) throw new UserError('Nothing to plan: pass at least one { task_id, day }.')
  const undo = [], done = []
  for (const { task_id, day } of moves) {
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new UserError(`"${day}" isn't a date (YYYY-MM-DD).`)
    const item = await findItem(client, userId, task_id)
    const table = item.kind === 'test' ? 'test_cases' : 'issues'
    if ((item.planned_for || null) === (day || null)) { done.push({ task_id: item.id, title: item.title, day: day || null, changed: false }); continue }
    one(await client.from(table).update({ planned_for: day || null }).eq('id', item.id).eq('user_id', userId))
    undo.push({ op: 'update', table, id: item.id, values: { planned_for: item.planned_for ?? null } })
    done.push({ task_id: item.id, title: item.title, day: day || null, changed: true })
  }
  const changed = done.filter(d => d.changed)
  const days = [...new Set(changed.filter(d => d.day).map(d => d.day))].sort()
  const unplanned = changed.filter(d => !d.day).length
  return {
    summary: `Planned ${changed.length - unplanned} task${changed.length - unplanned === 1 ? '' : 's'}${days.length ? ` across ${days.length} day${days.length === 1 ? '' : 's'} (${days[0]}${days.length > 1 ? ` to ${days.at(-1)}` : ''})` : ''}${unplanned ? `, unplanned ${unplanned}` : ''}.`,
    data: { moves: done },
    undo: undo.length ? undo : null,
  }
}

// The week for get_week, compacted for an assistant
export async function weekSummary(client, userId, { date }) {
  const startsOn = await getWeekStart(client, userId)
  const w = await getWeek(client, userId, { date, startsOn })
  const goal = (await client.from('user_settings').select('daily_goal_pomodoros').eq('user_id', userId).maybeSingle()).data?.daily_goal_pomodoros || 8
  const item = (r) => ({ kind: r.kind === 'issue' ? 'task' : r.kind, id: r.id, title: r.title, project_id: r.project_id, status: r.status, priority: r.priority, estimate: r.estimated_pomodoros ?? null, due_date: r.due_date, planned_for: r.planned_for ?? null })
  const days = w.days.map(d => {
    const meets = w.meetings.filter(m => m.meeting_date === d.date)
    const planned = d.items.reduce((a, r) => a + (r.estimated_pomodoros || 0), 0), room = dayCapacity(goal, meets)
    return { date: d.date, planned_pomodoros: planned, meeting_minutes: meetingMinutes(meets), room_for_tasks: room, over_by: Math.max(0, planned - room), items: d.items.map(item) }
  })
  const total = days.reduce((a, d) => a + d.planned_pomodoros, 0)
  return {
    summary: `Week ${w.start} to ${w.end}: ${total} pomodoros planned (goal ${goal}/day), ${w.unplanned.length} open tasks not planned, ${w.deadlines.length} deadlines, ${w.meetings.length} meetings.`,
    data: { start: w.start, end: w.end, week_starts_on: startsOn === 0 ? 'sunday' : 'monday', daily_goal_pomodoros: goal, days, unplanned: w.unplanned.map(item), deadlines: w.deadlines.map(item), meetings: w.meetings.map(m => ({ id: m.id, meeting_id: m.id, title: m.title, date: m.meeting_date, start_time: m.start_time, end_time: m.end_time })) },
  }
}
export { weekOf }

export async function captureNote(client, userId, { text, project, link_task_id }) {
  let projectId, projectName, linked = null
  if (link_task_id) {
    linked = await findItem(client, userId, link_task_id)
    projectId = linked.project_id
    projectName = (await projects(client, userId, { includeArchived: true })).find(p => p.id === projectId)?.name
  } else {
    const p = await resolveProject(client, userId, project); projectId = p.id; projectName = p.name
  }
  const n = one(await client.from('notes').insert({
    user_id: userId, project_id: projectId, title: '', content: text.trim(), category: 'scratch',
    linked_issue_id: linked?.kind === 'issue' ? linked.id : null, linked_test_id: linked?.kind === 'test' ? linked.id : null,
    linked_file_id: null, code_lang: '', meeting_tag: null, repo_name: '', is_study: false, tags: [], topic: '', source: 'assistant',
  }).select().single())
  return {
    summary: `Saved to Scribbles in ${projectName}${linked ? `, linked to "${linked.title}"` : ''}.`,
    data: { note_id: n.id, project: projectName, linked_to: linked ? linked.title : null },
    undo: [{ op: 'delete', table: 'notes', id: n.id }],
  }
}

// ---------- undo ----------

export async function applyUndo(client, userId, ops) {
  for (const o of ops || []) {
    if (o.op === 'timer') await writeTimer(client, userId, o.row)
    else if (o.op === 'delete') one(await client.from(o.table).delete().eq('id', o.id).eq('user_id', userId))
    else if (o.op === 'update') one(await client.from(o.table).update(o.values).eq('id', o.id).eq('user_id', userId))
    else if (o.op === 'insert') one(await client.from(o.table).insert(o.rows.map(r => ({ ...r, user_id: userId }))))
    else if (o.op === 'replace') {
      one(await client.from(o.table).delete().in('id', o.rows.map(r => r.id)).eq('user_id', userId))
      one(await client.from(o.table).insert(o.rows.map(r => ({ ...r, user_id: userId }))))
    }
    else if (o.op === 'relink') one(await client.from(o.table).update(o.values).in('id', o.ids).eq('user_id', userId))
    else throw new Error(`Unknown undo op: ${o.op}`)
  }
}

// Undo one logged call (from the assistant's `undo` tool or the Settings page).
export async function undoCall(client, userId, callId, now = Date.now()) {
  const call = one(await client.from('mcp_calls').select('*').eq('user_id', userId).eq('id', callId).maybeSingle())
  if (!call) throw new UserError(`No change with undo id ${callId}.`)
  if (call.undone_at) throw new UserError(`"${call.tool}" was already undone.`)
  if (!call.ok || !call.undo?.length) throw new UserError(`"${call.tool}" didn't change anything, so there's nothing to undo.`)
  if (now - new Date(call.created_at).getTime() > UNDO_WINDOW_MS) throw new UserError(`"${call.tool}" is more than 10 minutes old and can't be undone any more.`)
  await applyUndo(client, userId, [...call.undo].reverse())
  one(await client.from('mcp_calls').update({ undone_at: iso(now) }).eq('id', call.id).eq('user_id', userId))
  return { summary: `Undid ${call.tool}: ${call.result_summary}`, data: { undone: call.id, tool: call.tool } }
}

// ---------- guards ----------

export async function writesAllowed(client, userId) {
  const s = one(await client.from('mcp_settings').select('allow_writes').eq('user_id', userId).maybeSingle())
  return !!s?.allow_writes
}

export async function writesInLastHour(client, userId, now = Date.now()) {
  return many(await client.from('mcp_calls').select('id').eq('user_id', userId).eq('scope', 'write').gte('created_at', iso(now - 3600000))).length
}

// ---------- meetings ----------
// A meeting is one occurrence: a date plus local start/end times (wall clock, no time zone, as the
// app stores them). Notes from the meeting go in meeting_notes on that occurrence.

const MEETING_COLS = 'id, project_id, title, meeting_date, start_time, end_time, cancelled, attended, meeting_notes, speaker, track'
const YMD = /^\d{4}-\d{2}-\d{2}$/
const HM = /^([01]\d|2[0-3]):[0-5]\d$/
const hm = (t) => (t || '').slice(0, 5)
const meetingOut = (m, names) => ({ meeting_id: m.id, title: m.title, date: m.meeting_date, start: hm(m.start_time), end: hm(m.end_time), project: names?.[m.project_id] ?? undefined, cancelled: !!m.cancelled, attended: !!m.attended, notes: m.meeting_notes || '' })
function checkTimes(date, start, end) {
  if (date !== undefined && !YMD.test(date)) throw new UserError(`"${date}" isn't a date. Use YYYY-MM-DD.`)
  for (const t of [start, end]) if (t !== undefined && !HM.test(t)) throw new UserError(`"${t}" isn't a time. Use 24-hour HH:MM, e.g. 15:30.`)
  if (start && end && end <= start) throw new UserError('The meeting has to end after it starts.')
}
async function meetingById(client, userId, id) {
  const m = one(await client.from('meetings').select('*').eq('user_id', userId).eq('id', id).maybeSingle())
  if (!m) throw new UserError(`No meeting with id ${id}. Use list_meetings to find it.`)
  return m
}
// Other meetings that day that overlap [start, end)
async function clashes(client, userId, date, start, end, exceptId) {
  const day = many(await client.from('meetings').select('id, title, start_time, end_time, cancelled').eq('user_id', userId).eq('meeting_date', date))
  return day.filter(m => m.id !== exceptId && !m.cancelled && hm(m.start_time) < end && hm(m.end_time) > start)
}

export async function listMeetings(client, userId, { from, to }) {
  checkTimes(from); checkTimes(to)
  if (to < from) throw new UserError('"to" has to be on or after "from".')
  const names = Object.fromEntries((await projects(client, userId, { includeArchived: true })).map(p => [p.id, p.name]))
  const list = many(await client.from('meetings').select(MEETING_COLS).eq('user_id', userId).gte('meeting_date', from).lte('meeting_date', to).order('meeting_date', { ascending: true }))
    .sort((a, b) => (a.meeting_date + hm(a.start_time)).localeCompare(b.meeting_date + hm(b.start_time)))
  const live = list.filter(m => !m.cancelled).length
  return { summary: `${live} meeting${live === 1 ? '' : 's'} from ${from} to ${to}${list.length > live ? ` (${list.length - live} cancelled)` : ''}.`, data: { meetings: list.map(m => meetingOut(m, names)) } }
}

export async function addMeeting(client, userId, { title, date, start, end, project, notes }) {
  if (!title?.trim()) throw new UserError('Give the meeting a title.')
  checkTimes(date, start, end)
  const p = await resolveProject(client, userId, project)
  // Same title, day and time already there: don't add it twice
  const same = many(await client.from('meetings').select('*').eq('user_id', userId).eq('meeting_date', date)).find(m => m.title.trim().toLowerCase() === title.trim().toLowerCase() && hm(m.start_time) === start && !m.cancelled)
  if (same) return { summary: `"${same.title}" is already on ${date} at ${start}.`, data: { ...meetingOut(same), already_there: true }, undo: null }
  const overlap = await clashes(client, userId, date, start, end)
  const series = await ensureSeries(client, userId, p.id, title)
  const m = one(await client.from('meetings').insert({ user_id: userId, project_id: p.id, series_id: series.id, title: title.trim(), meeting_date: date, start_time: start, end_time: end, speaker: '', track: '', meeting_notes: notes?.trim() || '' }).select().single())
  return {
    summary: `Added "${m.title}" on ${date}, ${start}–${end}, in ${p.name}.${overlap.length ? ` It overlaps ${overlap.map(o => `"${o.title}" (${hm(o.start_time)}–${hm(o.end_time)})`).join(', ')}.` : ''}`,
    data: { ...meetingOut(m), project: p.name, overlaps: overlap.map(o => o.title) },
    undo: [{ op: 'delete', table: 'meetings', id: m.id }],
  }
}

export async function updateMeeting(client, userId, { meeting_id, title, date, start, end, cancelled, attended, notes, add_note }) {
  const m = await meetingById(client, userId, meeting_id)
  // A new title renames the whole series (every occurrence), so links and history stay together
  if (title !== undefined && title.trim() && m.series_id && title.trim() !== m.title) {
    const series = one(await client.from('meeting_series').select('*').eq('id', m.series_id).eq('user_id', userId).maybeSingle())
    const occ = many(await client.from('meetings').select('id, title').eq('user_id', userId).eq('series_id', m.series_id))
    one(await client.from('meeting_series').update({ title: title.trim() }).eq('id', m.series_id).eq('user_id', userId))
    one(await client.from('meetings').update({ title: title.trim() }).eq('series_id', m.series_id).eq('user_id', userId))
    // Keep the old title tags on linked tasks and notes in step (the link itself is the series id)
    const tagged = []
    for (const table of ['issues', 'test_cases', 'notes']) {
      const rows = many(await client.from(table).select('id, meeting_tag').eq('user_id', userId).eq('meeting_series_id', m.series_id))
      if (rows.length) one(await client.from(table).update({ meeting_tag: JSON.stringify([title.trim()]) }).in('id', rows.map(r => r.id)).eq('user_id', userId))
      tagged.push(...rows.map(r => ({ op: 'update', table, id: r.id, values: { meeting_tag: r.meeting_tag } })))
    }
    const rest = await updateMeeting(client, userId, { meeting_id, date, start, end, cancelled, attended, notes, add_note })
    const undo = [...tagged, ...occ.map(o => ({ op: 'update', table: 'meetings', id: o.id, values: { title: o.title } })), { op: 'update', table: 'meeting_series', id: m.series_id, values: { title: series?.title ?? m.title } }, ...(rest.undo || [])]
    return { ...rest, summary: `Renamed "${m.title}" to "${title.trim()}" (${occ.length} meeting${occ.length === 1 ? '' : 's'} in the series).${rest.data.changed?.length ? ' ' + rest.summary : ''}`, data: { ...rest.data, title: title.trim(), renamed_series: occ.length }, undo }
  }
  checkTimes(date, start, end)
  const values = {}
  if (title !== undefined) { if (!title.trim()) throw new UserError("The title can't be empty."); values.title = title.trim() }
  if (date !== undefined) values.meeting_date = date
  if (start !== undefined) values.start_time = start
  if (end !== undefined) values.end_time = end
  if (cancelled !== undefined) values.cancelled = !!cancelled
  if (attended !== undefined) values.attended = !!attended
  if (notes !== undefined) values.meeting_notes = notes
  if (add_note?.trim()) values.meeting_notes = [(values.meeting_notes ?? m.meeting_notes ?? '').trim(), add_note.trim()].filter(Boolean).join('\n')
  const s = values.start_time ?? hm(m.start_time), e = values.end_time ?? hm(m.end_time)
  if (e <= s) throw new UserError('The meeting has to end after it starts.')
  const cur = (k) => k.endsWith('_time') ? hm(m[k]) : m[k]
  const changed = Object.keys(values).filter(k => String(values[k] ?? '') !== String(cur(k) ?? ''))
  if (!changed.length) return { summary: `"${m.title}" already looks like that; nothing changed.`, data: { ...meetingOut(m), changed: [] }, undo: null }
  const before = Object.fromEntries(changed.map(k => [k, m[k]]))
  const after = one(await client.from('meetings').update(Object.fromEntries(changed.map(k => [k, values[k]]))).eq('id', m.id).eq('user_id', userId).select().single())
  const moved = changed.some(k => ['meeting_date', 'start_time', 'end_time'].includes(k))
  const overlap = moved && !after.cancelled ? await clashes(client, userId, after.meeting_date, hm(after.start_time), hm(after.end_time), m.id) : []
  const words = { title: 'renamed', meeting_date: 'moved', start_time: 'moved', end_time: 'moved', cancelled: after.cancelled ? 'cancelled' : 'back on', attended: after.attended ? 'marked attended' : 'marked not attended', meeting_notes: 'notes updated' }
  return {
    summary: `"${after.title}": ${[...new Set(changed.map(k => words[k]))].join(', ')}${moved ? ` (${after.meeting_date}, ${hm(after.start_time)}–${hm(after.end_time)})` : ''}.${overlap.length ? ` It overlaps ${overlap.map(o => `"${o.title}"`).join(', ')}.` : ''}`,
    data: { ...meetingOut(after), changed: changed.map(k => ({ meeting_date: 'date', start_time: 'start', end_time: 'end', meeting_notes: 'notes' }[k] || k)) },
    undo: [{ op: 'update', table: 'meetings', id: m.id, values: before }],
  }
}

export async function deleteMeeting(client, userId, { meeting_id }) {
  const m = await meetingById(client, userId, meeting_id)
  one(await client.from('meetings').delete().eq('id', m.id).eq('user_id', userId))
  const row = { ...m }; delete row.user_id
  return { summary: `Deleted "${m.title}" on ${m.meeting_date}.`, data: { meeting_id: m.id, title: m.title, date: m.meeting_date }, undo: [{ op: 'insert', table: 'meetings', rows: [row] }] }
}

// ---------- news ----------
// Claude does the searching (with its own web tools); QTrack only stores what it finds, per project.

const topicsOf = (p) => { try { return Array.isArray(p.news_topics) ? p.news_topics : JSON.parse(p.news_topics || '[]') } catch { return [] } }

export async function getNewsTopics(client, userId, { project }) {
  const list = project ? [await resolveProject(client, userId, project)] : await projects(client, userId)
  const ids = list.map(p => p.id)
  const saved = ids.length ? many(await client.from('news_cache').select('project_id, url, title, fetched_at, bookmarked').eq('user_id', userId).in('project_id', ids)) : []
  const out = list.map(p => {
    const mine = saved.filter(s => s.project_id === p.id)
    const last = mine.map(s => s.fetched_at).filter(Boolean).sort().pop() || null
    return { project: p.name, topics: topicsOf(p), saved_articles: mine.length, last_saved: last, saved_urls: mine.map(s => s.url).slice(0, 50) }
  })
  const withTopics = out.filter(p => p.topics.length)
  return { summary: withTopics.length ? `${withTopics.length} project${withTopics.length === 1 ? ' has' : 's have'} news topics.` : 'No project has news topics yet. Ask the user what to follow, then save_news with topics.', data: { projects: out } }
}

export async function saveNews(client, userId, { project, articles = [], topics, replace }) {
  const p = await resolveProject(client, userId, project)
  const undo = []
  let topicNote = ''
  if (topics) {
    const clean = [...new Set(topics.map(t => t.trim()).filter(Boolean))].slice(0, 12)
    one(await client.from('projects').update({ news_topics: clean }).eq('id', p.id).eq('user_id', userId))
    undo.push({ op: 'update', table: 'projects', id: p.id, values: { news_topics: p.news_topics ?? [] } })
    topicNote = ` Topics: ${clean.join(', ') || 'none'}.`
  }
  const existing = many(await client.from('news_cache').select('*').eq('user_id', userId).eq('project_id', p.id))
  if (replace) {
    const old = existing.filter(r => !r.bookmarked)
    if (old.length) {
      one(await client.from('news_cache').delete().in('id', old.map(r => r.id)).eq('user_id', userId))
      undo.push({ op: 'insert', table: 'news_cache', rows: old.map(r => { const x = { ...r }; delete x.user_id; return x }) })
    }
  }
  const keep = replace ? existing.filter(r => r.bookmarked) : existing
  const seen = new Set(keep.map(r => r.url))
  const now = new Date().toISOString()
  const rows = []
  for (const a of articles.slice(0, 20)) {
    let url
    try { url = new URL(a.url); if (!/^https?:$/.test(url.protocol)) continue } catch { continue }
    if (!a.title?.trim() || seen.has(url.href)) continue
    seen.add(url.href)
    rows.push({ user_id: userId, project_id: p.id, title: a.title.trim().slice(0, 300), url: url.href, source: (a.source || url.hostname.replace(/^www\./, '')).slice(0, 100), summary: (a.summary || '').trim().slice(0, 600), topic_match: (a.topic || '').slice(0, 100), topic_type: 'custom', published_at: a.published_at || '', fetched_at: now })
  }
  const saved = rows.length ? many(await client.from('news_cache').insert(rows).select()) : []
  saved.forEach(s => undo.unshift({ op: 'delete', table: 'news_cache', id: s.id }))
  const skipped = articles.length - saved.length
  return {
    summary: `Saved ${saved.length} article${saved.length === 1 ? '' : 's'} to ${p.name}'s News${skipped ? ` (${skipped} skipped: already there or no valid link)` : ''}.${topicNote}`,
    data: { project: p.name, saved: saved.length, skipped, articles: saved.map(s => ({ title: s.title, url: s.url, source: s.source })) },
    undo: undo.length ? undo : null,
  }
}

// ---------- meeting series ----------
// Occurrences with the same title in the same project belong to one series. Tasks and notes link to
// the series (meeting_series_id), so they follow a repeating meeting and survive renames.

// Inbox: where tasks go when no project is named. Created the first time it's needed.
export async function inboxProject(client, userId) {
  const found = (await projects(client, userId)).find(p => p.name.trim().toLowerCase() === 'inbox')
  if (found) return found
  return one(await client.from('projects').insert({ user_id: userId, name: 'Inbox', type: 'project' }).select().single())
}

export async function ensureSeries(client, userId, projectId, title) {
  const t = title.trim()
  const found = many(await client.from('meeting_series').select('*').eq('user_id', userId)).find(s => (s.project_id || null) === (projectId || null) && s.title.trim().toLowerCase() === t.toLowerCase())
  if (found) return found
  return one(await client.from('meeting_series').insert({ user_id: userId, project_id: projectId || null, title: t }).select().single())
}

// One meeting with everything around it: its notes, the series' action items and linked notes,
// and notes from earlier occurrences
export async function getMeeting(client, userId, { meeting_id }) {
  const m = await meetingById(client, userId, meeting_id)
  const out = { ...meetingOut(m), series_id: m.series_id || null, project_id: m.project_id }
  if (!m.series_id) return { summary: `"${m.title}" on ${m.meeting_date}.`, data: { ...out, action_items: [], earlier: [], linked_notes: [] } }
  const [items, notes, others] = await Promise.all([
    client.from('issues').select('id, title, status, due_date, planned_for').eq('user_id', userId).eq('meeting_series_id', m.series_id).then(many),
    client.from('notes').select('id, title, content, created_at').eq('user_id', userId).eq('meeting_series_id', m.series_id).then(many),
    client.from('meetings').select('id, meeting_date, start_time, meeting_notes, cancelled').eq('user_id', userId).eq('series_id', m.series_id).then(many),
  ])
  const earlier = others.filter(o => o.id !== m.id && o.meeting_date < m.meeting_date && (o.meeting_notes || '').trim()).sort((a, b) => b.meeting_date.localeCompare(a.meeting_date)).slice(0, 5)
  const open = items.filter(i => !isTaskDone(i.status))
  return {
    summary: `"${m.title}" on ${m.meeting_date}: ${open.length} open action item${open.length === 1 ? '' : 's'}, ${earlier.length} earlier meeting${earlier.length === 1 ? '' : 's'} with notes.`,
    data: {
      ...out,
      action_items: items.map(i => ({ task_id: i.id, title: i.title, status: normalizeTaskStatus(i.status), done: isTaskDone(i.status), due_date: i.due_date })),
      earlier: earlier.map(o => ({ meeting_id: o.id, date: o.meeting_date, notes: o.meeting_notes })),
      linked_notes: notes.map(n => ({ title: n.title, content: (n.content || '').slice(0, 2000) })),
    },
  }
}

// ---------- priority matrix ----------
// Importance = priority (high/critical). Urgency follows the due date until the user places the task
// (urgent_override); overdue is always urgent. Tasks never placed with no priority or date are "unsorted".

async function urgentDaysOf(client, userId) {
  const { data } = await client.from('user_settings').select('urgent_days').eq('user_id', userId).maybeSingle()
  return Number.isInteger(data?.urgent_days) ? data.urgent_days : 2
}

export async function getMatrix(client, userId, { scope = 'all', project, today }) {
  const urgentDays = await urgentDaysOf(client, userId)
  const list = await projects(client, userId)
  const names = Object.fromEntries(list.map(p => [p.id, p.name]))
  const only = project ? (await resolveProject(client, userId, project)).id : null
  const weekEnd = addDay(today, 6)
  const rows = many(await client.from('issues').select('id, title, project_id, status, priority, due_date, planned_for, estimated_pomodoros, urgent_override, matrix_sorted, snooze_until').eq('user_id', userId))
    .filter(t => !isTaskDone(t.status) && names[t.project_id] && !(t.snooze_until && t.snooze_until > today))
    .filter(t => (!only || t.project_id === only) && (scope === 'today' ? (t.planned_for === today || (t.due_date && t.due_date <= today)) : scope === 'week' ? ((t.planned_for && t.planned_for <= weekEnd) || (t.due_date && t.due_date <= weekEnd)) : true))
  const out = { urgent_important: [], important: [], urgent: [], neither: [], unsorted: [] }
  for (const t of rows) {
    const b = boxOf(t, today, urgentDays)
    out[b === 'tray' ? 'unsorted' : BOX_KEY[b]].push({ task_id: t.id, title: t.title, project: names[t.project_id], priority: t.priority, due_date: t.due_date, planned_for: t.planned_for, estimate: t.estimated_pomodoros ?? null })
  }
  const n = (k) => out[k].length
  return {
    summary: `Urgent & important ${n('urgent_important')}, important ${n('important')}, urgent ${n('urgent')}, neither ${n('neither')}, not sorted ${n('unsorted')} (urgent = due within ${urgentDays} days).`,
    data: { urgent_days: urgentDays, today, ...out },
  }
}

// moves: [{ task_id, box }] with box urgent_important | important | urgent | neither. plan_today plans the
// tasks moved into urgent_important for today. One undo reverses all of it.
export async function sortMatrix(client, userId, { moves = [], plan_today = false, today }) {
  if (!moves.length) throw new UserError('Give at least one move: { task_id, box }.')
  const undo = [], done = [], skipped = []
  for (const m of moves) {
    const box = KEY_BOX[m.box]
    if (!box) throw new UserError(`"${m.box}" isn't a box. Use urgent_important, important, urgent or neither.`)
    const t = one(await client.from('issues').select('*').eq('user_id', userId).eq('id', m.task_id).maybeSingle())
    if (!t) throw new UserError(`No task with id ${m.task_id}. Use get_matrix or search_tasks.`)
    const v = moveTo(t, box, today)
    if (!v) { skipped.push(`"${t.title}" is overdue, so it stays urgent`); continue }
    if (plan_today && box === 'ui') v.planned_for = today
    const before = Object.fromEntries(Object.keys(v).map(k => [k, t[k] ?? null]))
    one(await client.from('issues').update(v).eq('id', t.id).eq('user_id', userId))
    undo.push({ op: 'update', table: 'issues', id: t.id, values: before })
    done.push({ task_id: t.id, title: t.title, box: m.box, planned_today: !!v.planned_for })
  }
  const planned = done.filter(d => d.planned_today).length
  return {
    summary: `Sorted ${done.length} task${done.length === 1 ? '' : 's'}${planned ? `, planned ${planned} for today` : ''}.${skipped.length ? ' ' + skipped.join('; ') + '.' : ''}`,
    data: { moved: done, skipped },
    undo: undo.length ? undo : null,
  }
}

// ---------- move, merge, details ----------
// Moving a task to another project takes its history with it: focus sessions, linked notes and its
// Up next entry follow. Its file belongs to the old project, so it's cleared.
export async function moveTaskToProject(client, userId, task, toProject) {
  if (task.project_id === toProject.id) return []
  const undo = []
  const sessions = many(await client.from('focus_sessions').select('id, project_id').eq('user_id', userId).eq('issue_id', task.id))
  const notes = many(await client.from('notes').select('id, project_id').eq('user_id', userId).eq('linked_issue_id', task.id))
  const queued = many(await client.from('task_queue').select('id, project_id').eq('user_id', userId).eq('item_id', task.id))
  one(await client.from('issues').update({ project_id: toProject.id, file_id: null }).eq('id', task.id).eq('user_id', userId))
  undo.push({ op: 'update', table: 'issues', id: task.id, values: { project_id: task.project_id, file_id: task.file_id ?? null } })
  for (const [table, rows] of [['focus_sessions', sessions], ['notes', notes], ['task_queue', queued]]) {
    if (!rows.length) continue
    one(await client.from(table).update({ project_id: toProject.id }).in('id', rows.map(r => r.id)).eq('user_id', userId))
    undo.push({ op: 'relink', table, ids: rows.map(r => r.id), values: { project_id: task.project_id } })
  }
  return undo
}

// One task with everything about it, by id
export async function getTask(client, userId, { task_id }) {
  const t = one(await client.from('issues').select('*').eq('user_id', userId).eq('id', task_id).maybeSingle())
  if (!t) throw new UserError(`No task with id ${task_id}. Use search_tasks to find it.`)
  const names = Object.fromEntries((await projects(client, userId, { includeArchived: true })).map(p => [p.id, p.name]))
  const series = t.meeting_series_id ? one(await client.from('meeting_series').select('title').eq('id', t.meeting_series_id).maybeSingle()) : null
  const focus = many(await client.from('focus_sessions').select('duration_seconds, subtype').eq('user_id', userId).eq('issue_id', t.id)).filter(s => !['waiting', 'interrupted', 'meeting'].includes(s.subtype))
  const steps = (() => { try { return Array.isArray(t.scratch_checklist) ? t.scratch_checklist : JSON.parse(t.scratch_checklist || '[]') } catch { return [] } })()
  return {
    summary: `"${t.title}" in ${names[t.project_id] || 'a project'}: ${normalizeTaskStatus(t.status)}, ${steps.length} step${steps.length === 1 ? '' : 's'}, ${Math.round(focus.reduce((a, s) => a + s.duration_seconds, 0) / 60)} min focused.`,
    data: {
      task_id: t.id, title: t.title, description: t.description || '', project: names[t.project_id] || null, status: normalizeTaskStatus(t.status), type: t.type, priority: t.priority,
      due_date: t.due_date, planned_for: t.planned_for ?? null, estimate: t.estimated_pomodoros ?? null, steps: steps.map(s => ({ text: s.text, done: !!s.done })),
      focus_minutes: Math.round(focus.reduce((a, s) => a + s.duration_seconds, 0) / 60), meeting: series?.title || null, created_at: t.created_at,
    },
  }
}

// Merge one task into another: its focus time, notes, steps and description move to the target,
// and it is closed as Skipped with a "Merged into" line. One undo reverses all of it.
export async function mergeTasks(client, userId, { from_task_id, into_task_id }, now = Date.now()) {
  if (from_task_id === into_task_id) throw new UserError('Pick two different tasks.')
  const get = async (id) => { const t = one(await client.from('issues').select('*').eq('user_id', userId).eq('id', id).maybeSingle()); if (!t) throw new UserError(`No task with id ${id}.`); return t }
  const from = await get(from_task_id), into = await get(into_task_id)
  const undo = []
  const sessions = many(await client.from('focus_sessions').select('id, project_id').eq('user_id', userId).eq('issue_id', from.id))
  if (sessions.length) {
    one(await client.from('focus_sessions').update({ issue_id: into.id, project_id: into.project_id }).in('id', sessions.map(s => s.id)).eq('user_id', userId))
    for (const s of sessions) undo.push({ op: 'update', table: 'focus_sessions', id: s.id, values: { issue_id: from.id, project_id: s.project_id } })
  }
  const notes = many(await client.from('notes').select('id').eq('user_id', userId).eq('linked_issue_id', from.id))
  if (notes.length) {
    one(await client.from('notes').update({ linked_issue_id: into.id }).in('id', notes.map(n => n.id)).eq('user_id', userId))
    undo.push({ op: 'relink', table: 'notes', ids: notes.map(n => n.id), values: { linked_issue_id: from.id } })
  }
  const list = (v) => { try { return Array.isArray(v) ? v : JSON.parse(v || '[]') } catch { return [] } }
  const intoSteps = list(into.scratch_checklist), fromSteps = list(from.scratch_checklist).filter(s => !intoSteps.some(x => x.text === s.text))
  const intoVals = {}
  if (fromSteps.length) intoVals.scratch_checklist = [...intoSteps, ...fromSteps]
  if ((from.description || '').trim()) intoVals.description = [(into.description || '').trim(), `From “${from.title}”:\n${from.description.trim()}`].filter(Boolean).join('\n\n')
  if (!into.meeting_series_id && from.meeting_series_id) intoVals.meeting_series_id = from.meeting_series_id
  if ((from.estimated_pomodoros || 0) > 0) intoVals.estimated_pomodoros = (into.estimated_pomodoros || 0) + from.estimated_pomodoros
  if (Object.keys(intoVals).length) {
    one(await client.from('issues').update(intoVals).eq('id', into.id).eq('user_id', userId))
    undo.push({ op: 'update', table: 'issues', id: into.id, values: pick(into, Object.keys(intoVals)) })
  }
  const queued = many(await client.from('task_queue').select('*').eq('user_id', userId).eq('item_id', from.id))
  if (queued.length) {
    one(await client.from('task_queue').delete().in('id', queued.map(q => q.id)).eq('user_id', userId))
    undo.push({ op: 'insert', table: 'task_queue', rows: queued.map(q => { const r = { ...q }; delete r.user_id; return r }) })
  }
  const fromVals = { status: 'skipped', resolved_at: iso(now), description: [(from.description || '').trim(), `Merged into “${into.title}”.`].filter(Boolean).join('\n\n') }
  one(await client.from('issues').update(fromVals).eq('id', from.id).eq('user_id', userId))
  undo.push({ op: 'update', table: 'issues', id: from.id, values: pick(from, Object.keys(fromVals)) })
  return {
    summary: `Merged “${from.title}” into “${into.title}”: ${sessions.length} focus session${sessions.length === 1 ? '' : 's'}, ${notes.length} note${notes.length === 1 ? '' : 's'} and ${fromSteps.length} step${fromSteps.length === 1 ? '' : 's'} moved; “${from.title}” is closed as Skipped.`,
    data: { from_task_id: from.id, into_task_id: into.id, sessions_moved: sessions.length, notes_moved: notes.length, steps_added: fromSteps.length },
    undo,
  }
}
