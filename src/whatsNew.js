// "What's new" notes shown once at the top of the app. Newest first. Keep each to one short line.
export const WHATS_NEW = [
  { id: '2026-12-23', items: ['The Focus chart can now be a clock: a 24-hour day dial, a clock face, or a week of rings. Pick one above the chart; tap a block to see its task.', 'Today shows a small focus dial. Turn it off, or set your waking hours, in Settings → Planning.'] },
  { id: '2026-12-22', items: ['Move a task to another project from its panel or the Edit dialog; its focus history comes along.', 'Merge a duplicate task into another, keeping its pomodoros.', 'The timer keeps time in background tabs.'] },
  { id: '2026-12-07', items: ['Tasks → Matrix: see your tasks as Urgent / Important and drag them between boxes. Works for Today, this week, one project or all.'] },
  { id: '2026-12-06', items: ['If everyone else leaves a focus room, your timer carries on solo from the same point.'] },
  { id: '2026-12-05', items: ['A calmer Today: “Plan your day” in the morning, one Up next list (due today included), and meetings with how much room they leave.', 'The focus chart moved to the Focus page.'] },
  { id: '2026-12-04', items: ['Settings now has its own page (account menu → Settings). Choose what shows in the sidebar for all projects or just one.', 'Quick adds go to a new Inbox project.', 'In a focus room, your task’s steps show right under the timer.'] },
  { id: '2026-12-03', items: ['Click a meeting to open its page: notes, action items and notes from earlier meetings.', 'The Week view now counts meeting time, so busy days show less room.', 'News is now free for everyone. Ask Claude to find news for your topics and it appears there.'] },
  { id: '2026-12-02', items: [
    'Drag ⋮⋮ to reorder Up next on Today.',
    'Long breaks now come only after 4 pomodoros in a row.',
    'Focus room hosts can let others start and pause the timer.',
    'Gita quotes in the journal are now in plain English.',
  ] },
  { id: '2026-12-01', items: ['New Journal: a short morning check-in and evening review.'] },
  { id: '2026-11-29', items: ['Focus rooms: focus with friends on one shared timer.', 'Week view: plan your week by dragging tasks onto days.'] },
]

const KEY = 'qtrack_seen_news'
export const lastSeenNews = () => { try { return localStorage.getItem(KEY) } catch { return null } }
export const markNewsSeen = () => { try { localStorage.setItem(KEY, WHATS_NEW[0].id) } catch { /* storage blocked */ } }

// Notes newer than what you last saw (first visit: just the newest)
export function unseenNews(seen = lastSeenNews(), list = WHATS_NEW) {
  if (!seen) return list.slice(0, 1).flatMap(n => n.items)
  return list.filter(n => n.id > seen).flatMap(n => n.items)
}
