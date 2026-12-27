import { useEffect, useState } from 'react'
import { Memory, Summary } from './Sheets'
import { Conductor } from './pages/Conductor'
import { Data } from './pages/Data'
import { Duel } from './pages/Duel'
import { Files } from './pages/Files'
import { Git } from './pages/Git'
import { Graph } from './pages/Graph'
import { Office } from './pages/Office'
import { Servers } from './pages/Servers'
import { SettingsPage } from './pages/Settings'
import { Terminals } from './pages/Terminals'
import { openProject, start, useStore, type View } from './store'
import { AddMenu, FileMenu } from './ui'

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6"><path d={d} /></svg>
)
const RAIL: [View, string, string][] = [
  ['terminals', 'Терминалы', 'M3 4h18v16H3zM7 9l3 3-3 3M13 15h4'],
  ['office', 'Офис', 'M5 21V4h14v17M3 21h18M9 8h2M13 8h2M9 12h2M13 12h2M10 21v-4h4v4'],
  ['git', 'Git', 'M6 6v12M6 6a2 2 0 100-.1M6 20a2 2 0 100-.1M18 8a2 2 0 100-.1M18 9c0 5-12 3-12 8'],
  ['graph', 'Граф', 'M7.5 7.5l3 3M13.5 11l3.5-3.5M11.5 13.5l-1.5 4M14 13l3 3M6 8a2 2 0 100-4 2 2 0 000 4zM18 8a2 2 0 100-4 2 2 0 000 4zM12 14a2 2 0 100-4 2 2 0 000 4zM9 21a2 2 0 100-4 2 2 0 000 4zM19 19a2 2 0 100-4 2 2 0 000 4z'],
  ['files', 'Файлы', 'M6 3h9l4 4v14H6zM14 3v5h5'],
  ['data', 'Данные', 'M4 6c0-4 16-4 16 0s-16 4-16 0zM4 6v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0'],
  ['servers', 'Серверы', 'M4 4h16v7H4zM4 13h16v7H4zM8 7.5h.1M8 16.5h.1'],
]

export function App() {
  const { view, project, git, agents, limits, toast, settings } = useStore()
  const [menu, setMenu] = useState(false)
  const [fileMenu, setFileMenu] = useState(false)
  const [sheet, setSheet] = useState<'summary' | 'memory' | null>(null)
  useEffect(() => void start(), [])
  const live = agents.filter((a) => !a.server)
  const open = (v: View) => useStore.setState({ view: v })
  const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v)}%`)

  return (
    <div className="app">
      <header className="top">
        <button className={fileMenu ? 'tg on' : 'tg'} onClick={() => setFileMenu(!fileMenu)}>Файл</button>
        {fileMenu && <FileMenu onClose={() => setFileMenu(false)} />}
        <div className="project" title={project?.path}>
          <b>{project?.name ?? 'Папка не открыта'}</b>
          <span>{!project ? '' : view === 'conductor' ? project?.path : `— ${RAIL.find((r) => r[0] === view)?.[1].toLowerCase() ?? (view === 'duel' ? 'дуэль' : 'настройки')}`}</span>
        </div>
        <span className="grow" />
        <button className="tg" onClick={() => setSheet('summary')}>Сводка</button>
        <button className="tg" onClick={() => setMenu(true)} disabled={!project}>+ Агент</button>
        {settings.conductor && <button className={view === 'conductor' ? 'tg on' : 'tg'} onClick={() => open(view === 'conductor' ? 'terminals' : 'conductor')} disabled={!project}>Дирижёр</button>}
        <button className={view === 'office' ? 'tg on' : 'tg'} onClick={() => open(view === 'office' ? 'terminals' : 'office')}>Офис</button>
        {menu && <AddMenu onClose={() => setMenu(false)} />}
      </header>
      <div className="middle">
        <nav>
          {RAIL.map(([v, label, d]) => (
            <button key={v} className={view === v ? 'rail on' : 'rail'} title={label} aria-label={label} onClick={() => open(v)}>{icon(d)}</button>
          ))}
          <span className="grow" />
          <button className={view === 'settings' ? 'rail on' : 'rail'} title="Настройки" aria-label="Настройки" onClick={() => open('settings')}>
            {icon('M4 7h10M18 7h2M4 17h4M12 17h8M16 7a2 2 0 100-.1M10 17a2 2 0 100-.1')}
          </button>
        </nav>
        <main>
          {view === 'settings' ? <SettingsPage /> : !project ? <Welcome /> : (
            <>
              {view === 'terminals' && <Terminals onMemory={() => setSheet('memory')} />}
              {view === 'office' && <Office onConductor={() => open('conductor')} />}
              {view === 'conductor' && <Conductor />}
              {view === 'git' && <Git />}
              {view === 'graph' && <Graph />}
              {view === 'files' && <Files />}
              {view === 'data' && <Data />}
              {view === 'servers' && <Servers />}
              {view === 'duel' && <Duel />}
            </>
          )}
        </main>
      </div>
      <footer>
        <span>{git ? git.branch : project ? 'без git' : ''}</span>
        {git && <span>↑{git.ahead} ↓{git.behind}</span>}
        <span>агентов: {live.length}</span>
        <span className="grow" />
        <span>Ctx {pct(limits?.context)}</span>
        <span>5h {pct(limits?.five_hour?.used)}</span>
        <span>7d {pct(limits?.seven_day?.used)}</span>
      </footer>
      {sheet === 'summary' && <Summary onClose={() => setSheet(null)} />}
      {sheet === 'memory' && <Memory onClose={() => setSheet(null)} />}
      {toast && <div className="toast" onClick={() => useStore.setState({ toast: '' })}>{toast}</div>}
    </div>
  )
}

function Welcome() {
  const recent = useStore((s) => s.settings.recent)
  return (
    <div className="welcome">
      <img className="logo" src="/logo.png" alt="" />
      <h1>Дирижёр</h1>
      <p>Откройте папку проекта, и агенты начнут работать в ней.</p>
      <button className="primary" onClick={() => void openProject()}>Открыть папку</button>
      {recent.map((p) => <button key={p} className="link mono" onClick={() => void openProject(p)}>{p}</button>)}
    </div>
  )
}

