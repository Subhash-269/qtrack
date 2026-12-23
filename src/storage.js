// storage.js — Supabase-backed data layer for QTrack
// Replaces the old localStorage polyfill
import { supabase } from './supabaseClient'
import { getToday } from '../supabase/functions/_shared/today.js'
import { isTaskDone } from '../supabase/functions/_shared/status.js'
import { getWeek } from '../supabase/functions/_shared/week.js'
import { undoCall, ensureSeries, getMeeting, updateMeeting as updateMeetingAction, moveTaskToProject, mergeTasks, applyUndo } from '../supabase/functions/_shared/actions.js'

const uid = async () => {
  const { data: { user } } = await supabase.auth.getUser()
  return user?.id
}

// Meeting links: the pickers still choose by title; store the series id too (the real link)
const firstTag = (v) => { if (!v) return null; try { const p = JSON.parse(v); return Array.isArray(p) ? p[0] || null : p } catch { return v } }
async function seriesIdForTag(tag, projectId) {
  const t = firstTag(tag)?.trim().toLowerCase(); if (!t) return null
  const { data } = await supabase.from('meeting_series').select('id, project_id, title').eq('user_id', await uid())
  const hits = (data || []).filter(s => s.title.trim().toLowerCase() === t)
  return (hits.find(s => s.project_id === projectId) || hits[0])?.id || null
}

// ============================================
// Projects
// ============================================

export async function getProjects() {
  const { data, error } = await supabase
    .from('projects')
    .select('*')
    .order('created_at', { ascending: true })
  if (error) throw error
  return data
}

export async function createProject(name, type = 'project') {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('projects')
    .insert({ name, user_id, type })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteProject(id) {
  const { error } = await supabase.from('projects').delete().eq('id', id)
  if (error) throw error
}

export async function setProjectColor(id, color) {
  const { error } = await supabase.from('projects').update({ color }).eq('id', id)
  if (error) throw error
}

// Open (not done) tasks per project, for the project switcher
export async function getOpenTaskCounts() {
  const user_id = await uid()
  const { data, error } = await supabase.from('issues').select('id, project_id, status').eq('user_id', user_id)
  if (error) throw error
  const out = {}
  for (const r of data || []) if (!isTaskDone(r.status)) out[r.project_id] = (out[r.project_id] || 0) + 1
  return out
}

// What deleting a project would remove, for the confirm dialog
export async function getProjectCounts(projectId) {
  const count = async (t) => { const { data, error } = await supabase.from(t).select('id').eq('project_id', projectId); if (error) throw error; return (data || []).length }
  const [tasks, tests, notes, meetings, sessions] = await Promise.all([count('issues'), count('test_cases'), count('notes'), count('meetings'), count('focus_sessions')])
  return { tasks, tests, notes, meetings, sessions }
}

// Archive (archived = true) or restore a project. Its data stays; it just leaves the active list.
export async function setProjectArchived(id, archived) {
  const archived_at = archived ? new Date().toISOString() : null
  const { error } = await supabase.from('projects').update({ archived_at }).eq('id', id)
  if (error) throw error
  return archived_at
}

export async function renameProject(id, name) {
  const { data, error } = await supabase
    .from('projects')
    .update({ name })
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return data
}

// ============================================
// Files
// ============================================

export async function getFiles(projectId) {
  const { data, error } = await supabase
    .from('files')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at')
  if (error) throw error
  return data
}

export async function createFile(projectId, name, category) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('files')
    .insert({ project_id: projectId, name, category, user_id })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteFile(id) {
  const { error } = await supabase.from('files').delete().eq('id', id)
  if (error) throw error
}

// ============================================
// Issues
// ============================================

export async function getIssues(projectId) {
  const { data, error } = await supabase
    .from('issues')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return data
}

export async function createIssue(projectId, fileId, title, type, priority, description, estimatedPomodoros, dueDate, repoName, branchName, meetingTag) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('issues')
    .insert({
      project_id: projectId,
      file_id: fileId || null,
      title, type, priority, description,
      estimated_pomodoros: estimatedPomodoros || 0,
      due_date: dueDate || null,
      repo_name: repoName || '',
      branch_name: branchName || '',
      meeting_tag: meetingTag || null,
      meeting_series_id: await seriesIdForTag(meetingTag, projectId),
      user_id
    })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function updateIssueStatus(id, status) {
  const fields = { status };
  if (isTaskDone(status)) fields.resolved_at = new Date().toISOString();
  else fields.resolved_at = null;
  const { error } = await supabase.from('issues').update(fields).eq('id', id)
  if (error) throw error
}

export async function updateIssuePlanning(id, estimatedPomodoros, dueDate) {
  const { error } = await supabase
    .from('issues')
    .update({ estimated_pomodoros: estimatedPomodoros, due_date: dueDate || null })
    .eq('id', id)
  if (error) throw error
}

export async function updateIssue(id, updates) {
  const fields = {};
  if (updates.title !== undefined) fields.title = updates.title;
  if (updates.type !== undefined) fields.type = updates.type;
  if (updates.priority !== undefined) fields.priority = updates.priority;
  if (updates.description !== undefined) fields.description = updates.description;
  if (updates.file_id !== undefined) fields.file_id = updates.file_id || null; // "" (no file) isn't a valid id
  if (updates.estimated_pomodoros !== undefined) fields.estimated_pomodoros = updates.estimated_pomodoros;
  if (updates.due_date !== undefined) fields.due_date = updates.due_date || null;
  if (updates.planned_for !== undefined) fields.planned_for = updates.planned_for || null;
  if (updates.repo_name !== undefined) fields.repo_name = updates.repo_name || '';
  if (updates.branch_name !== undefined) fields.branch_name = updates.branch_name || '';
  if (updates.meeting_tag !== undefined) { fields.meeting_tag = updates.meeting_tag || null; fields.meeting_series_id = await seriesIdForTag(updates.meeting_tag); }
  if (updates.scratch_notes !== undefined) fields.scratch_notes = updates.scratch_notes;
  if (updates.scratch_checklist !== undefined) fields.scratch_checklist = updates.scratch_checklist;
  for (const k of ['urgent_override', 'matrix_sorted', 'snooze_until']) if (updates[k] !== undefined) fields[k] = updates[k];
  if (Object.keys(fields).length === 0) return;
  const { error } = await supabase.from('issues').update(fields).eq('id', id)
  if (error) throw error
}

// Focus time on a task, for the delete dialog
export async function getIssueFocus(id) {
  const { data, error } = await supabase.from('focus_sessions').select('duration_seconds').eq('issue_id', id).eq('session_type', 'work')
  if (error) throw error
  return { count: (data || []).length, minutes: Math.round((data || []).reduce((a, s) => a + (s.duration_seconds || 0), 0) / 60) }
}

// Focus time can't be recreated, so it only goes when the user says so. withFocus: true deletes
// the task and its focus sessions (they come off the totals). Without it, a task with focus is
// marked done and keeps them; a task with none is deleted. Returns what happened.
export async function deleteIssue(id, { withFocus = false } = {}) {
  if (withFocus) {
    const { error: e0 } = await supabase.from('focus_sessions').delete().eq('issue_id', id)
    if (e0) throw e0
  } else {
    const { count } = await getIssueFocus(id)
    if (count > 0) { await updateIssueStatus(id, 'done'); return { markedDone: true, sessions: count } }
  }
  const { error } = await supabase.from('issues').delete().eq('id', id)
  if (error) throw error
  return { deleted: true }
}

// ============================================
// Test Cases
// ============================================

export async function getTestCases(projectId) {
  const { data, error } = await supabase
    .from('test_cases')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return data
}

export async function createTestCase(projectId, fileId, title, precondition, steps, estimatedPomodoros, dueDate, repoName, branchName, meetingTag) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('test_cases')
    .insert({
      project_id: projectId,
      file_id: fileId || null,
      title, precondition, steps,
      estimated_pomodoros: estimatedPomodoros || 0,
      due_date: dueDate || null,
      repo_name: repoName || '',
      branch_name: branchName || '',
      meeting_tag: meetingTag || null,
      meeting_series_id: await seriesIdForTag(meetingTag, projectId),
      user_id
    })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function updateTestStatus(id, status) {
  const { error } = await supabase
    .from('test_cases')
    .update({ status, last_run: new Date().toISOString() })
    .eq('id', id)
  if (error) throw error
}

export async function updateTestPlanning(id, estimatedPomodoros, dueDate) {
  const { error } = await supabase
    .from('test_cases')
    .update({ estimated_pomodoros: estimatedPomodoros, due_date: dueDate || null })
    .eq('id', id)
  if (error) throw error
}

export async function updateTestCase(id, updates) {
  const fields = {};
  if (updates.title !== undefined) fields.title = updates.title;
  if (updates.precondition !== undefined) fields.precondition = updates.precondition;
  if (updates.steps !== undefined) fields.steps = updates.steps;
  if (updates.file_id !== undefined) fields.file_id = updates.file_id || null; // "" (no file) isn't a valid id
  if (updates.estimated_pomodoros !== undefined) fields.estimated_pomodoros = updates.estimated_pomodoros;
  if (updates.due_date !== undefined) fields.due_date = updates.due_date || null;
  if (updates.planned_for !== undefined) fields.planned_for = updates.planned_for || null;
  if (updates.repo_name !== undefined) fields.repo_name = updates.repo_name || '';
  if (updates.branch_name !== undefined) fields.branch_name = updates.branch_name || '';
  if (updates.meeting_tag !== undefined) { fields.meeting_tag = updates.meeting_tag || null; fields.meeting_series_id = await seriesIdForTag(updates.meeting_tag); }
  if (updates.scratch_notes !== undefined) fields.scratch_notes = updates.scratch_notes;
  if (updates.scratch_checklist !== undefined) fields.scratch_checklist = updates.scratch_checklist;
  if (Object.keys(fields).length === 0) return;
  const { error } = await supabase.from('test_cases').update(fields).eq('id', id)
  if (error) throw error
}

export async function deleteTestCase(id) {
  const { error } = await supabase.from('test_cases').delete().eq('id', id)
  if (error) throw error
}

// ============================================
// Issue ↔ Test Case Links
// ============================================

export async function getLinks(projectId) {
  try {
    const { data: issues } = await supabase
      .from('issues')
      .select('id')
      .eq('project_id', projectId)

    if (!issues || issues.length === 0) return []

    const issueIds = issues.map(i => i.id)
    const { data, error } = await supabase
      .from('issue_test_links')
      .select('*')
      .in('issue_id', issueIds)

    if (error) {
      console.warn('Links table not ready:', error.message)
      return []
    }
    return data || []
  } catch (err) {
    console.warn('Links not available:', err.message)
    return []
  }
}

export async function linkIssueToTest(issueId, testCaseId) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('issue_test_links')
    .insert({ issue_id: issueId, test_case_id: testCaseId, user_id })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function unlinkIssueFromTest(issueId, testCaseId) {
  const { error } = await supabase
    .from('issue_test_links')
    .delete()
    .eq('issue_id', issueId)
    .eq('test_case_id', testCaseId)
  if (error) throw error
}

// ============================================
// Focus Sessions (Pomodoro)
// ============================================

export async function saveFocusSession(projectId, issueId, testCaseId, sessionType, durationSeconds, subtype, studyTopic) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('focus_sessions')
    .insert({
      user_id,
      project_id: projectId || null,
      issue_id: issueId || null,
      test_case_id: testCaseId || null,
      session_type: sessionType,
      duration_seconds: durationSeconds,
      subtype: subtype || 'focus',
      study_topic: studyTopic || '',
    })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function saveManualSession(projectId, issueId, testCaseId, startedAt, endedAt) {
  const user_id = await uid()
  const duration = Math.round((new Date(endedAt) - new Date(startedAt)) / 1000)
  if (duration < 60) throw new Error('Session must be at least 1 minute')
  const { data, error } = await supabase
    .from('focus_sessions')
    .insert({
      user_id,
      project_id: projectId || null,
      issue_id: issueId || null,
      test_case_id: testCaseId || null,
      session_type: 'work',
      duration_seconds: duration,
      subtype: 'manual',
      started_at: startedAt,
      completed_at: endedAt,
    })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function getTodaySessions(projectId) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const { data, error } = await supabase
    .from('focus_sessions')
    .select('*')
    .eq('project_id', projectId)
    .gte('completed_at', today.toISOString())
    .order('completed_at', { ascending: false })
  if (error) throw error
  return data || []
}

export async function getAllSessions(projectId) {
  const { data, error } = await supabase
    .from('focus_sessions')
    .select('*')
    .eq('project_id', projectId)
    .order('completed_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return data || []
}

// ============================================
// Timer State (persistent + cross-device)
// ============================================

export async function getTimerState() {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('timer_state')
    .select('*')
    .eq('user_id', user_id)
    .single()
  if (error && error.code === 'PGRST116') return null // no row
  if (error) throw error
  return data
}

let timerExtraCols = true
// The timer runs in every open tab and device, and each one reaches 0:00. Only the first to
// claim the finish may log the session: it writes the next timer state (`next`, so the realtime
// echo matches what every tab ends up showing) only if the row is still the same running session. The others match nothing and skip logging (two tabs used to log every
// pomodoro twice). If the claim can't be checked (offline, old row), log anyway: a lost session
// is worse than a duplicate.
export async function claimTimerFinish(startedAt, next) {
  if (!startedAt) return true
  try {
    const user_id = await uid()
    const { data, error } = await supabase.from('timer_state')
      .update(timerFields(next))
      .eq('user_id', user_id).eq('state', 'running').eq('started_at', startedAt)
      .select('user_id')
    if (error) return true
    if (data && data.length) return true
    // Nothing matched. Skip only when the row shows another tab finished it (no longer running) or a
    // newer session has started since. Anything else (e.g. this tab was offline and the row is
    // stale): log rather than lose it.
    const { data: row } = await supabase.from('timer_state').select('state, started_at').eq('user_id', user_id).maybeSingle()
    if (!row) return true
    if (row.state !== 'running') return false
    return !(row.started_at && new Date(row.started_at).getTime() > new Date(startedAt).getTime())
  } catch { return true }
}

const timerFields = (state) => ({
  state: state.st,
  session_type: state.type,
  sessions_completed: state.done,
  total_seconds: state.total,
  remaining_seconds: state.left,
  started_at: state.startedAt || null,
  task_type: state.tType || null,
  task_id: state.tId || null,
  study_topic: state.studyTopic || '',
  ...(timerExtraCols ? { project_id: state.pid || null, pause_reason: state.pauseReason || null, paused_at: state.pausedAt || null } : {}),
  updated_at: new Date().toISOString()
})

export async function saveTimerState(state) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('timer_state')
    .upsert({ user_id, ...timerFields(state) }, { onConflict: 'user_id' })
    .select()
    .single()
  // Before the 20261122 migration these columns don't exist yet: stop sending them and retry
  if (error && timerExtraCols && (error.code === 'PGRST204' || /project_id|pause_reason|paused_at/.test(error.message || ''))) {
    timerExtraCols = false
    return saveTimerState(state)
  }
  if (error) throw error
  return data
}

export function subscribeTimerState(callback) {
  return supabase
    .channel('timer_sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'timer_state' }, payload => {
      callback(payload.new)
    })
    .subscribe()
}

export async function getMediaHistory() {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('timer_state')
    .select('media_history')
    .eq('user_id', user_id)
    .single()
  if (error) return []
  return data?.media_history || []
}

export async function saveMediaHistory(history) {
  const user_id = await uid()
  await supabase
    .from('timer_state')
    .upsert({ user_id, media_history: history }, { onConflict: 'user_id' })
}

// ============================================
// Task Queue
// ============================================

export async function getQueue(projectId) {
  const { data, error } = await supabase
    .from('task_queue')
    .select('*')
    .eq('project_id', projectId)
    .order('position', { ascending: true })
  if (error) throw error
  return data || []
}

export async function addToQueue(projectId, itemType, itemId, position) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('task_queue')
    .insert({ user_id, project_id: projectId, item_type: itemType, item_id: itemId, position: position || 0 })
    .select().single()
  if (error) throw error
  return data
}

export async function removeFromQueue(id) {
  const { error } = await supabase.from('task_queue').delete().eq('id', id)
  if (error) throw error
}

export async function clearQueue(projectId) {
  const user_id = await uid()
  const { error } = await supabase.from('task_queue').delete().eq('project_id', projectId).eq('user_id', user_id)
  if (error) throw error
}

export async function reorderQueue(orderedIds) {
  for (let i = 0; i < orderedIds.length; i++) {
    await supabase.from('task_queue').update({ position: i }).eq('id', orderedIds[i])
  }
}

// ============================================
// Meetings
// ============================================

export async function getMeetings(projectId) {
  const { data, error } = await supabase
    .from('meetings')
    .select('*')
    .eq('project_id', projectId)
    .order('meeting_date', { ascending: true })
  if (error) throw error
  return data || []
}

export async function createMeeting(projectId, { title, meeting_date, start_time, end_time, speaker, track }) {
  const user_id = await uid()
  const series = await ensureSeries(supabase, user_id, projectId, title)
  const { data, error } = await supabase
    .from('meetings')
    .insert({ user_id, project_id: projectId, series_id: series.id, title, meeting_date, start_time: start_time || '09:00', end_time: end_time || '10:00', speaker: speaker || '', track: track || '' })
    .select().single()
  if (error) throw error
  return data
}

export async function updateMeeting(id, fields) {
  const { error } = await supabase.from('meetings').update(fields).eq('id', id)
  if (error) throw error
}

export async function deleteMeeting(id) {
  const { error } = await supabase.from('meetings').delete().eq('id', id)
  if (error) throw error
}

// ============================================
// Notes
// ============================================

export async function getNotes(projectId) {
  const { data, error } = await supabase
    .from('notes')
    .select('*')
    .eq('project_id', projectId)
    .order('pinned', { ascending: false })
    .order('updated_at', { ascending: false })
  if (error) throw error
  return data || []
}

export async function createNote(projectId, { title, content, category, linked_issue_id, linked_file_id, linked_test_id, code_lang, meeting_tag, repo_name, is_study, tags, topic }) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('notes')
    .insert({ user_id, project_id: projectId, title: title || '', content: content || '', category: category || 'scratch', linked_issue_id: linked_issue_id || null, linked_file_id: linked_file_id || null, linked_test_id: linked_test_id || null, code_lang: code_lang || '', meeting_tag: meeting_tag || null, meeting_series_id: await seriesIdForTag(meeting_tag, projectId), repo_name: repo_name || '', is_study: !!is_study, tags: tags || [], topic: topic || '' })
    .select().single()
  if (error) throw error
  return data
}

export async function updateNote(id, fields) {
  const extra = fields.meeting_tag !== undefined ? { meeting_series_id: await seriesIdForTag(fields.meeting_tag) } : {}
  const { error } = await supabase
    .from('notes')
    .update({ ...fields, ...extra, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw error
}

export async function getNote(id) {
  const { data, error } = await supabase
    .from('notes')
    .select('*')
    .eq('id', id)
    .single()
  if (error) throw error
  return data
}

// ===== Study docs (PDFs) =====
export async function uploadStudyDoc(projectId, topic, file) {
  const user_id = await uid()
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
  const path = `${user_id}/${Date.now()}_${safeName}`
  const { error: upErr } = await supabase.storage.from('study-docs').upload(path, file, { contentType: file.type || 'application/pdf' })
  if (upErr) throw upErr
  const { data, error } = await supabase
    .from('study_docs')
    .insert({ user_id, project_id: projectId || null, topic: topic || '', name: file.name, storage_path: path, size_bytes: file.size || 0 })
    .select().single()
  if (error) throw error
  return data
}

export async function getStudyDocs(projectId, topic) {
  let q = supabase.from('study_docs').select('*').order('created_at', { ascending: false })
  if (projectId) q = q.eq('project_id', projectId)
  if (topic) q = q.eq('topic', topic)
  const { data, error } = await q
  if (error) throw error
  return data || []
}

export async function getStudyDocUrl(storagePath) {
  const { data, error } = await supabase.storage.from('study-docs').createSignedUrl(storagePath, 3600)
  if (error) throw error
  return data.signedUrl
}

export async function deleteStudyDoc(id, storagePath) {
  await supabase.storage.from('study-docs').remove([storagePath])
  const { error } = await supabase.from('study_docs').delete().eq('id', id)
  if (error) throw error
}

// ===== PDF highlights =====
export async function getHighlights(docId) {
  const { data, error } = await supabase.from('study_highlights').select('*').eq('doc_id', docId).order('page', { ascending: true })
  if (error) throw error
  return data || []
}

export async function createHighlight(docId, topic, page, text, rects, color, noteId) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('study_highlights')
    .insert({ user_id, doc_id: docId, topic: topic || '', page, text: text || '', rects: rects || [], color: color || 'amber', note_id: noteId || null })
    .select().single()
  if (error) throw error
  return data
}

export async function updateHighlight(id, fields) {
  const { error } = await supabase.from('study_highlights').update(fields).eq('id', id)
  if (error) throw error
}

export async function deleteHighlight(id) {
  const { error } = await supabase.from('study_highlights').delete().eq('id', id)
  if (error) throw error
}

export async function getHighlightByNote(noteId) {
  const { data, error } = await supabase.from('study_highlights').select('*').eq('note_id', noteId).limit(1).maybeSingle()
  if (error) return null
  return data
}

export async function deleteHighlightsByNote(noteId) {
  const { error } = await supabase.from('study_highlights').delete().eq('note_id', noteId)
  if (error) throw error
}

export async function deleteNote(id) {
  const { error } = await supabase.from('notes').delete().eq('id', id)
  if (error) throw error
}

// ============================================
// Board
// ============================================

export async function getColumns(projectId) {
  const { data, error } = await supabase
    .from('board_columns')
    .select('*')
    .eq('project_id', projectId)
    .order('position', { ascending: true })
  if (error) throw error
  return data || []
}

export async function createColumn(projectId, name, position) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('board_columns')
    .insert({ user_id, project_id: projectId, name, position: position || 0 })
    .select().single()
  if (error) throw error
  return data
}

export async function updateColumn(id, fields) {
  const { error } = await supabase.from('board_columns').update(fields).eq('id', id)
  if (error) throw error
}

export async function deleteColumn(id) {
  const { error } = await supabase.from('board_columns').delete().eq('id', id)
  if (error) throw error
}

export async function getCards(projectId) {
  const { data, error } = await supabase
    .from('board_cards')
    .select('*, board_columns!inner(project_id)')
    .eq('board_columns.project_id', projectId)
    .order('position', { ascending: true })
  if (error) throw error
  return data || []
}

export async function createCard(columnId, text, color, position) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('board_cards')
    .insert({ user_id, column_id: columnId, text, color: color || 'yellow', position: position || 0 })
    .select().single()
  if (error) throw error
  return data
}

export async function updateCard(id, fields) {
  const { error } = await supabase.from('board_cards').update(fields).eq('id', id)
  if (error) throw error
}

export async function deleteCard(id) {
  const { error } = await supabase.from('board_cards').delete().eq('id', id)
  if (error) throw error
}

// ============================================
// Workshop People
// ============================================

export async function getPeople(projectId) {
  const { data, error } = await supabase
    .from('workshop_people')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return data || []
}

export async function createPerson(projectId, fields) {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('workshop_people')
    .insert({ user_id, project_id: projectId, ...fields })
    .select().single()
  if (error) throw error
  return data
}

export async function updatePerson(id, fields) {
  const { error } = await supabase.from('workshop_people').update(fields).eq('id', id)
  if (error) throw error
}

export async function deletePerson(id) {
  const { error } = await supabase.from('workshop_people').delete().eq('id', id)
  if (error) throw error
}

// ============================================
// News Feed
// ============================================

export async function updateProjectTopics(projectId, topics) {
  const { error } = await supabase.from('projects').update({ news_topics: topics }).eq('id', projectId)
  if (error) throw error
}

export async function getSession() {
  return await supabase.auth.getSession()
}

export async function getUserProfile() {
  const user_id = await uid()
  const { data, error } = await supabase
    .from('user_profiles')
    .select('*')
    .eq('id', user_id)
    .single()
  if (error) return { tier: 'free' }
  return data || { tier: 'free' }
}

export async function saveUserSettings(settings) {
  const user_id = await uid()
  const { error } = await supabase
    .from('user_profiles')
    .update({ settings })
    .eq('id', user_id)
  if (error) throw error
}

export async function getTaskScratch(type, id) {
  const table = type === 'issue' ? 'issues' : 'test_cases'
  const { data, error } = await supabase
    .from(table)
    .select('scratch_notes, scratch_checklist')
    .eq('id', id)
    .single()
  if (error) return { scratch_notes: '', scratch_checklist: [] }
  return data || { scratch_notes: '', scratch_checklist: [] }
}

export async function getNewsCache(projectId) {
  const { data, error } = await supabase
    .from('news_cache')
    .select('*')
    .eq('project_id', projectId)
    .order('fetched_at', { ascending: false })
    .limit(20)
  if (error) throw error
  return data || []
}

export async function saveNewsCache(projectId, articles) {
  const user_id = await uid()
  // Clear old cache EXCEPT bookmarked articles
  await supabase.from('news_cache').delete().eq('project_id', projectId).eq('user_id', user_id).eq('bookmarked', false)
  // Insert new articles
  if (articles.length > 0) {
    const rows = articles.map(a => ({ user_id, project_id: projectId, title: a.title, url: a.url, source: a.source || '', summary: a.summary || '', topic_match: a.topic_match || '', topic_type: a.topic_type || 'custom', published_at: a.published_at || '' }))
    const { error } = await supabase.from('news_cache').insert(rows)
    if (error) throw error
  }
}

export async function toggleBookmark(id, bookmarked) {
  const { error } = await supabase.from('news_cache').update({ bookmarked }).eq('id', id)
  if (error) throw error
}

export async function deleteNewsItem(id) {
  const { error } = await supabase.from('news_cache').delete().eq('id', id)
  if (error) throw error
}
// ============================================
// Today (cross-project)
// ============================================

// Same query the MCP server's get_today tool uses, so the screen and the assistant agree
export async function getTodayAcrossProjects() {
  const user_id = await uid()
  const now = new Date()
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const start = new Date(now); start.setHours(0, 0, 0, 0)
  return getToday(supabase, user_id, { date, startOfDayISO: start.toISOString() })
}

// Daily focus goal (pomodoros), saved to the account. 8 until the user changes it, or if the
// settings table isn't there yet.
export const DEFAULT_DAILY_GOAL = 8
export async function getDailyGoal() {
  const user_id = await uid()
  const { data, error } = await supabase.from('user_settings').select('daily_goal_pomodoros').eq('user_id', user_id).maybeSingle()
  if (error) { console.warn('Daily goal:', error.message); return DEFAULT_DAILY_GOAL }
  return data?.daily_goal_pomodoros || DEFAULT_DAILY_GOAL
}
export async function setDailyGoal(pomodoros) {
  const user_id = await uid()
  const { error } = await supabase.from('user_settings').upsert({ user_id, daily_goal_pomodoros: pomodoros, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
}

// Week start (1 = Monday, 0 = Sunday), saved to the account like the daily goal
export async function getWeekStart() {
  const user_id = await uid()
  const { data, error } = await supabase.from('user_settings').select('week_starts_on').eq('user_id', user_id).maybeSingle()
  if (error) return 1
  return data?.week_starts_on === 0 ? 0 : 1
}
export async function setWeekStart(day) {
  const user_id = await uid()
  const { error } = await supabase.from('user_settings').upsert({ user_id, week_starts_on: day === 0 ? 0 : 1, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
}

// The Week view's data: planned items per day, unplanned, deadlines, meetings (all projects)
export async function getWeekData(date, startsOn = 1) {
  return getWeek(supabase, await uid(), { date, startsOn })
}

// Set (or clear, with null) the day a task or test case is planned for
export async function setPlannedFor(kind, id, day) {
  const { error } = await supabase.from(kind === 'test' ? 'test_cases' : 'issues').update({ planned_for: day || null }).eq('id', id)
  if (error) throw error
}

// Quick add from Today / Week: a to-do in a project, optionally planned for a day
export async function createQuickTask(projectId, title, plannedFor = null) {
  const user_id = await uid()
  const { data, error } = await supabase.from('issues').insert({
    user_id, project_id: projectId, file_id: null, title, type: 'todo', priority: 'medium', description: '',
    estimated_pomodoros: 1, due_date: null, repo_name: '', branch_name: '', meeting_tag: null, ...(plannedFor ? { planned_for: plannedFor } : {}),
  }).select().single()
  if (error) throw error
  return data
}

// Focus sessions across all projects between two instants, for the Today focus chart.
// Pages past the 1000-row limit so a long custom range still adds up.
export async function getFocusSessionsBetween(startISO, endISO) {
  const user_id = await uid()
  const out = []
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await supabase.from('focus_sessions')
      .select('project_id, completed_at, duration_seconds, session_type, subtype, issue_id, test_case_id')
      .eq('user_id', user_id).gte('completed_at', startISO).lt('completed_at', endISO)
      .order('completed_at', { ascending: true }).range(from, from + 999)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

// Titles of the tasks and test cases behind focus sessions, for the clock charts' "tap a block"
export async function getTaskTitles(issueIds = [], testIds = []) {
  const out = {}
  const grab = async (table, ids, prefix) => {
    if (!ids.length) return
    const { data, error } = await supabase.from(table).select('id, title').in('id', [...new Set(ids)].slice(0, 500))
    if (error) throw error
    for (const r of data || []) out[prefix + r.id] = r.title
  }
  await Promise.all([grab('issues', issueIds, 'i:'), grab('test_cases', testIds, 't:')])
  return out
}

// Everything the Today details panel shows for one task or test case: the fresh row, focus time,
// linked test cases / tasks and linked notes.
export async function getTaskDetails(kind, id) {
  const isTest = kind === 'test'
  const table = isTest ? 'test_cases' : 'issues'
  const fk = isTest ? 'test_case_id' : 'issue_id'
  const unwrap = ({ data, error }) => { if (error) throw error; return data }
  const [row, sessions, links, notes] = await Promise.all([
    supabase.from(table).select('*').eq('id', id).single().then(unwrap),
    supabase.from('focus_sessions').select('duration_seconds, session_type, subtype').eq(fk, id).then(unwrap),
    supabase.from('issue_test_links').select('*').eq(isTest ? 'test_case_id' : 'issue_id', id).then(unwrap),
    supabase.from('notes').select('id, title, content, category').eq(isTest ? 'linked_test_id' : 'linked_issue_id', id).then(unwrap),
  ])
  const otherIds = (links || []).map(l => (isTest ? l.issue_id : l.test_case_id))
  const linked = otherIds.length
    ? unwrap(await supabase.from(isTest ? 'issues' : 'test_cases').select('id, title, status').in('id', otherIds))
    : []
  const work = (sessions || []).filter(s => s.session_type === 'work')
  const focused = work.filter(s => !['waiting', 'interrupted', 'meeting'].includes(s.subtype)).reduce((a, s) => a + (s.duration_seconds || 0), 0)
  return {
    row: { ...row, kind: isTest ? 'test' : 'issue' },
    pomodoros: work.length,
    focusedSeconds: focused,
    linked: linked.map(r => ({ ...r, kind: isTest ? 'issue' : 'test' })),
    notes: notes || [],
  }
}

// ============================================
// Assistant access (MCP)
// ============================================

export const MCP_URL = `${import.meta.env.VITE_SUPABASE_URL || 'https://<project-ref>.supabase.co'}/functions/v1/mcp`

export async function getMcpSettings() {
  const user_id = await uid()
  const { data, error } = await supabase.from('mcp_settings').select('*').eq('user_id', user_id).maybeSingle()
  if (error) throw error
  return { allow_writes: !!data?.allow_writes }
}

export async function setAllowWrites(allow) {
  const user_id = await uid()
  const { error } = await supabase.from('mcp_settings').upsert({ user_id, allow_writes: !!allow, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
}

export async function getMcpCalls(limit = 50) {
  const user_id = await uid()
  const { data, error } = await supabase.from('mcp_calls').select('*').eq('user_id', user_id).order('created_at', { ascending: false }).limit(limit)
  if (error) throw error
  return data || []
}

export async function undoMcpCall(id) {
  return undoCall(supabase, await uid(), id)
}

// Connected MCP clients (OAuth grants). Not available in demo mode.
export async function listAssistantGrants() {
  if (!supabase.auth.oauth?.listGrants) return []
  const { data, error } = await supabase.auth.oauth.listGrants()
  if (error) throw error
  return data || []
}

export async function revokeAssistantGrant(clientId) {
  const { error } = await supabase.auth.oauth.revokeGrant({ clientId })
  if (error) throw error
}

// ============================================
// Journal (morning check-in + evening review), private to each person
// ============================================

export const JOURNAL_FIELDS = ['in_control', 'might_go_wrong', 'did_well', 'fell_short', 'do_better']

export async function getJournalEntry(date) {
  const user_id = await uid()
  const { data, error } = await supabase.from('journal_entries').select('*').eq('user_id', user_id).eq('entry_date', date).maybeSingle()
  if (error) throw error
  return data
}

export async function saveJournalEntry(date, patch) {
  const user_id = await uid()
  const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => JOURNAL_FIELDS.includes(k)))
  const { data, error } = await supabase.from('journal_entries')
    .upsert({ user_id, entry_date: date, ...clean, updated_at: new Date().toISOString() }, { onConflict: 'user_id,entry_date' })
    .select().single()
  if (error) throw error
  return data
}

// All entries, newest first (a year of writing is a few hundred small rows)
export async function getJournalEntries() {
  const user_id = await uid()
  const { data, error } = await supabase.from('journal_entries').select('*').eq('user_id', user_id).order('entry_date', { ascending: false }).limit(1000)
  if (error) throw error
  return data || []
}

// The evening review's "Your day": tasks finished today and focus time, across projects
export async function getDayReview(startISO, endISO) {
  const user_id = await uid()
  const [{ data: done, error }, sessions] = await Promise.all([
    supabase.from('issues').select('id, title, project_id, status, resolved_at').eq('user_id', user_id).gte('resolved_at', startISO).lt('resolved_at', endISO),
    getFocusSessionsBetween(startISO, endISO),
  ])
  if (error) throw error
  const focus = (sessions || []).filter(s => s.session_type === 'work' && !['waiting', 'interrupted', 'meeting'].includes(s.subtype))
  return {
    done: (done || []).filter(r => r.status === 'done'),
    focusSeconds: focus.reduce((a, s) => a + (s.duration_seconds || 0), 0),
    pomodoros: focus.filter(s => s.duration_seconds >= 20 * 60).length,
  }
}

export async function getQuoteSource() {
  const user_id = await uid()
  const { data, error } = await supabase.from('user_settings').select('quote_source').eq('user_id', user_id).maybeSingle()
  if (error) return 'mixed'
  return ['stoic', 'gita', 'mixed'].includes(data?.quote_source) ? data.quote_source : 'mixed'
}
export async function setQuoteSource(source) {
  const user_id = await uid()
  const { error } = await supabase.from('user_settings').upsert({ user_id, quote_source: source, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
}

// Today's Up next in a new order: every row becomes a queue entry, positioned in that order
// rows: [{ kind: 'issue' | 'test', id, project_id }], queue: today's queue entries ({ id, item_id })
// rows must be the whole Up next list in its new order. Every queue entry gets a unique position
// (other open ones keep their order after these), and entries for finished or deleted items are
// cleared: they used to keep old positions and tie with live ones, so the order came back scrambled.
export async function setUpNextOrder(rows, queue) {
  const user_id = await uid()
  const { data: all, error } = await supabase.from('task_queue').select('id, item_id, item_type, position, created_at').eq('user_id', user_id)
  if (error) throw error
  const ids = (t) => (all || []).filter(q => q.item_type === t).map(q => q.item_id)
  const [iss, tst] = await Promise.all([
    ids('issue').length ? supabase.from('issues').select('id, status').in('id', ids('issue')) : { data: [] },
    ids('test').length ? supabase.from('test_cases').select('id, status').in('id', ids('test')) : { data: [] },
  ])
  const open = new Set([...(iss.data || []).filter(r => !isTaskDone(r.status)), ...(tst.data || []).filter(r => r.status !== 'pass')].map(r => r.id))
  const shown = new Set(rows.map(r => r.id))
  const stale = (all || []).filter(q => !open.has(q.item_id) && !shown.has(q.item_id)).map(q => q.id)
  const others = (all || []).filter(q => open.has(q.item_id) && !shown.has(q.item_id))
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.created_at).localeCompare(String(b.created_at)))
  const qid = Object.fromEntries((all || queue || []).map(q => [q.item_id, q.id]))
  const results = await Promise.all([
    ...rows.map((r, i) => qid[r.id]
      ? supabase.from('task_queue').update({ position: i }).eq('id', qid[r.id])
      : supabase.from('task_queue').insert({ user_id, project_id: r.project_id, item_type: r.kind, item_id: r.id, position: i })),
    ...others.map((q, j) => supabase.from('task_queue').update({ position: rows.length + j }).eq('id', q.id)),
    ...(stale.length ? [supabase.from('task_queue').delete().in('id', stale)] : []),
  ])
  const failed = results.find(r => r.error)
  if (failed) throw failed.error
}

// Open tasks in every project (Today lists the ones it isn't already showing)
export async function getOpenTasks() {
  const user_id = await uid()
  const { data, error } = await supabase.from('issues').select('id, title, project_id, status, type, priority, due_date, planned_for, estimated_pomodoros, urgent_override, matrix_sorted, snooze_until, created_at').eq('user_id', user_id).limit(1000)
  if (error) throw error
  return (data || []).filter(t => !isTaskDone(t.status)).map(t => ({ ...t, kind: 'issue' }))
}

// ============================================
// Meeting page: one meeting with its series (notes, action items, earlier notes)
// ============================================

// Same shape the MCP get_meeting tool returns
export async function getMeetingDetail(meetingId) {
  return (await getMeeting(supabase, await uid(), { meeting_id: meetingId })).data
}

// A new title renames every meeting in the series
export async function renameMeetingSeries(meetingId, title) {
  return updateMeetingAction(supabase, await uid(), { meeting_id: meetingId, title })
}

export async function getMeetingSeries(projectId) {
  const { data, error } = await supabase.from('meeting_series').select('*').eq('user_id', await uid()).order('title', { ascending: true })
  if (error) { console.warn('Series:', error.message); return [] }
  return (data || []).filter(s => !projectId || s.project_id === projectId)
}

// An action item: a task in the meeting's project, linked to its series
export async function addMeetingActionItem(meeting, title) {
  const user_id = await uid()
  const sid = meeting.series_id || (await ensureSeries(supabase, user_id, meeting.project_id, meeting.title)).id
  if (!meeting.series_id) await supabase.from('meetings').update({ series_id: sid }).eq('id', meeting.meeting_id || meeting.id)
  const { data, error } = await supabase.from('issues').insert({
    user_id, project_id: meeting.project_id, file_id: null, title, type: 'todo', priority: 'medium', description: '',
    estimated_pomodoros: 1, due_date: null, repo_name: '', branch_name: '', meeting_tag: null, meeting_series_id: sid,
  }).select().single()
  if (error) throw error
  return data
}

// ============================================
// Sidebar show/hide (Settings > Sidebar), saved to the account. null = never saved yet.
// ============================================
export async function getNavPrefs() {
  const user_id = await uid()
  const { data, error } = await supabase.from('user_settings').select('nav').eq('user_id', user_id).maybeSingle()
  if (error) { console.warn('Nav settings:', error.message); return null }
  return data?.nav && Object.keys(data.nav).length ? data.nav : null
}
export async function setNavPrefs(nav) {
  const user_id = await uid()
  const { error } = await supabase.from('user_settings').upsert({ user_id, nav, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
}

// Inbox: where quick adds go when no project is chosen. Created the first time it's needed.
export async function ensureInbox() {
  const user_id = await uid()
  const { data, error } = await supabase.from('projects').select('*').eq('user_id', user_id)
  if (error) throw error
  const found = (data || []).find(p => !p.archived_at && p.name.trim().toLowerCase() === 'inbox')
  if (found) return found
  return createProject('Inbox')
}

// Matrix: how many days ahead counts as urgent (Settings > Planning)
export async function getUrgentDays() {
  const user_id = await uid()
  const { data, error } = await supabase.from('user_settings').select('urgent_days').eq('user_id', user_id).maybeSingle()
  if (error) return 2
  return Number.isInteger(data?.urgent_days) ? data.urgent_days : 2
}
export async function setUrgentDays(days) {
  const user_id = await uid()
  const { error } = await supabase.from('user_settings').upsert({ user_id, urgent_days: days, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
}

// Move a task to another project (its focus history, notes and Up next spot follow). Returns undo steps.
export async function moveTask(taskId, projectId) {
  const user_id = await uid()
  const { data: task, error } = await supabase.from('issues').select('*').eq('id', taskId).single()
  if (error) throw error
  return moveTaskToProject(supabase, user_id, task, { id: projectId })
}
// Merge one task into another (same as the MCP merge_tasks). Returns { summary, undo }.
export async function mergeTask(fromId, intoId) {
  return mergeTasks(supabase, await uid(), { from_task_id: fromId, into_task_id: intoId })
}
export async function undoSteps(ops) {
  return applyUndo(supabase, await uid(), ops)
}
