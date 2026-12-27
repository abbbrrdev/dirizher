import { create } from 'zustand'
import { api, type Kind } from './api'
import { addAgent, saveConfig, STATUS, toast, useServerLog, useStore, type Agent } from './store'
import { pasteTerm } from './terms'

export type Mode = 'auto' | 'ask' | 'prompts'
export interface Review { ok: boolean; summary: string; checks: { ok: boolean; text: string }[]; rework: string }
export interface Task {
  id: string
  /** имя уже открытого агента или вид нового */
  target: string
  kind: Kind
  model?: string
  title: string
  why: string
  prompt: string
  files: string[]
  after?: string
  danger: boolean
  state: 'planned' | 'queued' | 'sent' | 'done'
  agentId?: number
  review?: Review
}
export interface Msg { from: 'boss' | 'me'; time: number; text: string; tasks?: string[] }
interface Data { mode: Mode; messages: Msg[]; tasks: Task[]; next: string[]; reported: string }

const FILE = '.dirizher/conductor.json'
const empty: Data = { mode: 'ask', messages: [], tasks: [], next: [], reported: '' }
/** задачи, результат которых сейчас проверяется: зависящие от них ждут */
const checking = new Set<string>()
let reviews = Promise.resolve()

export const useConductor = create<Data & { path: string; busy: string }>(() => ({ ...empty, path: '', busy: '' }))
const get = useConductor.getState
const set = useConductor.setState

function save() {
  const { path, mode, messages, tasks, next, reported } = get()
  // пока открывают другой проект, писать нечего и некуда
  if (!path || path !== useStore.getState().project?.path) return
  void api.writeFile(FILE, JSON.stringify({ mode, messages: messages.slice(-60), tasks: tasks.slice(-40), next, reported }, null, 2)).catch(toast)
}

async function load(path: string) {
  checking.clear()
  set({ ...empty, path: '', busy: '' })
  const data: Data = { ...empty }
  try {
    Object.assign(data, JSON.parse(await api.readFile(FILE)))
  } catch { /* дирижёр в этом проекте ещё не работал */ }
  if (useStore.getState().project?.path !== path) return
  // агенты не переживают перезапуск приложения
  data.tasks = data.tasks.map((t) => (t.state === 'done' ? { ...t, agentId: undefined } : { ...t, state: 'planned', agentId: undefined }))
  set({ ...data, path })
}

export function setMode(mode: Mode) {
  set({ mode })
  save()
}

export function patchTask(id: string, p: Partial<Task>, keep = true) {
  set({ tasks: get().tasks.map((t) => (t.id === id ? { ...t, ...p } : t)) })
  if (keep) save()
}

const free = (a: Agent) => a.status !== 'working' && a.status !== 'waiting' && a.status !== 'starting' && !get().tasks.some((t) => t.state === 'sent' && t.agentId === a.id)

/** Отдаёт задачу агенту. Если она ждёт другую задачу или агент занят, встаёт в очередь. */
export async function send(id: string) {
  const task = get().tasks.find((t) => t.id === id)
  if (!task || task.state === 'sent' || task.state === 'done') return
  // если прошлую задачу вернули на доработку, ждём и её
  const fix = get().tasks.find((t) => t.id === `${task.after}-r`)
  const before = fix ?? get().tasks.find((t) => t.id === task.after)
  if (before && (before.state !== 'done' || checking.has(before.id))) return patchTask(id, { state: 'queued' })
  if (get().mode === 'auto' && task.kind === 'claude' && limitOut() && useStore.getState().detected?.codex) {
    handOver(id)
    return send(id)
  }

  const existing = useStore.getState().agents.find((a) => a.name === task.target && !a.server && a.status !== 'exited')
  if (existing && !free(existing)) return patchTask(id, { state: 'queued' })

  patchTask(id, { state: 'sent', agentId: existing?.id, review: undefined })
  if (existing) {
    await pasteTerm(existing.id, task.prompt)
    // программе в терминале нужно время принять вставку
    setTimeout(() => void api.write(existing.id, '\r'), 400)
    return
  }
  const agentId = await addAgent(task.kind, { model: task.model, prompt: task.prompt })
  if (agentId === undefined) return patchTask(id, { state: 'planned' })
  const name = useStore.getState().agents.find((a) => a.id === agentId)?.name
  patchTask(id, { agentId, target: name ?? task.target })
}

export const limitOut = () => (useStore.getState().limits?.five_hour?.used ?? 0) >= 95

/** Лимит Claude кончается: задача уходит Codex вместе с тем, что он должен знать. */
export function handOver(id: string) {
  const task = get().tasks.find((t) => t.id === id)
  if (!task) return
  const { config, git } = useStore.getState()
  const rules = config.memory.trim() ? `\n\nПравила проекта:\n${config.memory.trim()}` : ''
  const changed = git?.changes.length ? `\n\nУже изменены и не закоммичены: ${git.changes.slice(0, 20).map((c) => c.path).join(', ')}` : ''
  patchTask(id, { kind: 'codex', target: 'codex', model: undefined, why: 'у Claude кончается лимит', prompt: `${task.prompt}${rules}${changed}` })
}

export const sendAll = async (ids: string[]) => {
  for (const id of ids) await send(id)
}

export function finish(id: string) {
  patchTask(id, { state: 'done' })
  if (get().mode === 'auto') void review(id)
  pump()
}


const pump = () => void sendAll(get().tasks.filter((t) => t.state === 'queued').map((t) => t.id))

useStore.subscribe((s, old) => {
  if (s.project?.path !== old.project?.path) {
    if (s.project) void load(s.project.path)
    else set({ ...empty, path: '', busy: '' })
    return
  }
  if (s.agents === old.agents) return
  for (const task of get().tasks) {
    if (task.agentId === undefined || task.state !== 'sent') continue
    const now = s.agents.find((a) => a.id === task.agentId)
    // закрытого агента не заменяем сами: задача возвращается в план
    if (!now || now.status === 'exited') patchTask(task.id, { state: 'planned', agentId: undefined }, false)
    else if (now.status === 'done' && old.agents.find((a) => a.id === now.id)?.status !== 'done') finish(task.id)
  }
  if (s.agents.some((a) => (a.status === 'done' || a.status === 'idle') && old.agents.find((o) => o.id === a.id)?.status !== a.status)) pump()
})

// ---------- разговор ----------

const DANGER = /rm -rf|drop (table|database)|git push|reset --hard|deploy|удали|выложи|миграц/i
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const list = (v: unknown) => (Array.isArray(v) ? v : [])

function team() {
  const { agents, detected } = useStore.getState()
  const open = agents.filter((a) => !a.server && a.kind !== 'shell' && a.status !== 'exited')
  const fresh: { target: string; kind: Kind; model?: string }[] = []
  if (detected?.claude) fresh.push({ target: 'claude', kind: 'claude' })
  if (detected?.codex) fresh.push({ target: 'codex', kind: 'codex' })
  if (detected?.gemini) fresh.push({ target: 'gemini', kind: 'gemini' })
  for (const model of detected?.ollama_models ?? []) fresh.push({ target: `ollama ${model}`, kind: 'ollama', model })
  return { open, fresh }
}

async function context(message: string) {
  const { project, git, config, log, limits } = useStore.getState()
  const { open, fresh } = team()
  const commits = await api.gitLog().catch(() => [])
  const errors = Object.values(useServerLog.getState()).flat().filter((l) => /error|exception|ошибк|\b50\d\b/i.test(l)).slice(-10)
  const part = (title: string, lines: string[]) => (lines.length ? `\n## ${title}\n${lines.join('\n')}\n` : '')
  return [
    `Ты «Дирижёр», личный помощник разработчика в проекте «${project?.name}». Ты рассказываешь, что уже сделано, что делать дальше, и раздаёшь работу ИИ-агентам.`,
    'Отвечай по-русски, коротко и простыми словами. Проект можно только читать. Не выдумывай: чего не знаешь, о том скажи прямо.',
    'Ответь ТОЛЬКО объектом JSON: {"reply":"ответ пользователю","tasks":[{"agent":"имя из списка агентов","title":"коротко","why":"почему этот агент","prompt":"полное задание для агента","files":["пути, которые он тронет"],"after":null,"danger":false}],"next":["следующие шаги, коротко"]}',
    'tasks заполняй, только когда пора что-то делать (не больше 4, чтобы агенты не правили одни и те же файлы). after: номер задачи из этого же списка (с 1), после которой начинать. danger: true, если задача удаляет данные, выкладывает, пушит или меняет базу.',
    part('Уже открытые агенты', open.map((a) => `${a.name}: ${STATUS[a.status][0]}${a.task ? `, задача: ${a.task.slice(0, 120)}` : ''}${a.edits.length ? `, менял: ${a.edits.slice(0, 8).join(', ')}` : ''}`)),
    part('Можно запустить новых', fresh.map((f) => f.target)),
    part('Правила проекта', config.memory.trim() ? [config.memory.trim().slice(0, 4000)] : []),
    part(`Git, ветка ${git?.branch ?? 'нет'}: незакоммиченные файлы`, (git?.changes ?? []).slice(0, 40).map((c) => `${c.code} ${c.path}`)),
    part('Последние коммиты', commits.slice(0, 15).map((c) => `${new Date(c.time * 1000).toLocaleDateString('ru-RU')} ${c.subject}`)),
    part('Доска задач', config.tasks.slice(0, 30).map((t) => `[${['в плане', 'в работе', 'готово'][t.column]}] ${t.title}`)),
    part('Твои прошлые задачи', get().tasks.slice(-12).map((t) => `[${STATE[t.state]}] ${t.title} (${t.target})${t.review ? `, проверка: ${t.review.summary}` : ''}`)),
    part('События', log.slice(0, 20).map((e) => `${e.agent}: ${e.text}`)),
    part('Ошибки серверов', errors),
    part('Лимит Claude', limits?.five_hour ? [`за 5 часов израсходовано ${Math.round(limits.five_hour.used)}%`] : []),
    part('Разговор до этого', get().messages.slice(-9, -1).map((m) => `${m.from === 'me' ? 'Пользователь' : 'Дирижёр'}: ${m.text.slice(0, 600)}`)),
    `\n## Сообщение пользователя\n${message}`,
  ].join('\n')
}

export const STATE: Record<Task['state'], string> = { planned: 'в плане', queued: 'в очереди', sent: 'в работе', done: 'сделано' }

const say = (m: Omit<Msg, 'time'>) => {
  set({ messages: [...get().messages, { ...m, time: Date.now() }] })
  save()
}

/** withTasks = false: отчёт только рассказывает, даже если в ответе окажутся задачи. */
export async function talk(message: string, withTasks = true) {
  const path = get().path
  if (!message.trim() || get().busy || !path) return
  if (!useStore.getState().detected?.claude) return toast('Дирижёр думает через Claude Code, а он не найден на этом компьютере')
  say({ from: 'me', text: message.trim() })
  set({ busy: 'Дирижёр думает…' })
  try {
    const answer = (await api.conduct(await context(message.trim()))) as Record<string, unknown>
    if (get().path !== path) return
    const { open, fresh } = team()
    const stamp = Date.now().toString(36)
    const raw = list(withTasks ? answer.tasks : []).slice(0, 4) as Record<string, unknown>[]
    const tasks: Task[] = raw.filter((t) => text(t.prompt)).map((t, i) => {
      const name = text(t.agent)
      const running = open.find((a) => a.name === name)
      const who = running ?? fresh.find((f) => f.target === name) ?? fresh[0]
      const after = Number(t.after)
      return {
        id: `${stamp}-${i}`,
        target: running?.name ?? (who && 'target' in who ? who.target : 'claude'),
        kind: who?.kind ?? 'claude',
        model: who?.model,
        title: text(t.title) || text(t.prompt).slice(0, 60),
        why: text(t.why),
        prompt: text(t.prompt),
        files: list(t.files).map(text).filter(Boolean).slice(0, 6),
        after: after >= 1 && after <= i ? `${stamp}-${after - 1}` : undefined,
        danger: t.danger === true || DANGER.test(text(t.prompt)),
        state: 'planned',
      }
    })
    const next = list(answer.next).map(text).filter(Boolean).slice(0, 6)
    set({ tasks: [...get().tasks, ...tasks], next: next.length ? next : get().next })
    say({ from: 'boss', text: text(answer.reply) || 'Готово.', tasks: tasks.map((t) => t.id) })
    if (get().mode === 'auto') await sendAll(tasks.filter((t) => !t.danger).map((t) => t.id))
  } catch (e) {
    if (get().path === path) say({ from: 'boss', text: `Не получилось: ${String(e)}` })
  } finally {
    if (get().path === path) set({ busy: '' })
  }
}

async function changes(task: Task) {
  const { agents, git } = useStore.getState()
  const a = agents.find((x) => x.id === task.agentId)
  if (a?.copy) return (await api.copyDiff(a.copy.path)).slice(0, 40_000)
  const files = a?.edits.length ? a.edits : (git?.changes ?? []).map((c) => c.path).filter((p) => !p.startsWith('.dirizher'))
  let out = ''
  for (const f of files) {
    if (out.length > 40_000) break
    out += `\n--- ${f}\n${await api.git('diff', f).catch(() => '')}`
  }
  return out.slice(0, 40_000)
}

/** Проверки встают в очередь, а не теряются, пока дирижёр занят. */
export function review(id: string) {
  const path = get().path
  checking.add(id)
  reviews = reviews.then(async () => {
    while (get().busy && get().path === path) await new Promise((r) => setTimeout(r, 500))
    if (get().path !== path) return
    await check(id)
    checking.delete(id)
    autoRework(id)
    pump()
  }).catch(toast)
  return reviews
}

/** Один круг доработки без спроса, дальше решает человек. */
function autoRework(id: string) {
  const task = get().tasks.find((t) => t.id === id)
  const r = task?.review
  if (get().mode !== 'auto' || !task || !r || r.ok || !r.rework || id.endsWith('-r') || DANGER.test(r.rework)) return
  rework(task, true)
}

async function check(id: string) {
  const task = get().tasks.find((t) => t.id === id)
  const path = get().path
  if (!task || !path) return
  set({ busy: `Проверяю «${task.title}»…` })
  try {
    const diff = await changes(task)
    const answer = (await api.conduct([
      'Ты «Дирижёр». Проверь работу ИИ-агента по его заданию и изменениям в проекте. Проект можно только читать. Отвечай по-русски и коротко.',
      'Ответь ТОЛЬКО объектом JSON: {"ok":true,"summary":"итог одной фразой","checks":[{"ok":true,"text":"что проверено"}],"rework":"задание на доработку или пустая строка"}',
      'Не пиши, что тесты прошли, если ты этого не видел.',
      `\n## Задание\n${task.prompt}`,
      `\n## Изменения\n${diff.trim() || 'изменений в файлах нет'}`,
    ].join('\n'))) as Record<string, unknown>
    if (get().path !== path) return
    const checks = (list(answer.checks) as Record<string, unknown>[]).map((c) => ({ ok: c.ok === true, text: text(c.text) })).filter((c) => c.text)
    patchTask(id, { review: { ok: answer.ok === true, summary: text(answer.summary), checks, rework: text(answer.rework) } })
  } catch (e) {
    toast(`Проверка не получилась: ${String(e)}`)
  } finally {
    if (get().path === path) set({ busy: '' })
  }
}

/** Замечания проверки уходят тому же агенту новой задачей. */
export function rework(task: Task, run: boolean) {
  const next: Task = { ...task, id: `${task.id}-r`, title: `Доработать: ${task.title}`, why: 'он делал эту задачу', prompt: task.review!.rework, after: undefined, danger: DANGER.test(task.review!.rework), state: 'planned', agentId: undefined, review: undefined }
  set({ tasks: [...get().tasks.filter((t) => t.id !== next.id), next] })
  say({ from: 'boss', text: 'Подготовил задание на доработку.', tasks: [next.id] })
  if (run) void send(next.id)
}

export const report = () => talk('Сделай отчёт за сегодня: что сделано, что осталось, где застряли. Новых задач не создавай.', false)

// вечерний отчёт: один раз в день и только если сегодня была работа
setInterval(() => {
  const now = new Date()
  const day = now.toDateString()
  const { path, busy, reported, messages } = get()
  if (!path || busy || reported === day || now.getHours() < 19) return
  if (!messages.some((m) => new Date(m.time).toDateString() === day)) return
  set({ reported: day })
  void report()
}, 5 * 60_000)

export function addRule(rule: string) {
  if (!rule.trim()) return
  void saveConfig({ memory: [useStore.getState().config.memory.trim(), rule.trim()].filter(Boolean).join('\n') })
}
