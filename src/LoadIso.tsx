// 2D isometric SVG of the same scene as Load3D (shared layout in loadLayout.ts). Used while
// three.js loads and on phones without WebGL. Flat-shaded boxes on a simple outline of the
// equipment; tap a box to name it.
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import ZoomButtons, { doubleTapper, ZOOM } from './ZoomButtons'
import { JACK_PARTS, UCART_PARTS, type Equipment } from './equipment'
import type { Box } from './fit'
import { layoutScene, PERSON_IN, type CargoView, type Placed, type ViewUnit } from './loadLayout'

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

// A vehicle's cargo space: floor, the two far walls see-through, and the outline of the space.
function CargoIso({ c, oy }: { c: CargoView; oy: number }) {
  const H = c.openTop ? Math.max(c.h, 6) : c.h
  const { l, w } = c
  const line = (a: readonly [number, number], b: readonly [number, number]) =>
    <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#636366" strokeWidth={0.8} strokeDasharray="3 2" />
  return (
    <g>
      <IsoBox b={{ x: 0, y: oy, z: -0.6, l, w, h: 0.6 }} s={{ top: '#D1D1D6', side1: '#C7C7CC', side2: '#BDBDC2', stroke: '#8E8E93' }} />
      <polygon points={pts([P(0, oy, 0), P(0, oy + w, 0), P(0, oy + w, H), P(0, oy, H)])} fill="#AEB4BC" opacity={0.25} stroke="#8E8E93" strokeWidth={0.6} />
      <polygon points={pts([P(0, oy, 0), P(l, oy, 0), P(l, oy, H), P(0, oy, H)])} fill="#AEB4BC" opacity={0.25} stroke="#8E8E93" strokeWidth={0.6} />
      {c.wells && [oy, oy + w - (w - c.wells) / 2].map(y => <IsoBox key={y} b={{ x: l / 2 - 17, y, z: 0, l: 34, w: (w - c.wells!) / 2, h: 10 }} s={STEEL} />)}
      {line(P(l, oy, H), P(l, oy + w, H))}{line(P(0, oy + w, H), P(l, oy + w, H))}
      {line(P(l, oy + w, 0), P(l, oy + w, H))}{line(P(l, oy, 0), P(l, oy, H))}{line(P(0, oy + w, 0), P(0, oy + w, H))}
    </g>
  )
}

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
          {u.equip.cargo ? <CargoIso c={u.equip.cargo} oy={u.y - u.equip.overhang.y0} /> : <Equip equip={u.equip as Equipment} oy={u.y} />}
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

  // Zoom: scale 1..ZOOM.max around a centre (viewBox units), the view kept inside the load.
  const [z, setZ] = useState({ s: 1, cx: vb[0] + vb[2] / 2, cy: vb[1] + vb[3] / 2 })
  const base = vb.join(' ')
  useEffect(() => setZ({ s: 1, cx: vb[0] + vb[2] / 2, cy: vb[1] + vb[3] / 2 }), [base]) // new scene: back to the fitted view (eslint-disable-line react-hooks/exhaustive-deps)
  const clampZ = (s: number, cx: number, cy: number) => {
    const sc = Math.max(ZOOM.min, Math.min(ZOOM.max, s))
    const hw = vb[2] / sc / 2, hh = vb[3] / sc / 2
    return { s: sc, cx: Math.max(vb[0] + hw, Math.min(vb[0] + vb[2] - hw, cx)), cy: Math.max(vb[1] + hh, Math.min(vb[1] + vb[3] - hh, cy)) }
  }
  const view = [z.cx - vb[2] / z.s / 2, z.cy - vb[3] / z.s / 2, vb[2] / z.s, vb[3] / z.s]
  const svgRef = useRef<SVGSVGElement>(null)
  // A screen point -> viewBox coordinates.
  const toView = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect()
    const k = Math.max(view[2] / r.width, view[3] / r.height) // preserveAspectRatio "meet"
    return { x: z.cx + (clientX - r.left - r.width / 2) * k, y: z.cy + (clientY - r.top - r.height / 2) * k, k }
  }
  // Zoom by f keeping the point p (viewBox coords) under the finger.
  const zoomAt = (f: number, p?: { x: number; y: number }) => setZ(cur => {
    const s = Math.max(ZOOM.min, Math.min(ZOOM.max, cur.s * f))
    const q = p ?? { x: cur.cx, y: cur.cy }
    return clampZ(s, q.x - (q.x - cur.cx) * (cur.s / s), q.y - (q.y - cur.cy) * (cur.s / s))
  })
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.002), toView(e.clientX, e.clientY)) }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const moved = useRef({ start: { x: 0, y: 0 }, far: false })
  const home = () => setZ({ s: 1, cx: vb[0] + vb[2] / 2, cy: vb[1] + vb[3] / 2 })
  const tap = useMemo(() => doubleTapper(home), [base]) // eslint-disable-line react-hooks/exhaustive-deps
  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 1) moved.current = { start: { x: e.clientX, y: e.clientY }, far: false }
    tap.onPointerDown(e)
  }
  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    if (Math.hypot(e.clientX - moved.current.start.x, e.clientY - moved.current.start.y) >= ZOOM.tapSlopPx) moved.current.far = true
    const pts0 = [...pointers.current.values()]
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts1 = [...pointers.current.values()]
    if (pts1.length === 1) { // drag: pan
      const { k } = toView(e.clientX, e.clientY)
      setZ(cur => clampZ(cur.s, cur.cx - (e.clientX - prev.x) * k, cur.cy - (e.clientY - prev.y) * k))
    } else if (pts1.length === 2) { // pinch: zoom around the midpoint
      const d0 = Math.hypot(pts0[0].x - pts0[1].x, pts0[0].y - pts0[1].y), d1 = Math.hypot(pts1[0].x - pts1[1].x, pts1[0].y - pts1[1].y)
      if (d0 > 0) zoomAt(d1 / d0, toView((pts1[0].x + pts1[1].x) / 2, (pts1[0].y + pts1[1].y) / 2))
    }
  }
  const onUp = (e: RPointerEvent<SVGSVGElement>) => { pointers.current.delete(e.pointerId); tap.onPointerUp(e) }

  // About 12 px on screen whatever the scene size or zoom. The SVG fits the panel (~330 px wide,
  // `height` tall), so its scale is set by whichever side is tighter.
  const fontSize = 12 / Math.min(330 / vb[2], height / vb[3]) / z.s

  // Labels on boxes with nothing on top (and the selected one).
  const labels = [...scene.boxes.filter(b => !scene.covered.has(b.id) || b.id === selected), ...scene.outside].map(b => {
    const [x, y] = P(b.x + b.l / 2, b.y + b.w / 2, b.z + b.h)
    return <text key={b.id} x={x} y={y} className={`iso-label ${scene.outside.includes(b) ? 'bad' : ''}`} fontSize={fontSize} strokeWidth={fontSize / 4} textAnchor="middle" dominantBaseline="middle"
      onClick={() => onSelect?.(selected === b.id ? null : b.id)}>{label(b.id)}</text>
  })

  return (
    <div className="load-iso-wrap" style={{ height }}>
      <svg ref={svgRef} className="load-iso" style={{ height }} viewBox={view.join(' ')} role="img" aria-label={description}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onClickCapture={e => { if (moved.current.far) { e.stopPropagation(); moved.current.far = false } }} // a drag, not a tap
        onClick={e => { if (e.target === e.currentTarget) { onSelect?.(null); onSelectUnit?.(null) } }}>
        {draw.map(d => d.el)}
        {labels}
      </svg>
      <ZoomButtons onIn={() => zoomAt(ZOOM.step)} onOut={() => zoomAt(1 / ZOOM.step)} onFit={home}
        canIn={z.s < ZOOM.max - 0.01} canOut={z.s > ZOOM.min + 0.01} />
    </div>
  )
}
