// Focus room screen: create or join a room, then one shared timer, who is here, reactions,
// and a one-line check-in at each break.
import { useState, useEffect } from 'react'
import * as db from '../storage'
import { PHASE_LABEL, REACTIONS, inviteUrl } from '../rooms'

const PHASE_COLOR = { work: '#E24B4A', short_break: '#5DCAA5', long_break: '#378ADD' }
const FMT = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`

const card = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12 }
const btn = { padding: '7px 13px', borderRadius: 8, fontSize: 13, fontWeight: 500, background: 'transparent', color: 'var(--soft)', border: '1px solid var(--dim)', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }
const primary = { ...btn, background: 'var(--title)', color: 'var(--surface)', border: '1px solid transparent' }
const field = { width: '100%', boxSizing: 'border-box', padding: '9px 11px', borderRadius: 8, fontSize: 13, background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--line)', outline: 'none', fontFamily: 'inherit' }
const label = { fontSize: 11, color: 'var(--muted)', marginBottom: 5, display: 'block' }

function Ring({ left, total, color, size = 200 }) {
  const r = 45, c = 2 * Math.PI * r, off = c * (1 - (total ? left / total : 0))
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} style={{ transform: 'rotate(-90deg)', maxWidth: '100%' }} aria-hidden="true">
      <circle cx="50" cy="50" r={r} fill="none" stroke="var(--line)" strokeWidth="4" />
      <circle cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={off} style={{ transition: 'stroke-dashoffset 1s linear' }} />
    </svg>
  )
}

function Avatar({ name, color }) {
  return <span style={{ width: 32, height: 32, borderRadius: '50%', flex: 'none', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 600, background: 'var(--bg)', border: `2px solid ${color || 'var(--line)'}`, color: 'var(--text)' }}>{(name || '?').trim().charAt(0).toUpperCase()}</span>
}

// Open tasks from every project, grouped by project (not just the one open in the sidebar)
function TaskPicker({ tasks, projects = [], me, setMe, id }) {
  const name = Object.fromEntries(projects.map(p => [p.id, p.name]))
  const groups = [...new Set(tasks.map(t => t.project_id))].map(pid => ({ pid, items: tasks.filter(t => t.project_id === pid) }))
  return (
    <select id={id} value={me.task?.id || ''} onChange={e => { const t = tasks.find(x => x.id === e.target.value); setMe({ task: t ? { id: t.id, title: t.title, project_id: t.project_id } : null }) }} style={field}>
      <option value="">No task, just focusing</option>
      {groups.map(g => <optgroup key={g.pid} label={name[g.pid] || 'Other'}>{g.items.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</optgroup>)}
    </select>
  )
}

function ShareToggle({ me, setMe }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 12.5, color: 'var(--soft)', cursor: 'pointer' }}>
      Show my task to the room
      <input type="checkbox" checked={me.share} onChange={e => setMe({ share: e.target.checked })} style={{ width: 16, height: 16, accentColor: 'var(--title)' }} />
    </label>
  )
}

// Your task's steps, right in the room (only you see them; the room sees your task name if shared)
const parseList = (v) => { try { const a = Array.isArray(v) ? v : JSON.parse(v || '[]'); return Array.isArray(a) ? a : [] } catch { return [] } }
function TaskSteps({ taskId }) {
  const [list, setList] = useState(null)
  const [text, setText] = useState('')
  useEffect(() => {
    let live = true
    db.getTaskScratch('issue', taskId).then(r => { if (live) setList(parseList(r.scratch_checklist)) }).catch(() => { if (live) setList([]) })
    return () => { live = false }
  }, [taskId])
  if (!list) return null
  const save = async (next) => { const prev = list; setList(next); try { await db.updateIssue(taskId, { scratch_checklist: next }) } catch (e) { setList(prev); alert("Couldn't save the step: " + (e.message || e)) } }
  const add = () => { const t = text.trim(); if (!t) return; setText(''); save([...list, { text: t, done: false }]) }
  const done = list.filter(c => c.done).length
  return (
    <div style={{ width: '100%', maxWidth: 300, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ ...label, marginBottom: 0 }}>Steps{list.length ? ` · ${done} of ${list.length}` : ''}</span>
      {list.map((c, i) => (
        <label key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: c.done ? 'var(--muted)' : 'var(--text)', textDecoration: c.done ? 'line-through' : 'none', cursor: 'pointer' }}>
          <input type="checkbox" checked={!!c.done} onChange={() => save(list.map((x, j) => j === i ? { ...x, done: !x.done } : x))} style={{ accentColor: 'var(--green)' }} />{c.text}
        </label>
      ))}
      <input id="room-step" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add() }} placeholder="Add a step, Enter saves" maxLength={200} style={{ ...field, padding: '6px 9px', fontSize: 12.5 }} />
    </div>
  )
}

// Not in a room yet: create one, or join from an invite
function Lobby({ fr, tasks, projects, pendingCode, onClearPending, onBeforeEnter }) {
  const [name, setName] = useState('')
  const [code, setCode] = useState(pendingCode || '')
  const joining = !!pendingCode
  const enter = async (fn) => { await onBeforeEnter(); const r = await fn(); if (r) onClearPending() }
  const cleanCode = (v) => { const m = v.match(/room\/([a-z0-9]+)/i); return (m ? m[1] : v).trim().toLowerCase() }

  return (
    <div style={{ maxWidth: 420, margin: '24px auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--title)' }}>{joining ? "You're invited to a focus room" : 'Focus with friends'}</div>
        <div style={{ fontSize: 13, color: 'var(--sub)', marginTop: 4 }}>One shared timer. See who is focusing. Talk only at the break.</div>
      </div>
      <div style={{ ...card, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!joining && <div><label style={label} htmlFor="room-name">Room name</label><input id="room-name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Thesis crew" maxLength={60} style={field} /></div>}
        <div><label style={label} htmlFor="room-me">Your name in the room</label><input id="room-me" value={fr.me.name} onChange={e => fr.setMe({ name: e.target.value.slice(0, 40) })} style={field} /></div>
        <div><label style={label} htmlFor="room-task">Working on</label><TaskPicker id="room-task" tasks={tasks} projects={projects} me={fr.me} setMe={fr.setMe} /></div>
        <ShareToggle me={fr.me} setMe={fr.setMe} />
        {joining
          ? <button disabled={fr.busy} onClick={() => enter(() => fr.join(pendingCode))} style={{ ...primary, padding: 11 }}>Join room</button>
          : <button disabled={fr.busy} onClick={() => enter(() => fr.create(name))} style={{ ...primary, padding: 11 }}>Create room</button>}
        {fr.error && <div role="alert" style={{ fontSize: 12.5, color: 'var(--pink)' }}>{fr.error}</div>}
        <div style={{ fontSize: 11.5, color: 'var(--muted)', textAlign: 'center' }}>Your focus time saves to your own tasks. A running personal timer is saved and stopped when you enter.</div>
      </div>
      {!joining && (
        <div style={{ display: 'flex', gap: 8 }}>
          <input aria-label="Invite link or code" value={code} onChange={e => setCode(e.target.value)} placeholder="Have an invite? Paste the link" style={field} />
          <button disabled={fr.busy || !cleanCode(code)} onClick={() => enter(() => fr.join(cleanCode(code)))} style={btn}>Join</button>
        </div>
      )}
      {joining && <button onClick={onClearPending} style={{ ...btn, border: 'none', alignSelf: 'center' }}>Create my own room instead</button>}
    </div>
  )
}

export default function RoomView({ fr, tasks: projectTasks, projects, pendingCode, onClearPending, onBeforeEnter, mobile }) {
  const [allTasks, setAllTasks] = useState(null)
  useEffect(() => { db.getOpenTasks().then(setAllTasks).catch(() => setAllTasks(null)) }, [])
  const tasks = allTasks || projectTasks
  const [doneNote, setDoneNote] = useState(null)
  useEffect(() => { if (!doneNote) return; const id = setTimeout(() => setDoneNote(null), 5000); return () => clearTimeout(id) }, [doneNote])
  const [copied, setCopied] = useState(false)
  const [note, setNote] = useState('')
  const [confirmLeave, setConfirmLeave] = useState(false)
  const { room, clock, people, me } = fr

  if (!room) return <Lobby fr={fr} tasks={tasks} projects={projects} pendingCode={pendingCode} onClearPending={onClearPending} onBeforeEnter={onBeforeEnter} />

  const color = PHASE_COLOR[room.phase]
  const onBreak = room.phase !== 'work'
  const status = room.state === 'running' ? (onBreak ? 'on a break' : 'focusing') : room.state === 'paused' ? 'paused' : 'waiting to start'
  const link = inviteUrl(room.code)
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setCopied(false) } }
  const mine = fr.checkins.find(c => c.user_id === fr.userId)
  const others = people.length - 1

  const timer = (
    <div style={{ padding: mobile ? '24px 16px' : '32px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, borderRight: mobile ? 'none' : '1px solid var(--line)', borderBottom: mobile ? '1px solid var(--line)' : 'none' }}>
      <div style={{ position: 'relative', width: mobile ? 180 : 210, height: mobile ? 180 : 210 }}>
        <Ring left={clock.left} total={clock.total} color={color} size={mobile ? 180 : 210} />
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ fontSize: 40, fontWeight: 500, fontVariantNumeric: 'tabular-nums', color: 'var(--title)' }}>{FMT(clock.left)}</span>
          <span style={{ fontSize: 12, color: onBreak ? color : 'var(--sub)' }}>{PHASE_LABEL[room.phase]}{room.phase === 'work' ? ` ${room.round} of 4` : ''} · together</span>
        </div>
      </div>
      <div style={{ width: '100%', maxWidth: 300, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label style={{ ...label, marginBottom: 0 }} htmlFor="room-task-live">You're working on</label>
        <TaskPicker id="room-task-live" tasks={tasks} projects={projects} me={me} setMe={fr.setMe} />
        <ShareToggle me={me} setMe={fr.setMe} />
      </div>
      {me.task && <TaskSteps key={me.task.id} taskId={me.task.id} />}
      {me.task && <button onClick={async () => {
        const t = me.task
        try { await db.updateIssueStatus(t.id, 'done'); fr.setMe({ task: null }); setAllTasks(list => list ? list.filter(x => x.id !== t.id) : list); setDoneNote(`Done: ${t.title}. Pick your next task.`) }
        catch (e) { alert("Couldn't mark it done: " + (e.message || e)) }
      }} style={{ ...btn, alignSelf: 'center' }}>✓ Mark “{me.task.title.length > 28 ? me.task.title.slice(0, 28) + '…' : me.task.title}” done</button>}
      {doneNote && <div role="status" style={{ fontSize: 12, color: 'var(--green)' }}>{doneNote}</div>}
      {fr.canControl
        ? <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            {room.state === 'running'
              ? <button disabled={fr.busy} onClick={() => fr.act('pause')} style={btn}>Pause for everyone</button>
              : <button disabled={fr.busy} onClick={() => fr.act('start')} style={primary}>{room.state === 'paused' ? 'Resume for everyone' : `Start ${onBreak ? 'break' : 'focus'} for everyone`}</button>}
            <button disabled={fr.busy} onClick={() => fr.act('skip')} style={{ ...btn, border: 'none' }}>Skip to {onBreak ? 'focus' : 'break'}</button>
          </div>
        : <div style={{ fontSize: 12, color: 'var(--muted)' }}>{room.state === 'idle' ? 'Waiting for the host to start' : room.state === 'paused' ? 'The host paused the timer' : 'The host or anyone they allow controls the timer'}</div>}
      {fr.error && <div role="alert" style={{ fontSize: 12.5, color: 'var(--pink)' }}>{fr.error}</div>}
    </div>
  )

  const side = (
    <div style={{ padding: mobile ? 16 : 22, display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--sub)', marginBottom: 4 }}>In this room</div>
      {people.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Connecting…</div>}
      {people.map(p => (
        <div key={p.user_id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 2px', borderBottom: '1px solid var(--line)', minWidth: 0 }}>
          <Avatar name={p.name} color={room.state === 'running' ? color : null} />
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{p.name}{p.user_id === fr.userId ? ' (you)' : ''}
              {p.user_id === room.host_id && <span style={{ fontWeight: 400, color: 'var(--muted)', fontSize: 11.5 }}> · host</span>}</span>
            <span style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.task || 'Task not shared'}</span>
          </div>
          <span style={{ fontSize: 11.5, color: room.state === 'running' ? color : 'var(--muted)', whiteSpace: 'nowrap' }}>{status}</span>
          {fr.isHost && p.user_id !== fr.userId && p.user_id !== room.host_id && (() => {
            const on = fr.members.some(m => m.user_id === p.user_id && m.can_control)
            return <button onClick={() => fr.setControl(p.user_id, !on)} aria-pressed={on} title={on ? 'Can start and pause the timer. Click to remove.' : 'Let them start and pause the timer'}
              style={{ ...btn, padding: '3px 8px', fontSize: 11.5, color: on ? 'var(--text)' : 'var(--muted)', background: on ? 'var(--bg)' : 'transparent' }}>{on ? '⏯ Can control' : '⏯ Allow'}</button>
          })()}
        </div>
      ))}
      {others === 0 && people.length > 0 && <div style={{ fontSize: 12.5, color: 'var(--muted)', padding: '8px 0' }}>Nobody else yet. Send your invite link.</div>}
      <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {REACTIONS.map(e => <button key={e} aria-label={`Send ${e}`} onClick={() => fr.react(e)} style={{ ...btn, padding: '5px 10px', fontSize: 15 }}>{e}</button>)}
        {fr.toast && <span role="status" style={{ fontSize: 12.5, color: 'var(--soft)', background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 999, padding: '4px 12px' }}>{fr.toast}</span>}
      </div>

      {onBreak && (
        <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color }}>Break check-in</div>
          {!mine && (
            <form onSubmit={e => { e.preventDefault(); fr.checkin(note); setNote('') }} style={{ display: 'flex', gap: 8 }}>
              <input id="room-checkin" value={note} onChange={e => setNote(e.target.value)} placeholder="What did you get done?" maxLength={140} style={field} />
              <button type="submit" style={btn}>Share</button>
            </form>
          )}
          {fr.checkins.map(c => (
            <div key={c.user_id} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 }}>
              <Avatar name={c.name} color={color} />
              <span style={{ minWidth: 0 }}><b style={{ fontWeight: 600 }}>{c.name}</b> <span style={{ color: 'var(--sub)' }}>· {c.text}</span></span>
            </div>
          ))}
          {fr.checkins.length === 0 && <div style={{ fontSize: 12, color: 'var(--muted)' }}>One line each. It clears when focus starts.</div>}
        </div>
      )}
    </div>
  )

  return (
    <div style={{ maxWidth: 980, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ ...card, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
          <b style={{ fontSize: 15, color: 'var(--title)' }}>{room.name}</b>
          <span style={{ fontSize: 11.5, color: 'var(--green)', border: '1px solid var(--line)', borderRadius: 999, padding: '2px 9px' }}>● {people.length || 1} here</span>
          <span style={{ flex: 1 }} />
          <button onClick={copy} style={btn}>{copied ? 'Link copied' : 'Copy invite link'}</button>
          {confirmLeave
            ? <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12, color: 'var(--sub)' }}>Leave the room?
                <button onClick={() => { setConfirmLeave(false); fr.leave() }} style={btn}>Leave</button>
                <button onClick={() => setConfirmLeave(false)} style={{ ...btn, border: 'none' }}>Stay</button></span>
            : <button onClick={() => setConfirmLeave(true)} style={{ ...btn, border: 'none' }}>Leave</button>}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: mobile ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))' }}>
          {timer}
          {side}
        </div>
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--muted)', textAlign: 'center', userSelect: 'all', wordBreak: 'break-all' }}>{link}</div>
    </div>
  )
}
