// three.js rendering of a vehicle model (src/vehicleModels.ts). All static parts are merged into
// one geometry per material (a handful of draw calls); bodies are bevelled side-profile
// extrusions. Paint is a light silver MeshStandardMaterial, glass a tinted MeshPhysicalMaterial;
// enclosed bodies are see-through (25%) so the boxes inside stay visible. Subtle edge lines like
// the rest of the app, a soft contact shadow, and the cargo space outlined. Built in inches
// (z up), then mapped to scene units (y up).
import { useEffect, useMemo } from 'react'
import {
  BoxGeometry, BufferGeometry, CylinderGeometry, DoubleSide, EdgesGeometry, ExtrudeGeometry, Matrix4, Quaternion, Shape, TorusGeometry, Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { ContactShadows } from '@react-three/drei'
import type { Mat, Part, VehicleModel } from './vehicleModels'

const S = 1 / 12
// inches (x, y across, z up) -> scene (x, y up, z): swap y and z, scale to feet
const TO_SCENE = new Matrix4().set(S, 0, 0, 0, 0, 0, S, 0, 0, S, 0, 0, 0, 0, 0, 1)
const SWAP_YZ = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1)

const COLOR: Record<Mat, string> = {
  paint: '#DADDE2', shell: '#E4E6EA', glass: '#24313D', tire: '#1C1C1F', rim: '#C9CCD1', metal: '#8E9196', deck: '#9FA2A8', head: '#FFF8E1', tail: '#D70015', trim: '#2A2A2D',
}
const EDGED: Mat[] = ['paint', 'shell', 'deck']

function geometryOf(p: Part): BufferGeometry {
  let g: BufferGeometry
  if (p.kind === 'box') {
    g = new BoxGeometry(p.l, p.w, p.h).translate(p.x + p.l / 2, p.y + p.w / 2, p.z + p.h / 2)
  } else if (p.kind === 'cyl') {
    g = (p.half ? new CylinderGeometry(p.r, p.r, p.y1 - p.y0, 20, 1, true, -Math.PI / 2, Math.PI) : new CylinderGeometry(p.r, p.r, p.y1 - p.y0, 20))
      .translate(p.x, (p.y0 + p.y1) / 2, p.z)
  } else if (p.kind === 'plate') {
    const dx = p.b[0] - p.a[0], dz = p.b[1] - p.a[1]
    g = new BoxGeometry(Math.hypot(dx, dz), p.y1 - p.y0, p.t).rotateY(-Math.atan2(dz, dx))
      .translate((p.a[0] + p.b[0]) / 2, (p.y0 + p.y1) / 2, (p.a[1] + p.b[1]) / 2)
  } else if (p.kind === 'profile') {
    const s = new Shape()
    p.points.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z)))
    const b = p.bevel ?? 0
    const depth = Math.max(0.1, p.y1 - p.y0 - 2 * b)
    // bevelOffset -b keeps the outline where it was drawn: only the edges get rounded
    g = new ExtrudeGeometry(s, b ? { depth, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 4 } : { depth, bevelEnabled: false })
      .applyMatrix4(SWAP_YZ).translate(0, p.y0 + b, 0)
  } else if (p.kind === 'plan') {
    const s = new Shape()
    p.points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)))
    g = new ExtrudeGeometry(s, { depth: p.z1 - p.z0, bevelEnabled: false }).translate(0, 0, p.z0)
  } else if (p.kind === 'torus') {
    // TorusGeometry lies in its x-y plane: turn it into the x-z plane (the wheel's side)
    g = new TorusGeometry(p.r - p.t, p.t, 10, 28).rotateX(Math.PI / 2).translate(p.x, p.y, p.z)
  } else {
    const a = new Vector3(...p.a), b = new Vector3(...p.b), d = b.clone().sub(a)
    g = new BoxGeometry(d.length(), p.t, p.t)
      .applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), d.normalize()))
      .translate((p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.a[2] + p.b[2]) / 2)
  }
  g = g.index ? g.toNonIndexed() : g
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k)
  return g.applyMatrix4(TO_SCENE)
}

// One merged geometry per material, and edge lines for the body panels.
export function buildVehicleGeometry(model: VehicleModel) {
  const byMat = new Map<Mat, BufferGeometry[]>()
  for (const p of model.parts) byMat.set(p.mat, [...(byMat.get(p.mat) ?? []), geometryOf(p)])
  return [...byMat].map(([mat, gs]) => {
    const merged = mergeGeometries(gs)!
    gs.forEach(g => g.dispose())
    return { mat, geometry: merged, edges: EDGED.includes(mat) ? new EdgesGeometry(merged, 35) : null }
  })
}

function Material({ mat, enclosed }: { mat: Mat; enclosed: boolean }) {
  if (mat === 'glass') {
    return <meshPhysicalMaterial color={COLOR.glass} side={DoubleSide} transparent opacity={enclosed ? 0.35 : 0.7} transmission={0.6} roughness={0.08} metalness={0} depthWrite={false} />
  }
  if (mat === 'shell') return <meshStandardMaterial color={COLOR.shell} side={DoubleSide} transparent opacity={0.25} metalness={0.4} roughness={0.35} depthWrite={false} />
  const metal = mat === 'paint' ? 0.4 : mat === 'rim' || mat === 'metal' ? 0.7 : 0.1
  const rough = mat === 'paint' ? 0.35 : mat === 'tire' || mat === 'trim' ? 0.85 : 0.45
  return <meshStandardMaterial color={COLOR[mat]} side={DoubleSide} metalness={metal} roughness={rough}
    emissive={mat === 'head' ? '#FFF2B0' : mat === 'tail' ? '#6A000A' : '#000000'} emissiveIntensity={mat === 'head' || mat === 'tail' ? 0.6 : 0} />
}

export default function VehicleMesh({ model, base, cargoH }: { model: VehicleModel; base: number; cargoH: number }) {
  const meshes = useMemo(() => buildVehicleGeometry(model), [model])
  // every carrier's space (a rig: vehicle, trailer, rack), at least 12 in tall when open-topped
  const outlines = useMemo(() => (model.cargos ?? [{ ...model.cargo, z1: model.cargo.z0 + cargoH }]).map(c => {
    const h = Math.max(c.z1 - c.z0, 12)
    return { geometry: new EdgesGeometry(new BoxGeometry((c.x1 - c.x0) * S, h * S, (c.y1 - c.y0) * S)), pos: [(c.x0 + c.x1) / 2 * S, (c.z0 + h / 2) * S, (c.y0 + c.y1) / 2 * S] as [number, number, number] }
  }), [model, cargoH])
  useEffect(() => () => { meshes.forEach(m => { m.geometry.dispose(); m.edges?.dispose() }); outlines.forEach(o => o.geometry.dispose()) }, [meshes, outlines])
  const b = model.bounds
  // wide enough that nothing near the vehicle (the person, a ramp) is clipped at the edge
  const span = Math.max(b.x1 - b.x0, b.y1 - b.y0) * S * 2.2
  return (
    <group position={[0, base * S, 0]}>
      {/* soft shadow on the ground, rendered once (static) */}
      <ContactShadows position={[(b.x0 + b.x1) / 2 * S, -model.floorH * S + 0.01, (b.y0 + b.y1) / 2 * S]} scale={span} far={(b.z1 - b.z0) * S} blur={2.4} opacity={0.3} resolution={256} frames={1} />
      {meshes.map(({ mat, geometry, edges }) => {
        const see = mat === 'shell' || mat === 'glass'
        return (
          <group key={mat}>
            <mesh geometry={geometry} renderOrder={see ? 2 : 0}><Material mat={mat} enclosed={model.enclosed} /></mesh>
            {edges && <lineSegments geometry={edges} renderOrder={3}><lineBasicMaterial color="#8E8E93" transparent opacity={mat === 'shell' ? 0.45 : 0.55} /></lineSegments>}
          </group>
        )
      })}
      {outlines.map((o, i) => (
        <lineSegments key={i} geometry={o.geometry} position={o.pos}>
          <lineBasicMaterial color="#0A84FF" transparent opacity={0.6} />
        </lineSegments>
      ))}
    </group>
  )
}
