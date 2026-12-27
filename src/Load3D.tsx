// 3D view of a packed load (src/pack.ts): one or more pallets/carts side by side.
// Lazy-loaded (three.js is big). Plain look: cardboard boxes with thin dark edges and the lot
// number on top; an unfinished-wood pallet; a gray 5'9" person for scale. Long items that
// overhang more than the limit get an amber edge. Drag to rotate; tap a box to name it.
import { useLayoutEffect, useMemo, useRef } from 'react'
import { BoxGeometry, EdgesGeometry, type LineSegments } from 'three'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { Edges, Html, OrbitControls } from '@react-three/drei'
import type { Box } from './fit'
import type { PackedBox } from './pack'

const S = 1 / 12        // inches -> scene units (feet)
const UNIT_GAP = 24     // inches between pallets/carts shown side by side
const PERSON_IN = 69    // 5'9"
const PERSON_GAP = 12   // inches between the person and the first deck
const CARDBOARD = ['#D8B88A', '#CDAE80', '#E2C79F']
const WOOD = '#C9A46B', WOOD_EDGE = '#8A6A3B'
const AMBER = '#C77700', RED = '#D70015'

export interface Load3DProps {
  deck: { l: number; w: number }
  kind: 'pallet' | 'cart'
  units: number
  boxes: PackedBox[]
  unplaced: Box[]
  longFlag: number
  label: (boxId: string) => string
  selected?: string | null
  lowConf?: Set<string>   // box ids whose size is a low-confidence guess: drawn with a dashed outline
  onSelect?: (boxId: string | null) => void
  person?: boolean
  height?: number
  description: string // read by screen readers in place of the picture
}

const DECK_H = { pallet: 5.5, cart: 2 }

function FitCamera({ extent }: { extent: number }) {
  const { camera, size, invalidate } = useThree()
  useLayoutEffect(() => {
    // extent = the scene's diagonal, so everything stays in frame from any rotation
    camera.zoom = Math.min(size.width, size.height) / (extent * 1.05)
    camera.updateProjectionMatrix()
    invalidate()
  }, [camera, size, extent, invalidate])
  return null
}

// x/y/z in inches (z up) -> scene position (y up)
const pos = (x: number, y: number, z: number): [number, number, number] => [x * S, z * S, y * S]

function Slab({ x, y, z, l, w, h, color, edge }: { x: number; y: number; z: number; l: number; w: number; h: number; color: string; edge: string }) {
  return (
    <mesh position={pos(x + l / 2, y + w / 2, z + h / 2)}>
      <boxGeometry args={[l * S, h * S, w * S]} />
      <meshLambertMaterial color={color} />
      <Edges color={edge} />
    </mesh>
  )
}

// Standard 48x40 GMA pallet, 5.5 in tall: 3 bottom boards, 3 stringers along the 48 in side
// (fork openings show on the 40 in ends), 7 top deck boards with gaps.
function Pallet({ l, w }: { l: number; w: number }) {
  const board = 5.5, t = 0.75, stringerH = 4, stringerW = 1.5
  const topGap = (l - 7 * board) / 6
  return (
    <group>
      {[0, (l - board) / 2, l - board].map(x => <Slab key={`b${x}`} x={x} y={0} z={0} l={board} w={w} h={t} color={WOOD} edge={WOOD_EDGE} />)}
      {[0, (w - stringerW) / 2, w - stringerW].map(y => <Slab key={`s${y}`} x={0} y={y} z={t} l={l} w={stringerW} h={stringerH} color={WOOD} edge={WOOD_EDGE} />)}
      {Array.from({ length: 7 }, (_, i) => i * (board + topGap)).map(x => (
        <Slab key={`t${x}`} x={x} y={0} z={t + stringerH} l={board} w={w} h={t} color={WOOD} edge={WOOD_EDGE} />
      ))}
    </group>
  )
}

function CartDeck({ l, w }: { l: number; w: number }) {
  return <Slab x={0} y={0} z={0} l={l} w={w} h={DECK_H.cart} color="#D1D1D6" edge="#8E8E93" />
}

function Person() {
  const r = 7, head = 4.5, body = PERSON_IN - head * 2 - 1
  return (
    <group position={pos(-PERSON_GAP - r, 0, 0)}>
      <mesh position={pos(0, 0, body / 2)}>
        <capsuleGeometry args={[r * S, (body - 2 * r) * S, 4, 12]} />
        <meshLambertMaterial color="#B4B4BA" />
      </mesh>
      <mesh position={pos(0, 0, PERSON_IN - head)}>
        <sphereGeometry args={[head * S, 16, 12]} />
        <meshLambertMaterial color="#B4B4BA" />
      </mesh>
    </group>
  )
}

// Dashed box outline for sizes the app isn't confident about.
function DashedEdges({ l, w, h, color }: { l: number; w: number; h: number; color: string }) {
  const ref = useRef<LineSegments>(null)
  const geo = useMemo(() => new EdgesGeometry(new BoxGeometry(l * S - 0.015, h * S - 0.015, w * S - 0.015)), [l, w, h])
  useLayoutEffect(() => { ref.current?.computeLineDistances() }, [geo])
  return (
    <lineSegments ref={ref} geometry={geo}>
      <lineDashedMaterial color={color} dashSize={0.18} gapSize={0.12} />
    </lineSegments>
  )
}

function BoxMesh({ b, base, color, edge, label, onSelect, selected, showLabel = true, dashed = false }: {
  b: { id: string; x: number; y: number; z: number; l: number; w: number; h: number }
  base: number; color: string; edge: string; label: string
  onSelect?: (id: string | null) => void; selected: boolean; showLabel?: boolean; dashed?: boolean
}) {
  const click = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return // that was a drag, not a tap
    e.stopPropagation()
    onSelect?.(selected ? null : b.id)
  }
  return (
    <mesh position={pos(b.x + b.l / 2, b.y + b.w / 2, base + b.z + b.h / 2)} onClick={click}>
      <boxGeometry args={[b.l * S - 0.015, b.h * S - 0.015, b.w * S - 0.015]} />
      <meshLambertMaterial color={selected ? '#F3E3C8' : color} transparent={dashed} opacity={dashed ? 0.75 : 1} />
      {dashed && !selected ? <DashedEdges l={b.l} w={b.w} h={b.h} color={edge} /> : <Edges color={selected ? '#000000' : edge} />}
      {(showLabel || selected) && <Html center position={[0, (b.h * S) / 2 + 0.04, 0]} className={`box-label ${edge === AMBER ? 'long' : edge === RED ? 'bad' : ''}`}>
        {label}
      </Html>}
    </mesh>
  )
}

export default function Load3D(props: Load3DProps) {
  const { deck, kind, units, boxes, unplaced, longFlag, label, selected, onSelect, lowConf, person = true, height = 260, description } = props
  const base = DECK_H[kind]
  const pitch = deck.w + UNIT_GAP // units sit side by side along y

  // Boxes that can't be loaded at all sit in a row past the last unit, outlined in red.
  const outside = useMemo(() => {
    let x = 0
    return unplaced.map(b => { const p = { id: b.id, x, y: units * pitch, z: 0, l: b.l, w: b.w, h: b.h }; x += b.l + 4; return p })
  }, [unplaced, units, pitch])

  // Only boxes with nothing on top get a lot label (the label sits on the top face);
  // covered boxes can still be tapped to see their lot.
  const covered = useMemo(() => {
    const ov = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 0.5
    return new Set(boxes.filter(b => boxes.some(o => o !== b && o.unit === b.unit && Math.abs(o.z - (b.z + b.h)) < 0.6
      && ov(b.x, b.x + b.l, o.x, o.x + o.l) && ov(b.y, b.y + b.w, o.y, o.y + o.w))).map(b => b.id))
  }, [boxes])

  const minX = Math.min(person ? -PERSON_GAP - 14 : 0, ...boxes.map(b => b.x))
  const maxX = Math.max(deck.l, ...boxes.map(b => b.x + b.l), ...outside.map(p => p.x + p.l))
  const maxY = Math.max(units * pitch - UNIT_GAP, ...boxes.map(b => b.unit * pitch + b.y + b.w), ...outside.map(p => p.y + p.w))
  const minY = Math.min(0, ...boxes.map(b => b.y))
  const maxZ = Math.max(person ? PERSON_IN : 0, ...boxes.map(b => base + b.z + b.h), ...outside.map(p => p.h))
  const spanX = maxX - minX, spanY = maxY - minY
  const extent = Math.hypot(spanX, spanY, maxZ) * S

  return (
    <div className="load3d" style={{ height }} role="img" aria-label={description}>
      <Canvas orthographic frameloop="demand" dpr={[1, 2]} camera={{ position: [10, 8, 10], zoom: 40, near: -500, far: 500 }}
        onPointerMissed={() => onSelect?.(null)}>
        <FitCamera extent={extent} />
        <ambientLight intensity={1.5} />
        <directionalLight position={[4, 10, 6]} intensity={1.3} />
        <group position={pos(-(minX + spanX / 2), -(minY + spanY / 2), -maxZ / 2)}>
          {person && <group position={pos(0, deck.w / 2, 0)}><Person /></group>}
          {Array.from({ length: Math.max(1, units) }, (_, u) => (
            <group key={u} position={pos(0, u * pitch, 0)}>
              {kind === 'pallet' ? <Pallet l={deck.l} w={deck.w} /> : <CartDeck l={deck.l} w={deck.w} />}
              {boxes.filter(b => b.unit === u).map((b, i) => (
                <BoxMesh key={b.id} b={b} base={base} label={label(b.id)} onSelect={onSelect} selected={selected === b.id} showLabel={!covered.has(b.id)} dashed={!!lowConf?.has(b.id)}
                  color={CARDBOARD[i % CARDBOARD.length]} edge={b.long && b.overhang > longFlag ? AMBER : '#5A4630'} />
              ))}
            </group>
          ))}
          {outside.map(p => (
            <BoxMesh key={p.id} b={p} base={0} label={label(p.id)} onSelect={onSelect} selected={selected === p.id} color="#FFFFFF" edge={RED} />
          ))}
        </group>
        <OrbitControls enableZoom={false} enablePan={false} maxPolarAngle={Math.PI / 2.1} target={[0, 0, 0]} />
      </Canvas>
    </div>
  )
}
