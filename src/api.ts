import { invoke } from '@tauri-apps/api/core'
import { ask } from '@tauri-apps/plugin-dialog'

export type Kind = 'claude' | 'codex' | 'gemini' | 'ollama' | 'shell'
export type Status = 'starting' | 'working' | 'waiting' | 'done' | 'idle' | 'exited'
export interface Limit { used: number; resets_at: number | null }
export interface Limits { five_hour: Limit | null; seven_day: Limit | null; context: number | null }
export interface Detected { claude: boolean; codex: boolean; gemini: boolean; ollama: boolean; ollama_models: string[] }
export interface GitInfo { branch: string; ahead: number; behind: number; changes: { code: string; path: string }[] }
export interface Commit { hash: string; parents: string[]; refs: string[]; author: string; time: number; subject: string }
export interface Branch { name: string; current: boolean; ahead: number; behind: number }
export interface Entry { path: string; dir: boolean }
export interface DataFile { name: string; records: number; duplicates: number; broken: number; bytes: number }

export type EngineEvent =
  | { type: 'output'; id: number; data: string }
  | { type: 'status'; id: number; status: Status }
  | { type: 'ask'; id: number; tool: string; detail: string }
  | { type: 'edit'; id: number; path: string }
  | { type: 'limits'; limits: Limits }

export const api = {
  launchDir: () => invoke<string | null>('launch_dir'),
  detect: () => invoke<Detected>('detect'),
  openProject: (path: string) => invoke<{ path: string; name: string }>('open_project', { path }),
  spawn: (req: object) => invoke<void>('spawn', { req }),
  write: (id: number, data: string) => invoke<void>('write', { id, data }).catch(() => {}),
  resize: (id: number, cols: number, rows: number) => invoke<void>('resize', { id, cols, rows }).catch(() => {}),
  close: (id: number) => invoke<void>('close', { id }),
  gitInfo: () => invoke<GitInfo | null>('git_info'),
  gitLog: () => invoke<Commit[]>('git_log'),
  gitBranches: () => invoke<Branch[]>('git_branches'),
  git: (action: 'show' | 'diff' | 'commit' | 'push' | 'switch' | 'merge' | 'restore', arg = '') =>
    invoke<string>('git_action', { action, arg }),
  copyAdd: (name: string) => invoke<string>('copy_add', { name }),
  copyDiff: (copy: string) => invoke<string>('copy_diff', { copy }),
  copyTake: (copy: string, name: string) => invoke<void>('copy_take', { copy, name }),
  copyRemove: (copy: string, name: string) => invoke<void>('copy_remove', { copy, name }),
  tree: () => invoke<Entry[]>('tree'),
  readFile: (path: string) => invoke<string>('read_file', { path }),
  readBytes: (path: string) => invoke<ArrayBuffer>('read_bytes', { path }),
  reveal: (path: string) => invoke<void>('reveal_file', { path }),
  writeFile: (path: string, text: string) => invoke<void>('write_file', { path, text }),
  newWindow: () => invoke<void>('new_window'),
  conduct: (prompt: string) => invoke<unknown>('conduct', { prompt }),
  dataAdd: (paths: string[]) => invoke<void>('data_add', { paths }),
  dataList: () => invoke<DataFile[]>('data_list'),
  dataBuild: () => invoke<[string, number]>('data_build'),
  ping: (port: number) => invoke<number | null>('ping', { port }),
  island: (show: boolean) => invoke<void>('island', { show }),
}

export const confirm = (text: string) => ask(text, { title: 'Дирижёр', kind: 'warning' })
