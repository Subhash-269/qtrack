// Keeps you in a focus room while you move around the app: the shared clock, who is here,
// reactions, break check-ins, and logging your focus time when each focus block ends.
import { useState, useEffect, useRef } from 'react'
import { isDemo } from './supabaseClient'
import * as R from './rooms'

const NAME_KEY = 'qtrack_room_name'
const loadName = () => { try { return localStorage.getItem(NAME_KEY) || '' } catch { return '' } }

export const ALONE_GRACE_MS = 60 * 1000

export default function useFocusRoom({ userId, defaultName, onLogFocus, onAlone }) {
  const [room, setRoom] = useState(null)
  const [skew, setSkew] = useState(0)
  const [people, setPeople] = useState([])
  const [members, setMembers] = useState([]) // { user_id, can_control }
  const [toast, setToast] = useState(null)
  const [checkins, setCheckins] = useState([])
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [nowMs, setNow] = useState(() => Date.now())
  const [me, setMeState] = useState(() => ({ name: loadName() || defaultName || 'Me', task: null, share: false }))
  const chRef = useRef(null), segRef = useRef(null), roomRef = useRef(null), meRef = useRef(me), logRef = useRef(onLogFocus), tickRef = useRef(0), toastRef = useRef(null)
  const aloneRef = useRef(onAlone), hadOthersRef = useRef(false)
  useEffect(() => { roomRef.current = room; meRef.current = me; logRef.current = onLogFocus; aloneRef.current = onAlone })

  const roomId = room?.id
  const applyRow = (row, own) => {
    if (!row) return
    if (own) setSkew(R.skewFrom(row))
    setRoom(prev => (prev && prev.id === row.id && prev.updated_at > row.updated_at) ? prev : row)
  }
  const showToast = (text) => { clearTimeout(toastRef.current); setToast(text); toastRef.current = setTimeout(() => setToast(null), 3500) }
  const presence = (m) => ({ user_id: userId, name: m.name, task: m.share && m.task ? m.task.title : null })
  const loadMembers = () => { const r = roomRef.current; if (r) R.getRoomMembers(r.id).then(setMembers).catch(() => {}) }
  const refresh = () => { const r = roomRef.current; if (r) { R.roomAction(r.id, 'tick').then(x => applyRow(x, true)).catch(() => {}); loadMembers() } }

  // Back in the room you were in before a reload
  useEffect(() => { R.getMyRoom().then(r => { if (r) applyRow(r, true) }).catch(() => {}) }, [])

  // Live channel while in a room
  useEffect(() => {
    if (!roomId) return
    const ch = R.openRoomChannel(roomRef.current, presence(meRef.current), {
      onPeople: setPeople,
      onReact: (p) => showToast(`${p.from} sent ${p.emoji}`),
      onCheckin: (c) => setCheckins(list => [...list.filter(x => x.user_id !== c.user_id), c]),
      onState: (row) => applyRow(row, false),
      onRefresh: () => setTimeout(refresh, 1500),
    })
    chRef.current = ch
    loadMembers()
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => { clearInterval(iv); ch.close(); chRef.current = null; setPeople([]) }
  }, [roomId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { chRef.current?.track(presence(me)) }, [me.name, me.share, me.task?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Check-ins belong to one break; the demo's companions react to phase changes
  const phase = room?.phase
  const breakKey = room ? `${room.round}-${room.phase}` : null
  useEffect(() => { if (phase && roomRef.current) chRef.current?.onRoom(roomRef.current) }, [phase, roomId])

  const clock = R.roomClock(room, nowMs, skew)

  // Everyone else left: after a minute (so a refresh doesn't count), hand the time left to the solo timer
  const others = people.filter(p => p.user_id !== userId).length
  useEffect(() => {
    if (!roomId) { hadOthersRef.current = false; return }
    if (others > 0) { hadOthersRef.current = true; return }
    if (!hadOthersRef.current) return // nobody joined yet: you're waiting for friends
    const t = setTimeout(() => {
      const r = roomRef.current; if (!r) return
      const c = R.roomClock(r, Date.now(), skew)
      aloneRef.current?.({ name: r.name, phase: r.phase, round: r.round, left: c.left, total: c.total, running: c.running, task: meRef.current.task })
    }, ALONE_GRACE_MS)
    return () => clearTimeout(t)
  }, [others, roomId]) // eslint-disable-line react-hooks/exhaustive-deps

  // When the phase runs out, any member moves the room on (the database ignores repeats)
  useEffect(() => {
    if (!roomId || !clock?.running || clock.left > 0 || Date.now() - tickRef.current < 2000) return
    tickRef.current = Date.now()
    refresh()
  }, [nowMs]) // eslint-disable-line react-hooks/exhaustive-deps

  // Log your focus time for each stretch of a running focus block
  const flushSeg = () => {
    const s = segRef.current; segRef.current = null
    if (!s) return
    const secs = R.focusSeconds(s.start, Date.now(), s.cap)
    if (secs >= R.MIN_LOG_SECONDS) logRef.current?.(secs, s.task)
  }
  const focusing = !!room && room.phase === 'work' && room.state === 'running'
  useEffect(() => {
    if (focusing && !segRef.current) segRef.current = { start: Date.now(), task: meRef.current.task, cap: roomRef.current?.phase_seconds || R.ROOM_DUR.work }
    if (!focusing && segRef.current) flushSeg()
  }, [focusing])
  useEffect(() => {
    const onUnload = () => flushSeg()
    window.addEventListener('beforeunload', onUnload)
    return () => { window.removeEventListener('beforeunload', onUnload); flushSeg() }
  }, [])

  const run = async (fn) => {
    setBusy(true); setError(null)
    try { return await fn() } catch (e) { setError(e.message || String(e)); return null } finally { setBusy(false) }
  }

  return {
    room, clock, people, toast, checkins: checkins.filter(c => c.key === breakKey), error, busy, me, userId,
    isHost: !!room && (isDemo || room.host_id === userId),
    members,
    canControl: !!room && (isDemo || room.host_id === userId || members.some(m => m.user_id === userId && m.can_control)),
    setControl: (memberId, on) => run(async () => { await R.setRoomControl(roomRef.current.id, memberId, on); setMembers(ms => ms.map(m => m.user_id === memberId ? { ...m, can_control: on } : m)); chRef.current?.send('refresh', {}) }),
    clearError: () => setError(null),
    create: (name) => run(async () => { const r = await R.createRoom(name); applyRow(r, true); return r }),
    join: (code) => run(async () => { const r = await R.joinRoom(code); applyRow(r, true); return r }),
    leave: () => run(async () => {
      const r = roomRef.current; if (!r) return
      flushSeg()
      chRef.current?.send('refresh', {}) // the host may change; others re-read the room
      await R.leaveRoom(r.id)
      setRoom(null); setCheckins([])
    }),
    act: (action) => run(async () => {
      const r = await R.roomAction(roomRef.current.id, action)
      applyRow(r, true)
      chRef.current?.send('state', r)
    }),
    react: (emoji) => { chRef.current?.send('react', { from: meRef.current.name, emoji }); showToast(`You sent ${emoji}`) },
    checkin: (text) => {
      const c = { user_id: userId, name: meRef.current.name, text: text.trim().slice(0, 140), key: breakKey }
      if (!c.text) return
      setCheckins(list => [...list.filter(x => x.user_id !== userId), c])
      chRef.current?.send('checkin', c)
    },
    setMe: (patch) => {
      // Switching task mid-focus: log the time so far against the old task
      if (patch.task !== undefined && segRef.current && patch.task?.id !== segRef.current.task?.id) {
        flushSeg()
        segRef.current = { start: Date.now(), task: patch.task, cap: roomRef.current?.phase_seconds || R.ROOM_DUR.work }
      }
      if (patch.name !== undefined) { try { localStorage.setItem(NAME_KEY, patch.name) } catch { /* storage blocked */ } }
      setMeState(m => ({ ...m, ...patch }))
    },
  }
}
