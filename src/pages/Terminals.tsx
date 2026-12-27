import { useEffect, useState } from 'react'
import type { Limit } from '../api'
import { addAgent, closeAgent, conflicts, hold, STATUS, useServerLog, useStore } from '../store'
import { Dot, Pane, useKinds } from '../ui'

export function Terminals({ onMemory }: { onMemory: () => void }) {
  const { agents, focused, limits, detected } = useStore()
  const list = agents.filter((a) => !a.server && !a.duel)
  const clash = conflicts(list)
  const shown = list.filter((a) => focused === null || a.id === focused || !list.some((x) => x.id === focused))
  const cols = shown.length <= 1 ? 1 : shown.length <= 4 ? 2 : shown.length <= 9 ? 3 : Math.ceil(Math.sqrt(shown.length * 1.4))
  const count = (s: string) => list.filter((a) => a.status === s).length
  const low = (limits?.five_hour?.used ?? 0) >= 90

  return (
    <div className="split">
      <div className="column">
        <div className="bar">
          <span>агентов: {list.length} · работают: {count('working')} · ждут вас: {count('waiting')}{clash.length ? ` · конфликтов: ${clash.length}` : ''}</span>
          <span className="grow" />
          {focused !== null && list.map((a) => (
            <button key={a.id} className={a.id === focused ? 'tg on' : 'tg'} onClick={() => useStore.setState({ focused: a.id })}>
              <Dot color={STATUS[a.status][1]} /> {a.name}
            </button>
          ))}
        </div>
        {list.length === 0 ? <Start /> : (
          <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {shown.map((a) => {
              const file = clash.find(([, who]) => who.includes(a))
              return (
                <Pane key={a.id} agent={a} focused={a.id === focused} warn={
                  <>
                    {file && (
                      <div className="warn">
                        <span className="mono">{file[0]}</span> правят: {file[1].map((x) => x.name).join(' и ')}{' '}
                        {a !== file[1][0] && (a.status === 'working' || a.status === 'waiting') && <button className="b" onClick={() => hold(a)}>Пусть {a.name} подождёт</button>}
                      </div>
                    )}
                    {low && a.kind === 'claude' && detected?.codex && a.status !== 'exited' && (
                      <div className="warn">
                        Лимит Claude на исходе.{' '}
                        <button className="b" onClick={() => void addAgent('codex', { prompt: `Продолжи работу другого агента. Задача: ${a.task ?? 'смотри git diff'}. Уже изменены: ${a.edits.join(', ') || 'смотри git status'}.` }).then((id) => { if (id) void closeAgent(a.id) })}>Передать в codex</button>
                      </div>
                    )}
                  </>
                } />
              )
            })}
          </div>
        )}
        <ServerDock />
      </div>
      <Pulse onMemory={onMemory} />
    </div>
  )
}

function Start() {
  const kinds = useKinds()
  const detected = useStore((s) => s.detected)
  return (
    <div className="welcome">
      <p>{detected ? 'Кого запустить?' : 'Ищу агентов на компьютере…'}</p>
      <div className="row center">
        {kinds.map((k) => <button key={k.label} className="b" onClick={() => void addAgent(k.kind, { model: k.model })}>{k.label}</button>)}
      </div>
      {detected && !detected.claude && !detected.codex && !detected.gemini && !detected.ollama && (
        <p className="muted">Агенты не найдены. Проверьте, что команды claude, codex, gemini или ollama работают в обычном терминале.</p>
      )}
    </div>
  )
}

function ServerDock() {
  const servers = useStore((s) => s.agents).filter((a) => a.server)
  const logs = useServerLog()
  if (!servers.length) return null
  return (
    <div className="dock" onClick={() => useStore.setState({ view: 'servers' })}>
      {servers.map((s) => (
        <div key={s.id} className="row">
          <Dot color={s.status === 'exited' ? '#E5736A' : '#73B98A'} />
          <b>{s.name}</b>
          <span className="mono muted ellipsis">{logs[s.id]?.findLast((l) => l.trim()) ?? '…'}</span>
        </div>
      ))}
    </div>
  )
}

function left(at: number | null, now: number) {
  if (!at) return ''
  const m = Math.max(0, Math.round((at * 1000 - now) / 60000))
  return m >= 1440 ? `ещё ${Math.floor(m / 1440)} д ${Math.floor((m % 1440) / 60)} ч` : `ещё ${Math.floor(m / 60)} ч ${m % 60} м`
}

function Meter({ label, limit, now }: { label: string; limit: Limit | null | undefined; now: number }) {
  const v = limit ? Math.round(limit.used) : null
  const color = v === null ? '#62666E' : v >= 85 ? '#E5736A' : v >= 60 ? '#D9A55B' : '#73B98A'
  return (
    <div className="meter">
      <div className="row"><span>{label}</span><span className="grow muted">{limit ? left(limit.resets_at, now) : ''}</span><span className="mono" style={{ color }}>{v === null ? '—' : `${v}%`}</span></div>
      <div className="track"><div style={{ width: `${Math.min(v ?? 0, 100)}%`, background: color }} /></div>
    </div>
  )
}

function Pulse({ onMemory }: { onMemory: () => void }) {
  const { agents, limits, git, config } = useStore()
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])
  const files = new Map<string, string[]>()
  for (const a of agents) for (const f of a.edits) files.set(f, [...(files.get(f) ?? []), a.name])
  const done = config.tasks.filter((t) => t.column === 2).length
  const current = config.tasks.find((t) => t.column === 1)
  return (
    <aside className="pulse">
      {!!config.tasks.length && (
        <div className="box click" onClick={() => useStore.setState({ view: 'office' })}>
          <h3>Этап</h3>
          <div className="steps">{config.tasks.map((t, i) => <i key={t.id} className={i < done ? 'done' : ''} />)}</div>
          <div>{current?.title ?? 'нет задачи в работе'}</div>
          <div className="muted">готово {done} из {config.tasks.length}</div>
        </div>
      )}
      <div className="box">
        <h3>Лимиты · израсходовано</h3>
        <b>Claude</b> <span className="muted">общий на всех</span>
        <Meter label="5 часов" limit={limits?.five_hour} now={now} />
        <Meter label="неделя" limit={limits?.seven_day} now={now} />
        {!limits && <div className="muted">Появится после первого ответа Claude (Pro и Max).</div>}
        <div className="muted gap">Codex и Gemini показывают лимит только у себя: команды /status и /stats.</div>
      </div>
      <div className="box">
        <h3>Кто что меняет</h3>
        {!files.size && !git?.changes.length && <div className="muted">Пока ничего</div>}
        {[...files].slice(-8).map(([f, who]) => (
          <div key={f} className="row click" onClick={() => useStore.setState({ view: 'files', openFile: f })}>
            <Dot color={who.length > 1 ? '#E5736A' : '#6E9BD8'} />
            <span className="mono grow ellipsis">{f.split('/').pop()}</span>
            <span className="muted ellipsis">{who.join(', ')}</span>
          </div>
        ))}
        {!files.size && git?.changes.slice(0, 8).map((c) => (
          <div key={c.path} className="row"><Dot color="#D9A55B" /><span className="mono grow ellipsis">{c.path}</span><span className="muted">{c.code}</span></div>
        ))}
      </div>
      {git && (
        <button className="box click" onClick={() => useStore.setState({ view: 'git' })}>
          <h3>Ветка</h3>
          <div className="mono ellipsis">{git.branch}</div>
          <div className="muted">изменено файлов: {git.changes.length}</div>
        </button>
      )}
      <button className="box click" onClick={onMemory}>
        <h3>Память проекта</h3>
        {config.memory.trim() ? `правил: ${config.memory.trim().split('\n').filter(Boolean).length}, общие для всех` : 'добавить правила'}
      </button>
    </aside>
  )
}
