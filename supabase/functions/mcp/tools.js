// QTrack MCP tools. Plain JS, no imports from npm, so Vitest can run the handlers against the
// demo mock. index.ts turns `input(z)` into the zod schema the SDK wants.
// scope 'read' tools only read. scope 'write' tools need the user's "let assistants make changes"
// switch (Settings > Assistant access), are rate limited, and return an undo_id.
import { dayBounds, getToday, searchTasks, getFocusStats } from '../_shared/today.js'
import {
  UserError, WRITE_LIMIT_PER_HOUR, getTimer, startFocus, pauseFocus, resumeFocus, stopFocus,
  addTask, addToQueue, captureNote, deleteTask, updateTask, logFocus, replanDay, breakDownTask, planWeek, weekSummary, undoCall, writesAllowed, writesInLastHour,
  listProjects, setProjectArchived, listMeetings, addMeeting, updateMeeting, deleteMeeting, getNewsTopics, saveNews, getMeeting, getMatrix, sortMatrix, getTask, mergeTasks,
} from '../_shared/actions.js'

const tzField = (z) => z.string().optional().describe('IANA timezone of the user, e.g. "America/New_York". Defaults to UTC. Decides what "today" means.')

const validTz = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz } catch { return 'UTC' } }

const compactTask = (r) => ({ kind: r.kind === 'issue' ? 'task' : r.kind, id: r.id, title: r.title, type: r.type, status: r.status, priority: r.priority, due_date: r.due_date, project_id: r.project_id })

export const TOOLS = {
  get_today: {
    scope: 'read',
    title: 'Today in QTrack',
    description: 'What the user has on today across all projects: the queue ("up next"), tasks and test cases due today or overdue, today\'s meetings, and today\'s scribbles (quick scratch notes).',
    input: (z) => ({ timezone: tzField(z) }),
    async run({ client, userId }, { timezone }) {
      const tz = validTz(timezone || 'UTC')
      const { date, startOfDayISO } = dayBounds(tz)
      const [t, names] = await Promise.all([
        getToday(client, userId, { date, startOfDayISO }),
        client.from('projects').select('id, name').eq('user_id', userId).then(r => { if (r.error) throw r.error; return Object.fromEntries(r.data.map(p => [p.id, p.name])) }),
      ])
      const project = (id) => names[id] || null
      const data = {
        date: t.today,
        timezone: tz,
        up_next: t.queue.map(q => ({ ...compactTask(q.item), project: project(q.project_id) })),
        due: t.due.map(r => ({ ...compactTask(r), project: project(r.project_id), overdue: r.due_date < t.today })),
        meetings: t.meetings.map(m => ({ id: m.id, meeting_id: m.id, title: m.title, start_time: m.start_time, end_time: m.end_time, attended: !!m.attended, project: project(m.project_id) })),
        scribbles: t.scribbles.map(n => ({ id: n.id, text: n.content || n.title, created_at: n.created_at, project: project(n.project_id) })),
        planned_today: (t.planned || []).map(r => ({ ...compactTask(r), project: project(r.project_id) })),
        planned_earlier_not_done: (t.slipped || []).map(r => ({ ...compactTask(r), planned_for: r.planned_for, project: project(r.project_id) })),
      }
      const summary = `${data.date}: ${data.up_next.length} up next, ${data.due.length} due or overdue, ${data.meetings.length} meetings, ${data.scribbles.length} scribbles.`
      return { summary, data }
    },
  },

  search_tasks: {
    scope: 'read',
    title: 'Search tasks',
    description: 'Find tasks, test cases and study topics by name across all projects, with each task description when it has one. Use this to turn what the user said ("the UTC bug") into an item id. Done items are left out unless include_done is true.',
    input: (z) => ({
      query: z.string().min(1).max(200).describe('Words from the item\'s title'),
      include_done: z.boolean().optional().describe('Also return finished items'),
      limit: z.number().int().min(1).max(25).optional().describe('Max results, default 10'),
    }),
    async run({ client, userId }, { query, include_done, limit }) {
      const results = await searchTasks(client, userId, query, { includeDone: !!include_done, limit: limit || 10 })
      const summary = results.length ? `${results.length} match${results.length === 1 ? '' : 'es'} for "${query}".` : `No matches for "${query}".`
      return { summary, data: { results } }
    },
  },

  get_focus_stats: {
    scope: 'read',
    title: 'Focus stats',
    description: 'How much the user focused today or over the last 7 days: focus minutes, pomodoros, time paused (waiting / interrupted), meeting time, and a split by project and top tasks.',
    input: (z) => ({
      range: z.enum(['today', 'week']).optional().describe('"today" (default) or "week" for the last 7 days including today'),
      timezone: tzField(z),
    }),
    async run({ client, userId }, { range, timezone }) {
      const tz = validTz(timezone || 'UTC')
      const r = range || 'today'
      const { startOfDayISO } = dayBounds(tz)
      const sinceISO = r === 'week' ? new Date(new Date(startOfDayISO).getTime() - 6 * 86400000).toISOString() : startOfDayISO
      const stats = await getFocusStats(client, userId, { sinceISO })
      const h = Math.floor(stats.focus_minutes / 60), m = stats.focus_minutes % 60
      const summary = `${r === 'week' ? 'Last 7 days' : 'Today'}: ${h ? `${h}h ` : ''}${m}m focused over ${stats.pomodoros} pomodoros.`
      return { summary, data: { range: r, timezone: tz, ...stats } }
    },
  },

  get_timer: {
    scope: 'read',
    title: 'Current timer',
    description: "What the focus timer is doing right now on all of the user's devices: idle, running (task, minutes left) or paused (with the reason).",
    input: () => ({}),
    run: ({ client, userId }) => getTimer(client, userId),
  },

  list_projects: {
    scope: 'read',
    title: 'List projects',
    description: "The user's projects with their ids. Archived projects are hidden from Today and search; pass include_archived to see them too.",
    input: (z) => ({ include_archived: z.boolean().optional().describe('Also list archived projects') }),
    run: ({ client, userId }, args) => listProjects(client, userId, args),
  },

  archive_project: {
    scope: 'write',
    title: 'Archive project',
    description: "Archive a project by name. Nothing is deleted: its tasks, notes and focus history are kept, but it leaves the sidebar, Today, search and the default project for new tasks. The last active project can't be archived. Undo, or restore_project, brings it back.",
    input: (z) => ({ project: z.string().min(1).describe('Project name (or a unique part of it)') }),
    run: ({ client, userId }, args) => setProjectArchived(client, userId, args, true),
  },

  restore_project: {
    scope: 'write',
    title: 'Restore project',
    description: 'Bring an archived project back to the active list, by name.',
    input: (z) => ({ project: z.string().min(1).describe('Name of the archived project') }),
    run: ({ client, userId }, args) => setProjectArchived(client, userId, args, false),
  },

  start_focus: {
    scope: 'write',
    title: 'Start focus',
    description: 'Start a Pomodoro focus session. The timer starts on every device where QTrack is open. Pass task_id (from search_tasks or get_today) when you have it. With only a title, the open task whose title matches is used; if several match you get a list to pick from; if none match, a new task is created with that title and focused on. Use kind "topic" to start a study session on a topic. If another task is being timed, its time so far is logged first.',
    input: (z) => ({
      task_id: z.string().optional().describe('Id of a task or test case'),
      title: z.string().min(1).max(200).optional().describe('Title, or part of it, when there is no id'),
      kind: z.enum(['task', 'test', 'topic']).optional().describe('Limit a title match to tasks, or "topic" for a study session'),
      project: z.string().optional().describe('Project name, to narrow the match or choose where a new task goes'),
      minutes: z.number().int().min(1).max(90).optional().describe('Length of the session, default 25'),
    }),
    run: ({ client, userId }, args) => startFocus(client, userId, args),
  },

  pause_focus: {
    scope: 'write',
    title: 'Pause focus',
    description: 'Pause the running timer. Give a reason when the user is blocked: "waiting" (on someone or something) or "interrupted". Paused time with a reason shows in the focus log.',
    input: (z) => ({ reason: z.enum(['waiting', 'interrupted']).optional().describe('Why the user stopped') }),
    run: ({ client, userId }, args) => pauseFocus(client, userId, args),
  },

  resume_focus: {
    scope: 'write',
    title: 'Resume focus',
    description: 'Resume a paused timer where it left off.',
    input: () => ({}),
    run: ({ client, userId }, args) => resumeFocus(client, userId, args),
  },

  stop_focus: {
    scope: 'write',
    title: 'Stop focus',
    description: 'End the current session and log the time spent. Set mark_done when the user says the task is finished (a task becomes "done", a test case "pass").',
    input: (z) => ({ mark_done: z.boolean().optional().describe('Also mark the task or test case as done') }),
    run: ({ client, userId }, args) => stopFocus(client, userId, args),
  },

  add_task: {
    scope: 'write',
    title: 'Add task',
    description: 'Create a task in a project. Without a project it goes to the Inbox (created if needed). Set queue to put it in "Up next". Pass meeting_id to make it an action item of a meeting (it goes to that meeting’s project unless you name one).',
    input: (z) => ({
      title: z.string().min(1).max(200),
      project: z.string().optional().describe('Project name (or part of it)'),
      type: z.enum(['todo', 'bug']).optional().describe('Default "todo"'),
      priority: z.enum(['critical', 'high', 'medium', 'low']).optional().describe('Default "medium"'),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, the deadline'),
      planned_for: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, the day to work on it'),
      queue: z.boolean().optional().describe('Also add it to the queue'),
      description: z.string().max(8000).optional().describe('Details under the title. Keep the title short and put context here'),
      meeting_id: z.string().optional().describe('Make it an action item of this meeting (from list_meetings or get_today); it then shows on the meeting page'),
    }),
    run: ({ client, userId }, args) => addTask(client, userId, args),
  },

  add_to_queue: {
    scope: 'write',
    title: 'Add to queue',
    description: "Put an existing task or test case at the end of its project's \"Up next\" queue.",
    input: (z) => ({ task_id: z.string().describe('Id from search_tasks or get_today') }),
    run: ({ client, userId }, args) => addToQueue(client, userId, args),
  },

  capture_note: {
    scope: 'write',
    title: 'Capture note',
    description: 'Save a quick scribble (scratch note). Link it to a task with link_task_id, or choose a project; otherwise it goes to the project used most recently.',
    input: (z) => ({
      text: z.string().min(1).max(5000),
      link_task_id: z.string().optional().describe('Task or test case to link the note to'),
      project: z.string().optional().describe('Project name, when not linking to a task'),
    }),
    run: ({ client, userId }, args) => captureNote(client, userId, args),
  },

  update_task: {
    scope: 'write',
    title: 'Update task',
    description: 'Change the status, priority, due date, title, type, description or project of a task, by task_id from search_tasks or get_today (use include_done to find finished ones). Statuses: "todo", "in_progress", "done", "skipped" (closed without doing it). Moving back to "todo" reopens it. Pass due_date null to clear it. Only the fields you pass change. Undo puts the old values back.',
    input: (z) => ({
      task_id: z.string().describe('Id of the task'),
      status: z.enum(['todo', 'in_progress', 'done', 'skipped', 'open', 'fixed', 'verified', 'wont_fix']).optional().describe('"todo", "in_progress", "done" or "skipped". Old words (open, fixed, verified, wont_fix) still work'),
      priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe('YYYY-MM-DD deadline, or null to clear'),
      planned_for: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe('YYYY-MM-DD day to work on it, or null to unplan'),
      title: z.string().min(1).max(200).optional().describe('New title'),
      type: z.enum(['todo', 'bug']).optional(),
      description: z.string().max(8000).optional().describe('Replace the description; empty string clears it'),
      project: z.string().optional().describe('Move the task to this project (name or part of it). Its focus history, notes and Up next spot move with it; its file is cleared'),
    }),
    run: ({ client, userId }, args) => updateTask(client, userId, args),
  },

  get_week: {
    scope: 'read',
    title: 'This week',
    description: "The user's week (Monday or Sunday start, as they set it): for each day the tasks planned for it with estimates and planned pomodoros vs their daily goal, plus open tasks not planned yet, deadlines and meetings. Use before plan_week. `date` picks the week (default today).",
    input: (z) => ({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Any day in the week, YYYY-MM-DD'), timezone: tzField(z) }),
    run: ({ client, userId }, { date, timezone }) => weekSummary(client, userId, { date: date || dayBounds(validTz(timezone || 'UTC')).date }),
  },

  plan_week: {
    scope: 'write',
    title: 'Plan the week',
    description: "Put tasks on days: sets each task's planned day (when to work on it; the deadline stays as it is). Tasks planned for today show in QTrack's Up next. Keep each day's planned pomodoros within its room_for_tasks from get_week (the daily goal minus meeting time), and say what you'll plan before doing it. day null unplans. One undo reverses all of it.",
    input: (z) => ({
      moves: z.array(z.object({
        task_id: z.string().describe('Id from get_week, get_today or search_tasks'),
        day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().describe('YYYY-MM-DD, or null to unplan'),
      })).min(1).max(60),
    }),
    run: ({ client, userId }, args) => planWeek(client, userId, args),
  },

  break_down_task: {
    scope: 'write',
    title: 'Break task into steps',
    description: 'Split a task or test case into small, concrete steps and save them as its checklist (shown in QTrack Focus and the task panel). Write the steps yourself: 3-8 steps, each doable in 5-30 minutes, starting with an easy first step; give minutes when you can. By default steps are appended; set replace to swap out the unticked ones. Undo restores the old checklist.',
    input: (z) => ({
      task_id: z.string().describe('Id from search_tasks or get_today'),
      steps: z.array(z.object({
        text: z.string().min(1).max(200),
        minutes: z.number().int().min(1).max(240).optional().describe('Rough estimate'),
      })).min(1).max(20),
      replace: z.boolean().optional().describe('Replace unticked checklist items instead of appending'),
    }),
    run: ({ client, userId }, args) => breakDownTask(client, userId, args),
  },

  replan_day: {
    scope: 'write',
    title: 'Replan the day',
    description: 'Move leftover tasks or test cases (e.g. overdue ones from get_today) in one go. For each, "today" plans it for today and adds it to Up next, "tomorrow" plans it for tomorrow, "later" unplans it (it stays in its list), "let_go" marks a task Skipped. A deadline that has already passed moves with it. Say what you will do and confirm with the user first. Undo puts everything back.',
    input: (z) => ({
      moves: z.array(z.object({
        task_id: z.string().describe('Id from get_today or search_tasks'),
        to: z.enum(['today', 'tomorrow', 'later', 'let_go']),
      })).min(1).max(50),
      timezone: tzField(z),
    }),
    run: ({ client, userId }, { moves, timezone }) => replanDay(client, userId, { moves }, dayBounds(validTz(timezone || 'UTC')).date),
  },

  log_focus: {
    scope: 'write',
    title: 'Log pomodoros',
    description: 'Record focus time the user did without the timer, on a task or test case, ending at ended_at (default now): either a number of 25-min pomodoros, or exact minutes (split into pomodoros plus the rest). Use start_focus instead for work that is about to start. Undo removes them.',
    input: (z) => ({
      task_id: z.string().describe('Id of the task or test case'),
      pomodoros: z.coerce.number().int().min(1).max(8).optional().describe('How many, default 1'),
      minutes: z.coerce.number().int().min(1).max(480).optional().describe('Exact minutes instead of pomodoros, e.g. 40'),
      ended_at: z.string().optional().describe('When the last one ended, ISO 8601 with timezone. Default now'),
    }),
    run: ({ client, userId }, args) => logFocus(client, userId, args),
  },

  list_meetings: {
    scope: 'read',
    title: 'List meetings',
    description: 'Meetings (classes, calls, office hours, events) between two dates, across projects, with their meeting_id, times (24-hour, the user’s local clock), whether cancelled or attended, and notes. Default: today and the next 6 days.',
    input: (z) => ({
      from: z.string().optional().describe('First day, YYYY-MM-DD. Default today'),
      to: z.string().optional().describe('Last day, YYYY-MM-DD. Default 6 days after from'),
      timezone: tzField(z),
    }),
    run: ({ client, userId }, { from, to, timezone }) => {
      const start = from || dayBounds(timezone).date
      const d = new Date(start + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 6)
      return listMeetings(client, userId, { from: start, to: to || d.toISOString().slice(0, 10) })
    },
  },

  get_task: {
    scope: 'read',
    title: 'Task details',
    description: 'One task by task_id: title, description, project, status, priority, due and planned dates, estimate, checklist steps, minutes focused and its meeting. Use it before editing a task or to answer questions about it.',
    input: (z) => ({ task_id: z.string() }),
    run: ({ client, userId }, args) => getTask(client, userId, args),
  },

  merge_tasks: {
    scope: 'write',
    title: 'Merge tasks',
    description: 'Merge a duplicate task into another: its focus time, linked notes, checklist steps, estimate and description move to the target, and it is closed as Skipped with a "Merged into" line. Confirm both tasks with the user first. One undo reverses all of it.',
    input: (z) => ({ from_task_id: z.string().describe('The task to fold in and close'), into_task_id: z.string().describe('The task that keeps everything') }),
    run: ({ client, userId }, args) => mergeTasks(client, userId, args),
  },

  get_matrix: {
    scope: 'read',
    title: 'Priority matrix',
    description: 'Open tasks in the Urgent / Important matrix: urgent_important, important (not urgent), urgent (not important), neither, and unsorted (never placed). Important = high or critical priority; urgent = due within the user’s urgent days, overdue, or placed there by the user. scope: all (default), today or week; or one project.',
    input: (z) => ({
      scope: z.enum(['all', 'today', 'week']).optional(),
      project: z.string().optional().describe('Only this project (name or part of it)'),
      timezone: tzField(z),
    }),
    run: ({ client, userId }, { scope, project, timezone }) => getMatrix(client, userId, { scope, project, today: dayBounds(timezone).date }),
  },

  sort_matrix: {
    scope: 'write',
    title: 'Sort into matrix',
    description: 'Put tasks into matrix boxes (as the user would by dragging): important boxes set priority high, the others medium; urgency is saved on the task and its due date is not changed. Overdue tasks stay urgent. plan_today also plans the urgent_important ones for today. Show the user your suggested boxes and get a yes first. One undo reverses all of it.',
    input: (z) => ({
      moves: z.array(z.object({ task_id: z.string(), box: z.enum(['urgent_important', 'important', 'urgent', 'neither']) })).min(1).max(60),
      plan_today: z.boolean().optional(),
      timezone: tzField(z),
    }),
    run: ({ client, userId }, { moves, plan_today, timezone }) => sortMatrix(client, userId, { moves, plan_today, today: dayBounds(timezone).date }),
  },

  get_meeting: {
    scope: 'read',
    title: 'Meeting details',
    description: 'One meeting with its notes, the action items (tasks) of its series, notes linked to the series, and notes from up to 5 earlier meetings in the series. Use it to answer "what did we decide last time?" or before adding notes.',
    input: (z) => ({ meeting_id: z.string() }),
    run: ({ client, userId }, args) => getMeeting(client, userId, args),
  },

  add_meeting: {
    scope: 'write',
    title: 'Add meeting',
    description: 'Put a meeting, class or event on the calendar: one occurrence with a date and start/end times in the user’s local 24-hour time. For something that repeats, add each date it happens (ask how many weeks first). Says if it overlaps another meeting. An identical one (same title, day and start) is not added twice. Use this rather than a task for things that happen at a set time.',
    input: (z) => ({
      title: z.string().min(1).max(200),
      date: z.string().describe('YYYY-MM-DD'),
      start: z.string().describe('HH:MM, 24-hour, e.g. 15:00'),
      end: z.string().describe('HH:MM, 24-hour, after start'),
      project: z.string().optional().describe('Project name (or part of it). Default: the one used most recently'),
      notes: z.string().max(4000).optional().describe('Agenda or notes'),
    }),
    run: ({ client, userId }, args) => addMeeting(client, userId, args),
  },

  update_meeting: {
    scope: 'write',
    title: 'Update meeting',
    description: 'Change a meeting by meeting_id (from list_meetings or get_today): rename (renames every meeting in its series), move (date, start, end), cancel or un-cancel, mark attended, replace its notes, or add_note to append a line to them. Only the fields you pass change. Undo puts the old values back.',
    input: (z) => ({
      meeting_id: z.string(),
      title: z.string().min(1).max(200).optional(),
      date: z.string().optional().describe('YYYY-MM-DD'),
      start: z.string().optional().describe('HH:MM, 24-hour'),
      end: z.string().optional().describe('HH:MM, 24-hour'),
      cancelled: z.boolean().optional(),
      attended: z.boolean().optional(),
      notes: z.string().max(8000).optional().describe('Replaces the notes'),
      add_note: z.string().max(4000).optional().describe('Appended to the notes on a new line'),
    }),
    run: ({ client, userId }, args) => updateMeeting(client, userId, args),
  },

  delete_meeting: {
    scope: 'write',
    destructive: true,
    title: 'Delete meeting',
    description: 'Permanently delete one meeting occurrence by meeting_id. Prefer update_meeting with cancelled: true when it simply isn’t happening; confirm with the user before deleting. Undo restores it for 10 minutes.',
    input: (z) => ({ meeting_id: z.string() }),
    run: ({ client, userId }, args) => deleteMeeting(client, userId, args),
  },

  get_news_topics: {
    scope: 'read',
    title: 'News topics',
    description: 'What each project follows in its News tab (topics), how many articles are saved and their links, so you can search the web for fresh ones and skip what is already saved. Then call save_news.',
    input: (z) => ({ project: z.string().optional().describe('One project by name; default all') }),
    run: ({ client, userId }, args) => getNewsTopics(client, userId, args),
  },

  save_news: {
    scope: 'write',
    title: 'Save news',
    description: 'Save articles you found (with your own web search) to a project’s News tab: title, link, source, a one-sentence summary in plain words, and which topic it matches. Only real links you actually found; never invent articles. Links already saved are skipped. Set replace to clear old unbookmarked articles first. Can also set the project’s topics. Undo removes what was saved.',
    input: (z) => ({
      project: z.string().optional().describe('Project name; default the one used most recently'),
      articles: z.array(z.object({
        title: z.string().min(1).max(300),
        url: z.string().describe('https link to the article'),
        source: z.string().max(100).optional(),
        summary: z.string().max(600).optional().describe('One or two plain sentences'),
        topic: z.string().max(100).optional(),
        published_at: z.string().max(40).optional().describe('Date, e.g. 2026-12-02'),
      })).max(20).optional(),
      topics: z.array(z.string().max(80)).max(12).optional().describe('Replace the project’s news topics'),
      replace: z.boolean().optional().describe('Clear old articles (bookmarked ones stay)'),
    }),
    run: ({ client, userId }, args) => saveNews(client, userId, args),
  },

  delete_task: {
    scope: 'write',
    destructive: true,
    title: 'Delete task',
    description: 'Delete one task (not a test case). Needs its task_id from search_tasks or get_today; confirm with the user first, naming the task. If it has focus time (get_task shows focus_minutes), ask the user whether to keep that time or delete it too, since focus time can’t be recreated. Without with_focus, a task with focus time is marked done and keeps it; with with_focus: true the task and its focus sessions are deleted and the time comes off their totals. A task with no focus time is simply deleted; its notes are kept but unlinked. It leaves the queue either way. Refused while the task is being timed. Can be undone for 10 minutes with the returned undo_id.',
    input: (z) => ({
      task_id: z.string().describe('Id of the task to delete'),
      with_focus: z.boolean().optional().describe('Also delete its focus sessions (only when the user chose to remove that time). Default false: a task with focus time is marked done instead'),
    }),
    run: ({ client, userId }, args) => deleteTask(client, userId, args),
  },

  undo: {
    scope: 'write',
    destructive: true,
    title: 'Undo',
    description: 'Reverse a change made in the last 10 minutes, using the undo_id that change returned. Puts things back as they were before it (for the timer, its state before that call).',
    input: (z) => ({ undo_id: z.string().describe('undo_id from an earlier write') }),
    run: ({ client, userId }, { undo_id }) => undoCall(client, userId, undo_id),
  },
}

// Run a tool and write one row to mcp_calls. Write tools are checked against the user's switch
// and the hourly limit first, and their undo data is stored on the row. A failed audit write never
// fails a read; for a change it's reported, since the change couldn't be undone otherwise.
export async function callTool(name, ctx, args) {
  const tool = TOOLS[name]
  if (!tool) throw new Error(`Unknown tool: ${name}`)
  args = args || {}
  let out, error
  try {
    if (tool.scope === 'write') {
      if (!(await writesAllowed(ctx.client, ctx.userId))) {
        throw new UserError('Changes are turned off for assistants. The user can turn on "Let assistants make changes" in QTrack under Settings > Assistant access.')
      }
      if ((await writesInLastHour(ctx.client, ctx.userId)) >= WRITE_LIMIT_PER_HOUR) {
        throw new UserError(`Limit reached: ${WRITE_LIMIT_PER_HOUR} changes per hour. Try again later.`)
      }
    }
    out = await tool.run(ctx, args)
  } catch (e) { error = e }

  const row = {
    user_id: ctx.userId,
    tool: name,
    args,
    ok: !error,
    result_summary: error ? String(error.message || error).slice(0, 500) : out.summary,
    client_id: ctx.clientId || null,
    scope: tool.scope,
    undo: !error && out.undo?.length ? out.undo : null,
  }
  let logged = null
  try {
    const res = await ctx.client.from('mcp_calls').insert(row).select('id').single()
    if (res.error) throw res.error
    logged = res.data
  } catch (e) {
    console.error('mcp_calls insert:', e.message || e)
    if (!error && row.undo) error = new Error(`The change was made but couldn't be logged, so it can't be undone: ${e.message || e}`)
  }
  if (error) throw error
  const data = row.undo && logged ? { ...out.data, undo_id: logged.id } : out.data
  return { summary: out.summary, data }
}
