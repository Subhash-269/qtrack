// Settings: one page for appearance, planning, journal, the sidebar (for every project, plus
// per-project overrides), the assistant and the account. Everything saves to the account, except
// the focus chart's style, which is kept on this device like the chart's range.
import { useState } from "react";
import { ThemePicker } from "../components/Sidebar";
import NavIcon from "../components/NavIcon";
import { QUOTE_SOURCES } from "../quotes";
import { VIEWS, VIEW_LABEL, chartSettings, saveChartPrefs } from "../components/focusDialData";
import { NAV_CHOICES, ALWAYS_SHOWN, isShown, normalizePrefs, setGlobal, setForProject } from "../navPrefs";

const SECTIONS = [["appearance", "Appearance"], ["planning", "Planning"], ["journal", "Journal"], ["sidebar", "Sidebar"], ["assistant", "Assistant (Claude)"], ["account", "Account"]];
const card = { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "4px 16px", minWidth: 0 };
const row = { display: "flex", alignItems: "center", gap: 12, padding: "11px 0", borderBottom: "1px solid var(--line2, var(--line))", fontSize: 13, minWidth: 0 };
const hint = { display: "block", color: "var(--muted)", fontSize: 11.5 };
const btn = { padding: "5px 12px", borderRadius: 7, fontSize: 12, background: "transparent", color: "var(--soft)", border: "1px solid var(--dim)", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" };
const h2 = { fontSize: 13, fontWeight: 600, color: "var(--title)", margin: "0 0 8px" };

function Switch({ on, onChange, label }) {
  return <button role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} style={{ width: 34, height: 20, borderRadius: 999, border: "none", background: on ? "var(--green)" : "var(--line)", position: "relative", cursor: "pointer", flexShrink: 0, padding: 0 }}>
    <span style={{ position: "absolute", top: 3, left: on ? 17 : 3, width: 14, height: 14, borderRadius: "50%", background: "var(--surface)", transition: "left 0.15s" }} />
  </button>;
}

function Seg({ value, options, onChange, label }) {
  return <div role="radiogroup" aria-label={label} style={{ display: "inline-flex", border: "1px solid var(--line)", borderRadius: 7, overflow: "hidden", flexShrink: 0 }}>
    {options.map(o => <button key={String(o.value)} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
      style={{ padding: "4px 10px", fontSize: 12, border: "none", background: value === o.value ? "var(--surface)" : "transparent", color: value === o.value ? "var(--text)" : "var(--muted)", fontWeight: value === o.value ? 600 : 400, cursor: "pointer", fontFamily: "inherit", boxShadow: value === o.value ? "inset 0 0 0 1px var(--dim)" : "none" }}>{o.label}</button>)}
  </div>;
}

export default function SettingsView({ mobile, theme, onTheme, weekStart, onWeekStart, dailyGoal, onDailyGoal, urgentDays = 2, onUrgentDays, quoteSource, onQuoteSource, navPrefs, onNavPrefs, projects, onAssistant, onTutorial, onSignOut, email, isDemo }) {
  const [editing, setEditing] = useState(null); // project id whose overrides are open
  const [chart, setChart] = useState(() => chartSettings());
  const setChartPref = (patch) => setChart(chartSettings(saveChartPrefs(patch)));
  const hourName = (h) => (h % 24 === 0 ? "12 am" : h < 12 ? `${h} am` : h === 12 ? "12 pm" : `${h - 12} pm`);
  const hourSel = { background: "var(--raise2)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 6, padding: "4px 6px", fontSize: 12, fontFamily: "inherit" };
  const prefs = normalizePrefs(navPrefs);
  const live = projects.filter(p => !p.archived_at);
  const projectChoices = NAV_CHOICES.filter(c => c.scope !== "global");

  const section = (id, title, children) => (
    <section id={`settings-${id}`} style={{ display: "flex", flexDirection: "column", scrollMarginTop: 16 }}>
      <h2 style={h2}>{title}</h2>
      <div style={card}>{children}</div>
    </section>
  );
  const last = { borderBottom: "none" };

  return (
    <div style={{ display: "grid", gridTemplateColumns: mobile ? "minmax(0,1fr)" : "170px minmax(0,1fr)", gap: 24, maxWidth: 900, alignItems: "start" }}>
      {!mobile && <nav aria-label="Settings sections" style={{ position: "sticky", top: 0, alignSelf: "start", display: "flex", flexDirection: "column", gap: 2 }}>
        {SECTIONS.map(([id, label]) => <a key={id} href={`#settings-${id}`} onClick={e => { e.preventDefault(); document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: "smooth" }); }}
          style={{ padding: "6px 10px", borderRadius: 7, fontSize: 13, color: "var(--soft)", textDecoration: "none" }}>{label}</a>)}
      </nav>}

      <div style={{ display: "flex", flexDirection: "column", gap: 22, minWidth: 0 }}>
        {section("appearance", "Appearance", <div style={{ ...row, ...last, flexDirection: "column", alignItems: "stretch" }}>
          <span>Theme</span>
          <ThemePicker value={theme} onChange={onTheme} />
        </div>)}

        {section("planning", "Planning", <>
          <div style={row}><span style={{ flex: 1 }}>Week starts on</span>
            <Seg label="Week starts on" value={weekStart} onChange={onWeekStart} options={[{ value: 1, label: "Monday" }, { value: 0, label: "Sunday" }]} /></div>
          {onUrgentDays && <div style={row}><span style={{ flex: 1 }}>Urgent means due within<span style={hint}>Used by the matrix (Tasks → Matrix) and Claude</span></span>
            <Seg label="Urgent means due within" value={urgentDays} onChange={onUrgentDays} options={[{ value: 1, label: "1 day" }, { value: 2, label: "2 days" }, { value: 3, label: "3 days" }, { value: 7, label: "a week" }]} /></div>}
          <div style={row}><span style={{ flex: 1 }}>Focus chart<span style={hint}>How the chart on the Focus page opens. Bars, a 24-hour day dial, a clock face, or a week of rings.</span></span>
            <Seg label="Focus chart" value={chart.view} onChange={v => setChartPref({ view: v })} options={VIEWS.map(v => ({ value: v, label: VIEW_LABEL[v] }))} /></div>
          <div style={row}><span style={{ flex: 1 }}>Waking hours<span style={hint}>Shaded outside these on the day dial, and the span of "Waking hours only"</span></span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <select aria-label="Day starts at" value={chart.wake.from} onChange={e => setChartPref({ wakeFrom: +e.target.value, wakeTo: chart.wake.to })} style={hourSel}>
                {Array.from({ length: 13 }, (_, h) => h).filter(h => h < chart.wake.to).map(h => <option key={h} value={h}>{hourName(h)}</option>)}</select>
              <span style={{ color: "var(--muted)", fontSize: 12 }}>to</span>
              <select aria-label="Day ends at" value={chart.wake.to} onChange={e => setChartPref({ wakeFrom: chart.wake.from, wakeTo: +e.target.value })} style={hourSel}>
                {Array.from({ length: 13 }, (_, i) => i + 12).filter(h => h > chart.wake.from).map(h => <option key={h} value={h}>{hourName(h)}</option>)}</select>
            </span></div>
          <div style={row}><span style={{ flex: 1 }}>Small focus dial on Today<span style={hint}>Off shows the plain progress bar</span></span>
            <Switch label="Small focus dial on Today" on={chart.todayDial} onChange={v => setChartPref({ todayDial: v })} /></div>
          <div style={{ ...row, ...last }}><span style={{ flex: 1 }}>Daily goal<span style={hint}>Pomodoros of focus a day. Meetings take their share in Week and Today.</span></span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <button aria-label="Lower daily goal" onClick={() => onDailyGoal(Math.max(1, dailyGoal - 1))} style={{ ...btn, padding: "3px 9px" }}>−</button>
              <b style={{ fontWeight: 500, fontVariantNumeric: "tabular-nums", minWidth: 22, textAlign: "center" }}>{dailyGoal}</b>
              <button aria-label="Raise daily goal" onClick={() => onDailyGoal(Math.min(40, dailyGoal + 1))} style={{ ...btn, padding: "3px 9px" }}>+</button>
            </span></div>
        </>)}

        {section("journal", "Journal", <>
          <div style={row}><span style={{ flex: 1 }}>Show the journal<span style={hint}>Plan your day in the morning, a short review in the evening</span></span>
            <Switch label="Show the journal" on={isShown(prefs, "journal")} onChange={v => onNavPrefs(setGlobal(prefs, "journal", v))} /></div>
          <div style={{ ...row, ...last }}><span style={{ flex: 1 }}>Quotes from</span>
            <Seg label="Quotes from" value={quoteSource} onChange={onQuoteSource} options={QUOTE_SOURCES.map(q => ({ value: q.value, label: q.label }))} /></div>
        </>)}

        {section("sidebar", "Sidebar", <>
          <div style={{ ...row, color: "var(--muted)", fontSize: 12 }}>Today, Week, Focus and Tasks are always shown. These apply to every project unless a project says otherwise below.</div>
          {NAV_CHOICES.filter(c => c.id !== "journal").map(c => (
            <div key={c.id} style={row}>
              <span style={{ width: 18, display: "grid", placeItems: "center", color: "var(--muted)" }}><NavIcon id={c.id === "rooms" ? "room" : c.id} size={15} /></span>
              <span style={{ flex: 1, minWidth: 0 }}>{c.label}{c.hint && <span style={hint}>{c.hint}</span>}</span>
              <Switch label={`Show ${c.label}`} on={!prefs.hidden.includes(c.id)} onChange={v => onNavPrefs(setGlobal(prefs, c.id, v))} />
            </div>
          ))}
          <div style={{ ...row, ...last, flexDirection: "column", alignItems: "stretch", gap: 4 }}>
            <span style={{ fontWeight: 600, fontSize: 12.5 }}>Per project</span>
            {live.map(p => {
              const o = prefs.projects[p.id] || {};
              const n = Object.keys(o).length;
              return (
                <div key={p.id} style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}<span style={hint}>{n ? `${n} change${n === 1 ? "" : "s"} from the default` : "Uses the default"}</span></span>
                    <button onClick={() => setEditing(editing === p.id ? null : p.id)} aria-expanded={editing === p.id} style={btn}>{editing === p.id ? "Done" : "Edit"}</button>
                  </div>
                  {editing === p.id && <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 0 2px 4px" }}>
                    {projectChoices.map(c => (
                      <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5 }}>
                        <span style={{ flex: 1 }}>{c.label}</span>
                        <Seg label={`${c.label} in ${p.name}`} value={o[c.id] === undefined ? null : o[c.id]} onChange={v => onNavPrefs(setForProject(prefs, p.id, c.id, v))}
                          options={[{ value: null, label: `Default (${prefs.hidden.includes(c.id) ? "hidden" : "shown"})` }, { value: true, label: "Show" }, { value: false, label: "Hide" }]} />
                      </div>
                    ))}
                  </div>}
                </div>
              );
            })}
          </div>
        </>)}

        {section("assistant", "Assistant (Claude)", <div style={{ ...row, ...last }}>
          <span style={{ flex: 1 }}>Connect Claude, allow changes, and see or undo what it changed</span>
          <button onClick={onAssistant} style={btn}>Open</button>
        </div>)}

        {section("account", "Account", <>
          <div style={row}><span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{isDemo ? "Demo mode · sample data in this browser" : email}</span></div>
          <div style={row}><span style={{ flex: 1 }}>Tutorial</span><button onClick={onTutorial} style={btn}>Replay</button></div>
          <div style={{ ...row, ...last }}><span style={{ flex: 1 }} /><button onClick={onSignOut} style={btn}>{isDemo ? "Exit demo · sign up" : "Sign out"}</button></div>
        </>)}
        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{ALWAYS_SHOWN.length ? "Changes save to your account and follow you to every device." : ""}</span>
      </div>
    </div>
  );
}
