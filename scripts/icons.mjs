// Копирует значки Material Icon Theme (MIT) в public/ и пишет таблицу соответствий.
// Запуск после обновления пакета: node scripts/icons.mjs
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { generateManifest } from 'material-icon-theme'

const from = 'node_modules/material-icon-theme'
const to = 'public/fileicons'
const m = generateManifest()
const lower = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]))

// Часть расширений тема узнаёт только через «язык» редактора.
const ext = lower(m.fileExtensions)
const langs = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', jsx: 'javascriptreact', tsx: 'typescriptreact',
  html: 'html', css: 'css', json: 'json', jsonc: 'jsonc', yaml: 'yaml', yml: 'yaml', xml: 'xml', md: 'markdown', py: 'python',
  rs: 'rust', go: 'go', java: 'java', kt: 'kotlin', swift: 'swift', dart: 'dart', c: 'c', h: 'c', cpp: 'cpp', cs: 'csharp',
  php: 'php', rb: 'ruby', sh: 'shellscript', zsh: 'shellscript', bat: 'bat', sql: 'sql', toml: 'toml', ini: 'ini',
  lua: 'lua', r: 'r', scala: 'scala', ps1: 'powershell', gradle: 'gradle', vue: 'vue', svelte: 'svelte', diff: 'diff',
}
for (const [e, id] of Object.entries(langs)) if (m.languageIds[id]) ext[e] ??= m.languageIds[id]

const map = { file: m.file, folder: m.folder, open: m.folderExpanded, ext, names: lower(m.fileNames), dirs: lower(m.folderNames), dirsOpen: lower(m.folderNamesExpanded) }
const used = new Set([map.file, map.folder, map.open, ...[map.ext, map.names, map.dirs, map.dirsOpen].flatMap(Object.values)])

rmSync(to, { recursive: true, force: true })
mkdirSync(to, { recursive: true })
for (const id of used) {
  const def = m.iconDefinitions[id]
  if (def) copyFileSync(join(from, 'icons', basename(def.iconPath)), join(to, `${id}.svg`))
}
copyFileSync(join(from, 'LICENSE'), join(to, 'LICENSE'))
writeFileSync('src/fileicons.json', JSON.stringify(map))
console.log(`${used.size} значков`)
