// Generic low-poly vehicle models for "Will it fit?", built from primitives (no model files, no
// brands). Pure data, no three.js: Load3D turns the parts into merged meshes, VehicleSide draws
// them as a 2D side profile, and the tests check the geometry.
//
// Frame = the packer's deck frame (inches): x along the cargo (0 = the wall items lean on), y
// across (0 = the deck edge; pickup decks are the space between the wheel wells), z up from the
// cargo floor. The cargo space is exactly the vehicles.ts dims: x 0..l, y -side..w-side, z 0..h.
// The ground is at z = -floorH. All sizes approx.
import type { CargoView, ViewEquip, ViewUnit } from './loadLayout.js'
import type { PackedBox } from './pack.js'
import { rigVehicle, ROOF_RACK, TRAILERS, vehicleDeck, type CarrierKind, type Rig, type RigFit, type Vehicle, type VehicleId } from './vehicles.js'

export type Mat = 'paint' | 'shell' | 'glass' | 'tire' | 'rim' | 'metal' | 'deck' | 'head' | 'tail' | 'trim'
export type XZ = [number, number]
export type Part =
  | { kind: 'box'; mat: Mat; x: number; y: number; z: number; l: number; w: number; h: number }
  // a flat panel between two points of the side profile (x, z), spanning y0..y1, t thick
  | { kind: 'plate'; mat: Mat; a: XZ; b: XZ; y0: number; y1: number; t: number }
  // a cylinder along y (wheels, axles, rolls): centre (x, z), y0..y1; half = top half only (fender)
  | { kind: 'cyl'; mat: Mat; x: number; z: number; r: number; y0: number; y1: number; half?: boolean }
  // a side profile (x, z) extruded across y0..y1
  | { kind: 'profile'; mat: Mat; points: XZ[]; y0: number; y1: number }
  // a square bar between two 3D points (trailer tongue, rails)
  | { kind: 'beam'; mat: Mat; a: [number, number, number]; b: [number, number, number]; t: number }
  // a tire: torus in the x-z plane, centre (x, y, z), outer radius r, tube radius t
  | { kind: 'torus'; mat: Mat; x: number; y: number; z: number; r: number; t: number }

export interface Bounds { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }
export interface VehicleModel {
  id: VehicleId
  parts: Part[]
  cargo: Bounds        // the packer's space: l x w x h of vehicles.ts
  bounds: Bounds       // everything drawn
  floorH: number       // cargo floor above the ground (ground at z = -floorH)
  front: 1 | -1        // which way the vehicle faces along x (cars: +x, so long items go between the seats)
  enclosed: boolean    // body drawn see-through
  hitch?: { x: number; z: number }            // tow ball (deck frame)
  coupler?: { x: number; z: number }          // trailers: the coupler tip (deck frame)
  roof?: { x0: number; x1: number; z: number } // where a roof rack sits
  cargos?: Bounds[]                           // rigs: every carrier's space (cargo = the vehicle's)
}

// Per type: cargo floor height, wheel radius. approx.
const STYLE: Record<VehicleId, { floorH: number; r: number }> = {
  sedan: { floorH: 26, r: 13 }, hatchback: { floorH: 25, r: 13 }, suv: { floorH: 30, r: 15 }, minivan: { floorH: 22, r: 14 },
  pickup55: { floorH: 34, r: 16 }, pickup65: { floorH: 34, r: 16 }, pickup8: { floorH: 34, r: 16 },
  trailer58: { floorH: 20, r: 11 }, trailer612: { floorH: 20, r: 12 }, boxtruck16: { floorH: 42, r: 17 },
  van: { floorH: 22, r: 15 }, enc48: { floorH: 18, r: 11 }, enc58: { floorH: 18, r: 11 }, enc612: { floorH: 20, r: 12 },
}
const TIRE_W = 8
const PERSON_CLEAR = 22

export interface ModelOpts { tailgateDown?: boolean; bedCover?: boolean }

export function vehicleModel(v: Vehicle, opts: ModelOpts = {}): VehicleModel {
  const { floorH, r } = STYLE[v.id]
  const side = v.wells ? (v.w - v.wells) / 2 : 0
  const cy0 = -side, cy1 = v.w - side // cargo y range
  const ground = -floorH
  const parts: Part[] = []
  const add = (p: Part) => parts.push(p)
  const wheel = (x: number, y0: number, y1: number) => {
    add({ kind: 'cyl', mat: 'tire', x, z: ground + r, r, y0, y1 })
    add({ kind: 'cyl', mat: 'rim', x, z: ground + r, r: r * 0.55, y0: y0 - 0.3, y1: y1 + 0.3 })
  }
  const wheelPair = (x: number, yA: number, yB: number) => { wheel(x, yA - TIRE_W, yA); wheel(x, yB, yB + TIRE_W) }
  let front: 1 | -1 = -1
  let hitch: VehicleModel['hitch'], coupler: VehicleModel['coupler'], roofAt: VehicleModel['roof']
  let enclosed = false

  if (v.id === 'sedan' || v.id === 'hatchback' || v.id === 'suv' || v.id === 'minivan') {
    // Faces +x: the cargo is at the back, the cabin and hood ahead of x = l.
    front = 1; enclosed = true
    const wall = 4
    const y0 = cy0 - wall, y1 = cy1 + wall
    const c = {
      sedan: { ro: 8, cab: 78, hood: 40, rs: 0, ws: 24 },
      hatchback: { ro: 4, cab: 36, hood: 32, rs: 12, ws: 24 },
      suv: { ro: 6, cab: 42, hood: 40, rs: 5, ws: 22 },
      minivan: { ro: 6, cab: 40, hood: 30, rs: 5, ws: 28 },
    }[v.id]
    const zb = ground + 9                     // sill / bumper bottom
    const sedan = v.id === 'sedan'
    const roof = sedan ? v.h + 28 : v.h + 3
    const belt = sedan ? v.h + 2 : Math.max(v.h * 0.42, 8)
    const hoodZ = sedan ? v.h + 4 : belt - 2
    const xr = -c.ro, xf = v.l + c.cab + c.hood
    hitch = { x: xr - 6, z: ground + 18 }
    const ws0 = v.l + c.cab - c.ws, ws1 = v.l + c.cab
    // side profile of the body (outline of the side panels)
    const pts: XZ[] = sedan
      ? [[xr, zb], [xr, belt], [v.l - 2, belt], [v.l + 20, roof], [ws0, roof], [ws1, hoodZ], [xf, hoodZ - 4], [xf + 2, zb + 6], [xf, zb]]
      : [[xr, zb], [xr, belt], [xr + c.rs, roof], [ws0, roof], [ws1, hoodZ], [xf, hoodZ - 4], [xf + 2, zb + 6], [xf, zb]]
    add({ kind: 'profile', mat: 'shell', points: pts, y0, y1: y0 + 1.5 })
    add({ kind: 'profile', mat: 'shell', points: pts, y0: y1 - 1.5, y1 })
    // floor, roof, hood, nose, rear bumper (the back above the bumper is open: gate / lid up)
    add({ kind: 'box', mat: 'shell', x: xr, y: y0, z: zb, l: xf - xr, w: y1 - y0, h: 1.5 })
    const roofA: XZ = sedan ? [v.l + 20, roof] : [xr + c.rs, roof]
    roofAt = { x0: roofA[0], x1: v.l + c.cab - c.ws, z: roof + 1 }
    add({ kind: 'plate', mat: 'shell', a: roofA, b: [ws0, roof], y0, y1, t: 1.2 })
    add({ kind: 'plate', mat: 'glass', a: [ws0, roof], b: [ws1, hoodZ], y0: y0 + 1.5, y1: y1 - 1.5, t: 0.6 })
    add({ kind: 'plate', mat: 'shell', a: [ws1, hoodZ], b: [xf, hoodZ - 4], y0, y1, t: 1.2 })
    add({ kind: 'plate', mat: 'shell', a: [xf, hoodZ - 4], b: [xf + 2, zb + 6], y0, y1, t: 1.2 })
    add({ kind: 'box', mat: 'shell', x: xr - 1, y: y0, z: zb, l: 3, w: y1 - y0, h: -zb + 2 })
    if (sedan) {
      add({ kind: 'plate', mat: 'glass', a: [v.l - 2, belt], b: [v.l + 20, roof], y0: y0 + 1.5, y1: y1 - 1.5, t: 0.6 }) // rear window
      // trunk lid open: hinged at the rear window, raised steeply
      const tl = v.l + c.ro - 4, ang = (72 * Math.PI) / 180
      add({ kind: 'plate', mat: 'shell', a: [v.l - 2, belt], b: [v.l - 2 - tl * Math.cos(ang), belt + tl * Math.sin(ang)], y0: y0 + 1, y1: y1 - 1, t: 1.2 })
    } else {
      // liftgate open: hinged at the roof's back edge, swung up and back
      const gl = roof - belt + 4, ang = (18 * Math.PI) / 180
      const hx = xr + c.rs, end: XZ = [hx - gl * Math.cos(ang), roof + gl * Math.sin(ang)]
      add({ kind: 'plate', mat: 'shell', a: [hx, roof], b: end, y0: y0 + 1, y1: y1 - 1, t: 1.2 })
      add({ kind: 'plate', mat: 'glass', a: [hx - 3, roof + 1.5], b: [end[0] + gl * 0.35 * Math.cos(ang), end[1] - gl * 0.35 * Math.sin(ang) + 1.5], y0: y0 + 4, y1: y1 - 4, t: 0.5 })
    }
    // side windows
    const wx0 = sedan ? v.l + 22 : xr + c.rs + 4, wx1 = ws0 - 2
    for (const y of [y0 - 0.4, y1 - 0.2]) add({ kind: 'box', mat: 'glass', x: wx0, y, z: belt + 2, l: wx1 - wx0, w: 0.6, h: roof - belt - 5 })
    // lights, mirrors
    for (const y of [y0 + 2, y1 - 8]) {
      add({ kind: 'box', mat: 'head', x: xf - 1, y, z: hoodZ - 9, l: 2.5, w: 6, h: 3 })
      add({ kind: 'box', mat: 'tail', x: xr - 1.5, y, z: belt - 6, l: 2, w: 6, h: 4 })
    }
    add({ kind: 'box', mat: 'paint', x: ws1 - 6, y: y0 - 5, z: hoodZ + 2, l: 4, w: 5, h: 4 })
    add({ kind: 'box', mat: 'paint', x: ws1 - 6, y: y1, z: hoodZ + 2, l: 4, w: 5, h: 4 })
    // wheels: rear under the cargo, front under the hood
    wheelPair(Math.max(r + 2, Math.min(v.l * 0.35, v.l - r)), y0 + TIRE_W - 1, y1 - TIRE_W + 1)
    wheelPair(xf - c.hood * 0.55, y0 + TIRE_W - 1, y1 - TIRE_W + 1)
  } else if (v.id.startsWith('pickup')) {
    // Faces -x: the cab is ahead of the bed's front wall; the tailgate is at x = l.
    const by0 = cy0 - 2, by1 = cy1 + 2
    add({ kind: 'box', mat: 'paint', x: -2, y: by0, z: -4, l: v.l + 2, w: by1 - by0, h: 4 })            // bed floor
    add({ kind: 'box', mat: 'paint', x: -2, y: by0, z: 0, l: v.l + 2, w: 2, h: v.h })                   // bed sides
    add({ kind: 'box', mat: 'paint', x: -2, y: cy1, z: 0, l: v.l + 2, w: 2, h: v.h })
    add({ kind: 'box', mat: 'paint', x: -2, y: cy0, z: 0, l: 2, w: v.w, h: v.h })                       // bed front wall
    if (opts.tailgateDown) add({ kind: 'plate', mat: 'paint', a: [v.l, -1], b: [v.l + v.h, -1], y0: cy0, y1: cy1, t: 2 })
    else add({ kind: 'box', mat: 'paint', x: v.l, y: cy0, z: 0, l: 2, w: v.w, h: v.h })
    const ax = v.l / 2
    for (const [a, b] of [[cy0, 0], [v.wells!, cy1]] as const) add({ kind: 'box', mat: 'paint', x: ax - r - 2, y: a, z: 0, l: 2 * r + 4, w: b - a, h: 10 }) // wheel wells
    for (const y of [by0 - 0.5, by1 - 1]) add({ kind: 'box', mat: 'tail', x: v.l - 1, y, z: v.h - 8, l: 2.5, w: 1.5, h: 6 })
    cab(-2, by0, by1, v.h + 30, v.h + 8, 60, 40)
    hitch = { x: v.l + 8, z: ground + 20 }
    roofAt = { x0: -42, x1: -2, z: v.h + 30 }
    wheelPair(ax, by0 + 1, by1 - 1)
    wheelPair(-2 - 60 - 12, by0 + 1, by1 - 1)
  } else if (v.id.startsWith('trailer') || v.id.startsWith('enc')) {
    // Faces -x: the tongue and coupler ahead of x = 0; the ramp gate at x = l, folded down.
    add({ kind: 'box', mat: 'deck', x: 0, y: cy0, z: -3, l: v.l, w: v.w, h: 3 })
    const railH = 14
    for (const y of [cy0, cy1 - 1.5]) {
      add({ kind: 'box', mat: 'metal', x: 0, y, z: railH, l: v.l, w: 1.5, h: 1.5 })
      for (let x = 0; x <= v.l; x += v.l / Math.round(v.l / 24)) add({ kind: 'box', mat: 'metal', x: Math.min(x, v.l - 1.5), y, z: 0, l: 1.5, w: 1.5, h: railH })
    }
    add({ kind: 'box', mat: 'metal', x: 0, y: cy0, z: railH, l: 1.5, w: v.w, h: 1.5 })
    const ax = v.l * 0.55
    add({ kind: 'cyl', mat: 'metal', x: ax, z: ground + r, r: 1.5, y0: cy0 - TIRE_W - 1, y1: cy1 + TIRE_W + 1 })
    for (const [a, b] of [[cy0 - TIRE_W - 2, cy0], [cy1, cy1 + TIRE_W + 2]] as const) add({ kind: 'cyl', mat: 'paint', x: ax, z: ground + r, r: r + 3, y0: a, y1: b, half: true }) // fenders
    wheelPair(ax, cy0 - 1, cy1 + 1)
    add({ kind: 'beam', mat: 'metal', a: [0, cy0 + 4, -4], b: [-50, v.w / 2, -4], t: 3 })
    add({ kind: 'beam', mat: 'metal', a: [0, cy1 - 4, -4], b: [-50, v.w / 2, -4], t: 3 })
    coupler = { x: -58, z: -4 }
    add({ kind: 'box', mat: 'metal', x: -58, y: v.w / 2 - 2.5, z: -6, l: 9, w: 5, h: 4 })                 // coupler
    add({ kind: 'box', mat: 'metal', x: -40, y: v.w / 2 - 1, z: ground, l: 2, w: 2, h: floorH - 4 })      // jack stand
    const ramp = floorH / Math.sin((30 * Math.PI) / 180)
    add({ kind: 'plate', mat: 'deck', a: [v.l, -1.5], b: [v.l + ramp * Math.cos((30 * Math.PI) / 180), ground + 0.8], y0: cy0, y1: cy1, t: 1.5 })
    for (const y of [cy0 - 0.5, cy1 - 1]) add({ kind: 'box', mat: 'tail', x: v.l - 2, y, z: -3, l: 2, w: 1.5, h: 2.5 })
    if (v.id.startsWith('enc')) { // enclosed: a see-through box body over the deck
      enclosed = true
      add({ kind: 'box', mat: 'shell', x: -2, y: cy0 - 2, z: 0, l: v.l + 2, w: 2, h: v.h + 2 })
      add({ kind: 'box', mat: 'shell', x: -2, y: cy1, z: 0, l: v.l + 2, w: 2, h: v.h + 2 })
      add({ kind: 'box', mat: 'shell', x: -2, y: cy0, z: 0, l: 2, w: v.w, h: v.h })
      add({ kind: 'box', mat: 'shell', x: -2, y: cy0 - 2, z: v.h, l: v.l + 2, w: v.w + 4, h: 2 })
    }
  } else {
    // Box truck. Faces -x: the cab ahead of the box; the roll-up door at x = l rolled up.
    enclosed = true
    add({ kind: 'box', mat: 'paint', x: -2, y: cy0 - 2, z: -5, l: v.l + 4, w: v.w + 4, h: 5 })            // floor + frame
    add({ kind: 'box', mat: 'shell', x: -2, y: cy0 - 2, z: 0, l: v.l + 4, w: 2, h: v.h })                 // walls
    add({ kind: 'box', mat: 'shell', x: -2, y: cy1, z: 0, l: v.l + 4, w: 2, h: v.h })
    add({ kind: 'box', mat: 'shell', x: -2, y: cy0, z: 0, l: 2, w: v.w, h: v.h })
    add({ kind: 'box', mat: 'shell', x: -2, y: cy0 - 2, z: v.h, l: v.l + 4, w: v.w + 4, h: 2 })           // roof
    add({ kind: 'cyl', mat: 'paint', x: v.l - 3, z: v.h - 4, r: 4, y0: cy0, y1: cy1 })                     // door rolled up
    for (const y of [cy0 - 2.5, cy1 + 1]) add({ kind: 'box', mat: 'tail', x: v.l + 1, y, z: -12, l: 2, w: 1.5, h: 6 })
    cab(-6, cy0 - 1, cy1 + 1, v.h - 6, v.h * 0.45, 62, 30)
    hitch = { x: v.l + 10, z: ground + 20 }
    roofAt = { x0: 0, x1: v.l, z: v.h + 2 }
    wheelPair(v.l * 0.72, cy0 - 1, cy1 + 1)
    wheelPair(-6 - 62 + 14, cy0 + 1, cy1 - 1)
  }

  // A cab (pickup, box truck) ahead of x = xb, facing -x: opaque, with windows and lights.
  function cab(xb: number, y0: number, y1: number, roof: number, hoodZ: number, len: number, hood: number) {
    const zb = ground + 10
    const xw = xb - len + 20, xh = xb - len, xn = xb - len - hood
    add({ kind: 'profile', mat: 'paint', points: [[xb, zb], [xb, roof], [xw, roof], [xh, hoodZ], [xn, hoodZ - 3], [xn - 2, zb + 8], [xn, zb]], y0, y1 })
    add({ kind: 'plate', mat: 'glass', a: [xw - 0.6, roof - 1], b: [xh - 0.6, hoodZ + 1], y0: y0 + 2, y1: y1 - 2, t: 0.6 })
    for (const y of [y0 - 0.4, y1 - 0.2]) add({ kind: 'box', mat: 'glass', x: xw + 2, y, z: hoodZ + 4, l: xb - xw - 6, w: 0.6, h: roof - hoodZ - 7 })
    add({ kind: 'box', mat: 'glass', x: xb - 0.2, y: y0 + 6, z: hoodZ + 6, l: 0.6, w: y1 - y0 - 12, h: roof - hoodZ - 10 })
    for (const y of [y0 + 3, y1 - 10]) add({ kind: 'box', mat: 'head', x: xn - 1.5, y, z: hoodZ - 10, l: 2, w: 7, h: 4 })
    add({ kind: 'box', mat: 'paint', x: xw + 2, y: y0 - 6, z: hoodZ + 4, l: 3, w: 6, h: 7 })
    add({ kind: 'box', mat: 'paint', x: xw + 2, y: y1, z: hoodZ + 4, l: 3, w: 6, h: 7 })
  }

  const cargo: Bounds = { x0: 0, x1: v.l, y0: cy0, y1: cy1, z0: 0, z1: v.h }
  return { id: v.id, parts, cargo, bounds: partsBounds(parts), floorH, front, enclosed, hitch, coupler, roof: roofAt }
}

export function partsBounds(parts: Part[]): Bounds {
  const b: Bounds = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity }
  const pt = (x: number, y: number, z: number) => {
    b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); b.z0 = Math.min(b.z0, z); b.z1 = Math.max(b.z1, z)
  }
  for (const p of parts) {
    if (p.kind === 'box') { pt(p.x, p.y, p.z); pt(p.x + p.l, p.y + p.w, p.z + p.h) }
    else if (p.kind === 'plate') { for (const [x, z] of [p.a, p.b]) { pt(x, p.y0, z - p.t / 2); pt(x, p.y1, z + p.t / 2) } }
    else if (p.kind === 'cyl') { pt(p.x - p.r, p.y0, p.half ? p.z : p.z - p.r); pt(p.x + p.r, p.y1, p.z + p.r) }
    else if (p.kind === 'profile') for (const [x, z] of p.points) { pt(x, p.y0, z); pt(x, p.y1, z) }
    else if (p.kind === 'torus') { pt(p.x - p.r, p.y - p.t, p.z - p.r); pt(p.x + p.r, p.y + p.t, p.z + p.r) }
    else { for (const q of [p.a, p.b]) { pt(q[0] - p.t / 2, q[1] - p.t / 2, q[2] - p.t / 2); pt(q[0] + p.t / 2, q[1] + p.t / 2, q[2] + p.t / 2) } }
  }
  return b
}

// The vehicle for the load views (src/Load3D.tsx, src/LoadIso.tsx, src/VehicleSide.tsx): the
// packer deck raised to its floor height, its cargo outline, model and drawing extent.
export function vehicleView(v: Vehicle, opts: ModelOpts = {}): ViewEquip {
  const model = vehicleModel(v, opts)
  const d = vehicleDeck(v)
  const cargo: CargoView = { l: v.l, w: v.w, h: v.openTop ? v.h : v.loadH, openTop: v.openTop, wells: v.wells, model }
  const b = model.bounds
  return {
    ...d,
    deck: { ...d.deck, h: model.floorH },
    cargo,
    extent: { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, z1: b.z1 + model.floorH },
    // the person stands off the far end (cars: by the open hatch; trucks: by the cab), clear of the body
    person: { x: b.x0 - PERSON_CLEAR, y: b.y0 - PERSON_CLEAR / 2 },
  }
}

// ---------- rigs: vehicle + trailer (hitched) + roof rack, as one scene ----------

export interface Place { dx: number; dy: number; dz: number; mirror: boolean } // x' = mirror ? dx - x : dx + x
const px = (t: Place, x: number) => (t.mirror ? t.dx - x : t.dx + x)

export function placeParts(parts: Part[], t: Place): Part[] {
  return parts.map(p => {
    if (p.kind === 'box') return { ...p, x: t.mirror ? t.dx - (p.x + p.l) : t.dx + p.x, y: p.y + t.dy, z: p.z + t.dz }
    if (p.kind === 'plate') return { ...p, a: [px(t, p.a[0]), p.a[1] + t.dz], b: [px(t, p.b[0]), p.b[1] + t.dz], y0: p.y0 + t.dy, y1: p.y1 + t.dy }
    if (p.kind === 'cyl') return { ...p, x: px(t, p.x), z: p.z + t.dz, y0: p.y0 + t.dy, y1: p.y1 + t.dy }
    if (p.kind === 'profile') return { ...p, points: p.points.map(([x, z]) => [px(t, x), z + t.dz] as XZ), y0: p.y0 + t.dy, y1: p.y1 + t.dy }
    if (p.kind === 'torus') return { ...p, x: px(t, p.x), z: p.z + t.dz, y: p.y + t.dy }
    return { ...p, a: [px(t, p.a[0]), p.a[1] + t.dy, p.a[2] + t.dz], b: [px(t, p.b[0]), p.b[1] + t.dy, p.b[2] + t.dz] }
  })
}
export function placeBox<B extends { x: number; y: number; z: number; l: number }>(b: B, t: Place): B {
  return { ...b, x: t.mirror ? t.dx - (b.x + b.l) : t.dx + b.x, y: b.y + t.dy, z: b.z + t.dz }
}
const placeBounds = (b: Bounds, t: Place): Bounds => ({
  x0: Math.min(px(t, b.x0), px(t, b.x1)), x1: Math.max(px(t, b.x0), px(t, b.x1)), y0: b.y0 + t.dy, y1: b.y1 + t.dy, z0: b.z0 + t.dz, z1: b.z1 + t.dz,
})

export const HITCH_GAP = 3 // between the ball and the coupler tip, drawn

export interface RigScene { model: VehicleModel; place: Record<CarrierKind, Place | undefined> }

// The vehicle where it stands (ground at z = 0), the trailer behind it on the hitch (mirrored
// for cars, which face +x), the rack on the roof. All in one model (floorH 0).
export function rigScene(rig: Rig, opts: ModelOpts = {}): RigScene {
  const v = rigVehicle(rig)
  const vm = vehicleModel(v, { ...opts, bedCover: !!rig.bedCover && v.id.startsWith('pickup') })
  const place: Record<CarrierKind, Place | undefined> = { vehicle: { dx: 0, dy: 0, dz: vm.floorH, mirror: false }, trailer: undefined, rack: undefined }
  const parts = placeParts(vm.parts, place.vehicle!)
  const cargos = [placeBounds(vm.cargo, place.vehicle!)]
  if (rig.trailer) {
    const tv = TRAILERS[rig.trailer]
    const tm = vehicleModel(tv)
    const hitch = vm.hitch ?? { x: vm.front === 1 ? vm.bounds.x0 : vm.bounds.x1, z: -vm.floorH + 18 }
    const cx = tm.coupler?.x ?? 0
    // trailer centred on the vehicle's width; coupler tip HITCH_GAP behind the ball
    const dy = (vm.cargo.y0 + vm.cargo.y1) / 2 - (tm.cargo.y0 + tm.cargo.y1) / 2
    const t: Place = vm.front === 1
      ? { dx: hitch.x - HITCH_GAP + cx, dy, dz: tm.floorH, mirror: true }   // x' = dx - x: the coupler (x = cx) lands at hitch - gap
      : { dx: hitch.x + HITCH_GAP - cx, dy, dz: tm.floorH, mirror: false }
    place.trailer = t
    parts.push(...placeParts(tm.parts, t))
    // the ball, on a short drawbar
    const ballX = hitch.x, ballZ = hitch.z + vm.floorH
    parts.push({ kind: 'box', mat: 'metal', x: Math.min(ballX, ballX - vm.front * 6), y: (vm.cargo.y0 + vm.cargo.y1) / 2 - 1, z: ballZ - 2, l: 6, w: 2, h: 2 })
    parts.push({ kind: 'cyl', mat: 'metal', x: ballX, z: ballZ + 1, r: 1.2, y0: (vm.cargo.y0 + vm.cargo.y1) / 2 - 1.2, y1: (vm.cargo.y0 + vm.cargo.y1) / 2 + 1.2 })
    cargos.push(placeBounds(tm.cargo, t))
  }
  if (rig.roofRack && vm.roof) {
    const r = vm.roof, cxm = (r.x0 + r.x1) / 2
    const t: Place = { dx: cxm - ROOF_RACK.l / 2, dy: (vm.cargo.y0 + vm.cargo.y1) / 2 - ROOF_RACK.w / 2, dz: vm.floorH + r.z + 3, mirror: false }
    place.rack = t
    for (const x of [6, ROOF_RACK.l - 8]) parts.push({ kind: 'box', mat: 'trim', x: t.dx + x, y: t.dy - 2, z: t.dz - 1.5, l: 2, w: ROOF_RACK.w + 4, h: 1.5 })
    for (const y of [-2, ROOF_RACK.w]) parts.push({ kind: 'box', mat: 'trim', x: t.dx, y: t.dy + y, z: t.dz - 3, l: ROOF_RACK.l, w: 2, h: 1.5 })
    cargos.push({ x0: t.dx, x1: t.dx + ROOF_RACK.l, y0: t.dy, y1: t.dy + ROOF_RACK.w, z0: t.dz, z1: t.dz + ROOF_RACK.maxStack })
  }
  const model: VehicleModel = { ...vm, parts, floorH: 0, bounds: partsBounds(parts), cargo: cargos[0], cargos, enclosed: vm.enclosed }
  return { model, place }
}

// One view unit per trip: the rig model with that trip's boxes moved into the rig frame.
export function rigViews(fit: RigFit, opts: ModelOpts = {}): ViewUnit[] {
  return Array.from({ length: Math.max(1, fit.trips.length) }, (_, i) => {
    const loads = fit.trips[i] ?? []
    const tailgateDown = loads.some(l => l.carrier.kind === 'vehicle' && l.pack.maxLongOverhang > 0)
    const { model, place } = rigScene(fit.rig, { ...opts, tailgateDown })
    const boxes: PackedBox[] = loads.flatMap(l => l.pack.boxes.map(b => ({ ...placeBox(b, place[l.carrier.kind]!), unit: 0 })))
    const b = model.bounds
    const d = vehicleDeck(rigVehicle(fit.rig))
    const equip: ViewEquip = {
      ...d, deck: { ...d.deck, h: 0 },
      cargo: { l: model.cargo.x1 - model.cargo.x0, w: model.cargo.y1 - model.cargo.y0, h: model.cargo.z1 - model.cargo.z0, openTop: false, model },
      extent: { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, z1: b.z1 },
      person: { x: b.x0 - PERSON_CLEAR, y: b.y0 - PERSON_CLEAR / 2 },
    }
    return { equip, boxes }
  })
}
