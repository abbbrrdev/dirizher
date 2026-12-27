import { useState } from 'react'
import { api, confirm, type Kind } from '../api'
import { addAgent, closeAgent, refreshGit, toast, useStore, type Agent } from '../store'
import { Diff, Pane, useKinds } from '../ui'

export function Duel() {
  const { agents, git } = useStore()
  const kinds = useKinds().filter((k) => k.kind !== 'shell')
  const [task, setTask] = useState('')
  const [pick, setPick] = useState([0, 1])
  const [diffs, setDiffs] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const duel = agents.filter((a) => a.duel)

  const start = async () => {
    setBusy(true)
    for (const i of pick) {
      const k = kinds[Math.min(i, kinds.length - 1)]
      await addAgent(k.kind as Kind, { model: k.model, prompt: task, copy: true, duel: true })
    }
    setBusy(false)
  }
  const drop = async (a: Agent) => {
    await closeAgent(a.id, false)
    await api.copyRemove(a.copy!.path, a.copy!.name)
  }
  const take = async (winner: Agent) => {
    if (!(await confirm(`Влить работу ${winner.name} в ${git?.branch}? Обе копии после этого удалятся.`))) return
    try {
      await api.copyTake(winner.copy!.path, winner.copy!.name)
      for (const a of duel) await drop(a)
      setDiffs({})
      toast('Работа влита')
    } catch (e) {
      toast(e)
    }
    void refreshGit()
  }
  const cancel = async () => {
    if (!(await confirm('Удалить обе копии вместе с изменениями в них?'))) return
    for (const a of duel) await drop(a).catch(toast)
    setDiffs({})
  }

  if (!git) return <div className="welcome"><p>Дуэли нужен git: каждый агент работает в своей копии проекта.</p></div>
  return (
    <div className="page">
      <div className="bar"><b>Дуэль</b><span className="muted">одна задача двум агентам, вы выбираете</span><span className="grow" />{!!duel.length && <button className="b" onClick={() => void cancel()}>Отменить дуэль</button>}</div>
      {!duel.length ? (
        <div className="form">
          {!kinds.length && <p>Нет ни одного агента.</p>}
          <textarea rows={4} placeholder="Задача для обоих" value={task} onChange={(e) => setTask(e.target.value)} />
          <div className="row">
            {pick.map((v, slot) => (
              <select key={slot} value={Math.min(v, kinds.length - 1)} onChange={(e) => setPick(pick.map((x, j) => (j === slot ? Number(e.target.value) : x)))}>
                {kinds.map((k, i) => <option key={k.label} value={i}>{k.label}</option>)}
              </select>
            ))}
            <button className="primary" disabled={!task.trim() || !kinds.length || busy} onClick={() => void start()}>Запустить</button>
          </div>
        </div>
      ) : (
        <div className="grid two">
          {duel.map((a) => (
            <div key={a.id} className="column">
              <Pane agent={a} focused={false} />
              {diffs[a.id] !== undefined && <Diff text={diffs[a.id] || 'Изменений пока нет'} />}
              <div className="bar">
                <button className="b" onClick={() => void api.copyDiff(a.copy!.path).then((d) => setDiffs((all) => ({ ...all, [a.id]: d }))).catch(toast)}>Показать изменения</button>
                <span className="grow" />
                <button className="primary" onClick={() => void take(a)}>Взять этот</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
