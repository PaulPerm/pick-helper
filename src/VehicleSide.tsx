// 2D fallback for "Will it fit?": each vehicle as a side-profile silhouette (SVG) built from the
// same model parts as the 3D view (src/vehicleModels.ts), with the packed boxes inside the cargo
// outline. One row per trip; items that don't fit sit in a red row below. Used while three.js
// loads and on phones without WebGL. Zoom 1x-2.5x, drag to pan, double-tap to reset.
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import ZoomButtons, { doubleTapper, ZOOM } from './ZoomButtons'
import type { Box } from './fit'
import type { ViewUnit } from './loadLayout'
import { PERSON_IN } from './loadLayout'
import type { Mat, Part, VehicleModel } from './vehicleModels'

const FILL: Record<Mat, string> = {
  paint: '#DADDE2', shell: '#E4E6EA', glass: '#2C3A47', tire: '#1E1E21', rim: '#B7BABE', metal: '#8E8E93', deck: '#A2A2A8', head: '#FFF7D6', tail: '#C8000F', trim: '#18181A', grille: '#0E0F11', brake: '#6E7075',
}
const ROW_GAP = 30

function PartSvg({ p, floorH, enclosed, near, paint }: { p: Part; floorH: number; enclosed: boolean; near: boolean; paint?: string }) {
  const Y = (z: number) => -(z + floorH) // SVG y: up is negative, ground at 0
  const see = (p.mat === 'shell' && enclosed) || (near && p.mat !== 'tire' && p.mat !== 'rim')
  const fill = (p.mat === 'paint' || p.mat === 'shell') && paint ? paint : FILL[p.mat]
  const style = { fill, fillOpacity: see ? 0.25 : p.mat === 'glass' ? 0.7 : 1, stroke: '#8E8E93', strokeWidth: 0.6, strokeOpacity: see ? 0.6 : 1 }
  if (p.kind === 'box') return <rect x={p.x} y={Y(p.z + p.h)} width={p.l} height={p.h} {...style} />
  if (p.kind === 'profile') {
    const ring = (pts: [number, number][]) => 'M' + pts.map(([x, z]) => `${x},${Y(z)}`).join('L') + 'Z'
    return <path d={[p.points, ...(p.holes ?? [])].map(ring).join(' ')} fillRule="evenodd" {...style} />
  }
  if (p.kind === 'plate') return <line x1={p.a[0]} y1={Y(p.a[1])} x2={p.b[0]} y2={Y(p.b[1])} stroke={FILL[p.mat]} strokeOpacity={see ? 0.4 : 1} strokeWidth={Math.max(1.5, p.t)} strokeLinecap="round" />
  if (p.kind === 'beam') return <line x1={p.a[0]} y1={Y(p.a[2])} x2={p.b[0]} y2={Y(p.b[2])} stroke={FILL[p.mat]} strokeWidth={p.t} strokeLinecap="round" />
  if (p.kind === 'plan') { const xs = p.points.map(q => q[0]); return <rect x={Math.min(...xs)} y={Y(p.z1)} width={Math.max(...xs) - Math.min(...xs)} height={p.z1 - p.z0} {...style} /> }
  if (p.kind === 'tire') return <circle cx={p.x} cy={Y(p.z)} r={p.r} fill={FILL.tire} stroke="#000" strokeWidth={0.5} />
  if (p.half) return <path d={`M${p.x - p.r},${Y(p.z)} A${p.r},${p.r} 0 0 1 ${p.x + p.r},${Y(p.z)}`} fill="none" stroke={FILL[p.mat]} strokeWidth={2} />
  return <circle cx={p.x} cy={Y(p.z)} r={p.r} {...style} fillOpacity={1} />
}

export interface VehicleSideProps {
  units: ViewUnit[]
  unplaced: Box[]
  label: (boxId: string) => string
  selected?: string | null
  onSelect?: (boxId: string | null) => void
  person?: boolean
  height?: number
  description: string
  paint?: string
}

export default function VehicleSide({ units, unplaced, label, selected, onSelect, person = true, height = 280, description, paint }: VehicleSideProps) {
  const rows = useMemo(() => units.map(u => ({ u, m: u.equip.cargo?.model as VehicleModel })).filter(r => r.m), [units])
  const m0 = rows[0]?.m
  const rowH = m0 ? m0.bounds.z1 + m0.floorH + ROW_GAP : 100
  const x0 = Math.min(m0?.bounds.x0 ?? 0, 0) - (person ? 40 : 0)
  const x1 = Math.max(m0?.bounds.x1 ?? 100, unplaced.reduce((a, b) => a + b.l + 6, 0))
  const badH = unplaced.length ? Math.max(...unplaced.map(b => b.h)) + 24 : 0
  const top = -(rowH - ROW_GAP / 2)
  const vb = [x0 - 10, top, x1 - x0 + 20, rowH * rows.length + badH]

  const [z, setZ] = useState({ s: 1, cx: vb[0] + vb[2] / 2, cy: vb[1] + vb[3] / 2 })
  const clampZ = (s: number, cx: number, cy: number) => {
    const sc = Math.max(ZOOM.min, Math.min(ZOOM.max, s)), hw = vb[2] / sc / 2, hh = vb[3] / sc / 2
    return { s: sc, cx: Math.max(vb[0] + hw, Math.min(vb[0] + vb[2] - hw, cx)), cy: Math.max(vb[1] + hh, Math.min(vb[1] + vb[3] - hh, cy)) }
  }
  const home = () => setZ({ s: 1, cx: vb[0] + vb[2] / 2, cy: vb[1] + vb[3] / 2 })
  useEffect(home, [vb.join(' ')]) // another vehicle: back to the fitted view (eslint-disable-line react-hooks/exhaustive-deps)
  const tap = useMemo(() => doubleTapper(home), [vb.join(' ')]) // eslint-disable-line react-hooks/exhaustive-deps
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<{ x: number; y: number; far: boolean } | null>(null)
  const view = [z.cx - vb[2] / z.s / 2, z.cy - vb[3] / z.s / 2, vb[2] / z.s, vb[3] / z.s]
  const onDown = (e: RPointerEvent<SVGSVGElement>) => { drag.current = { x: e.clientX, y: e.clientY, far: false }; tap.onPointerDown(e) }
  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d || !svgRef.current) return
    const r = svgRef.current.getBoundingClientRect(), k = Math.max(view[2] / r.width, view[3] / r.height)
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) >= ZOOM.tapSlopPx) d.far = true
    setZ(cur => clampZ(cur.s, cur.cx - (e.clientX - d.x) * k, cur.cy - (e.clientY - d.y) * k))
    d.x = e.clientX; d.y = e.clientY
  }
  const onUp = (e: RPointerEvent<SVGSVGElement>) => { tap.onPointerUp(e); setTimeout(() => { drag.current = null }, 0) }
  const font = 11 / Math.min(330 / vb[2], height / vb[3]) / z.s

  return (
    <div className="load-iso-wrap" style={{ height }}>
      <svg ref={svgRef} className="load-iso" style={{ height }} viewBox={view.join(' ')} role="img" aria-label={description}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onClickCapture={e => { if (drag.current?.far) e.stopPropagation() }}
        onClick={e => { if (e.target === e.currentTarget) onSelect?.(null) }}>
        {rows.map(({ u, m }, i) => {
          const cargoMid = (m.cargo.y0 + m.cargo.y1) / 2
          const yc = (p: Part) => (p.kind === 'box' ? p.y + p.w / 2 : p.kind === 'beam' ? (p.a[1] + p.b[1]) / 2 : p.kind === 'tire' ? p.y : p.kind === 'plan' ? p.points.reduce((a, q) => a + q[1], 0) / p.points.length : (p.y0 + p.y1) / 2)
          const far = m.parts.filter(p => yc(p) >= cargoMid).sort((a, b) => yc(b) - yc(a))
          const near = m.parts.filter(p => yc(p) < cargoMid).sort((a, b) => yc(b) - yc(a))
          const boxes = [...u.boxes].sort((a, b) => b.y - a.y)
          const ch = Math.max(u.equip.cargo!.h, 12)
          return (
            <g key={i} transform={`translate(0 ${i * rowH})`}>
              <line x1={vb[0]} x2={vb[0] + vb[2]} y1={0} y2={0} stroke="#C7C7CC" strokeWidth={0.8} />
              {person && i === 0 && (
                <g fill="#B4B4BA">
                  <circle cx={x0 + 18} cy={-PERSON_IN + 4.5} r={4.5} />
                  <rect x={x0 + 13} y={-PERSON_IN + 10} width={10} height={26} rx={4} />
                  <rect x={x0 + 14} y={-PERSON_IN + 35} width={8} height={34} rx={3} />
                </g>
              )}
              {far.map((p, k) => <PartSvg key={`f${k}`} p={p} floorH={m.floorH} enclosed={m.enclosed} near={false} paint={paint} />)}
              {(m.cargos ?? [{ ...m.cargo, z1: m.cargo.z0 + ch }]).map((c, k) => (
                <rect key={k} x={c.x0} y={-(m.floorH + Math.max(c.z1, c.z0 + 12))} width={c.x1 - c.x0} height={Math.max(c.z1 - c.z0, 12)} fill="none" stroke="#636366" strokeWidth={0.8} strokeDasharray="3 2" />
              ))}
              {boxes.map(b => (
                <g key={b.id} onClick={() => onSelect?.(selected === b.id ? null : b.id)} style={{ cursor: 'pointer' }}>
                  <rect x={b.x} y={-(m.floorH + b.z + b.h)} width={b.l} height={b.h} fill={selected === b.id ? '#F7EBD6' : '#D8B88A'} stroke={selected === b.id ? '#000' : '#5A4630'} strokeWidth={selected === b.id ? 1.2 : 0.6} />
                </g>
              ))}
              {near.map((p, k) => <PartSvg key={`n${k}`} p={p} floorH={m.floorH} enclosed={m.enclosed} near paint={paint} />)}
              {boxes.map(b => (
                <text key={`t${b.id}`} x={b.x + b.l / 2} y={-(m.floorH + b.z + b.h / 2)} className="iso-label" fontSize={font} strokeWidth={font / 4}
                  textAnchor="middle" dominantBaseline="middle" onClick={() => onSelect?.(selected === b.id ? null : b.id)}>{label(b.id)}</text>
              ))}
              {rows.length > 1 && <text x={vb[0] + 4} y={-(rowH - ROW_GAP) + font} fontSize={font} fill="#6C6C70">Trip {i + 1}</text>}
            </g>
          )
        })}
        {(() => {
          let x = 0
          const y0 = (rows.length - 1) * rowH + ROW_GAP / 2 // below the last row's ground line
          return unplaced.map(b => {
            const bx = x; x += b.l + 6
            return (
              <g key={b.id} onClick={() => onSelect?.(selected === b.id ? null : b.id)} style={{ cursor: 'pointer' }}>
                <rect x={bx} y={y0 + badH - 8 - b.h} width={b.l} height={b.h} fill="#FFFFFF" stroke="#D70015" strokeWidth={selected === b.id ? 1.6 : 1} />
                <text x={bx + b.l / 2} y={y0 + badH - 8 - b.h - font} className="iso-label bad" fontSize={font} strokeWidth={font / 4} textAnchor="middle">{label(b.id)}</text>
              </g>
            )
          })
        })()}
      </svg>
      <ZoomButtons onIn={() => setZ(c => clampZ(c.s * ZOOM.step, c.cx, c.cy))} onOut={() => setZ(c => clampZ(c.s / ZOOM.step, c.cx, c.cy))} onFit={home}
        canIn={z.s < ZOOM.max - 0.01} canOut={z.s > ZOOM.min + 0.01} />
    </div>
  )
}
