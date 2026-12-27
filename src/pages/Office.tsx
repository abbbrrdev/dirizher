import { useState } from 'react'
import { clock } from '../Sheets'
import { conflicts, saveConfig, STATUS, useStore, type Agent, type Task } from '../store'
import { NightWindow, PixelConductor, PixelMan, Plant } from '../pixel'
import { AskBox, Modal } from '../ui'

function says(a: Agent, clashes: Set<number>) {
  if (a.status === 'waiting') return a.ask ? `можно? ${a.ask.detail}` : 'нужен ваш ответ'
  if (a.status === 'exited') return 'я закончил смену'
  if (clashes.has(a.id)) return 'мы правим один файл!'
  if (a.status === 'working') return a.edits.length ? `правлю ${a.edits.at(-1)!.split('/').pop()}` : (a.task?.slice(0, 40) ?? 'думаю…')
  if (a.status === 'done') return 'готово ✓'
  if (a.status === 'starting') return 'включаюсь…'
  return 'что дальше?'
}

export function Office({ onConductor }: { onConductor: () => void }) {
  const { agents, log, config, settings, limits } = useStore()
  const [board, setBoard] = useState(false)
  const list = agents.filter((a) => !a.server)
  const clashes = new Set(conflicts(list).flatMap(([, who]) => who.map((a) => a.id)))
  const sofa = list.filter((a) => a.status === 'idle').slice(0, 2)
  const size = list.length <= 6 ? 108 : list.length <= 12 ? 84 : 62
  const waiting = list.filter((a) => a.status === 'waiting')
  const working = list.filter((a) => a.status === 'working').length

  return (
    <div className="split">
      <div className="room">
        <div className="wall">
          <NightWindow /><NightWindow />
          <div className="wallclock">{clock(Date.now())}</div>
          <div className="shelf">{['#C0605A', '#D9A55B', '#6E9BD8', '#73B98A', '#A99BD0', '#E8E2D4', '#6E9BD8'].map((c, i) => <i key={i} style={{ background: c, height: 26 + (i % 3) * 5 }} />)}</div>
          <button className="whiteboard" onClick={() => setBoard(true)} aria-label="Доска задач">
            <b>Доска спринта</b>
            <div>
              {['сделать', 'в работе', 'готово'].map((t, c) => (
                <section key={t}>
                  <em>{t}</em>
                  {config.tasks.filter((x) => x.column === c).slice(0, 3).map((x) => <span key={x.id} className={`sticky s${c}`}>{x.title}</span>)}
                </section>
              ))}
            </div>
          </button>
        </div>
        <div className="floor">
          <div className="desks" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size * 1.45}px, 1fr))` }}>
            {!list.length && <div className="nobody">В офисе пока никого. Запустите агента кнопкой «+ Агент».</div>}
            {list.map((a) => {
              const away = sofa.includes(a) || a.status === 'exited'
              return (
                <button key={a.id} className="desk" onClick={() => useStore.setState({ view: 'terminals', focused: a.id })}>
                  {!sofa.includes(a) && <span className={`bubble ${a.status === 'waiting' ? 'amber' : clashes.has(a.id) || a.status === 'exited' ? 'red' : ''}`}><i>{says(a, clashes)}</i></span>}
                  <div className="seat" style={{ height: size }}>
                    {!away && <PixelMan look={a.sprite} pose={a.status === 'working' ? 'work' : a.status === 'idle' ? 'sit' : 'stand'} size={size} />}
                  </div>
                  <div className="table"><i className={a.status === 'working' ? 'screen on' : 'screen'} /></div>
                  <span className="who">{a.name}</span>
                  <span style={{ color: STATUS[a.status][1] }}>{STATUS[a.status][0]}</span>
                </button>
              )
            })}
          </div>
          <div className="corner">
            {settings.conductor && (
              <button className="podium" onClick={onConductor}>
                <span className="bubble">{waiting.length ? `${waiting[0].name} ждёт вас` : working ? `в работе: ${working}` : 'дайте задачу'}</span>
                <PixelConductor active={working > 0} size={112} />
                <span className="who">дирижёр</span>
              </button>
            )}
            <div className="sofa">
              <div className="sitters">{sofa.map((a) => <div key={a.id} title={a.name}><PixelMan look={a.sprite} pose="sit" size={72} /><span className="who">{a.name}</span></div>)}</div>
            </div>
          </div>
          <Plant className="plant left" /><Plant className="plant right" />
        </div>
      </div>
      <aside className="pulse">
        {waiting.map((a) => <div key={a.id} className="box"><b>{a.name} ждёт</b><AskBox agent={a} /></div>)}
        {limits?.five_hour && <div className="box">Лимит Claude за 5 часов: {Math.round(limits.five_hour.used)}%</div>}
        <h3>События</h3>
        {!log.length && <div className="muted">Пока тихо</div>}
        {log.slice(0, 40).map((e, i) => <div key={i} className="event"><span className="mono muted">{clock(e.time)} {e.agent}</span>{e.text}</div>)}
      </aside>
      {board && <Board onClose={() => setBoard(false)} />}
    </div>
  )
}

function Board({ onClose }: { onClose: () => void }) {
  const tasks = useStore((s) => s.config.tasks)
  const [title, setTitle] = useState('')
  const update = (next: Task[]) => void saveConfig({ tasks: next })
  return (
    <Modal title="Доска спринта" onClose={onClose} wide>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (title.trim()) update([...tasks, { id: Date.now(), title: title.trim(), column: 0 }]); setTitle('') }}>
        <input autoFocus className="grow" value={title} placeholder="Новая задача" onChange={(e) => setTitle(e.target.value)} />
        <button className="primary">Добавить</button>
      </form>
      <div className="columns">
        {['сделать', 'в работе', 'готово'].map((name, c) => (
          <section key={name}>
            <h3>{name}</h3>
            {tasks.filter((t) => t.column === c).map((t) => (
              <div key={t.id} className="box">
                {t.title}
                <div className="row">
                  {c > 0 && <button className="b" aria-label="Назад" onClick={() => update(tasks.map((x) => (x.id === t.id ? { ...x, column: (c - 1) as Task['column'] } : x)))}>←</button>}
                  {c < 2 && <button className="b" aria-label="Дальше" onClick={() => update(tasks.map((x) => (x.id === t.id ? { ...x, column: (c + 1) as Task['column'] } : x)))}>→</button>}
                  <span className="grow" />
                  <button className="ic" aria-label="Удалить" onClick={() => update(tasks.filter((x) => x.id !== t.id))}>×</button>
                </div>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  )
}
