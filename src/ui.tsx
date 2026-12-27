import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, type Kind } from './api'
import { command, openProject, type Command, addAgent, answer, closeAgent, restartAgent, STATUS, undoAgent, useStore, type Agent } from './store'
import { mountTerm } from './terms'

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={wide ? 'sheet wide' : 'sheet'} role="dialog" aria-label={title}>
        <header>
          <b>{title}</b>
          <button className="ic" aria-label="Закрыть" onClick={onClose}>×</button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  )
}

export function TermBox({ id }: { id: number }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => mountTerm(id, box.current!), [id])
  return <div className="term" ref={box} />
}

export const Dot = ({ color }: { color: string }) => <span className="dot" style={{ background: color }} />

export function AskBox({ agent }: { agent: Agent }) {
  if (agent.status !== 'waiting') return null
  return (
    <div className="ask">
      <div className="mono">{agent.ask ? `${agent.ask.tool}: ${agent.ask.detail}` : 'агент ждёт ответа в терминале'}</div>
      {agent.ask && (
        <div className="row">
          <button className="primary" onClick={() => answer(agent.id, true)}>Разрешить</button>
          <button className="b" onClick={() => answer(agent.id, false)}>Отклонить</button>
        </div>
      )}
    </div>
  )
}

export function Pane({ agent, warn, focused }: { agent: Agent; warn?: ReactNode; focused: boolean }) {
  const [label, color] = STATUS[agent.status]
  return (
    <section className="pane" data-waiting={agent.status === 'waiting'}>
      <header onDoubleClick={() => useStore.setState({ focused: focused ? null : agent.id })}>
        <Dot color={color} />
        <span className="mono">{agent.name}</span>
        <span className="status" style={{ color }}>{label}{agent.copy ? ' · в копии' : ''}</span>
        {agent.status === 'exited' && <button className="b" onClick={() => void restartAgent(agent)}>Перезапустить</button>}
        {!!agent.edits.length && !agent.copy && <button className="ic" aria-label="Вернуть как было" title="Вернуть как было" onClick={() => void undoAgent(agent)}>↶</button>}
        <button className="ic" aria-label="Развернуть" title="Развернуть" onClick={() => useStore.setState({ focused: focused ? null : agent.id })}>{focused ? '⤡' : '⤢'}</button>
        <button className="ic" aria-label="Закрыть" title="Закрыть" onClick={() => void closeAgent(agent.id)}>×</button>
      </header>
      <AskBox agent={agent} />
      {warn}
      <TermBox id={agent.id} />
    </section>
  )
}

/** Список агентов, которых можно запустить на этом компьютере. */
export function useKinds() {
  const d = useStore((s) => s.detected)
  const list: { kind: Kind; label: string; model?: string }[] = []
  if (d?.claude) list.push({ kind: 'claude', label: 'Claude Code' })
  if (d?.codex) list.push({ kind: 'codex', label: 'Codex' })
  if (d?.gemini) list.push({ kind: 'gemini', label: 'Gemini CLI' })
  for (const model of d?.ollama_models ?? []) list.push({ kind: 'ollama', label: `Ollama · ${model}`, model })
  list.push({ kind: 'shell', label: 'Терминал' })
  return list
}

export function AddMenu({ onClose }: { onClose: () => void }) {
  const kinds = useKinds()
  const git = useStore((s) => s.git)
  const [copy, setCopy] = useState(false)
  return (
    <>
      <div className="menu-veil" onClick={onClose} />
      <div className="menu">
        {kinds.map((k) => (
          <button key={k.label} onClick={() => { onClose(); useStore.setState({ view: 'terminals' }); void addAgent(k.kind, { model: k.model, copy: copy && k.kind !== 'shell' }) }}>{k.label}</button>
        ))}
        {git && <label><input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> в отдельной копии проекта</label>}
        <hr />
        <button onClick={() => { onClose(); useStore.setState({ view: 'duel' }) }}>Дуэль двух агентов</button>
        <button onClick={() => { onClose(); void api.detect().then((detected) => useStore.setState({ detected })) }}>Найти агентов заново</button>
      </div>
    </>
  )
}

export function FileMenu({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)
  const recent = useStore((s) => s.settings.recent).filter((p) => p !== project?.path)
  const mac = navigator.userAgent.includes('Mac')
  const item = (id: Command, label: string, keys: string) => (
    <button onClick={() => { onClose(); command(id) }}>{label}{mac && <kbd>{keys}</kbd>}</button>
  )
  return (
    <>
      <div className="menu-veil" onClick={onClose} />
      <div className="menu file">
        {item('folder', 'Открыть папку…', '⌘O')}
        {item('file', 'Открыть файл…', '⇧⌘O')}
        {item('window', 'Новое окно', '⇧⌘N')}
        {recent.length > 0 && <><hr /><label>Недавние</label></>}
        {recent.map((p) => <button key={p} className="mono ellipsis" title={p} onClick={() => { onClose(); void openProject(p) }}>{p}</button>)}
        <hr />
        {item('settings', 'Настройки…', '⌘,')}
        {project && item('close', 'Закрыть папку', '⇧⌘W')}
      </div>
    </>
  )
}

export function Diff({ text }: { text: string }) {
  return (
    <pre className="diff">
      {text.split('\n').map((l, i) => (
        <div key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'hunk' : ''}>{l || ' '}</div>
      ))}
    </pre>
  )
}
