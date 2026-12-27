import { useState } from 'react'
import { api } from './api'
import { saveConfig, STATUS, toast, useStore } from './store'
import { Modal } from './ui'

export const clock = (t: number) => new Date(t).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })

export function Summary({ onClose }: { onClose: () => void }) {
  const { agents, log, git } = useStore()
  const list = agents.filter((a) => !a.server)
  return (
    <Modal title="Сводка" onClose={onClose} wide>
      <p className="muted">{git ? `Незакоммиченных файлов: ${git.changes.length}` : 'Проект без git'}</p>
      {!list.length && <p>Агенты ещё не запускались.</p>}
      {list.map((a) => (
        <div key={a.id} className="box">
          <b>{a.name}</b> <span style={{ color: STATUS[a.status][1] }}>{STATUS[a.status][0]}</span>
          {a.task && <div className="muted">{a.task}</div>}
          {!!a.edits.length && <div className="mono">{a.edits.join(', ')}</div>}
        </div>
      ))}
      <h3>События</h3>
      {log.map((e, i) => <div key={i} className="mono">{clock(e.time)} {e.agent}: {e.text}</div>)}
    </Modal>
  )
}

export function Memory({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState(useStore.getState().config.memory)
  const toFile = async (name: string) => {
    try {
      const old = await api.readFile(name).catch(() => '')
      const block = `<!-- dirizher -->\n${text.trim()}\n<!-- /dirizher -->`
      const next = old.includes('<!-- dirizher -->')
        ? old.replace(/<!-- dirizher -->[\s\S]*<!-- \/dirizher -->/, () => block)
        : `${old.trimEnd()}${old ? '\n\n' : ''}${block}\n`
      await api.writeFile(name, next)
      toast(`Записано в ${name}`)
    } catch (e) {
      toast(e)
    }
  }
  return (
    <Modal title="Память проекта" onClose={onClose}>
      <p className="muted">Общие правила для всех агентов. Новые агенты получают их при запуске.</p>
      <textarea autoFocus rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Пишем на TypeScript\nНе трогать .env'} />
      <div className="row">
        <button className="primary" onClick={() => { void saveConfig({ memory: text }); onClose() }}>Сохранить</button>
        <button className="b" onClick={() => void toFile('AGENTS.md')}>В AGENTS.md (Codex)</button>
        <button className="b" onClick={() => void toFile('GEMINI.md')}>В GEMINI.md</button>
      </div>
    </Modal>
  )
}
