// 3D view of an order packed on the picker's equipment (src/pack.ts): a U-boat cart, or a pallet
// on a manual / electric pallet jack, one unit per cart or pallet, side by side. Lazy-loaded
// (three.js is big). Low-poly models built from boxes and cylinders, no model files. Cardboard
// boxes with thin dark edges and the lot number on top; a gray 5'9" person for scale. Long items
// that overhang more than the limit get an amber edge; boxes that can't be loaded sit in a red
// row past the last unit. Drag to rotate; tap a box to name it. Layout shared with LoadIso.tsx.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import ZoomButtons, { doubleTapper, ZOOM } from './ZoomButtons'
import VehicleMesh from './VehicleMesh'
import { ACESFilmicToneMapping, BoxGeometry, CanvasTexture, EdgesGeometry, Quaternion, RepeatWrapping, TOUCH, Vector3, type LineSegments } from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { Edges, Html, OrbitControls } from '@react-three/drei'
import { JACK_PARTS, UCART_PARTS, type Equipment } from './equipment'
import type { Box } from './fit'
import { layoutScene, PERSON_IN, PERSON_R, type CargoView, type Placed, type ViewUnit } from './loadLayout'

const S = 1 / 12        // inches -> scene units (feet)
const CARDBOARD = ['#D8B88A', '#CDAE80', '#E2C79F']
const WOOD = '#C9A46B', WOOD_EDGE = '#8A6A3B'
const AMBER = '#C77700', RED = '#D70015'
const STEEL = '#9A9DA1', STEEL_DARK = '#5F6266', WHEEL = '#E8590C', RUBBER = '#2B2B2E'
const JACK_BLUE = '#1F5FBF', JACK_ORANGE = '#F08C00', JACK_BLACK = '#1E1E21'

export interface Load3DProps {
  units: ViewUnit[]       // each cart / pallet with its boxes, drawn side by side
  unplaced: Box[]
  label: (boxId: string) => string
  selected?: string | null
  lowConf?: Set<string>   // box ids whose size is a low-confidence guess: drawn with a dashed outline
  onSelect?: (boxId: string | null) => void
  selectedUnit?: number | null
  onSelectUnit?: (unit: number | null) => void
  person?: boolean
  height?: number
  description: string // read by screen readers in place of the picture
  paint?: string      // vehicle paint colour (customer "Will it fit?")
}

interface ZoomApi { zoomBy: (f: number) => void; fit: () => void }
const HOME = new Vector3(10, 8, 10)

// Camera + controls: auto-fit (extent = the scene's diagonal, so it stays in frame from any
// rotation), pinch / wheel zoom from the fitted zoom up to ZOOM.max x, two-finger pan kept inside
// the load's box. frameloop="demand": every change invalidates.
function Controls({ extent, half, api, onZoom }: {
  extent: number; half: Vector3; api: { current: ZoomApi | null }; onZoom: (z: number) => void
}) {
  const { camera, size, invalidate } = useThree()
  const ctl = useRef<OrbitControlsImpl>(null)
  const fitZoom = Math.min(size.width, size.height) / (extent * 1.05)
  const report = () => onZoom(camera.zoom / fitZoom)
  const fit = () => {
    camera.position.copy(HOME)
    camera.zoom = fitZoom
    camera.updateProjectionMatrix()
    ctl.current?.target.set(0, 0, 0)
    ctl.current?.update()
    report()
    invalidate()
  }
  useLayoutEffect(fit, [fitZoom]) // eslint-disable-line react-hooks/exhaustive-deps
  api.current = {
    fit,
    zoomBy: f => {
      camera.zoom = Math.min(fitZoom * ZOOM.max, Math.max(fitZoom * ZOOM.min, camera.zoom * f))
      camera.updateProjectionMatrix()
      report()
      invalidate()
    },
  }
  // Keep the pan target inside the load's bounding box (move the camera with it).
  const clampPan = () => {
    const c = ctl.current
    if (!c) return
    const t = c.target
    const k = new Vector3(Math.max(-half.x, Math.min(half.x, t.x)), Math.max(-half.y, Math.min(half.y, t.y)), Math.max(-half.z, Math.min(half.z, t.z)))
    if (!k.equals(t)) { camera.position.add(k.clone().sub(t)); t.copy(k) }
    report()
  }
  return (
    <OrbitControls ref={ctl} makeDefault enableZoom enablePan screenSpacePanning zoomSpeed={0.8}
      minZoom={fitZoom * ZOOM.min} maxZoom={fitZoom * ZOOM.max} maxPolarAngle={Math.PI / 2.1}
      touches={{ ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN }} onChange={clampPan} />
  )
}

// x/y/z in inches (z up) -> scene position (y up)
const pos = (x: number, y: number, z: number): [number, number, number] => [x * S, z * S, y * S]

function Slab({ x, y, z, l, w, h, color, edge, opacity = 1 }: { x: number; y: number; z: number; l: number; w: number; h: number; color: string; edge?: string; opacity?: number }) {
  return (
    <mesh position={pos(x + l / 2, y + w / 2, z + h / 2)}>
      <boxGeometry args={[l * S, h * S, w * S]} />
      <meshLambertMaterial color={color} transparent={opacity < 1} opacity={opacity} depthWrite={opacity >= 1} />
      {edge && <Edges color={edge} />}
    </mesh>
  )
}

// A round bar between two points (inches).
function Rod({ from, to, r, color }: { from: [number, number, number]; to: [number, number, number]; r: number; color: string }) {
  const { mid, len, quat } = useMemo(() => {
    const a = new Vector3(...pos(...from)), b = new Vector3(...pos(...to))
    const d = b.clone().sub(a)
    return { mid: a.clone().add(b).multiplyScalar(0.5), len: d.length(), quat: new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.normalize()) }
  }, [from, to])
  return (
    <mesh position={mid} quaternion={quat}>
      <cylinderGeometry args={[r * S, r * S, len, 10]} />
      <meshLambertMaterial color={color} />
    </mesh>
  )
}

// A wheel rolling along x: axle along y.
function Wheel({ x, y, d, t, color }: { x: number; y: number; d: number; t: number; color: string }) {
  return (
    <mesh position={pos(x, y, d / 2)} rotation={[Math.PI / 2, 0, 0]}>
      <cylinderGeometry args={[(d / 2) * S, (d / 2) * S, t * S, 18]} />
      <meshLambertMaterial color={color} />
    </mesh>
  )
}

// Standard 48x40 GMA pallet, 5.5 in tall: 3 bottom boards, 3 stringers along the 48 in side
// (fork openings on the 40 in ends), 7 top deck boards with gaps.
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

// Raised diamond tread pattern, drawn once on a small canvas.
function useDiamondPlate(l: number, w: number) {
  return useMemo(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const g = c.getContext('2d')!
    g.fillStyle = '#A7AAAE'; g.fillRect(0, 0, 64, 64)
    g.strokeStyle = '#C9CCCF'; g.lineWidth = 3; g.lineCap = 'round'
    for (const [x, y, dir] of [[16, 16, 1], [48, 48, 1], [48, 16, -1], [16, 48, -1]]) {
      g.beginPath(); g.moveTo(x - 7, y + 7 * dir); g.lineTo(x + 7, y - 7 * dir); g.stroke()
    }
    const tex = new CanvasTexture(c)
    tex.wrapS = tex.wrapT = RepeatWrapping
    tex.repeat.set(l / 4, w / 4) // one tile per 4 in
    return tex
  }, [l, w])
}

// Grey U-boat: diamond-plate deck, 2 big center wheels, 4 small casters, one tall loop handle at
// the x = 0 end.
function UBoat({ equip }: { equip: Equipment }) {
  const { l, w, h } = equip.deck
  const { handleH, wheelD, casterD, deckT } = UCART_PARTS
  const plate = useDiamondPlate(l, w)
  const top = h, under = h - deckT
  const post = (y: number): [[number, number, number], [number, number, number]] => [[0.8, y, under], [0.8, y, top + handleH]]
  return (
    <group>
      <mesh position={pos(l / 2, w / 2, under + deckT / 2)}>
        <boxGeometry args={[l * S, deckT * S, w * S]} />
        <meshLambertMaterial attach="material-0" color={STEEL} />
        <meshLambertMaterial attach="material-1" color={STEEL} />
        <meshLambertMaterial attach="material-2" map={plate} />
        <meshLambertMaterial attach="material-3" color={STEEL} />
        <meshLambertMaterial attach="material-4" color={STEEL} />
        <meshLambertMaterial attach="material-5" color={STEEL} />
        <Edges color={STEEL_DARK} />
      </mesh>
      {/* frame under the deck */}
      <Slab x={2} y={1} z={under - 2} l={l - 4} w={2} h={2} color={STEEL_DARK} />
      <Slab x={2} y={w - 3} z={under - 2} l={l - 4} w={2} h={2} color={STEEL_DARK} />
      {/* two center wheels and four casters */}
      {[2, w - 2].map(y => <Wheel key={`w${y}`} x={l / 2} y={y} d={wheelD} t={2} color={WHEEL} />)}
      {[[5, 4], [5, w - 4], [l - 5, 4], [l - 5, w - 4]].map(([x, y]) => (
        <group key={`c${x}${y}`}>
          <Slab x={x - 1.2} y={y - 1.2} z={casterD} l={2.4} w={2.4} h={under - 2 - casterD} color={STEEL_DARK} />
          <Wheel x={x} y={y} d={casterD} t={1.5} color={RUBBER} />
        </group>
      ))}
      {/* the one handle: a tall loop at the x = 0 end */}
      {[1.5, w - 1.5].map(y => { const [a, b] = post(y); return <Rod key={`p${y}`} from={a} to={b} r={0.6} color={STEEL_DARK} /> })}
      <Rod from={[0.8, 1.5, top + handleH]} to={[0.8, w - 1.5, top + handleH]} r={0.6} color={STEEL_DARK} />
      <Rod from={[0.8, 1.5, top + handleH * 0.55]} to={[0.8, w - 1.5, top + handleH * 0.55]} r={0.45} color={STEEL_DARK} />
    </group>
  )
}

// Pallet jack forks (under the pallet, through its fork openings) and head at the x = 0 end.
function Jack({ equip }: { equip: Equipment }) {
  const { w } = equip.deck
  const { forkL, forkW, forkBladeW, forkT } = JACK_PARTS
  const electric = equip.id === 'heavy'
  const cy = w / 2
  const blades = [cy - forkW / 2, cy + forkW / 2 - forkBladeW]
  const head = electric ? { l: 18, w: 26, h: 34 } : { l: 10, w: 14, h: 12 }
  const hx = -head.l - 1
  return (
    <group>
      {blades.map(y => <Slab key={`f${y}`} x={-1} y={y} z={1.2} l={forkL + 1} w={forkBladeW} h={forkT} color={electric ? JACK_BLACK : JACK_BLUE} edge="#111" />)}
      {electric ? (
        <>
          <Slab x={hx} y={cy - head.w / 2} z={2} l={head.l} w={head.w} h={head.h * 0.55} color={JACK_BLACK} edge="#000" />
          <Slab x={hx} y={cy - head.w / 2} z={2 + head.h * 0.55} l={head.l} w={head.w} h={head.h * 0.45} color={JACK_ORANGE} edge="#7A4600" />
          <Wheel x={hx + head.l / 2} y={cy} d={9} t={4} color={RUBBER} />
          {/* tiller with a T grip */}
          <Rod from={[hx + head.l / 2, cy, 2 + head.h]} to={[hx - 10, cy, 50]} r={1} color={JACK_BLACK} />
          <Rod from={[hx - 10, cy - 7, 50]} to={[hx - 10, cy + 7, 50]} r={1.3} color={JACK_ORANGE} />
        </>
      ) : (
        <>
          <Slab x={hx} y={cy - head.w / 2} z={3} l={head.l} w={head.w} h={head.h} color={JACK_BLUE} edge="#0E2F66" />
          <Wheel x={hx + head.l / 2} y={cy} d={7} t={3} color={RUBBER} />
          {/* long handle with a loop grip */}
          <Rod from={[hx + head.l / 2, cy, 3 + head.h]} to={[hx - 14, cy, 44]} r={0.8} color={JACK_BLACK} />
          <Rod from={[hx - 14, cy - 4, 44]} to={[hx - 16, cy - 4, 50]} r={0.6} color={JACK_BLACK} />
          <Rod from={[hx - 14, cy + 4, 44]} to={[hx - 16, cy + 4, 50]} r={0.6} color={JACK_BLACK} />
          <Rod from={[hx - 16, cy - 4, 50]} to={[hx - 16, cy + 4, 50]} r={0.6} color={JACK_BLACK} />
          <Rod from={[hx - 14, cy - 4, 44]} to={[hx - 14, cy + 4, 44]} r={0.6} color={JACK_BLACK} />
        </>
      )}
    </group>
  )
}

// A plain grey mannequin, 5'9" (PERSON_IN), facing the load (+y): head, neck, tapered torso,
// arms at the sides, two legs and feet. Proportions from a standard adult figure.
const SKIN = '#B4B4BA', LOWER = '#9D9DA4'
// A vehicle's cargo space as a cutaway: the floor, the two far walls see-through, and the
// outline of the space (open tops: the walls only). Pickups: wheel wells over the floor edges.
// y0 = where the full width starts relative to the deck (pickup decks are the space between wells).
function Cargo({ c, y0 }: { c: CargoView; y0: number }) {
  const wallH = c.openTop ? Math.max(c.h, 6) : c.h
  const outline = c.openTop ? wallH : c.h
  return (
    <group>
      <Slab x={0} y={y0} z={-0.6} l={c.l} w={c.w} h={0.6} color="#C7C7CC" edge="#8E8E93" />
      <Slab x={-0.6} y={y0} z={0} l={0.6} w={c.w} h={wallH} color="#AEB4BC" opacity={0.25} />
      <Slab x={0} y={y0 - 0.6} z={0} l={c.l} w={0.6} h={wallH} color="#AEB4BC" opacity={0.25} />
      {c.wells && [y0, y0 + c.w - (c.w - c.wells) / 2].map(y => (
        <Slab key={y} x={c.l / 2 - 17} y={y} z={0} l={34} w={(c.w - c.wells!) / 2} h={10} color="#9A9DA1" edge="#5F6266" />
      ))}
      <mesh position={pos(c.l / 2, y0 + c.w / 2, outline / 2)}>
        <boxGeometry args={[c.l * S, outline * S, c.w * S]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        <Edges color="#636366" />
      </mesh>
    </group>
  )
}

function Capsule({ x, z0, z1, r, color = SKIN, tilt = 0 }: { x: number; z0: number; z1: number; r: number; color?: string; tilt?: number }) {
  return (
    <mesh position={pos(x, 0, (z0 + z1) / 2)} rotation={[0, 0, tilt]}>
      <capsuleGeometry args={[r * S, Math.max(0.01, z1 - z0 - 2 * r) * S, 4, 12]} />
      <meshLambertMaterial color={color} />
    </mesh>
  )
}
function Person({ x, y }: { x: number; y: number }) {
  const k = PERSON_IN / 69 // everything below is for a 69 in figure
  const hip = 35 * k, shoulder = 56.5 * k
  return (
    <group position={pos(x, y, 0)}>
      {/* legs and feet */}
      {[-3.9, 3.9].map(dx => (
        <group key={dx}>
          <Capsule x={dx * k} z0={2 * k} z1={hip + 2 * k} r={2.9 * k} color={LOWER} />
          <Slab x={(dx - 2) * k} y={-3 * k} z={0} l={4 * k} w={9.5 * k} h={2.6 * k} color={LOWER} />
        </group>
      ))}
      {/* torso: wider at the shoulders, flattened front to back */}
      <mesh position={pos(0, 0, (hip + shoulder) / 2)} scale={[1, 1, 0.58]}>
        <cylinderGeometry args={[8.2 * k * S, 6.8 * k * S, (shoulder - hip) * S, 16]} />
        <meshLambertMaterial color={SKIN} />
      </mesh>
      <mesh position={pos(0, 0, shoulder)} scale={[1, 0.45, 0.58]}>
        <sphereGeometry args={[8.2 * k * S, 16, 10]} />
        <meshLambertMaterial color={SKIN} />
      </mesh>
      {/* arms hanging at the sides, slightly out from the body */}
      {[-1, 1].map(side => (
        <Capsule key={side} x={side * 10.3 * k} z0={30 * k} z1={(shoulder + 1) } r={2.1 * k} tilt={side * 0.06} />
      ))}
      {/* neck and head */}
      <Capsule x={0} z0={shoulder + 1 * k} z1={61 * k} r={2.3 * k} />
      <mesh position={pos(0, 0.6 * k, 64.6 * k)} scale={[0.86, 1.12, 0.98]}>
        <sphereGeometry args={[4.1 * k * S, 18, 14]} />
        <meshLambertMaterial color={SKIN} />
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

function BoxMesh({ b, color, edge, label, onSelect, selected, showLabel = true, dashed = false }: {
  b: Placed; color: string; edge: string; label: string
  onSelect?: (id: string | null) => void; selected: boolean; showLabel?: boolean; dashed?: boolean
}) {
  const click = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta >= ZOOM.tapSlopPx) return // that was a drag, not a tap
    e.stopPropagation()
    onSelect?.(selected ? null : b.id)
  }
  return (
    <mesh position={pos(b.x + b.l / 2, b.y + b.w / 2, b.z + b.h / 2)} onClick={click}>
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
  const { units, unplaced, label, selected, onSelect, selectedUnit, onSelectUnit, lowConf, person = true, height = 280, description, paint } = props
  const scene = useMemo(() => layoutScene(units, unplaced, person), [units, unplaced, person])
  const { minX, maxX, minY, maxY, maxZ } = scene.bounds
  const spanX = maxX - minX, spanY = maxY - minY
  const extent = Math.hypot(spanX, spanY, maxZ) * S
  const half = useMemo(() => new Vector3((spanX / 2) * S, (maxZ / 2) * S, (spanY / 2) * S), [spanX, spanY, maxZ])
  const api = useRef<ZoomApi | null>(null)
  const [zoom, setZoom] = useState(1)
  const tap = useMemo(() => doubleTapper(() => api.current?.fit()), [])
  const unitClick = (i: number) => (e: ThreeEvent<MouseEvent>) => {
    if (e.delta >= ZOOM.tapSlopPx) return // a drag, not a tap
    e.stopPropagation()
    onSelect?.(null)
    onSelectUnit?.(selectedUnit === i ? null : i)
  }

  return (
    <div className="load3d" style={{ height }} role="img" aria-label={description} onPointerDown={tap.onPointerDown} onPointerUp={tap.onPointerUp}>
      <Canvas orthographic frameloop="demand" dpr={[1, 2]} gl={{ toneMapping: ACESFilmicToneMapping }} camera={{ position: [10, 8, 10], zoom: 40, near: -500, far: 500 }}
        onPointerMissed={() => { onSelect?.(null); onSelectUnit?.(null) }}>
        <Controls extent={extent} half={half} api={api} onZoom={z => setZoom(Math.round(z * 100) / 100)} />
        <ambientLight intensity={1.1} />
        <hemisphereLight args={['#FFFFFF', '#B9BCC2', 0.9]} />
        <directionalLight position={[4, 10, 6]} intensity={1.6} />
        <group position={pos(-(minX + spanX / 2), -(minY + spanY / 2), -maxZ / 2)}>
          {person && <Person x={scene.person.x} y={scene.person.y} />}
          {scene.units.map((u, i) => (
            <group key={i} position={pos(0, u.y, 0)} onClick={unitClick(i)}>
              {u.equip.cargo?.model ? <VehicleMesh model={u.equip.cargo.model} base={u.base} cargoH={u.equip.cargo.h} paint={paint} />
                : u.equip.cargo ? <Cargo c={u.equip.cargo} y0={-u.equip.overhang.y0} />
                : u.equip.pallet ? <><Pallet l={u.equip.deck.l} w={u.equip.deck.w} /><Jack equip={u.equip as Equipment} /></> : <UBoat equip={u.equip as Equipment} />}
              {selectedUnit === i && !u.equip.cargo && <Slab x={-1} y={-1} z={0} l={u.equip.deck.l + 2} w={u.equip.deck.w + 2} h={0.4} color="#0A84FF" />}
            </group>
          ))}
          {scene.boxes.map((b, i) => {
            const pb = scene.packed.get(b.id)!
            const flag = scene.units[b.unit].equip.longFlag
            return (
              <BoxMesh key={b.id} b={b} label={label(b.id)} onSelect={id => { onSelectUnit?.(null); onSelect?.(id) }} selected={selected === b.id}
                showLabel={!scene.covered.has(b.id)} dashed={!!lowConf?.has(b.id)}
                color={CARDBOARD[i % CARDBOARD.length]} edge={pb.long && pb.overhang > flag ? AMBER : '#5A4630'} />
            )
          })}
          {scene.outside.map(p => (
            <BoxMesh key={p.id} b={p} label={label(p.id)} onSelect={onSelect} selected={selected === p.id} color="#FFFFFF" edge={RED} />
          ))}
        </group>
      </Canvas>
      <ZoomButtons onIn={() => api.current?.zoomBy(ZOOM.step)} onOut={() => api.current?.zoomBy(1 / ZOOM.step)} onFit={() => api.current?.fit()}
        canIn={zoom < ZOOM.max - 0.01} canOut={zoom > ZOOM.min + 0.01} />
    </div>
  )
}
