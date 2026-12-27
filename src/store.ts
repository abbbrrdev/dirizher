import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open } from '@tauri-apps/plugin-dialog'
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { create } from 'zustand'
import { api, confirm, type Detected, type EngineEvent, type GitInfo, type Kind, type Limits, type Status } from './api'
import { createTerm, disposeTerm, termSize, writeTerm } from './terms'

export type View = 'terminals' | 'office' | 'git' | 'graph' | 'files' | 'data' | 'servers' | 'duel' | 'conductor' | 'settings'
export interface Agent {
  id: number
  kind: Kind
  name: string
  model?: string
  status: Status
  sprite: number
  task?: string
  ask?: { tool: string; detail: string }
  edits: string[]
  /** папка отдельной копии и её имя */
  copy?: { path: string; name: string }
  server?: string
  duel?: boolean
}
export interface LogEntry { time: number; agent: string; text: string }
export interface Task { id: number; title: string; column: 0 | 1 | 2 }
export interface Server { name: string; command: string; port?: number }
export interface Config { memory: string; tasks: Task[]; servers: Server[] }
export interface Settings { notifications: boolean; sound: boolean; island: boolean; conductor: boolean; theme: string; recent: string[] }

const defaults: Settings = { notifications: true, sound: false, island: false, conductor: true, theme: 'One Dark', recent: [] }
export function load<T>(key: string, fallback: T): T {
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') }
  } catch {
    return fallback
  }
}
export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch { /* хранилище недоступно: настройки живут до перезапуска */ }
}

interface State {
  project: { path: string; name: string } | null
  detected: Detected | null
  agents: Agent[]
  view: View
  focused: number | null
  limits: Limits | null
  git: GitInfo | null
  log: LogEntry[]
  config: Config
  settings: Settings
  toast: string
  openFile: string | null
  /** в редакторе есть несохранённые изменения */
  unsaved: boolean
}

export const useStore = create<State>(() => ({
  project: null,
  detected: null,
  agents: [],
  view: 'terminals',
  focused: null,
  limits: null,
  git: null,
  log: [],
  config: { memory: '', tasks: [], servers: [] },
  settings: load('dirizher.settings', defaults),
  toast: '',
  openFile: null,
  unsaved: false,
}))
const get = useStore.getState
const set = useStore.setState

let toastTimer = 0
export function toast(text: unknown) {
  set({ toast: String(text).replace(/^Error: /, '') })
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => set({ toast: '' }), 6000)
}

export function setSettings(patch: Partial<Settings>) {
  const settings = { ...get().settings, ...patch }
  set({ settings })
  save('dirizher.settings', settings)
  if ('island' in patch) void api.island(settings.island).then(pushIsland).catch(toast)
}

const patch = (id: number, p: Partial<Agent>) =>
  set({ agents: get().agents.map((a) => (a.id === id ? { ...a, ...p } : a)) })

function note(agent: string, text: string) {
  set({ log: [{ time: Date.now(), agent, text }, ...get().log].slice(0, 200) })
}

export const STATUS: Record<Status, [string, string]> = {
  starting: ['запускается', '#7C8088'],
  working: ['работает', '#6E9BD8'],
  waiting: ['ждёт вас', '#D9A55B'],
  done: ['готово', '#73B98A'],
  idle: ['свободен', '#9A9EA7'],
  exited: ['закрыт', '#E5736A'],
}

export const TITLES: Record<Kind, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', ollama: 'Ollama', shell: 'Терминал' }

/** Файлы, которые правят два агента и больше в одной папке. */
export function conflicts(agents: Agent[]) {
  const by = new Map<string, Agent[]>()
  for (const a of agents) if (a.status !== 'exited' && !a.copy) for (const f of a.edits) by.set(f, [...(by.get(f) ?? []), a])
  return [...by].filter(([, list]) => list.length > 1)
}

export const relative = (path: string, root = get().project?.path) => {
  return root && path.startsWith(root + '/') ? path.slice(root.length + 1) : path
}

// ---------- агенты ----------

let nextId = 1
export interface AddOptions { model?: string; prompt?: string; copy?: boolean; server?: string; command?: string; type?: string; duel?: boolean }

function freeSprite() {
  const used = new Set(get().agents.map((a) => a.sprite))
  const free = Array.from({ length: 24 }, (_, i) => i).filter((i) => !used.has(i))
  return free.length ? free[Math.floor(Math.random() * free.length)] : Math.floor(Math.random() * 24)
}

export async function addAgent(kind: Kind, o: AddOptions = {}) {
  if (!get().project) return void toast('Сначала откройте папку проекта')
  const id = nextId++
  const base = o.server ?? (kind === 'ollama' ? `ollama · ${o.model?.split(':')[0]}` : kind === 'shell' ? 'терминал' : kind)
  const same = get().agents.filter((a) => a.name === base || a.name.startsWith(base + ' #')).length
  const name = same ? `${base} #${same + 1}` : base
  let copy: Agent['copy']
  try {
    if (o.copy) {
      const copyName = `${kind}-${Date.now().toString(36)}-${id}`
      copy = { name: copyName, path: await api.copyAdd(copyName) }
    }
    createTerm(id)
    const agent: Agent = { id, kind, name, model: o.model, status: 'starting', sprite: freeSprite(), task: o.prompt, edits: [], copy, server: o.server, duel: o.duel }
    set({ agents: [...get().agents, agent] })
    // правила проекта получают все агенты: Claude отдельным параметром, остальные вместе с задачей
    const memory = o.server ? '' : get().config.memory.trim()
    const prompt = o.prompt && memory && kind !== 'claude' ? `Правила проекта:\n${memory}\n\nЗадача: ${o.prompt}` : o.prompt
    await api.spawn({ id, kind, model: o.model, prompt, memory: kind === 'claude' ? memory : undefined, command: o.command, cwd: copy?.path ?? '', ...termSize(id) })
    // пока запускался процесс, окно терминала могло получить другой размер
    const { cols, rows } = termSize(id)
    void api.resize(id, cols, rows)
    if (o.type) setTimeout(() => void api.write(id, o.type!), 800)
    note(name, o.prompt ? `получил задачу: ${o.prompt.slice(0, 80)}` : 'запущен')
    return id
  } catch (e) {
    removeLocal(id)
    toast(e)
  }
}

function removeLocal(id: number) {
  disposeTerm(id)
  set({ agents: get().agents.filter((a) => a.id !== id), focused: get().focused === id ? null : get().focused })
}

export async function closeAgent(id: number, ask = true) {
  const a = get().agents.find((x) => x.id === id)
  if (!a) return
  if (ask && (a.status === 'working' || a.status === 'waiting') && !(await confirm(`${a.name} ещё занят. Закрыть?`))) return
  await api.close(id)
  removeLocal(id)
  if (a.copy && !a.duel) toast(`Отдельная копия осталась в ${a.copy.path}`)
}

export async function restartAgent(a: Agent) {
  await closeAgent(a.id, false)
  await addAgent(a.kind, { model: a.model, server: a.server, command: a.server ? get().config.servers.find((s) => s.name === a.server)?.command : undefined })
}

export function answer(id: number, allow: boolean) {
  void api.write(id, allow ? '\r' : '\x1b')
  patch(id, { ask: undefined })
}

/** «Вернуть как было»: откатывает файлы, которые менял этот агент. */
export async function undoAgent(a: Agent) {
  if (!a.edits.length) return
  if (!(await confirm(`Вернуть эти файлы к последнему коммиту?\n\n${a.edits.join('\n')}\n\nПропадут все незакоммиченные изменения в них, и ваши тоже.`))) return
  const failed: string[] = []
  for (const f of a.edits) await api.git('restore', f).catch(() => failed.push(f))
  patch(a.id, { edits: failed })
  note(a.name, 'изменения возвращены')
  toast(failed.length ? `Не получилось вернуть (новые или чужие файлы): ${failed.join(', ')}` : 'Вернул как было')
  void refreshGit()
}

/** Прерывает агента, пока другой правит тот же файл. */
export function hold(a: Agent) {
  void api.write(a.id, '\x1b')
  note(a.name, 'остановлен и ждёт')
}

// ---------- проект ----------

export async function saveConfig(p: Partial<Config>) {
  const config = { ...get().config, ...p }
  set({ config })
  await api.writeFile('.dirizher/config.json', JSON.stringify(config, null, 2)).catch(toast)
}

export async function openProject(path?: string) {
  const dir = path ?? (await open({ directory: true, title: 'Папка проекта' }))
  if (!dir) return
  if (get().unsaved && !(await confirm('Есть несохранённые изменения в файле. Продолжить без сохранения?'))) return
  const alive = get().agents.filter((a) => a.status !== 'exited')
  if (alive.length && !(await confirm(`Закрыть ${alive.length} запущенных агентов и открыть другой проект?`))) return
  try {
    const project = await api.openProject(dir)
    for (const a of get().agents) await closeAgent(a.id, false)
    const config: Config = { memory: '', tasks: [], servers: [] }
    try {
      Object.assign(config, JSON.parse(await api.readFile('.dirizher/config.json')))
    } catch { /* настроек проекта ещё нет */ }
    set({ project, config, git: null, log: [], limits: get().limits, openFile: null, view: 'terminals' })
    setSettings({ recent: [project.path, ...get().settings.recent.filter((p) => p !== project.path)].slice(0, 5) })
    void refreshGit()
  } catch (e) {
    toast(e)
  }
}

export async function closeProject() {
  if (!get().project) return
  if (get().unsaved && !(await confirm('Есть несохранённые изменения в файле. Закрыть без сохранения?'))) return
  const alive = get().agents.filter((a) => a.status !== 'exited')
  if (alive.length && !(await confirm(`Закрыть папку и ${alive.length} запущенных агентов?`))) return
  set({ project: null, git: null, log: [], openFile: null, view: 'terminals', config: { memory: '', tasks: [], servers: [] } })
  for (const a of get().agents) await closeAgent(a.id, false)
}

/** Файл из этого проекта открывается в редакторе. Для чужого сначала открываем его папку. */
export async function openPath() {
  const file = await open({ multiple: false, title: 'Открыть файл', defaultPath: get().project?.path })
  if (!file) return
  const inside = () => {
    const root = get().project?.path
    return root && file.startsWith(`${root}/`) ? file.slice(root.length + 1) : null
  }
  if (inside() === null) {
    const dir = file.slice(0, file.lastIndexOf('/')) || '/'
    if (get().project && !(await confirm(`Файл из другой папки. Открыть папку ${dir}?`))) return
    await openProject(dir)
  } else if (get().unsaved && !(await confirm('Есть несохранённые изменения. Открыть другой файл без сохранения?'))) return
  const rel = inside()
  if (rel !== null) set({ view: 'files', openFile: rel })
}

export async function refreshGit() {
  if (!get().project) return
  const git = await api.gitInfo().catch(() => null)
  if (JSON.stringify(git) !== JSON.stringify(get().git)) set({ git })
}

export type Command = 'folder' | 'file' | 'window' | 'settings' | 'close'
const SHORTCUTS: Record<string, Command> = { KeyO: 'folder', 'shift+KeyO': 'file', 'shift+KeyN': 'window', Comma: 'settings', 'shift+KeyW': 'close' }

export function command(id: string) {
  if (id === 'folder') void openProject()
  else if (id === 'file') void openPath().catch(toast)
  else if (id === 'window') void api.newWindow().catch(toast)
  else if (id === 'settings') set({ view: 'settings' })
  else if (id === 'close') void closeProject().catch(toast)
}

// ---------- события движка ----------

const serverText = new Map<number, { decoder: TextDecoder; text: string }>()
export const useServerLog = create<Record<number, string[]>>(() => ({}))

function serverOutput(id: number, bytes: Uint8Array) {
  const s = serverText.get(id) ?? { decoder: new TextDecoder(), text: '' }
  serverText.set(id, s)
  // eslint-disable-next-line no-control-regex
  const lines = (s.text + s.decoder.decode(bytes, { stream: true }).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')).split(/\r?\n/)
  s.text = lines.pop()!.slice(-2000)
  if (lines.length) useServerLog.setState((all) => ({ [id]: [...(all[id] ?? []), ...lines].slice(-800) }))
}

async function alert(title: string, body: string) {
  const { settings } = get()
  if (settings.sound) beep()
  if (!settings.notifications || document.hasFocus()) return
  if ((await isPermissionGranted()) || (await requestPermission()) === 'granted') sendNotification({ title, body })
}

function beep() {
  const ctx = new AudioContext()
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.frequency.value = 660
  gain.gain.value = 0.05
  osc.connect(gain).connect(ctx.destination)
  osc.start()
  osc.stop(ctx.currentTime + 0.15)
  osc.onended = () => void ctx.close()
}

function onEngine(e: EngineEvent) {
  if (e.type === 'limits') {
    // неделя или 5 часов могут отсутствовать в отдельном ответе
    const old = get().limits
    return set({ limits: { five_hour: e.limits.five_hour ?? old?.five_hour ?? null, seven_day: e.limits.seven_day ?? old?.seven_day ?? null, context: e.limits.context } })
  }
  const a = get().agents.find((x) => x.id === e.id)
  if (!a) return
  if (e.type === 'output') {
    const bytes = Uint8Array.from(atob(e.data), (c) => c.charCodeAt(0))
    writeTerm(e.id, bytes)
    if (a.server) serverOutput(e.id, bytes)
  } else if (e.type === 'ask') {
    patch(e.id, { ask: { tool: e.tool, detail: e.detail } })
  } else if (e.type === 'edit') {
    const path = relative(e.path, a.copy?.path)
    if (!a.edits.includes(path)) patch(e.id, { edits: [...a.edits, path] })
    note(a.name, `изменил ${path}`)
    void refreshGit()
  } else {
    if (e.status === 'done') finished = { id: a.id, name: a.name, detail: a.edits.length ? `изменено файлов: ${a.edits.length}` : (a.task?.slice(0, 80) ?? '') }
    else if (finished?.id === a.id) finished = null
    patch(e.id, { status: e.status, ...(e.status === 'waiting' ? {} : { ask: undefined }) })
    if (e.status === 'waiting') void alert(`${a.name} ждёт вас`, a.ask?.detail ?? 'Нужен ваш ответ')
    if (e.status === 'done') void alert(`${a.name} закончил`, a.task?.slice(0, 100) ?? '')
    if (e.status === 'waiting' || e.status === 'done' || e.status === 'exited') note(a.name, STATUS[e.status][0])
    if (e.status === 'done') void refreshGit()
  }
}

// ---------- Island ----------

export interface IslandState { working: number; total: number; ask: { id: number; name: string; detail: string } | null; done: { id: number; name: string; detail: string } | null }

let finished: IslandState['done'] = null

function pushIsland() {
  const agents = get().agents.filter((a) => !a.server && a.status !== 'exited')
  const w = agents.find((a) => a.status === 'waiting')
  const state: IslandState = {
    working: agents.filter((a) => a.status === 'working').length,
    total: agents.length,
    ask: w ? { id: w.id, name: w.name, detail: w.ask?.detail ?? 'ждёт ответа' } : null,
    done: finished,
  }
  if (get().settings.island) void emitTo('island', 'island-state', state).catch(() => {})
}

let started = false
export async function start() {
  if (started) return
  started = true
  await listen<EngineEvent>('engine', (e) => onEngine(e.payload))
  await listen<{ id: number; allow: boolean }>('island-action', (e) => answer(e.payload.id, e.payload.allow))
  await listen('island-ready', pushIsland)
  await listen<{ open: boolean }>('island-done', (e) => {
    const id = finished?.id
    finished = null
    pushIsland()
    if (!e.payload.open || id === undefined) return
    set({ view: 'terminals', focused: id })
    void getCurrentWindow().setFocus()
  })
  await listen<string>('menu', (e) => command(e.payload))
  // те же сочетания, что в меню macOS; preventDefault не даёт меню сработать второй раз
  window.addEventListener('keydown', (e) => {
    if (!e.metaKey || e.ctrlKey || e.altKey) return
    const id = SHORTCUTS[`${e.shiftKey ? 'shift+' : ''}${e.code}`]
    if (!id) return
    e.preventDefault()
    e.stopPropagation()
    command(id)
  }, true)
  // ⌘↵ разрешает первому ждущему агенту
  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.key !== 'Enter') return
    const waiting = get().agents.find((a) => a.status === 'waiting' && a.ask)
    if (!waiting) return
    e.preventDefault()
    e.stopPropagation()
    answer(waiting.id, true)
  }, true)
  useStore.subscribe((s, old) => {
    if (s.agents !== old.agents) pushIsland()
  })
  await getCurrentWindow().onCloseRequested(async (event) => {
    const busy = get().agents.filter((a) => a.status === 'working' || a.status === 'waiting').length
    if (busy && !(await confirm(`Агентов в работе: ${busy}. Они остановятся. Выйти?`))) event.preventDefault()
  })
  setInterval(() => void refreshGit(), 5000)
  api.detect().then((detected) => set({ detected })).catch(toast)
  if (get().settings.island) void api.island(true).catch(toast)
  const last = (await api.launchDir()) ?? get().settings.recent[0]
  if (last) await openProject(last)
}
