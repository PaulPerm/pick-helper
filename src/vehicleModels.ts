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
  | { kind: 'profile'; mat: Mat; points: XZ[]; y0: number; y1: number; bevel?: number }
  // a plan outline (x, y) extruded up from z0 to z1 (a trailer's V-nose)
  | { kind: 'plan'; mat: Mat; points: [number, number][]; z0: number; z1: number }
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
  let front: 1 | -1 = -1
  let enclosed = false
  let hitch: VehicleModel['hitch'], coupler: VehicleModel['coupler'], roofAt: VehicleModel['roof']

  // A wheel: torus tire, rim disc, 5 spokes and a hub on the outer face. yIn..yOut across.
  const wheel = (x: number, yA: number, yB: number, rr = r) => {
    const yc = (yA + yB) / 2, out = Math.abs(yB) > Math.abs(yA) ? yB : yA, dir = out === yB ? 1 : -1
    const z = ground + rr
    add({ kind: 'torus', mat: 'tire', x, y: yc, z, r: rr, t: (yB - yA) / 2 })
    add({ kind: 'cyl', mat: 'rim', x, z, r: rr - 5.5, y0: yc - 1, y1: yc + 1 })
    for (let k = 0; k < 5; k++) {
      const a = (k * 2 * Math.PI) / 5 + Math.PI / 2
      add({ kind: 'beam', mat: 'rim', a: [x, out - dir * 1.5, z], b: [x + Math.cos(a) * (rr - 5.5), out - dir * 1.5, z + Math.sin(a) * (rr - 5.5)], t: 1.6 })
    }
    add({ kind: 'cyl', mat: 'rim', x, z, r: 2.2, y0: Math.min(out, out - dir * 2.5), y1: Math.max(out, out - dir * 2.5) })
  }
  const wheelPair = (x: number, yOut0: number, yOut1: number, rr = r) => { wheel(x, yOut0, yOut0 + TIRE_W, rr); wheel(x, yOut1 - TIRE_W, yOut1, rr) }
  // A side panel: an outline of the top / ends, the bottom edge with wheel arches cut in, extruded
  // thin with a small bevel so the edges read rounded.
  const panel = (top: XZ[], zb: number, wheels: number[], rr: number, y0: number, y1: number, mat: Mat = 'shell', radius = 6) =>
    add({ kind: 'profile', mat, points: withArches(rounded(top, radius), zb, wheels, ground + rr, rr + 2.5), y0, y1, bevel: Math.min(0.8, (y1 - y0) / 3) })
  const seam = (x: number, z0: number, z1: number, y: number) => add({ kind: 'box', mat: 'metal', x: x - 0.12, y: y - 0.1, z: z0, l: 0.25, w: 0.2, h: z1 - z0 }) // a fine door line

  if (v.id === 'sedan' || v.id === 'hatchback' || v.id === 'suv' || v.id === 'minivan') {
    // Faces +x: the cargo at the back, the cabin and hood ahead of x = l.
    front = 1; enclosed = true
    const wall = 4
    const y0 = cy0 - wall, y1 = cy1 + wall
    const c = {
      sedan: { ro: 8, cab: 78, hood: 40, rs: 0, ws: 26 },
      hatchback: { ro: 4, cab: 36, hood: 32, rs: 14, ws: 26 },
      suv: { ro: 6, cab: 42, hood: 40, rs: 6, ws: 24 },
      minivan: { ro: 6, cab: 40, hood: 30, rs: 6, ws: 30 },
    }[v.id]
    const sedan = v.id === 'sedan'
    const zb = ground + 9
    const roof = sedan ? v.h + 28 : v.h + 3
    const belt = sedan ? v.h + 2 : Math.max(v.h * 0.42, 8)
    const hoodZ = sedan ? v.h + 4 : belt - 2
    const xr = -c.ro, xf = v.l + c.cab + c.hood
    const ws0 = v.l + c.cab - c.ws, ws1 = v.l + c.cab
    const rearX = Math.max(r + 2, Math.min(v.l * 0.35, v.l - r)), frontX = xf - c.hood * 0.55
    hitch = { x: xr - 6, z: ground + 18 }
    const roofA: XZ = sedan ? [v.l + 20, roof] : [xr + c.rs, roof]
    roofAt = { x0: roofA[0], x1: ws0, z: roof + 1 }
    // side profile: rear, roofline, windshield rake, hood, nose (bottom edge: arches)
    const top: XZ[] = sedan
      ? [[xr, zb], [xr, belt], [v.l - 2, belt], [v.l + 20, roof], [ws0, roof], [ws1, hoodZ], [xf, hoodZ - 4], [xf + 2, zb + 6], [xf, zb]]
      : [[xr, zb], [xr, belt], [xr + c.rs, roof], [ws0, roof], [ws1, hoodZ], [xf, hoodZ - 4], [xf + 2, zb + 6], [xf, zb]]
    panel(top, zb, [frontX, rearX], r, y0, y0 + 2)
    panel(top, zb, [frontX, rearX], r, y1 - 2, y1)
    // floor, roof, hood, nose; the back above the bumper is open (liftgate / lid up)
    add({ kind: 'box', mat: 'shell', x: xr, y: y0 + 2, z: -1.5, l: xf - xr, w: y1 - y0 - 4, h: 1.5 })
    add({ kind: 'plate', mat: 'shell', a: roofA, b: [ws0, roof], y0, y1, t: 1.2 })
    add({ kind: 'plate', mat: 'glass', a: [ws0, roof], b: [ws1, hoodZ], y0: y0 + 2, y1: y1 - 2, t: 0.6 })
    add({ kind: 'plate', mat: 'shell', a: [ws1, hoodZ], b: [xf, hoodZ - 4], y0, y1, t: 1.2 })
    add({ kind: 'plate', mat: 'shell', a: [xf, hoodZ - 4], b: [xf + 2, zb + 6], y0, y1, t: 1.2 })
    // black bumpers, light strips
    add({ kind: 'box', mat: 'trim', x: xr - 2, y: y0 - 0.5, z: zb, l: 4, w: y1 - y0 + 1, h: 7 })
    add({ kind: 'box', mat: 'trim', x: xf - 1, y: y0 - 0.5, z: zb, l: 4, w: y1 - y0 + 1, h: 7 })
    add({ kind: 'box', mat: 'head', x: xf - 0.5, y: y0 + 2, z: hoodZ - 8, l: 2.2, w: y1 - y0 - 4, h: 2.5 })
    add({ kind: 'box', mat: 'tail', x: xr - 1.2, y: y0 + 1, z: belt - 5, l: 1.6, w: y1 - y0 - 2, h: 2.5 })
    if (sedan) {
      add({ kind: 'plate', mat: 'glass', a: [v.l - 2, belt], b: [v.l + 20, roof], y0: y0 + 2, y1: y1 - 2, t: 0.6 }) // rear window
      const tl = v.l + c.ro - 4, ang = (72 * Math.PI) / 180 // trunk lid up
      add({ kind: 'plate', mat: 'shell', a: [v.l - 2, belt], b: [v.l - 2 - tl * Math.cos(ang), belt + tl * Math.sin(ang)], y0: y0 + 1, y1: y1 - 1, t: 1.2 })
    } else {
      const gl = roof - belt + 4, ang = (18 * Math.PI) / 180 // liftgate up and back
      const hx = xr + c.rs, end: XZ = [hx - gl * Math.cos(ang), roof + gl * Math.sin(ang)]
      add({ kind: 'plate', mat: 'shell', a: [hx, roof], b: end, y0: y0 + 1, y1: y1 - 1, t: 1.2 })
      add({ kind: 'plate', mat: 'glass', a: [hx - 3, roof + 1.5], b: [end[0] + gl * 0.35 * Math.cos(ang), end[1] - gl * 0.35 * Math.sin(ang) + 1.5], y0: y0 + 4, y1: y1 - 4, t: 0.5 })
      add({ kind: 'box', mat: 'tail', x: end[0] - 1, y: y0 + 2, z: end[1] - 1, l: 2, w: y1 - y0 - 4, h: 1.5 })
    }
    // side glass (split at the B-pillar), door seams, mirrors
    const wx0 = sedan ? v.l + 22 : xr + c.rs + 4, wx1 = ws0 - 2, bp = (Math.max(wx0, v.l) + wx1) / 2
    for (const [y, f] of [[y0 - 0.5, 0], [y1 - 0.1, 1]] as const) {
      const win = (a: number, b: number) => add({ kind: 'profile', mat: 'glass', points: rounded([[a, belt + 2], [a + (a === wx0 && !sedan ? 2 : 0), roof - 3], [b, roof - 3], [b + (b === wx1 ? 6 : 0), belt + 2]], 2), y0: y, y1: y + 0.6 })
      win(wx0, bp - 1.5); win(bp + 1.5, wx1)
      for (const x of [bp, v.l + c.cab - 2]) seam(x, zb + 2, belt + 1, f ? y1 + 0.1 : y0 - 0.1)
      add({ kind: 'box', mat: 'trim', x: ws1 - 6, y: f ? y1 : y0 - 5, z: hoodZ + 2, l: 4, w: 5, h: 4 })
    }
    wheelPair(rearX, y0, y1)
    wheelPair(frontX, y0, y1)
  } else if (v.id.startsWith('pickup')) {
    // Faces -x: the cab ahead of the bed's front wall; the tailgate at x = l.
    const by0 = cy0 - 2, by1 = cy1 + 2, ax = v.l / 2, fx = -2 - 60 - 12
    const zbB = -6
    // bed: floor, sides (wheel arch cut), front wall, tailgate (down when used)
    add({ kind: 'box', mat: 'paint', x: -2, y: by0, z: -4, l: v.l + 2, w: by1 - by0, h: 4 })
    const bedSide: XZ[] = [[v.l + 2, zbB], [v.l + 2, v.h], [-2, v.h], [-2, zbB]]
    for (const [a, b] of [[by0, by0 + 2], [by1 - 2, by1]] as const) add({ kind: 'profile', mat: 'paint', points: withArches(rounded(bedSide, 1.5), zbB, [ax], ground + r, r + 2.5), y0: a, y1: b, bevel: 0.5 })
    add({ kind: 'box', mat: 'paint', x: -2, y: cy0, z: 0, l: 2, w: v.w, h: v.h })
    if (opts.tailgateDown && !opts.bedCover) add({ kind: 'plate', mat: 'paint', a: [v.l, -1], b: [v.l + v.h, -1], y0: cy0, y1: cy1, t: 2 })
    else add({ kind: 'box', mat: 'paint', x: v.l, y: cy0, z: 0, l: 2, w: v.w, h: v.h })
    for (const [a, b] of [[cy0, 0], [v.wells!, cy1]] as const) add({ kind: 'box', mat: 'paint', x: ax - r - 2, y: a, z: 0, l: 2 * r + 4, w: b - a, h: 10 }) // wheel wells
    if (opts.bedCover) add({ kind: 'box', mat: 'shell', x: -2, y: by0, z: v.h, l: v.l + 4, w: by1 - by0, h: 1.5 })   // cover / cap
    add({ kind: 'box', mat: 'trim', x: v.l + 2, y: by0, z: zbB - 2, l: 4, w: by1 - by0, h: 6 })                       // rear bumper
    for (const y of [by0 - 0.4, by1 - 1.1]) add({ kind: 'box', mat: 'tail', x: v.l, y, z: v.h - 12, l: 2.4, w: 1.5, h: 9 })
    cab(-2, by0, by1, v.h + 30, v.h + 8, 60, 40, [fx])
    hitch = { x: v.l + 8, z: ground + 20 }
    roofAt = { x0: -42, x1: -2, z: v.h + 30 }
    wheelPair(ax, by0 + 1, by1 - 1)
    wheelPair(fx, by0 + 1, by1 - 1)
  } else if (v.id.startsWith('trailer') || v.id.startsWith('enc')) {
    // Faces -x: tongue and coupler ahead of x = 0; the ramp gate / ramp door at x = l, down.
    const enc = v.id.startsWith('enc')
    add({ kind: 'box', mat: 'deck', x: 0, y: cy0, z: -3, l: v.l, w: v.w, h: 3 })
    const ax = v.l * 0.55
    if (!enc) {
      const railH = 14
      for (const y of [cy0 + 0.75, cy1 - 0.75]) {
        add({ kind: 'beam', mat: 'metal', a: [0, y, railH], b: [v.l, y, railH], t: 1.5 })
        for (let x = 0; x <= v.l + 0.1; x += v.l / Math.round(v.l / 24)) add({ kind: 'beam', mat: 'metal', a: [x, y, 0], b: [x, y, railH], t: 1.5 })
      }
      add({ kind: 'beam', mat: 'metal', a: [0.75, cy0, railH], b: [0.75, cy1, railH], t: 1.5 })
      for (const [a, b] of [[cy0 - TIRE_W - 2, cy0], [cy1, cy1 + TIRE_W + 2]] as const) add({ kind: 'cyl', mat: 'paint', x: ax, z: ground + r, r: r + 3, y0: a, y1: b, half: true }) // fenders
      wheelPair(ax, cy0 - TIRE_W - 1, cy1 + TIRE_W + 1)
    } else {
      // box body: walls with a rounded top, a V-nose (6x12) or a rounded front, roof
      enclosed = true
      const wallTop: XZ[] = [[v.l + 1, -3], [v.l + 1, v.h + 2], [-1, v.h + 2], [-1, -3]]
      for (const [a, b] of [[cy0 - 2, cy0], [cy1, cy1 + 2]] as const) add({ kind: 'profile', mat: 'shell', points: rounded(wallTop, 5), y0: a, y1: b, bevel: 0.6 })
      const nose = v.id === 'enc612' ? 24 : 8
      add({ kind: 'plan', mat: 'shell', points: rounded([[-1, cy0 - 2], [-1 - nose, (cy0 + cy1) / 2], [-1, cy1 + 2]], v.id === 'enc612' ? 3 : 10, 6), z0: -3, z1: v.h + 2 })
      add({ kind: 'plan', mat: 'shell', points: [[-1, cy0 - 2], [-1 - nose, (cy0 + cy1) / 2], [-1, cy1 + 2], [v.l + 1, cy1 + 2], [v.l + 1, cy0 - 2]], z0: v.h + 2, z1: v.h + 3.5 })
      add({ kind: 'box', mat: 'trim', x: v.l, y: cy0 - 2.5, z: -3, l: 2, w: v.w + 5, h: 3 })
      for (const y of [cy0 - 2.3, cy1 + 2]) add({ kind: 'box', mat: 'paint', x: ax - r - 3, y: y < 0 ? y - 0.2 : y, z: ground + r * 2 - 1, l: 2 * r + 6, w: 0.5, h: 4 }) // fender trim
      wheelPair(ax, cy0 - 1, cy1 + 1)
    }
    add({ kind: 'beam', mat: 'metal', a: [0, cy0 + 4, -4], b: [-50, (cy0 + cy1) / 2, -4], t: 3 })
    add({ kind: 'beam', mat: 'metal', a: [0, cy1 - 4, -4], b: [-50, (cy0 + cy1) / 2, -4], t: 3 })
    coupler = { x: -58, z: -4 }
    add({ kind: 'box', mat: 'metal', x: -58, y: (cy0 + cy1) / 2 - 2.5, z: -6, l: 9, w: 5, h: 4 })              // coupler
    add({ kind: 'box', mat: 'metal', x: -40, y: (cy0 + cy1) / 2 - 1, z: ground, l: 2, w: 2, h: floorH - 4 })   // jack stand
    const ang = (30 * Math.PI) / 180, ramp = floorH / Math.sin(ang)
    add({ kind: 'plate', mat: enc ? 'shell' : 'deck', a: [v.l, -1.5], b: [v.l + ramp * Math.cos(ang), ground + 0.8], y0: cy0, y1: cy1, t: 1.5 })
    for (const y of [cy0 - 0.5, cy1 - 1]) add({ kind: 'box', mat: 'tail', x: v.l - 2, y, z: -3, l: 2, w: 1.5, h: 2.5 })
  } else if (v.id === 'van') {
    // Cargo van, faces -x: one body, short hood; rear doors swung open.
    enclosed = true
    const wall = 3, y0 = cy0 - wall, y1 = cy1 + wall
    const zb = ground + 10, roof = v.h + 3, rearX = v.l * 0.78, fX = -50
    const top: XZ[] = [[v.l + 2, zb], [v.l + 2, roof], [-24, roof], [-48, v.h * 0.45], [-70, v.h * 0.32], [-74, zb + 6], [-72, zb]]
    panel(top, zb, [rearX, fX], r, y0, y0 + 2, 'shell', 8)
    panel(top, zb, [rearX, fX], r, y1 - 2, y1, 'shell', 8)
    add({ kind: 'box', mat: 'shell', x: -72, y: y0 + 2, z: -1.5, l: v.l + 74, w: y1 - y0 - 4, h: 1.5 })
    add({ kind: 'plate', mat: 'shell', a: [-24, roof], b: [v.l + 2, roof], y0, y1, t: 1.5 })
    add({ kind: 'plate', mat: 'glass', a: [-24, roof - 1], b: [-48, v.h * 0.45], y0: y0 + 2, y1: y1 - 2, t: 0.6 })
    add({ kind: 'plate', mat: 'shell', a: [-48, v.h * 0.45], b: [-70, v.h * 0.32], y0, y1, t: 1.2 })
    for (const [y, f] of [[y0 - 0.5, 0], [y1 - 0.1, 1]] as const) {
      add({ kind: 'profile', mat: 'glass', points: rounded([[-44, v.h * 0.5], [-26, roof - 4], [-6, roof - 4], [-6, v.h * 0.5]], 2), y0: y, y1: y + 0.6 })
      seam(-4, zb + 2, roof - 2, f ? y1 + 0.1 : y0 - 0.1); seam(30, zb + 2, roof - 2, f ? y1 + 0.1 : y0 - 0.1)
      add({ kind: 'box', mat: 'trim', x: -46, y: f ? y1 : y0 - 6, z: v.h * 0.5, l: 3, w: 6, h: 6 })
    }
    for (const [a, b] of [[y0, (y0 + y1) / 2], [(y0 + y1) / 2, y1]] as const) { // rear doors swung out flat against the sides
      const yy = a === y0 ? y0 - 1.5 : y1
      add({ kind: 'box', mat: 'shell', x: v.l + 2, y: yy, z: zb + 2, l: b - a, w: 1.5, h: roof - zb - 4 })
    }
    add({ kind: 'box', mat: 'trim', x: v.l + 1, y: y0 - 0.5, z: zb - 1, l: 4, w: y1 - y0 + 1, h: 6 })
    add({ kind: 'box', mat: 'trim', x: -75, y: y0 - 0.5, z: zb - 1, l: 4, w: y1 - y0 + 1, h: 7 })
    add({ kind: 'box', mat: 'head', x: -74.5, y: y0 + 3, z: v.h * 0.32 - 7, l: 2, w: y1 - y0 - 6, h: 3 })
    for (const y of [y0 - 0.4, y1 - 1.1]) add({ kind: 'box', mat: 'tail', x: v.l + 1.5, y, z: zb + 10, l: 1.5, w: 1.5, h: 14 })
    hitch = { x: v.l + 10, z: ground + 18 }
    roofAt = { x0: 0, x1: v.l, z: roof + 1 }
    wheelPair(rearX, y0, y1)
    wheelPair(fX, y0, y1)
  } else {
    // Box truck, faces -x: the cab ahead of the box; the roll-up door at x = l rolled up.
    enclosed = true
    add({ kind: 'box', mat: 'trim', x: -2, y: cy0 - 2, z: -5, l: v.l + 4, w: v.w + 4, h: 5 })               // floor + frame
    const wallTop: XZ[] = [[v.l + 2, -5], [v.l + 2, v.h + 2], [-2, v.h + 2], [-2, -5]]
    for (const [a, b] of [[cy0 - 2, cy0], [cy1, cy1 + 2]] as const) add({ kind: 'profile', mat: 'shell', points: rounded(wallTop, 4), y0: a, y1: b, bevel: 0.6 })
    add({ kind: 'box', mat: 'shell', x: -2, y: cy0, z: 0, l: 2, w: v.w, h: v.h })
    add({ kind: 'box', mat: 'shell', x: -2, y: cy0 - 2, z: v.h, l: v.l + 4, w: v.w + 4, h: 2 })
    add({ kind: 'cyl', mat: 'paint', x: v.l - 3, z: v.h - 4, r: 4, y0: cy0, y1: cy1 })                       // door rolled up
    for (const y of [cy0 - 2.5, cy1 + 1]) add({ kind: 'box', mat: 'tail', x: v.l + 1, y, z: -12, l: 2, w: 1.5, h: 6 })
    add({ kind: 'box', mat: 'trim', x: v.l + 1, y: cy0 - 2, z: ground + 14, l: 4, w: v.w + 4, h: 6 })
    const fx = -6 - 62 + 14
    cab(-6, cy0 - 1, cy1 + 1, v.h - 6, v.h * 0.45, 62, 30, [fx])
    hitch = { x: v.l + 10, z: ground + 20 }
    roofAt = { x0: 0, x1: v.l, z: v.h + 4 }
    wheelPair(v.l * 0.72, cy0 - 1, cy1 + 1)
    wheelPair(fx, cy0 + 1, cy1 - 1)
  }

  // A cab (pickup, box truck) ahead of x = xb, facing -x: opaque, glass all round, light strips.
  function cab(xb: number, y0: number, y1: number, roof: number, hoodZ: number, len: number, hood: number, wheels: number[]) {
    const zb = ground + 10
    const xw = xb - len + 20, xh = xb - len, xn = xb - len - hood
    const top: XZ[] = [[xb, zb], [xb, roof], [xw, roof], [xh, hoodZ], [xn, hoodZ - 3], [xn - 2, zb + 8], [xn, zb]]
    add({ kind: 'profile', mat: 'paint', points: withArches(rounded(top, 6), zb, wheels, ground + r, r + 2.5), y0, y1, bevel: 1.2 })
    add({ kind: 'plate', mat: 'glass', a: [xw - 0.6, roof - 1], b: [xh - 0.6, hoodZ + 1], y0: y0 + 2, y1: y1 - 2, t: 0.6 })
    for (const [y, f] of [[y0 - 0.5, 0], [y1 - 0.1, 1]] as const) {
      add({ kind: 'profile', mat: 'glass', points: rounded([[xw + 3, hoodZ + 4], [xw + 3, roof - 3], [xb - 4, roof - 3], [xb - 4, hoodZ + 4]], 2), y0: y, y1: y + 0.6 })
      seam(xw + 1, zb + 2, roof - 2, f ? y1 + 0.1 : y0 - 0.1)
      add({ kind: 'box', mat: 'trim', x: xw + 2, y: f ? y1 : y0 - 6, z: hoodZ + 4, l: 3, w: 6, h: 7 })
    }
    add({ kind: 'box', mat: 'glass', x: xb - 0.2, y: y0 + 6, z: hoodZ + 6, l: 0.6, w: y1 - y0 - 12, h: roof - hoodZ - 10 })
    add({ kind: 'box', mat: 'head', x: xn - 1.5, y: y0 + 3, z: hoodZ - 10, l: 2, w: y1 - y0 - 6, h: 3 })
    add({ kind: 'box', mat: 'trim', x: xn - 3, y: y0 - 0.5, z: zb - 1, l: 4, w: y1 - y0 + 1, h: 7 })
  }

  const cargo: Bounds = { x0: 0, x1: v.l, y0: cy0, y1: cy1, z0: 0, z1: v.h }
  return { id: v.id, parts, cargo, bounds: partsBounds(parts), floorH, front, enclosed, hitch, coupler, roof: roofAt }
}

// Round every corner of a polygon (quadratic fillets, n steps); radius per vertex or one for all.
export function rounded(pts: XZ[], radius: number | number[], n = 4): XZ[] {
  const out: XZ[] = []
  pts.forEach((p, i) => {
    const rr = Array.isArray(radius) ? radius[i] : radius
    const a = pts[(i - 1 + pts.length) % pts.length], b = pts[(i + 1) % pts.length]
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1])
    const d = Math.min(rr, la / 2, lb / 2)
    if (d <= 0.01) { out.push(p); return }
    const s: XZ = [p[0] + ((a[0] - p[0]) / la) * d, p[1] + ((a[1] - p[1]) / la) * d]
    const e: XZ = [p[0] + ((b[0] - p[0]) / lb) * d, p[1] + ((b[1] - p[1]) / lb) * d]
    for (let k = 0; k <= n; k++) {
      const t = k / n
      out.push([(1 - t) ** 2 * s[0] + 2 * (1 - t) * t * p[0] + t * t * e[0], (1 - t) ** 2 * s[1] + 2 * (1 - t) * t * p[1] + t * t * e[1]])
    }
  })
  return out
}

// Cut wheel arches into a profile's bottom edge (z = zb). The outline runs round the top and
// ends; the bottom is added here from the largest x to the smallest, rising over each wheel.
export function withArches(outline: XZ[], zb: number, wheelXs: number[], wheelZ: number, R: number): XZ[] {
  const dz = zb - wheelZ
  if (Math.abs(dz) >= R || !outline.length) return outline
  const hw = Math.sqrt(R * R - dz * dz), t0 = Math.atan2(dz, hw)
  // the closing edge runs from the last point back to the first: towards -x or +x
  const down = outline[outline.length - 1][0] > outline[0][0]
  const arches: XZ[] = []
  for (const xw of [...wheelXs].sort((a, b) => (down ? b - a : a - b))) {
    for (let k = 0; k <= 10; k++) {
      const f = k / 10, t = down ? t0 + (Math.PI - 2 * t0) * f : Math.PI - t0 - (Math.PI - 2 * t0) * f
      arches.push([xw + R * Math.cos(t), wheelZ + R * Math.sin(t)])
    }
  }
  return [...outline, ...arches]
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
    else if (p.kind === 'plan') for (const [x, y] of p.points) { pt(x, y, p.z0); pt(x, y, p.z1) }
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
    if (p.kind === 'plan') return { ...p, points: p.points.map(([x, y]) => [px(t, x), y + t.dy] as [number, number]), z0: p.z0 + t.dz, z1: p.z1 + t.dz }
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
