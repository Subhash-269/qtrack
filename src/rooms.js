// Focus rooms: friends share one Pomodoro timer.
// The room row (timer state) lives in Postgres; who is here, reactions and break check-ins go over
// Realtime presence/broadcast. In the demo everything is local, with two pretend companions.
import { supabase, isDemo } from './supabaseClient'

import { ROOM_DUR, roomClock, nextPhase } from './roomClock'
export * from './roomClock'

export const inviteUrl = (code) => `${window.location.origin}/room/${code}`

const rpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data
}

// ---------- Demo: a local room ----------
let demoRoom = null
const DEMO_PEOPLE = [{ user_id: 'demo-sam', name: 'Sam', task: 'Chapter 4 reading' }, { user_id: 'demo-aditi', name: 'Aditi', task: null }]
const DEMO_CHECKINS = { 'demo-sam': 'Read 12 pages', 'demo-aditi': 'Fixed the chart bug 🎉' }
const now = () => new Date().toISOString()
const demoRow = () => ({ ...demoRoom, server_now: now() })
function demoAct(action) {
  const r = demoRoom
  if (action === 'start' && r.state !== 'running') Object.assign(r, { state: 'running', ends_at: new Date(Date.now() + r.left_seconds * 1000).toISOString() })
  else if (action === 'pause' && r.state === 'running') Object.assign(r, { state: 'paused', left_seconds: roomClock(r).left || 1, ends_at: null })
  else if (action === 'skip' || (action === 'tick' && r.state === 'running' && new Date(r.ends_at).getTime() <= Date.now() + 3000)) {
    const n = nextPhase(r), secs = ROOM_DUR[n.phase]
    Object.assign(r, n, { phase_seconds: secs, left_seconds: secs, ends_at: r.state === 'running' ? new Date(Date.now() + secs * 1000).toISOString() : null })
  }
  r.updated_at = now()
  return demoRow()
}

// ---------- API ----------
export async function createRoom(name) {
  if (isDemo) {
    demoRoom = { id: 'demo-room', code: 'demo1234', name: name?.trim() || 'Focus room', host_id: 'demo-user', phase: 'work', state: 'idle', phase_seconds: ROOM_DUR.work, left_seconds: ROOM_DUR.work, ends_at: null, round: 1, updated_at: now() }
    return demoRow()
  }
  return rpc('create_focus_room', { p_name: name || '' })
}

export async function joinRoom(code) {
  if (isDemo) { if (!demoRoom) await createRoom('Focus room'); return demoRow() }
  return rpc('join_focus_room', { p_code: code })
}

export async function leaveRoom(id) {
  if (isDemo) { demoRoom = null; return }
  await rpc('leave_focus_room', { p_room: id })
}

export async function roomAction(id, action) {
  if (isDemo) return demoAct(action)
  return rpc('focus_room_action', { p_room: id, p_action: action })
}

// Who may control the timer besides the host
export async function getRoomMembers(id) {
  if (isDemo) return [{ user_id: 'demo-sam', can_control: demoControl['demo-sam'] || false }, { user_id: 'demo-aditi', can_control: demoControl['demo-aditi'] || false }]
  const { data, error } = await supabase.from('focus_room_members').select('user_id, can_control').eq('room_id', id)
  if (error) throw new Error(error.message)
  return data || []
}
const demoControl = {}
export async function setRoomControl(id, userId, on) {
  if (isDemo) { demoControl[userId] = on; return }
  await rpc('set_focus_room_control', { p_room: id, p_user: userId, p_on: on })
}

// The room you're already in (after a reload), with a fresh server clock
export async function getMyRoom() {
  if (isDemo) return demoRoom ? demoRow() : null
  const { data, error } = await supabase.from('focus_rooms').select('id').order('updated_at', { ascending: false }).limit(1)
  if (error || !data?.length) return null
  try { return await roomAction(data[0].id, 'tick') } catch { return null }
}

// Live channel: people present, reactions, check-ins, timer changes made by the host.
// handlers: { onPeople(list), onReact({from, emoji}), onCheckin({user_id, name, text}), onState(row) }
export function openRoomChannel(room, me, handlers) {
  if (isDemo) return demoChannel(me, handlers)
  let current = me
  const ch = supabase.channel(`room:${room.id}`, { config: { presence: { key: me.user_id }, broadcast: { self: false } } })
  ch.on('presence', { event: 'sync' }, () => {
    const list = Object.values(ch.presenceState()).map(a => a[a.length - 1]).filter(Boolean)
    handlers.onPeople(list)
  })
  ch.on('broadcast', { event: 'react' }, ({ payload }) => handlers.onReact(payload))
  ch.on('broadcast', { event: 'checkin' }, ({ payload }) => handlers.onCheckin(payload))
  ch.on('broadcast', { event: 'state' }, ({ payload }) => handlers.onState(payload))
  ch.on('broadcast', { event: 'refresh' }, () => handlers.onRefresh?.())
  ch.subscribe((status) => { if (status === 'SUBSCRIBED') ch.track(current) })
  return {
    track: (next) => { current = next; ch.track(next) },
    send: (event, payload) => ch.send({ type: 'broadcast', event, payload }),
    close: () => { ch.untrack(); supabase.removeChannel(ch) },
    onRoom: () => {},
  }
}

function demoChannel(me, handlers) {
  let current = me, lastPhase = null
  const timers = []
  const emit = () => handlers.onPeople([current, ...DEMO_PEOPLE])
  emit()
  timers.push(setTimeout(() => handlers.onReact({ from: 'Sam', emoji: '🔥' }), 6000))
  return {
    track: (next) => { current = next; emit() },
    send: () => {},
    close: () => timers.forEach(clearTimeout),
    // Companions write a check-in at each break
    onRoom: (room) => {
      if (room.phase === lastPhase) return
      lastPhase = room.phase
      if (room.phase !== 'work') DEMO_PEOPLE.forEach((p, i) => timers.push(setTimeout(() => handlers.onCheckin({ user_id: p.user_id, name: p.name, text: DEMO_CHECKINS[p.user_id], key: `${room.round}-${room.phase}` }), 1500 + i * 2200)))
    },
  }
}
