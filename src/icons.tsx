import map from './fileicons.json'

const table = map as unknown as {
  file: string; folder: string; open: string
  ext: Record<string, string>; names: Record<string, string>; dirs: Record<string, string>; dirsOpen: Record<string, string>
}

/** Значок по имени файла или папки: сначала точное имя, затем самое длинное расширение. */
export function iconName(path: string, dir: boolean, open = false): string {
  const name = path.split('/').pop()!.toLowerCase()
  if (dir) return (open ? table.dirsOpen[name] : table.dirs[name]) ?? (open ? table.open : table.folder)
  if (table.names[name]) return table.names[name]
  const parts = name.split('.')
  for (let i = 1; i < parts.length; i++) {
    const hit = table.ext[parts.slice(i).join('.')]
    if (hit) return hit
  }
  return table.file
}

export const iconUrl = (path: string, dir: boolean, open = false) => `/fileicons/${iconName(path, dir, open)}.svg`

export function FileIcon({ path, dir = false, open = false }: { path: string; dir?: boolean; open?: boolean }) {
  return <img className="fi" src={iconUrl(path, dir, open)} alt="" draggable={false} />
}
