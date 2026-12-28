// 2D isometric SVG of the same scene as Load3D (shared layout in loadLayout.ts). Used while
// three.js loads and on phones without WebGL. Flat-shaded boxes on a simple outline of the
// equipment; tap a box to name it.
import { useMemo } from 'react'
import { JACK_PARTS, UCART_PARTS, type Equipment } from './equipment'
import type { Box } from './fit'
import { layoutScene, PERSON_IN, type Placed, type ViewUnit } from './loadLayout'

const C = Math.cos(Math.PI / 6), SN = 0.5
// Viewed from the +x / +y corner: x and y run down-right and down-left, z up.
const P = (x: number, y: number, z: number) => [(x - y) * C, (x + y) * SN - z] as const
const pts = (list: (readonly [number, number])[]) => list.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')

interface Shade { top: string; side1: string; side2: string; stroke: string; dash?: boolean; width?: number }

// The three faces seen from the viewer's corner: top, +x face, +y face.
function IsoBox({ b, s, onClick }: { b: { x: number; y: number; z: number; l: number; w: number; h: number }; s: Shade; onClick?: () => void }) {
  const { x, y, z, l, w, h } = b
  const top = [P(x, y, z + h), P(x + l, y, z + h), P(x + l, y + w, z + h), P(x, y + w, z + h)]
  const fx = [P(x + l, y, z), P(x + l, y + w, z), P(x + l, y + w, z + h), P(x + l, y, z + h)]
  const fy = [P(x, y + w, z), P(x + l, y + w, z), P(x + l, y + w, z + h), P(x, y + w, z + h)]
  const common = { stroke: s.stroke, strokeWidth: s.width ?? 0.6, strokeLinejoin: 'round' as const, strokeDasharray: s.dash ? '3 2' : undefined }
  return (
    <g onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined}>
      <polygon points={pts(fx)} fill={s.side1} {...common} />
      <polygon points={pts(fy)} fill={s.side2} {...common} />
      <polygon points={pts(top)} fill={s.top} {...common} />
    </g>
  )
}

const CARD: Shade = { top: '#E2C79F', side1: '#CDAE80', side2: '#BC9C6E', stroke: '#5A4630' }
const PICKED: Shade = { top: '#F7EBD6', side1: '#EBD9BC', side2: '#DFCAA8', stroke: '#000', width: 1.2 }
const BAD: Shade = { top: '#FFFFFF', side1: '#F4F4F4', side2: '#E9E9E9', stroke: '#D70015', width: 1.2 }
const WOOD: Shade = { top: '#D6B57E', side1: '#C9A46B', side2: '#B48F57', stroke: '#8A6A3B' }
const STEEL: Shade = { top: '#B7BABE', side1: '#9A9DA1', side2: '#86898D', stroke: '#5F6266' }
const PERSON: Shade = { top: '#C4C4CA', side1: '#B4B4BA', side2: '#A2A2A8', stroke: '#8E8E93' }

function Equip({ equip, oy }: { equip: Equipment; oy: number }) {
  const { l, w, h } = equip.deck
  const line = (a: readonly [number, number], b: readonly [number, number], color: string, width = 2) =>
    <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={color} strokeWidth={width} strokeLinecap="round" />
  if (!equip.pallet) {
    const { handleH, wheelD, deckT } = UCART_PARTS
    const wheel = (y: number) => { const [cx, cy] = P(l / 2, oy + y, wheelD / 2); return <ellipse cx={cx} cy={cy} rx={wheelD * 0.45} ry={wheelD * 0.5} fill="#E8590C" stroke="#9A3A08" strokeWidth={0.6} /> }
    return (
      <g>
        {wheel(w - 2)}
        <IsoBox b={{ x: 0, y: oy, z: h - deckT, l, w, h: deckT }} s={STEEL} />
        {wheel(2)}
        {line(P(0.8, oy + 1.5, h), P(0.8, oy + 1.5, h + handleH), '#5F6266')}
        {line(P(0.8, oy + w - 1.5, h), P(0.8, oy + w - 1.5, h + handleH), '#5F6266')}
        {line(P(0.8, oy + 1.5, h + handleH), P(0.8, oy + w - 1.5, h + handleH), '#5F6266')}
      </g>
    )
  }
  const electric = equip.id === 'heavy'
  const cy = oy + w / 2
  const head = electric ? { l: 18, w: 26, h: 34 } : { l: 10, w: 14, h: 12 }
  const hx = -head.l - 1
  const headShade: Shade = electric
    ? { top: '#F5A33A', side1: '#F08C00', side2: '#1E1E21', stroke: '#000' }
    : { top: '#3B78D6', side1: '#1F5FBF', side2: '#184C99', stroke: '#0E2F66' }
  return (
    <g>
      <IsoBox b={{ x: hx, y: cy - head.w / 2, z: 2, l: head.l, w: head.w, h: head.h }} s={headShade} />
      {line(P(hx + head.l / 2, cy, 2 + head.h), P(electric ? hx - 10 : hx - 16, cy, 50), electric ? '#1E1E21' : '#1E1E21', 2.4)}
      <IsoBox b={{ x: 0, y: oy, z: 0, l, w, h }} s={WOOD} />
      {/* fork tips showing at the far end of the pallet */}
      {[cy - JACK_PARTS.forkW / 2, cy + JACK_PARTS.forkW / 2 - JACK_PARTS.forkBladeW].map(y => (
        <polygon key={y} points={pts([P(l, y, 1.2), P(l, y + JACK_PARTS.forkBladeW, 1.2), P(l, y + JACK_PARTS.forkBladeW, 3.2), P(l, y, 3.2)])}
          fill={electric ? '#1E1E21' : '#1F5FBF'} />
      ))}
    </g>
  )
}

// The same 5'9" grey mannequin as the 3D view, from simple blocks: legs, torso, arms, head.
function IsoPerson({ x, y }: { x: number; y: number }) {
  const k = PERSON_IN / 69
  const LEG: Shade = { top: '#AEAEB4', side1: '#9D9DA4', side2: '#8C8C93', stroke: '#7C7C82', width: 0.4 }
  const part = (dx: number, z: number, l: number, w: number, h: number, s: Shade = { ...PERSON, width: 0.4 }) =>
    <IsoBox b={{ x: x + dx * k - (l * k) / 2, y: y - (w * k) / 2, z: z * k, l: l * k, w: w * k, h: h * k }} s={s} />
  const [hx, hy] = P(x, y, 64.6 * k)
  return (
    <g>
      {part(-3.9, 0, 5.4, 6, 35, LEG)}
      {part(-10.3, 30, 4, 4, 26.5)}
      {part(3.9, 0, 5.4, 6, 35, LEG)}
      {part(0, 35, 15, 8.5, 22)}
      {part(10.3, 30, 4, 4, 26.5)}
      {part(0, 57, 4.4, 4.4, 4)}
      <ellipse cx={hx} cy={hy} rx={3.9 * k * C * 1.25} ry={4.6 * k} fill={PERSON.top} stroke={PERSON.stroke} strokeWidth={0.4} />
    </g>
  )
}

export interface LoadIsoProps {
  units: ViewUnit[]
  unplaced: Box[]
  label: (boxId: string) => string
  selected?: string | null
  lowConf?: Set<string>
  onSelect?: (boxId: string | null) => void
  selectedUnit?: number | null
  onSelectUnit?: (unit: number | null) => void
  person?: boolean
  height?: number
  description: string
}

export default function LoadIso(props: LoadIsoProps) {
  const { units, unplaced, label, selected, lowConf, onSelect, selectedUnit, onSelectUnit, person = true, height = 280, description } = props
  const scene = useMemo(() => layoutScene(units, unplaced, person), [units, unplaced, person])

  // Painter's order: farther (smaller x + y) and lower first.
  const draw = useMemo(() => {
    type Item = { key: string; depth: number; el: JSX.Element }
    const items: Item[] = []
    const depth = (b: { x: number; y: number; z: number; l: number; w: number; h: number }) => (b.x + b.l / 2) + (b.y + b.w / 2) + (b.z + b.h / 2) * 0.01
    scene.units.forEach((u, i) => items.push({
      key: `eq${i}`, depth: -1e6 + u.y,
      el: (
        <g key={`eq${i}`} onClick={() => { onSelect?.(null); onSelectUnit?.(selectedUnit === i ? null : i) }} style={{ cursor: 'pointer' }}>
          {selectedUnit === i && <polygon points={pts([P(-1, u.y - 1, 0), P(u.equip.deck.l + 1, u.y - 1, 0), P(u.equip.deck.l + 1, u.y + u.equip.deck.w + 1, 0), P(-1, u.y + u.equip.deck.w + 1, 0)])} fill="#0A84FF" opacity={0.35} />}
          <Equip equip={u.equip} oy={u.y} />
        </g>
      ),
    }))
    const box = (b: Placed, s: Shade, bad = false) => ({
      key: b.id, depth: depth(b) + (bad ? 1e5 : 0),
      el: <IsoBox key={b.id} b={b} s={selected === b.id ? PICKED : s} onClick={() => { onSelectUnit?.(null); onSelect?.(selected === b.id ? null : b.id) }} />,
    })
    for (const b of scene.boxes) items.push(box(b, lowConf?.has(b.id) ? { ...CARD, dash: true } : CARD))
    for (const b of scene.outside) items.push(box(b, BAD, true))
    if (person) {
      items.push({ key: 'person', depth: -1e6 - 1, el: <IsoPerson key="person" x={scene.person.x} y={scene.person.y} /> })
    }
    return items.sort((a, b) => a.depth - b.depth)
  }, [scene, selected, lowConf, onSelect, selectedUnit, onSelectUnit, person])

  const { minX, maxX, minY, maxY, maxZ } = scene.bounds
  const corners = [P(minX, minY, 0), P(maxX, minY, 0), P(minX, maxY, 0), P(maxX, maxY, 0), P(minX, minY, maxZ), P(maxX, minY, maxZ), P(minX, maxY, maxZ), P(maxX, maxY, maxZ)]
  const xs = corners.map(c => c[0]), ys = corners.map(c => c[1])
  const pad = 8
  const vb = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...ys) - Math.min(...ys) + 2 * pad]

  // About 12 px on screen whatever the scene size. The SVG fits the panel (~330 px wide, `height`
  // tall), so its scale is set by whichever side is tighter.
  const fontSize = 12 / Math.min(330 / vb[2], height / vb[3])

  // Labels on boxes with nothing on top (and the selected one).
  const labels = [...scene.boxes.filter(b => !scene.covered.has(b.id) || b.id === selected), ...scene.outside].map(b => {
    const [x, y] = P(b.x + b.l / 2, b.y + b.w / 2, b.z + b.h)
    return <text key={b.id} x={x} y={y} className={`iso-label ${scene.outside.includes(b) ? 'bad' : ''}`} fontSize={fontSize} strokeWidth={fontSize / 4} textAnchor="middle" dominantBaseline="middle"
      onClick={() => onSelect?.(selected === b.id ? null : b.id)}>{label(b.id)}</text>
  })

  return (
    <svg className="load-iso" style={{ height }} viewBox={vb.join(' ')} role="img" aria-label={description}
      onClick={e => { if (e.target === e.currentTarget) { onSelect?.(null); onSelectUnit?.(null) } }}>
      {draw.map(d => d.el)}
      {labels}
    </svg>
  )
}
