/** Связи «файл подключает файл»: по строкам import/use/mod в самых частых языках. */
const PATTERNS: Record<string, RegExp[]> = {
  js: [/(?:from\s+|import\s*\(?\s*|require\(\s*)['"](\.[^'"]+|@\/[^'"]+)['"]/g],
  dart: [/^\s*(?:import|export|part)\s+['"]([^'"]+)['"]/gm],
  py: [/^\s*from\s+([.\w]+)\s+import/gm, /^\s*import\s+([\w.]+)/gm],
  rs: [/^\s*(?:pub\s+)?mod\s+(\w+)\s*;/gm, /\bcrate::(\w+)/g],
  css: [/@import\s+['"]([^'"]+)['"]/g],
}
const FAMILY: Record<string, string> = {
  js: 'js', jsx: 'js', ts: 'js', tsx: 'js', mjs: 'js', cjs: 'js', vue: 'js', svelte: 'js',
  dart: 'dart', py: 'py', rs: 'rs', css: 'css', scss: 'css',
}

export const isCode = (path: string) => !!FAMILY[path.split('.').pop()!]

function join(dir: string, rel: string) {
  const out = dir ? dir.split('/') : []
  for (const part of rel.split('/')) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return out.join('/')
}

export function findImports(path: string, text: string, files: Set<string>): string[] {
  const family = FAMILY[path.split('.').pop()!]
  if (!family) return []
  const dir = path.split('/').slice(0, -1).join('/')
  const first = (list: string[]) => list.find((p) => p !== path && files.has(p))
  const found = new Set<string>()
  for (const re of PATTERNS[family]) {
    for (const m of text.matchAll(re)) {
      const spec = m[1]
      let target: string | undefined
      if (family === 'js') {
        // "@/x" — обычный алиас на src
        const base = spec.startsWith('@/') ? `src/${spec.slice(2)}` : join(dir, spec)
        const bare = base.replace(/\.(js|jsx)$/, '')
        target = first([base, ...['ts', 'tsx', 'js', 'jsx', 'vue', 'svelte'].flatMap((e) => [`${bare}.${e}`, `${base}/index.${e}`])])
      } else if (family === 'dart') {
        const pkg = spec.match(/^package:[^/]+\/(.+)$/)
        if (pkg) {
          const tail = `lib/${pkg[1]}`
          target = [...files].find((f) => f === tail || f.endsWith(`/${tail}`))
        } else if (!spec.startsWith('dart:')) target = first([join(dir, spec)])
      } else if (family === 'py') {
        const dots = spec.match(/^\.*/)![0].length
        const rest = spec.slice(dots).replaceAll('.', '/')
        const base = dots ? join(dir, `${'../'.repeat(dots - 1)}${rest}`) : rest
        target = first([`${base}.py`, `${base}/__init__.py`, join(dir, `${rest}.py`)])
      } else if (family === 'rs') {
        const crateRoot = path.includes('src/') ? path.slice(0, path.lastIndexOf('src/') + 3) : dir
        const stem = path.split('/').pop()!.replace('.rs', '')
        const own = ['mod', 'lib', 'main'].includes(stem) ? dir : join(dir, stem)
        target = first([join(own, `${spec}.rs`), join(own, `${spec}/mod.rs`), join(crateRoot, `${spec}.rs`), join(crateRoot, `${spec}/mod.rs`)])
      } else target = first([join(dir, spec)])
      if (target && target !== path) found.add(target)
    }
  }
  return [...found]
}
