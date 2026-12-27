// Simple 3D view of boxes packed on a deck or in a vehicle. Lazy-loaded (three.js is big).
// Plain look: light boxes with thin dark outlines, gray floor, light wireframe for the space;
// items that don't fit sit outside with a red outline. Drag to rotate; no zoom or pan.
import { useLayoutEffect, useMemo } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { Edges, Html, OrbitControls } from '@react-three/drei'
import type { Box, Placement } from './fit'

const S = 1 / 12 // inches -> scene units (feet)
const GAP = 12   // inches between the cargo area and the "doesn't fit" row

export interface Load3DProps {
  cargo: { l: number; w: number; h: number }
  kind: 'deck' | 'vehicle'
  placements: Placement[]
  unplaced: Box[]
  label: (boxId: string) => string
  height?: number
  floorThickness?: number // inches; a pallet is about 5
  description: string // read by screen readers in place of the picture
}

function FitCamera({ extent }: { extent: number }) {
  const { camera, size, invalidate } = useThree()
  useLayoutEffect(() => {
    // extent = the scene's diagonal, so the whole load stays in frame from any rotation.
    camera.zoom = Math.min(size.width, size.height) / (extent * 1.1)
    camera.updateProjectionMatrix()
    invalidate()
  }, [camera, size, extent, invalidate])
  return null
}

function Item({ p, label, bad }: { p: Placement; label: string; bad: boolean }) {
  return (
    <mesh position={[(p.x + p.l / 2) * S, (p.z + p.h / 2) * S, (p.y + p.w / 2) * S]}>
      <boxGeometry args={[p.l * S - 0.02, p.h * S - 0.02, p.w * S - 0.02]} />
      <meshLambertMaterial color={bad ? '#FFFFFF' : '#F7F7F7'} transparent={bad} opacity={bad ? 0.7 : 1} />
      <Edges color={bad ? '#D70015' : '#3C3C43'} />
      <Html center position={[0, (p.h * S) / 2 + 0.08, 0]} className={`box-label ${bad ? 'bad' : ''}`}>
        {label}
      </Html>
    </mesh>
  )
}

// A wireframe-only box (the stacking space / cargo walls).
function Outline({ l, w, h, color }: { l: number; w: number; h: number; color: string }) {
  return (
    <mesh position={[(l / 2) * S, (h / 2) * S, (w / 2) * S]}>
      <boxGeometry args={[l * S, h * S, w * S]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      <Edges color={color} />
    </mesh>
  )
}

export default function Load3D({ cargo, kind, placements, unplaced, label, height = 240, floorThickness, description }: Load3DProps) {
  // Lay items that don't fit in a row beside the cargo area.
  const outside = useMemo(() => {
    let x = 0
    return unplaced.map(b => {
      const p: Placement = { id: b.id, x, y: cargo.w + GAP, z: 0, l: b.l, w: b.w, h: b.h }
      x += b.l + 4
      return p
    })
  }, [unplaced, cargo.w])

  const spanL = Math.max(cargo.l, ...outside.map(p => p.x + p.l))
  const spanW = cargo.w + (outside.length ? GAP + Math.max(...outside.map(p => p.w)) : 0)
  const loadTop = Math.max(12, ...placements.map(p => p.z + p.h), ...outside.map(p => p.h))
  // On a deck, show the stacking space only a little above the load so the view stays close.
  const outlineH = kind === 'deck' ? Math.min(cargo.h, loadTop + 6) : cargo.h
  const spanH = Math.max(outlineH, loadTop)
  const extent = Math.hypot(spanL, spanW, spanH) * S
  const deckT = floorThickness ?? (kind === 'deck' ? 2 : 1)

  return (
    <div className="load3d" style={{ height }} role="img" aria-label={description}>
      <Canvas orthographic frameloop="demand" dpr={[1, 2]} camera={{ position: [10, 8, 10], zoom: 40, near: -500, far: 500 }}>
        <FitCamera extent={extent} />
        <ambientLight intensity={1.6} />
        <directionalLight position={[4, 10, 6]} intensity={1.2} />
        <group position={[(-spanL / 2) * S, (-spanH / 2) * S, (-spanW / 2) * S]}>
          {/* floor / deck */}
          <mesh position={[(cargo.l / 2) * S, (-deckT / 2) * S, (cargo.w / 2) * S]}>
            <boxGeometry args={[cargo.l * S, deckT * S, cargo.w * S]} />
            <meshLambertMaterial color={kind === 'deck' ? '#D1D1D6' : '#E5E5EA'} />
            <Edges color="#8E8E93" />
          </mesh>
          <Outline l={cargo.l} w={cargo.w} h={outlineH} color="#C6C6C8" />
          {placements.map(p => <Item key={p.id} p={p} label={label(p.id)} bad={false} />)}
          {outside.map(p => <Item key={p.id} p={p} label={label(p.id)} bad />)}
        </group>
        <OrbitControls enableZoom={false} enablePan={false} maxPolarAngle={Math.PI / 2.1} target={[0, 0, 0]} />
      </Canvas>
    </div>
  )
}
