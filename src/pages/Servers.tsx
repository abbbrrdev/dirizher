import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { addAgent, closeAgent, saveConfig, toast, useServerLog, useStore, type Server } from '../store'
import { Dot, Modal, TermBox } from '../ui'

export function parseRequest(line: string) {
  const m = line.match(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b\s+"?(\/[^\s"]*)/)
  if (!m) return null
  const rest = line.slice(line.indexOf(m[2]) + m[2].length)
  const status = Number(rest.match(/(?:^|[^\d.])([1-5]\d\d)(?![\d.]|\s?m?s)/)?.[1] ?? 0)
  const time = rest.match(/([\d.]+)\s?(ms|µs|s)\b/)
  return { method: m[1], path: m[2], status, time: time ? time[1] + ' ' + time[2] : '' }
}

export const isError = (line: string) =>
  /\b(error|panic|exception|traceback|fatal)\b/i.test(line) || (parseRequest(line)?.status ?? 0) >= 500

/** Подсказывает команды по файлам проекта. */
async function suggest(): Promise<Server[]> {
  const read = (p: string) => api.readFile(p).catch(() => null)
  const found: Server[] = []
  const pkg = await read('package.json')
  if (pkg) {
    try {
      const scripts = JSON.parse(pkg).scripts ?? {}
      for (const name of ['dev', 'start', 'serve']) if (scripts[name]) found.push({ name, command: `npm run ${name}` })
    } catch { /* битый package.json */ }
  }
  if (await read('Cargo.toml')) found.push({ name: 'cargo', command: 'cargo run' })
  if (await read('go.mod')) found.push({ name: 'go', command: 'go run .' })
  if (await read('pubspec.yaml')) found.push({ name: 'flutter', command: 'flutter run -d chrome' })
  if (await read('manage.py')) found.push({ name: 'django', command: 'python manage.py runserver', port: 8000 })
  if (await read('docker-compose.yml')) found.push({ name: 'docker', command: 'docker compose up' })
  return found
}

export function Servers() {
  const { config, agents, project } = useStore()
  const logs = useServerLog()
  const [selected, setSelected] = useState('')
  const [ideas, setIdeas] = useState<Server[]>([])
  const [adding, setAdding] = useState<Server | null>(null)
  const [onlyErrors, setOnlyErrors] = useState(false)
  const [pings, setPings] = useState<Record<string, number | null>>({})
  useEffect(() => void suggest().then(setIdeas), [project?.path])

  const running = (name: string) => agents.find((a) => a.server === name)
  const current = config.servers.find((s) => s.name === selected) ?? config.servers[0]
  const session = current && running(current.name)
  const lines = session ? (logs[session.id] ?? []) : []
  const portOf = (s: Server) => s.port ?? Number((running(s.name) ? logs[running(s.name)!.id] : undefined)?.join('\n').match(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})/)?.[1] ?? 0)

  // лог меняется часто, поэтому таймер живёт отдельно и берёт свежие данные из ref
  const check = useRef(() => {})
  check.current = () => config.servers.forEach((s) => {
    const port = running(s.name) ? portOf(s) : 0
    if (port) void api.ping(port).then((ms) => setPings((p) => ({ ...p, [s.name]: ms })))
  })
  useEffect(() => {
    const t = setInterval(() => check.current(), 2000)
    return () => clearInterval(t)
  }, [])

  const requests = lines.map(parseRequest).filter((r) => r !== null)
  const errors = lines.filter(isError)
  const workers = agents.filter((a) => !a.server && a.kind !== 'shell' && a.status !== 'exited')
  const give = (id: number) => {
    const at = lines.findLastIndex(isError)
    const tail = lines.slice(Math.max(0, at - 5), at + 15).join('\n')
    // вставка одним блоком, чтобы строки лога не отправлялись по одной
    void api.write(id, `\x1b[200~В сервере «${current!.name}» ошибка. Найди причину и исправь:\n${tail}\x1b[201~`).then(() => setTimeout(() => void api.write(id, '\r'), 300))
    useStore.setState({ view: 'terminals', focused: id })
  }
  const add = (s: Server) => {
    if (config.servers.some((x) => x.name === s.name)) return toast('Сервер с таким именем уже есть')
    void saveConfig({ servers: [...config.servers, s] })
    setSelected(s.name)
  }

  return (
    <div className="page">
      <div className="bar">
        <b>Серверы и запросы</b><span className="grow" />
        <button className={onlyErrors ? 'tg on' : 'tg'} onClick={() => setOnlyErrors(!onlyErrors)}>Только ошибки</button>
        <button className="b" onClick={() => setAdding({ name: '', command: '' })}>+ Сервер</button>
      </div>
      <div className="split">
        <div className="tree wide">
          {config.servers.map((s) => (
            <button key={s.name} className={s === current ? 'on' : ''} onClick={() => setSelected(s.name)}>
              <Dot color={running(s.name)?.status === 'exited' ? '#E5736A' : running(s.name) ? '#73B98A' : '#62666E'} /> <b>{s.name}</b>
              <div className="mono muted">{s.command}</div>
              {running(s.name) && portOf(s) > 0 && <div className="mono muted">:{portOf(s)} {pings[s.name] === undefined ? '' : pings[s.name] === null ? 'не отвечает' : `отвечает, ${pings[s.name]} мс`}</div>}
            </button>
          ))}
          {ideas.filter((i) => !config.servers.some((s) => s.name === i.name)).map((i) => (
            <button key={i.name} onClick={() => add(i)}>+ {i.name}<div className="mono muted">{i.command}</div></button>
          ))}
        </div>
        {!current ? <div className="welcome grow"><p className="muted">Добавьте сервер: команду, которой вы его запускаете.</p></div> : (
          <div className="column">
            <div className="bar">
              {session && session.status !== 'exited'
                ? <button className="b" onClick={() => void closeAgent(session.id, false)}>Остановить</button>
                : <button className="primary" onClick={() => void (async () => { if (session) await closeAgent(session.id, false); useServerLog.setState({}); await addAgent('shell', { server: current.name, command: current.command }) })()}>Запустить</button>}
              <span className="muted">запросов: {requests.length} · ошибок: {errors.length}</span>
              <span className="grow" />
              {!running(current.name) && <button className="b" onClick={() => void saveConfig({ servers: config.servers.filter((s) => s !== current) })}>Убрать</button>}
              {!!errors.length && workers.map((w) => <button key={w.id} className="b" onClick={() => give(w.id)}>Ошибку → {w.name}</button>)}
            </div>
            {onlyErrors ? <pre className="log">{errors.join('\n') || 'Ошибок нет'}</pre> : session ? <TermBox id={session.id} /> : <div className="welcome"><p className="muted">Сервер не запущен</p></div>}
            {!!requests.length && !onlyErrors && (
              <div className="requests">
                <table><tbody>
                  {requests.slice(-60).reverse().map((r, i) => (
                    <tr key={i} data-error={r.status >= 500}><td className="mono">{r.method}</td><td className="mono">{r.path}</td><td className="mono">{r.status || ''}</td><td className="mono muted">{r.time}</td></tr>
                  ))}
                </tbody></table>
              </div>
            )}
          </div>
        )}
      </div>
      {adding && (
        <Modal title="Новый сервер" onClose={() => setAdding(null)}>
          <input autoFocus placeholder="Название: backend" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
          <input placeholder="Команда: npm run dev или ssh user@host journalctl -f" value={adding.command} onChange={(e) => setAdding({ ...adding, command: e.target.value })} />
          <input placeholder="Порт (необязательно)" inputMode="numeric" value={adding.port ?? ''} onChange={(e) => setAdding({ ...adding, port: Number(e.target.value.replace(/\D/g, '')) || undefined })} />
          <button className="primary" disabled={!adding.name.trim() || !adding.command.trim()} onClick={() => { add(adding); setAdding(null) }}>Добавить</button>
        </Modal>
      )}
    </div>
  )
}
