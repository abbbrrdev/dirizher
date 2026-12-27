/** Пиксельные персонажи и мебель офиса: всё нарисовано прямоугольниками, без картинок. */
type Block = [x: number, y: number, w: number, h: number, color: string]

const rects = (blocks: Block[]) => blocks.map(([x, y, w, h, c], i) => <rect key={i} x={x} y={y} width={w} height={h} fill={c} />)

const SHIRTS = ['#6E9BD8', '#D9A55B', '#A99BD0', '#8C95A8', '#73B98A', '#D0807A', '#4FB3BF', '#C9C36A']
const HAIRS = ['#3A2A20', '#17151A', '#6B4226', '#B5652F', '#D8B25A', '#2B2B33']
const SKINS = ['#F1C7A3', '#E0AC82', '#C68863', '#F6D5B8']
const PANTS = '#2A3042'
const EYE = '#1B1F29'

export type Pose = 'work' | 'stand' | 'sit'

/** look 0–23 даёт разные сочетания причёски, одежды и аксессуаров. */
function body(look: number, pose: Pose): Block[] {
  const shirt = SHIRTS[look % 8]
  const hair = HAIRS[(look * 5 + 1) % 6]
  const skin = SKINS[(look * 3 + Math.floor(look / 8)) % 4]
  const style = look % 6
  const o: Block[] = [
    [8, 8, 24, 16, skin], [8, 0, 24, 8, hair],
    [12, 12, 4, 4, EYE], [24, 12, 4, 4, EYE], [16, 19, 8, 2, '#A8604E'],
  ]
  if (style === 1) o.push([4, 4, 4, 20, hair], [32, 4, 4, 20, hair]) // длинные волосы
  if (style === 2) o.push([14, -6, 12, 6, hair]) // пучок
  if (style === 3) o.push([6, -2, 28, 8, shirt], [28, 4, 12, 4, shirt]) // кепка
  if (style === 4) o.push([10, 10, 8, 8, '#2B2F3A'], [22, 10, 8, 8, '#2B2F3A'], [18, 12, 4, 2, '#2B2F3A'], [12, 12, 4, 4, '#CFE3FF'], [24, 12, 4, 4, '#CFE3FF']) // очки
  if (style === 5) o.push([4, 8, 4, 12, '#2B2F3A'], [32, 8, 4, 12, '#2B2F3A'], [6, -2, 28, 4, '#2B2F3A']) // наушники
  o.push([4, 24, 32, 20, shirt], [16, 24, 8, 4, skin])
  o.push([0, 28, 4, 12, skin], [36, 28, 4, 12, skin])
  if (pose === 'sit') o.push([8, 44, 24, 8, PANTS], [8, 52, 8, 8, PANTS], [24, 52, 8, 8, PANTS])
  return o
}

export function PixelMan({ look, pose, size }: { look: number; pose: Pose; size: number }) {
  return (
    <svg className={`pixel ${pose}`} width={(size * 2) / 3} height={size} viewBox="0 -8 40 68" shapeRendering="crispEdges" aria-hidden="true">
      {rects(body(look, pose))}
      {pose !== 'sit' && (
        <>
          <g className="leg a">{rects([[8, 44, 8, 14, PANTS], [6, 56, 10, 4, EYE]])}</g>
          <g className="leg b">{rects([[24, 44, 8, 14, PANTS], [24, 56, 10, 4, EYE]])}</g>
        </>
      )}
    </svg>
  )
}

/** Дирижёр: седой, во фраке с бабочкой и с палочкой — тот же образ, что на значке. */
export function PixelConductor({ active, size }: { active: boolean; size: number }) {
  const coat = '#23202B'
  const hair = '#D9D4CC'
  return (
    <svg className={`pixel conductor ${active ? 'work' : 'stand'}`} width={(size * 52) / 68} height={size} viewBox="-12 -8 52 68" shapeRendering="crispEdges" aria-hidden="true">
      {rects([
        [8, 8, 24, 16, '#F1C7A3'], [6, -2, 28, 10, hair], [10, -6, 18, 4, hair], [4, 4, 4, 12, hair], [32, 4, 4, 8, hair],
        [12, 12, 4, 4, EYE], [24, 12, 4, 4, EYE], [16, 19, 8, 2, '#A8604E'],
        [4, 24, 32, 20, coat], [14, 24, 12, 12, '#F4F0E6'], [14, 26, 4, 4, EYE], [22, 26, 4, 4, EYE], [18, 27, 4, 2, EYE],
        [16, 36, 8, 8, '#6B5B4A'], [18, 38, 4, 2, '#E0B45A'], [4, 24, 4, 20, '#E0B45A'], [32, 24, 4, 20, '#E0B45A'],
        [36, 28, 4, 12, '#F1C7A3'], [8, 44, 8, 14, coat], [24, 44, 8, 14, coat], [6, 56, 10, 4, EYE], [24, 56, 10, 4, EYE],
      ])}
      <g className="baton">{rects([[-2, 26, 6, 6, '#F1C7A3'], [-4, 22, 3, 4, '#F4F0E6'], [-7, 18, 3, 4, '#F4F0E6'], [-10, 14, 3, 4, '#F4F0E6'], [-2, 30, 6, 4, coat]])}</g>
    </svg>
  )
}

export function Plant({ className, size = 84 }: { className: string; size?: number }) {
  return (
    <svg className={className} width={(size * 3) / 4} height={size} viewBox="0 0 48 64" shapeRendering="crispEdges" aria-hidden="true">
      {rects([[10, 40, 28, 24, '#B8684A'], [6, 36, 36, 8, '#CF7C5A'], [20, 8, 8, 30, '#3F7A50'], [4, 14, 18, 10, '#4F9A64'], [26, 4, 18, 10, '#5CAE72'], [8, 0, 14, 10, '#5CAE72'], [26, 22, 18, 10, '#4F9A64']])}
    </svg>
  )
}

/** Окно с ночным городом. */
export function NightWindow() {
  const houses: Block[] = [[12, 36, 22, 36, '#232D4D'], [40, 54, 22, 54, '#232D4D'], [72, 28, 22, 28, '#232D4D'], [94, 46, 22, 46, '#232D4D']].flatMap(
    ([x, , w, h, c]) => [[x as number, 96 - (h as number), w as number, h as number, c as string], [(x as number) + 5, 102 - (h as number), 5, 5, '#E9C46A'], [(x as number) + 13, 114 - (h as number), 5, 5, '#E9C46A']] as Block[],
  )
  return (
    <svg className="night" width="130" height="111" viewBox="0 0 130 111" shapeRendering="crispEdges" aria-hidden="true">
      {rects([[0, 0, 130, 104, '#C9B89A'], [8, 8, 114, 88, '#141B33'], ...houses, [63, 8, 5, 88, '#C9B89A'], [8, 50, 114, 5, '#C9B89A'], [100, 16, 10, 10, '#EDEBD8'], [0, 104, 130, 7, '#A8977A']])}
    </svg>
  )
}
