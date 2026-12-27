import { useEffect, useMemo, useState } from 'react'
import { api, confirm, type Branch, type Commit } from '../api'
import { refreshGit, toast, useStore } from '../store'
import { Diff } from '../ui'

const COLORS = ['#E6E7EA', '#73B98A', '#D9A55B', '#6E9BD8', '#A99BD0', '#E5736A']

/** Раскладывает коммиты по дорожкам: каждая дорожка ждёт своего родителя. */
function layout(commits: Commit[]) {
  const lanes: (string | null)[] = []
  const nodes = commits.map((c, row) => {
    let lane = lanes.indexOf(c.hash)
    if (lane < 0) lane = lanes.indexOf(null) < 0 ? lanes.length : lanes.indexOf(null)
    lanes.forEach((h, i) => h === c.hash && (lanes[i] = null))
    lanes[lane] = c.parents[0] ?? null
    for (const p of c.parents.slice(1)) {
      if (!lanes.includes(p)) lanes[lanes.indexOf(null) < 0 ? lanes.length : lanes.indexOf(null)] = p
    }
    return { ...c, lane, row }
  })
  return { nodes, width: Math.max(1, ...nodes.map((n) => n.lane + 1)) }
}

export function Git() {
  const git = useStore((s) => s.git)
  const [commits, setCommits] = useState<Commit[]>([])
  const [branches, setBranches] = useState<Branch[]>([])
  const [shown, setShown] = useState<{ title: string; text: string; file?: string } | null>(null)
  const [message, setMessage] = useState('')

  const reload = () => {
    void refreshGit()
    api.gitLog().then(setCommits).catch(() => setCommits([]))
    api.gitBranches().then(setBranches).catch(() => setBranches([]))
  }
  useEffect(reload, [git?.branch, git?.changes.length])
  const { nodes, width } = useMemo(() => layout(commits), [commits])

  const run = async (action: 'commit' | 'push' | 'switch' | 'merge' | 'restore', arg: string, question?: string) => {
    if (question && !(await confirm(question))) return
    try {
      const out = await api.git(action, arg)
      toast(out.trim().split('\n')[0] || 'Готово')
      if (action === 'commit') setMessage('')
      if (action === 'restore') setShown(null)
    } catch (e) {
      toast(e)
    }
    reload()
  }
  const show = async (title: string, action: 'show' | 'diff', arg: string) => {
    try {
      setShown({ title, text: await api.git(action, arg), file: action === 'diff' ? arg : undefined })
    } catch (e) {
      toast(e)
    }
  }

  if (!git) return <div className="welcome"><p>В этой папке нет git-репозитория.</p><p className="muted">Выполните <span className="mono">git init</span> в терминале.</p></div>
  const row = 30
  const x = (lane: number) => 16 + lane * 18

  return (
    <div className="page">
      <div className="bar">
        <b>Ветки</b><span className="grow" />
        <span className="muted">{git.ahead ? `не отправлено коммитов: ${git.ahead}` : ''}</span>
        <button className="b" onClick={() => void run('push', '', `Отправить ветку ${git.branch} на GitHub?`)}>Push</button>
      </div>
      <div className="split">
        <div className="scroll">
          <table>
            <thead><tr><th>Ветка</th><th>отстаёт | впереди</th><th /></tr></thead>
            <tbody>
              {branches.map((b) => (
                <tr key={b.name}>
                  <td className="mono">{b.current ? '● ' : ''}{b.name}</td>
                  <td className="mono">{b.behind} | {b.ahead}</td>
                  <td><div className="actions">
                    {!b.current && <button className="b" onClick={() => void run('switch', b.name)}>Перейти</button>}
                    {!b.current && <button className="b" onClick={() => void run('merge', b.name, `Влить ${b.name} в ${git.branch}?`)}>Влить</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="history" style={{ height: nodes.length * row }}>
            <svg width={x(width)} height={nodes.length * row}>
              {nodes.flatMap((n) => n.parents.map((p) => {
                const to = nodes.find((m) => m.hash === p)
                const [ax, ay] = [x(n.lane), n.row * row + 15]
                const [bx, by] = to ? [x(to.lane), to.row * row + 15] : [ax, nodes.length * row]
                const turn = Math.min(ay + row, by)
                return <path key={n.hash + p} fill="none" strokeWidth="2" stroke={COLORS[Math.max(n.lane, to?.lane ?? 0) % COLORS.length]} d={`M${ax},${ay} C${ax},${turn} ${bx},${ay} ${bx},${turn} L${bx},${by}`} />
              }))}
              {nodes.map((n) => <circle key={n.hash} cx={x(n.lane)} cy={n.row * row + 15} r="4.5" fill={COLORS[n.lane % COLORS.length]} />)}
            </svg>
            <div className="commits">
              {nodes.map((n) => (
                <button key={n.hash} style={{ height: row }} onClick={() => void show(n.subject, 'show', n.hash)}>
                  <span className="mono muted">{n.hash}</span>
                  {n.refs.map((r) => <span key={r} className="ref">{r}</span>)}
                  <span className="grow ellipsis">{n.subject}</span>
                  <span className="muted">{new Date(n.time * 1000).toLocaleDateString('ru')}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <aside className="changes">
          <h3>Не закоммичено: {git.changes.length}</h3>
          <div className="list">
            {git.changes.map((c) => (
              <button key={c.path} className="row" onClick={() => void show(c.path, 'diff', c.path)}>
                <span className="mono badge">{c.code}</span><span className="mono ellipsis">{c.path}</span>
              </button>
            ))}
          </div>
          {!!git.changes.length && (
            <>
              <input value={message} placeholder="Сообщение коммита" onChange={(e) => setMessage(e.target.value)} />
              <button className="primary" disabled={!message.trim()} onClick={() => void run('commit', message)}>Закоммитить всё</button>
            </>
          )}
          {shown && (
            <>
              <div className="row">
                <b className="grow ellipsis">{shown.title}</b>
                {shown.file && git.changes.find((c) => c.path === shown.file && c.code !== '??') && (
                  <button className="b" onClick={() => void run('restore', shown.file!, `Откатить все изменения в ${shown.file}? Вернуть их будет нельзя.`)}>Откатить</button>
                )}
              </div>
              <Diff text={shown.text} />
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
