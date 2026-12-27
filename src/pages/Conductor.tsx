import { useEffect, useRef, useState } from 'react'
import { addRule, finish, handOver, limitOut, report, patchTask, rework, review, send, sendAll, setMode, STATE, talk, useConductor, type Mode, type Task } from '../conductor'
import { PixelMan } from '../pixel'
import { answer, refreshGit, STATUS, toast, useStore } from '../store'
import { api, confirm, type Kind } from '../api'

const LOOKS: Record<Kind, number> = { claude: 0, codex: 1, gemini: 2, ollama: 3, shell: 4 }
const MODES: [Mode, string, string][] = [
  ['auto', 'Сам раздаёт', 'отправляет сразу, об опасном спросит'],
  ['ask', 'Спрашивает меня', 'ждёт вашего «да»'],
  ['prompts', 'Только промпты', 'вы вставляете сами'],
]
const clock = (t: number) => new Date(t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
const copy = (s: string) => void navigator.clipboard.writeText(s).then(() => toast('Промпт скопирован'), toast)
const lookOf = (t: Task) => useStore.getState().agents.find((a) => a.name === t.target)?.sprite ?? LOOKS[t.kind]

export function Conductor() {
  const data = useConductor()
  const { agents, config, limits, log, detected, git } = useStore()
  const [input, setInput] = useState('')
  const [rule, setRule] = useState('')
  const feed = useRef<HTMLDivElement>(null)
  useEffect(() => void feed.current?.scrollTo(0, feed.current.scrollHeight), [data.messages.length, data.busy])
  const commits = useRecentCommits(log.length)

  const submit = () => {
    if (!input.trim() || data.busy) return
    void talk(input)
    setInput('')
  }
  const team = agents.filter((a) => !a.server && a.kind !== 'shell' && a.status !== 'exited')
  const done = data.tasks.filter((t) => t.state === 'done').slice(-5).reverse()
  const waiting = team.filter((a) => a.status === 'waiting')
  const unchecked = data.tasks.filter((t) => t.state === 'done' && !t.review)
  const risky = data.mode === 'auto' ? data.tasks.filter((t) => t.state === 'planned' && t.danger) : []
  const plan = [
    ...data.tasks.filter((t) => t.state !== 'done').map((t) => t.title),
    ...data.next,
    ...config.tasks.filter((t) => t.column === 0).map((t) => t.title),
  ].slice(0, 7)
  const rules = config.memory.split('\n').map((l) => l.trim()).filter(Boolean)
  const used = limits?.five_hour?.used
  const reset = limits?.five_hour?.resets_at
  const changed = (git?.changes ?? []).filter((c) => !c.path.startsWith('.dirizher'))
  // коммит предлагается, когда все задачи последнего плана проверены и приняты (или доработаны)
  const stamp = data.tasks.at(-1)?.id.split('-')[0]
  const batch = data.tasks.filter((t) => t.id.split('-')[0] === stamp)
  const accepted = (t: Task) => t.state === 'done' && (!!t.review?.ok || batch.some((f) => f.id === `${t.id}-r` && f.review?.ok))
  const last = batch[0]
  const ready = changed.length > 0 && batch.length > 0 && batch.every(accepted)
  const commit = async () => {
    const files = changed.map((c) => c.path).join('\n')
    if (!(await confirm(`Закоммитить все изменения (${changed.length})?\n\n${files.slice(0, 1200)}`))) return
    await api.git('commit', last!.title).then(() => toast('Закоммитил'), toast)
    void refreshGit()
  }

  return (
    <div className="cond">
      <aside>
        <section>
          <h3>Сделано</h3>
          {done.map((t) => <p key={t.id}><span className={t.review && !t.review.ok ? 'amber' : 'green'}>✓</span><span>{t.title}<small>{t.target}{t.review ? ` · ${t.review.ok ? 'проверено' : 'есть замечания'}` : ''}</small></span></p>)}
          {commits.map((c) => <p key={c.hash}><span className="green">✓</span><span>{c.subject}<small>коммит · {c.hash}</small></span></p>)}
          {!done.length && !commits.length && <p className="muted">За последние два дня пока ничего.</p>}
        </section>
        <section className={waiting.length || risky.length || ready ? 'need' : ''}>
          <h3>Ждёт вас</h3>
          {waiting.map((a) => (
            <div key={a.id} className="wait">
              <b>{a.name}</b>
              <small className="mono">{a.ask ? `${a.ask.tool}: ${a.ask.detail}` : 'ждёт ответа в терминале'}</small>
              {a.ask
                ? <div className="row"><button className="primary" onClick={() => answer(a.id, true)}>Разрешить</button><button className="b" onClick={() => answer(a.id, false)}>Нет</button></div>
                : <button className="b" onClick={() => useStore.setState({ view: 'terminals', focused: a.id })}>Открыть терминал</button>}
            </div>
          ))}
          {risky.map((t) => <p key={t.id}><span className="amber">!</span><span>{t.title}<small>опасное: отправлю только после вашего «да»</small></span></p>)}
          {unchecked.slice(-3).map((t) => (
            <div key={t.id} className="wait">
              <b>Проверить: {t.title}</b>
              <button className="b" disabled={!!data.busy} onClick={() => void review(t.id)}>Пусть проверит дирижёр</button>
            </div>
          ))}
          {ready && (
            <div className="wait">
              <b>Закоммитить «{last!.title}»?</b>
              <small>изменено файлов: {changed.length}</small>
              <div className="row"><button className="primary" onClick={() => void commit()}>Коммит</button><button className="b" onClick={() => useStore.setState({ view: 'git' })}>Посмотреть</button></div>
            </div>
          )}
          {!waiting.length && !risky.length && !unchecked.length && !ready && <p className="muted">Ничего.</p>}
        </section>
        <section>
          <h3>Дальше по плану</h3>
          {plan.map((title, i) => <p key={i}><span className="muted">{i + 1}</span><span>{title}</span></p>)}
          {!plan.length && <p className="muted">План пуст. Напишите дирижёру цель.</p>}
        </section>
      </aside>

      <div className="talk">
        <div className="feed" ref={feed}>
          {!data.messages.length && (
            <div className="hello">
              <img src="/logo.png" alt="" />
              <p>Напишите, чего хотите добиться. Я разделю это на задачи, предложу, кому их отдать, и проверю результат.</p>
              <button className="b" disabled={!!data.busy} onClick={() => void talk('Что уже сделано и что делать дальше?')}>Что сделано и что дальше?</button>
              {detected && !detected.claude && <p className="amber">Claude Code не найден, а дирижёр думает через него.</p>}
            </div>
          )}
          {data.messages.map((m, i) => m.from === 'me' ? <div key={i} className="mine">{m.text}</div> : (
            <div key={i} className="boss">
              <img src="/logo.png" alt="" />
              <div>
                <small>Дирижёр · {clock(m.time)}</small>
                <div className="said">{m.text}</div>
                {m.tasks?.map((id, n) => {
                  const task = data.tasks.find((t) => t.id === id)
                  return task && <Card key={id} task={task} n={n + 1} />
                })}
                {data.mode !== 'prompts' && (m.tasks?.filter((id) => data.tasks.find((t) => t.id === id)?.state === 'planned').length ?? 0) > 1 && (
                  <button className="primary all" onClick={() => void sendAll(m.tasks!)}>Отправить всё агентам</button>
                )}
              </div>
            </div>
          ))}
          {data.busy && <div className="thinking">{data.busy}</div>}
        </div>
        <div className="composer">
          <div className="row">
            <span className="muted">Режим:</span>
            <div className="seg">
              {MODES.map(([mode, label]) => <button key={mode} className={data.mode === mode ? 'on' : ''} onClick={() => setMode(mode)}>{label}</button>)}
            </div>
            <span className="muted ellipsis">{MODES.find((m) => m[0] === data.mode)![2]}</span>
          </div>
          <div className="say">
            <textarea
              rows={2} value={input} autoFocus aria-label="Сообщение дирижёру"
              placeholder="Напишите цель или спросите: что сделано за неделю?"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return
                e.preventDefault()
                submit()
              }}
            />
            <button className="primary" disabled={!input.trim() || !!data.busy} onClick={submit}>Отправить</button>
          </div>
        </div>
      </div>

      <aside className="right">
        <section>
          <h3>Команда</h3>
          {team.map((a) => (
            <button key={a.id} className="mate" onClick={() => useStore.setState({ view: 'terminals', focused: a.id })}>
              <PixelMan look={a.sprite} pose="stand" size={32} />
              <span><b>{a.name}</b><small>{data.tasks.find((t) => t.state === 'sent' && t.agentId === a.id)?.title ?? a.task?.slice(0, 60) ?? ''}</small></span>
              <em style={{ color: STATUS[a.status][1] }}>{STATUS[a.status][0]}</em>
            </button>
          ))}
          {!team.length && <p className="muted">Никто не запущен. Дирижёр запустит нужных сам, когда отправите задачу.</p>}
        </section>
        {used !== undefined && (
          <section className={used >= 80 ? 'need' : ''}>
            <h3>Лимит Claude · 5 часов</h3>
            <div className="track"><div style={{ width: `${Math.min(used, 100)}%`, background: used >= 80 ? 'var(--amber)' : 'var(--green)' }} /></div>
            <small>израсходовано {Math.round(used)}%{reset ? ` · обновится в ${clock(reset * 1000)}` : ''}</small>
            {used >= 80 && <small>{detected?.codex ? 'Если кончится, задачи можно передать Codex.' : 'Дирижёр тоже его тратит.'}</small>}
          </section>
        )}
        <section>
          <h3>Отчёт за день</h3>
          <p className="muted">После 19:00 соберу сам, если приложение открыто.</p>
          <button className="b" disabled={!!data.busy} onClick={() => void report()}>Показать сейчас</button>
        </section>
        <section>
          <h3>Что он помнит</h3>
          <ul>{rules.map((r, i) => <li key={i}>{r}</li>)}</ul>
          <form className="row" onSubmit={(e) => { e.preventDefault(); addRule(rule); setRule('') }}>
            <input className="grow" value={rule} onChange={(e) => setRule(e.target.value)} placeholder="Новое правило" />
            <button className="b" disabled={!rule.trim()}>Добавить</button>
          </form>
        </section>
        <section>
          <h3>Откуда он знает</h3>
          <p className="muted">Открытые агенты · Git и коммиты · доска задач · ошибки серверов · правила · ваши сообщения. Думает через ваш Claude Code.</p>
        </section>
      </aside>
    </div>
  )
}

function Card({ task, n }: { task: Task; n: number }) {
  const { mode, busy, tasks } = useConductor()
  const after = tasks.find((t) => t.id === task.after)
  const r = task.review
  const fix = tasks.find((t) => t.id === `${task.id}-r`)
  return (
    <div className="card">
      <header>
        <b className="num">{n}</b>
        <PixelMan look={lookOf(task)} pose={task.state === 'sent' ? 'work' : 'stand'} size={32} />
        <span><b>{task.title}</b><small>{task.target}{task.why ? ` · ${task.why}` : ''}</small></span>
        {task.state !== 'planned' && <span className={`tag ${task.state}`}>{STATE[task.state]}</span>}
        {task.state === 'planned' && task.danger && <span className="tag queued">опасное</span>}
        {after && after.state !== 'done' && <span className="tag queued">после «{after.title.slice(0, 24)}»</span>}
      </header>
      <details>
        <summary>Промпт для агента</summary>
        {task.state === 'planned'
          ? <textarea className="mono" rows={5} value={task.prompt} onChange={(e) => patchTask(task.id, { prompt: e.target.value })} />
          : <pre className="mono">{task.prompt}</pre>}
      </details>
      <div className="row">
        <span className="mono muted grow ellipsis">{task.files.join(' · ')}</span>
        <button className="b" onClick={() => copy(task.prompt)}>Копировать</button>
        {task.state === 'planned' && task.kind === 'claude' && limitOut() && useStore.getState().detected?.codex && <button className="b" onClick={() => handOver(task.id)}>Отдать Codex</button>}
        {task.state === 'planned' && mode !== 'prompts' && <button className="primary" onClick={() => void send(task.id)}>Отправить</button>}
        {task.state === 'queued' && <button className="b" onClick={() => patchTask(task.id, { state: 'planned' })}>Снять с очереди</button>}
        {(task.state === 'sent' || (task.state === 'planned' && mode === 'prompts')) && <button className="b" onClick={() => finish(task.id)}>Отметить готовой</button>}
        {task.state === 'done' && <button className="b" disabled={!!busy} onClick={() => void review(task.id)}>{r ? 'Проверить ещё раз' : 'Проверить'}</button>}
      </div>
      {r && (
        <div className={r.ok ? 'verdict' : 'verdict bad'}>
          <b>{r.summary || (r.ok ? 'Принято' : 'Есть замечания')}</b>
          {r.checks.map((c, i) => <p key={i}><span className={c.ok ? 'green' : 'amber'}>{c.ok ? '✓' : '!'}</span>{c.text}</p>)}
          {r.rework && !fix && (
            <div className="row">
              <button className="b" onClick={() => copy(r.rework)}>Копировать доработку</button>
              <button className="primary" onClick={() => rework(task, mode !== 'prompts')}>{mode === 'prompts' ? 'Сделать задачей' : 'Отправить на доработку'}</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Коммиты за двое суток. Перечитываются, когда в проекте что-то происходит. */
function useRecentCommits(beat: number) {
  const git = useStore((s) => s.git)
  const [commits, setCommits] = useState<{ hash: string; subject: string }[]>([])
  useEffect(() => {
    void api.gitLog().then(
      (all) => setCommits(all.filter((c) => Date.now() / 1000 - c.time < 2 * 86400).slice(0, 5)),
      () => setCommits([]),
    )
  }, [git, beat])
  return commits
}
