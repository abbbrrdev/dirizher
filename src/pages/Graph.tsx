import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationNodeDatum } from 'd3-force'
import { useEffect, useRef, useState } from 'react'
import { api, type Entry } from '../api'
import { iconUrl } from '../icons'
import { useStore } from '../store'
import { findImports, isCode } from './imports'

interface Node extends SimulationNodeDatum { id: string; name: string; dir: boolean; parent: string; group: string; r: number; inside: number; phase: number }
interface Link { source: Node; target: Node; kind: 'tree' | 'import' }

const PALETTE = ['#6E9BD8', '#73B98A', '#D9A55B', '#C586C0', '#4FB3BF', '#E07A72', '#C9C36A', '#9D8DF1', '#F28FAD', '#8FBF5A']
const LIMIT = 700
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/')

const images = new Map<string, HTMLImageElement>()
function icon(url: string) {
  let img = images.get(url)
  if (!img) {
    img = new Image()
    img.src = url
    images.set(url, img)
  }
  return img.complete && img.naturalWidth ? img : null
}

/** Всё, что живёт между кадрами и не должно перерисовывать React. */
function createScene() {
  return {
    nodes: [] as Node[],
    links: [] as Link[],
    sim: null as Simulation<Node, Link> | null,
    cam: { x: 0, y: 0, k: 1 },
    size: { w: 900, h: 600 },
    hover: null as Node | null,
    drag: null as { node: Node | null; x: number; y: number; moved: boolean } | null,
    edited: new Set<string>(),
    changed: new Set<string>(),
    found: new Set<string>(),
    touched: false,
  }
}
type Scene = ReturnType<typeof createScene>

function fit(s: Scene) {
  if (!s.nodes.length) return
  const xs = s.nodes.map((n) => n.x!)
  const ys = s.nodes.map((n) => n.y!)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  s.cam = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.min(2, (s.size.w - 80) / (x1 - x0 || 1), (s.size.h - 80) / (y1 - y0 || 1)) }
}

function zoomAt(s: Scene, factor: number, px = s.size.w / 2, py = s.size.h / 2) {
  const k = Math.min(5, Math.max(0.12, s.cam.k * factor))
  const dx = px - s.size.w / 2
  const dy = py - s.size.h / 2
  s.cam = { x: s.cam.x + dx / s.cam.k - dx / k, y: s.cam.y + dy / s.cam.k - dy / k, k }
}

/** Положение на экране: лёгкое «дыхание», чтобы граф не стоял мёртво. */
function at(n: Node, t: number): [number, number] {
  if (n.fx != null) return [n.x!, n.y!]
  return [n.x! + Math.sin(t / 1100 + n.phase) * 2.2, n.y! + Math.cos(t / 1400 + n.phase * 1.7) * 2.2]
}

function draw(s: Scene, ctx: CanvasRenderingContext2D, t: number, motion: boolean) {
  const { w, h } = s.size
  const { x, y, k } = s.cam
  const ratio = window.devicePixelRatio || 1
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, w, h)

  // фоновая сетка из точек двигается вместе с камерой
  const step = 36 * k < 18 ? 72 * k : 36 * k
  ctx.fillStyle = '#ffffff12'
  for (let gx = (w / 2 - x * k) % step; gx < w; gx += step)
    for (let gy = (h / 2 - y * k) % step; gy < h; gy += step) ctx.fillRect(gx, gy, 1.5, 1.5)

  ctx.translate(w / 2, h / 2)
  ctx.scale(k, k)
  ctx.translate(-x, -y)
  const time = motion ? t : 0
  const near = new Set<Node>()
  if (s.hover) {
    near.add(s.hover)
    for (const l of s.links) {
      if (l.source === s.hover) near.add(l.target)
      if (l.target === s.hover) near.add(l.source)
    }
  }
  const dim = (n: Node) => (s.hover ? !near.has(n) : s.found.size > 0 && !s.found.has(n.id))

  for (const l of s.links) {
    const [ax, ay] = at(l.source, time)
    const [bx, by] = at(l.target, time)
    const hot = s.hover && (l.source === s.hover || l.target === s.hover)
    const live = s.edited.has(l.target.id) || s.edited.has(l.source.id)
    const color = live ? '#8BB8F5' : PALETTE_OF(l.target.group)
    ctx.globalAlpha = s.hover ? (hot ? 1 : 0.07) : l.kind === 'tree' ? 0.34 : 0.55
    ctx.strokeStyle = color
    ctx.lineWidth = (hot ? 2 : l.kind === 'tree' ? 1.4 : 1) / Math.max(k, 0.7)
    // связи импортов изогнуты и пунктирны, чтобы отличаться от структуры папок
    const cx = (ax + bx) / 2 + (l.kind === 'import' ? (by - ay) * 0.18 : 0)
    const cy = (ay + by) / 2 - (l.kind === 'import' ? (bx - ax) * 0.18 : 0)
    ctx.setLineDash(l.kind === 'import' ? [5, 5] : [])
    ctx.lineDashOffset = l.kind === 'import' ? -time / 60 : 0
    ctx.beginPath()
    ctx.moveTo(ax, ay)
    ctx.quadraticCurveTo(cx, cy, bx, by)
    ctx.stroke()
    if (motion && (live || hot || l.kind === 'import')) {
      const p = (t / (live ? 900 : 2600) + l.target.phase) % 1
      const q = 1 - p
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(q * q * ax + 2 * q * p * cx + p * p * bx, q * q * ay + 2 * q * p * cy + p * p * by, live ? 3 : 2, 0, 7)
      ctx.fill()
    }
  }
  ctx.setLineDash([])

  for (const n of s.nodes) {
    const [nx, ny] = at(n, time)
    const color = n.id === '' ? '#E6E7EA' : PALETTE_OF(n.group)
    const edited = s.edited.has(n.id)
    const changed = s.changed.has(n.id)
    ctx.globalAlpha = dim(n) ? 0.16 : 1

    if (edited || changed) {
      const pulse = motion ? (t / 1400 + n.phase) % 1 : 0.4
      ctx.strokeStyle = edited ? '#8BB8F5' : '#D9A55B'
      ctx.lineWidth = 2
      ctx.globalAlpha *= 1 - pulse
      ctx.beginPath()
      ctx.arc(nx, ny, n.r + 3 + pulse * 14, 0, 7)
      ctx.stroke()
      ctx.globalAlpha = dim(n) ? 0.16 : 1
    }

    ctx.beginPath()
    ctx.arc(nx, ny, n.r, 0, 7)
    ctx.fillStyle = n.dir ? color + '2E' : '#1D1F24'
    ctx.fill()
    ctx.lineWidth = n === s.hover ? 3 : n.dir ? 2 : 1.4
    ctx.strokeStyle = edited ? '#8BB8F5' : changed ? '#D9A55B' : color
    ctx.stroke()
    const img = icon(n.id === '' ? '/logo.png' : iconUrl(n.id, n.dir))
    const side = n.r * 1.25
    if (img && n.id === '') {
      ctx.save()
      ctx.beginPath()
      ctx.arc(nx, ny, n.r - 1, 0, 7)
      ctx.clip()
      ctx.drawImage(img, nx - n.r * 1.15, ny - n.r * 1.15, n.r * 2.3, n.r * 2.3)
      ctx.restore()
    } else if (img) ctx.drawImage(img, nx - side / 2, ny - side / 2, side, side)

    // подписи: папки всегда, файлы при приближении, чтобы не было каши
    if (n.dir || k > 1.05 || edited || changed || near.has(n) || s.found.has(n.id) || s.nodes.length < 45) {
      const size = (n.dir ? 12 : 10.5) / Math.min(Math.max(k, 0.75), 1.6)
      ctx.font = `${n.dir ? 600 : 400} ${size}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#16171A'
      const label = n.inside ? `${n.name}  +${n.inside}` : n.name
      ctx.strokeText(label, nx, ny + n.r + size + 2)
      ctx.fillStyle = n.dir ? '#EDEEF0' : '#B9BDC6'
      ctx.fillText(label, nx, ny + n.r + size + 2)
    }
  }
  ctx.globalAlpha = 1
}

const groupColors = new Map<string, string>()
const PALETTE_OF = (group: string) => groupColors.get(group) ?? '#8B9099'

export function Graph() {
  const { project, git, agents } = useStore()
  const [entries, setEntries] = useState<Entry[]>([])
  const [collapsed, setCollapsed] = useState<Set<string> | null>(null)
  const [imports, setImports] = useState<[string, string][]>([])
  const [showImports, setShowImports] = useState(true)
  const [query, setQuery] = useState('')
  const [tip, setTip] = useState('')
  const [groups, setGroups] = useState<string[]>([])
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const scene = useRef<Scene>(createScene())

  useEffect(() => {
    let cancelled = false
    void api.tree().then((list) => !cancelled && setEntries(list))
    return () => void (cancelled = true)
  }, [project?.path, git?.changes.length])

  // большие проекты открываются свёрнутыми на втором уровне
  useEffect(() => {
    if (collapsed || !entries.length) return
    setCollapsed(new Set(entries.length > 140 ? entries.filter((e) => e.dir && e.path.includes('/')).map((e) => e.path) : []))
  }, [entries, collapsed])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const files = entries.filter((e) => !e.dir)
      const all = new Set(files.map((e) => e.path))
      const found: [string, string][] = []
      for (const f of files.filter((e) => isCode(e.path)).slice(0, 300)) {
        const text = await api.readFile(f.path).catch(() => '')
        if (cancelled) return
        for (const to of findImports(f.path, text, all)) found.push([f.path, to])
      }
      setImports(found)
    })()
    return () => void (cancelled = true)
  }, [entries])

  useEffect(() => {
    const s = scene.current
    s.edited = new Set(agents.flatMap((a) => a.edits))
    s.changed = new Set(git?.changes.map((c) => c.path))
  }, [agents, git])

  // пересборка узлов; старые координаты сохраняются, чтобы картинка не прыгала
  useEffect(() => {
    if (!collapsed) return
    const s = scene.current
    const old = new Map(s.nodes.map((n) => [n.id, n]))
    const top = [...new Set(entries.filter((e) => e.dir && !e.path.includes('/')).map((e) => e.path))]
    groupColors.clear()
    top.forEach((g, i) => groupColors.set(g, PALETTE[i % PALETTE.length]))
    setGroups(top)

    const hiddenBy = (path: string) => {
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i++) {
        const dir = parts.slice(0, i).join('/')
        if (collapsed.has(dir)) return dir
      }
      return null
    }
    const count = new Map<string, number>()
    const children = new Map<string, number>()
    for (const e of entries) {
      const by = hiddenBy(e.path)
      if (by) count.set(by, (count.get(by) ?? 0) + 1)
      else children.set(parentOf(e.path), (children.get(parentOf(e.path)) ?? 0) + 1)
    }
    const shown = entries.filter((e) => !hiddenBy(e.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length).slice(0, LIMIT)
    const make = (id: string, dir: boolean): Node => {
      const prev = old.get(id)
      const near = old.get(parentOf(id))
      const phase = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 628, 7) / 100
      return {
        id, dir, phase,
        name: id === '' ? (project?.name ?? '') : id.split('/').pop()!,
        parent: parentOf(id),
        group: id.includes('/') || dir ? id.split('/')[0] : '',
        r: id === '' ? 26 : dir ? Math.min(22, 13 + Math.sqrt(children.get(id) ?? count.get(id) ?? 0) * 1.8) : 10,
        inside: collapsed.has(id) ? (count.get(id) ?? 0) : 0,
        x: prev?.x ?? (near?.x ?? 0) + Math.cos(phase) * 40,
        y: prev?.y ?? (near?.y ?? 0) + Math.sin(phase) * 40,
      }
    }
    const nodes = [make('', true), ...shown.map((e) => make(e.path, e.dir))]
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const links: Link[] = nodes.slice(1).filter((n) => byId.has(n.parent)).map((n) => ({ source: byId.get(n.parent)!, target: n, kind: 'tree' }))
    if (showImports)
      for (const [a, b] of imports) if (byId.has(a) && byId.has(b)) links.push({ source: byId.get(a)!, target: byId.get(b)!, kind: 'import' })

    s.sim?.stop()
    s.nodes = nodes
    s.links = links
    s.hover = null
    s.sim = forceSimulation<Node>(nodes)
      .force('link', forceLink<Node, Link>(links.slice()).distance((l) => (l.kind === 'import' ? 130 : l.target.dir ? 105 : 58)).strength((l) => (l.kind === 'import' ? 0.03 : 0.7)))
      .force('charge', forceManyBody<Node>().strength((n) => (n.dir ? -420 : -130)).distanceMax(520))
      .force('collide', forceCollide<Node>((n) => n.r + 9))
      .force('x', forceX<Node>(0).strength(0.035))
      .force('y', forceY<Node>(0).strength(0.055))
      .stop()
    if (!old.size) {
      s.sim.tick(220)
      fit(s)
      s.sim.alpha(0.15)
    } else s.sim.alpha(0.5)
  }, [entries, collapsed, imports, showImports, project?.name])

  useEffect(() => {
    const s = scene.current
    const el = canvas.current!
    const ctx = el.getContext('2d')!
    const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const resize = () => {
      const ratio = window.devicePixelRatio || 1
      s.size = { w: box.current!.clientWidth, h: box.current!.clientHeight }
      el.width = s.size.w * ratio
      el.height = s.size.h * ratio
      if (!s.touched) fit(s)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(box.current!)
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      s.touched = true
      const r = el.getBoundingClientRect()
      // щипок на трекпаде приходит с ctrlKey; два пальца двигают картину; колесо мыши приближает
      if (e.ctrlKey || e.metaKey) zoomAt(s, Math.exp(-e.deltaY / 100), e.clientX - r.left, e.clientY - r.top)
      else if (e.deltaX !== 0 || Math.abs(e.deltaY) < 40) {
        s.cam.x += e.deltaX / s.cam.k
        s.cam.y += e.deltaY / s.cam.k
      } else zoomAt(s, e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    let frame = 0
    const loop = (t: number) => {
      if (s.sim && s.sim.alpha() > s.sim.alphaMin()) s.sim.tick()
      draw(s, ctx, t, motion)
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      el.removeEventListener('wheel', wheel)
      s.sim?.stop()
    }
  }, [])

  const world = (e: React.PointerEvent | React.MouseEvent) => {
    const s = scene.current
    const r = canvas.current!.getBoundingClientRect()
    return [(e.clientX - r.left - s.size.w / 2) / s.cam.k + s.cam.x, (e.clientY - r.top - s.size.h / 2) / s.cam.k + s.cam.y]
  }
  const pick = (e: React.PointerEvent) => {
    const [x, y] = world(e)
    return scene.current.nodes.findLast((n) => Math.hypot(n.x! - x, n.y! - y) <= n.r + 4) ?? null
  }

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    canvas.current!.setPointerCapture(e.pointerId)
    scene.current.drag = { node: pick(e), x: e.clientX, y: e.clientY, moved: false }
  }
  const move = (e: React.PointerEvent) => {
    const s = scene.current
    const d = s.drag
    if (!d) {
      s.hover = pick(e)
      setTip(s.hover?.id ?? '')
      canvas.current!.style.cursor = s.hover ? 'pointer' : 'grab'
      return
    }
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    d.moved = s.touched = true
    canvas.current!.style.cursor = 'grabbing'
    if (d.node) {
      const [x, y] = world(e)
      d.node.fx = d.node.x = x
      d.node.fy = d.node.y = y
      s.sim?.alphaTarget(0.3).alpha(Math.max(s.sim.alpha(), 0.3))
    } else {
      s.cam.x -= dx / s.cam.k
      s.cam.y -= dy / s.cam.k
      d.x = e.clientX
      d.y = e.clientY
    }
  }
  const up = () => {
    const s = scene.current
    const d = s.drag
    s.drag = null
    if (!d) return
    canvas.current!.style.cursor = 'grab'
    s.sim?.alphaTarget(0)
    if (d.node && d.moved) {
      d.node.fx = d.node.fy = null
      return
    }
    if (d.moved || !d.node) return
    const n = d.node
    if (n.dir && n.id) {
      const next = new Set(collapsed)
      if (!next.delete(n.id)) next.add(n.id)
      setCollapsed(next)
    } else if (!n.dir) useStore.setState({ view: 'files', openFile: n.id })
  }

  const search = (text: string) => {
    setQuery(text)
    const s = scene.current
    const q = text.trim().toLowerCase()
    s.found = new Set(q ? s.nodes.filter((n) => n.name.toLowerCase().includes(q)).map((n) => n.id) : [])
    const first = s.nodes.find((n) => s.found.has(n.id))
    if (first) {
      s.touched = true
      s.cam = { x: first.x!, y: first.y!, k: Math.max(s.cam.k, 1.2) }
    }
  }
  const zoom = (factor: number) => {
    scene.current.touched = true
    zoomAt(scene.current, factor)
  }
  const files = entries.filter((e) => !e.dir).length

  return (
    <div className="page">
      <div className="bar">
        <b>Граф проекта</b>
        <span className="muted">{files} файлов, {entries.length - files} папок · {imports.length} связей</span>
        <span className="grow" />
        <input value={query} placeholder="Найти файл" onChange={(e) => search(e.target.value)} />
        <button className={showImports ? 'b on' : 'b'} aria-pressed={showImports} onClick={() => setShowImports(!showImports)}>Импорты</button>
        <button className="b" onClick={() => setCollapsed(new Set(collapsed?.size ? [] : entries.filter((e) => e.dir).map((e) => e.path)))}>{collapsed?.size ? 'Развернуть всё' : 'Свернуть папки'}</button>
        <button className="b" aria-label="Отдалить" onClick={() => zoom(1 / 1.3)}>−</button>
        <button className="b" aria-label="Приблизить" onClick={() => zoom(1.3)}>+</button>
        <button className="b" onClick={() => fit(scene.current)}>Вписать</button>
      </div>
      <div className="graph" ref={box}>
        <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          onPointerLeave={() => { scene.current.hover = null; setTip('') }}
          onDoubleClick={(e) => { const [x, y] = world(e); if (!scene.current.nodes.some((n) => Math.hypot(n.x! - x, n.y! - y) <= n.r + 4)) fit(scene.current) }} />
        <div className="graph-legend">
          {groups.map((g) => <span key={g}><i style={{ background: PALETTE_OF(g) }} />{g}</span>)}
          <span><i style={{ background: '#8BB8F5' }} />правит агент</span>
          <span><i style={{ background: '#D9A55B' }} />изменён</span>
        </div>
        <div className="graph-hint">{tip || 'Тяните фон, чтобы двигаться · колесо или щипок — масштаб · клик по папке сворачивает'}</div>
      </div>
    </div>
  )
}
