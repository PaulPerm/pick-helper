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

export type Mat = 'paint' | 'shell' | 'glass' | 'tire' | 'rim' | 'metal' | 'deck' | 'head' | 'tail' | 'trim' | 'grille' | 'brake'
export type XZ = [number, number]
// extra: drawn, but not part of the vehicle's overall size (mirrors, an open liftgate / door /
// tailgate / ramp)
export type Part = (
  | { kind: 'box'; mat: Mat; x: number; y: number; z: number; l: number; w: number; h: number }
  // a flat panel between two points of the side profile (x, z), spanning y0..y1, t thick
  | { kind: 'plate'; mat: Mat; a: XZ; b: XZ; y0: number; y1: number; t: number }
  // a cylinder along y (rims, discs, axles, rolls): centre (x, z), y0..y1; half = top half only (fender)
  | { kind: 'cyl'; mat: Mat; x: number; z: number; r: number; y0: number; y1: number; half?: boolean }
  // a side profile (x, z) extruded across y0..y1, edges bevelled
  | { kind: 'profile'; mat: Mat; points: XZ[]; y0: number; y1: number; bevel?: number; holes?: XZ[][] }
  // a plan outline (x, y) extruded up from z0 to z1 (a trailer's V-nose)
  | { kind: 'plan'; mat: Mat; points: [number, number][]; z0: number; z1: number }
  // a square bar between two 3D points (spokes, trailer tongue, rails)
  | { kind: 'beam'; mat: Mat; a: [number, number, number]; b: [number, number, number]; t: number }
  // a tire (lathe: sidewalls + tread), axle along y: centre (x, y, z), radius r, width w
  | { kind: 'tire'; mat: Mat; x: number; y: number; z: number; r: number; w: number }
) & { extra?: boolean }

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
// Paint colours a customer can pick (generic): silver, white, dark grey.
export const PAINTS = { silver: '#B9BDC3', white: '#EEF0F2', grey: '#4B4F55' } as const
export type PaintId = keyof typeof PAINTS

// ---------- real-world proportions (inches, typical for the class) ----------
// L / W / H overall (no mirrors), wheelbase, tire diameter and width, ground clearance; floorH =
// cargo floor above the ground. Class references only, nothing brand-specific.
export interface ClassSpec { L: number; W: number; H: number; wb: number; tire: number; tireW: number; clr: number; floorH: number; ref: string }
export const CLASS: Partial<Record<VehicleId, ClassSpec>> = {
  sedan: { L: 192, W: 73, H: 57, wb: 111, tire: 27, tireW: 9, clr: 5.7, floorH: 22, ref: 'midsize sedan' },
  hatchback: { L: 172, W: 70, H: 57, wb: 106, tire: 25, tireW: 8.5, clr: 5.5, floorH: 27, ref: 'compact hatchback' },
  suv: { L: 195, W: 78, H: 70, wb: 113, tire: 30, tireW: 10, clr: 8, floorH: 31, ref: 'midsize 3-row SUV' },
  minivan: { L: 204, W: 80, H: 70, wb: 121, tire: 28, tireW: 9.5, clr: 6.5, floorH: 23, ref: 'minivan' },
  pickup55: { L: 232, W: 80, H: 77, wb: 145, tire: 32, tireW: 11, clr: 9, floorH: 36, ref: 'full-size half-ton, crew cab' },
  pickup65: { L: 244, W: 80, H: 77, wb: 157, tire: 32, tireW: 11, clr: 9, floorH: 36, ref: 'full-size half-ton, crew cab' },
  pickup8: { L: 228, W: 80, H: 76, wb: 141, tire: 32, tireW: 11, clr: 9, floorH: 36, ref: 'full-size half-ton, regular cab' },
  van: { L: 237, W: 80, H: 100, wb: 148, tire: 29, tireW: 9.5, clr: 6, floorH: 24, ref: 'full-size high-roof van' },
  boxtruck16: { L: 290, W: 96, H: 132, wb: 176, tire: 33, tireW: 9, clr: 9, floorH: 44, ref: 'cutaway cab + 16 ft box' },
}
// Trailers (no table): cargo floor height and tire radius.
const TRAILER_STYLE: Partial<Record<VehicleId, { floorH: number; r: number }>> = {
  trailer58: { floorH: 20, r: 11 }, trailer612: { floorH: 20, r: 12 }, enc48: { floorH: 18, r: 11 }, enc58: { floorH: 18, r: 11 }, enc612: { floorH: 20, r: 12 },
}
const PERSON_CLEAR = 22

export interface ModelOpts { tailgateDown?: boolean; bedCover?: boolean }

// Side profiles as control points (u from the rear bumper forward, z from the ground), per class.
// Tags mark the points other parts hang off. A smooth spline runs through them.
type Ctrl = [number, number, string?]
function carControls(id: VehicleId, s: ClassSpec): Ctrl[] {
  const { L, H } = s
  switch (id) {
    case 'sedan': return [[0, 12], [0.5, 22], [2, 33], [5, 38.5, 'deck'], [22, 40.5], [36, 41.5, 'cpillar'], [52, 50], [66, H - 1.5, 'roofRear'], [92, H, 'roofPeak'], [116, H - 1, 'roofFront'], [134, 49], [150, 40.5, 'cowl'], [170, 37.5], [184, 34.5, 'hoodFront'], [190, 29], [L, 21], [L, 14], [L - 3, 9.5]]
    case 'hatchback': return [[0, 12], [0.5, 24], [2, 34, 'gateLow'], [5, 45], [10, 52.5], [17, H - 1.5, 'roofRear'], [62, H, 'roofPeak'], [98, H - 1, 'roofFront'], [116, 47], [131, 39.5, 'cowl'], [152, 35.5], [166, 32.5, 'hoodFront'], [170, 28], [L, 20], [L, 13.5], [L - 3, 9]]
    case 'suv': return [[0, 15], [0.5, 27], [1.5, 38, 'gateLow'], [3, 54], [7, 64], [14, H - 1.5, 'roofRear'], [80, H, 'roofPeak'], [122, H - 0.8, 'roofFront'], [138, 57], [152, 46.5, 'cowl'], [172, 44.5], [188, 42, 'hoodFront'], [193, 36], [L, 27], [L, 17], [L - 3, 12]]
    case 'minivan': return [[0, 12], [0.5, 25], [1.5, 34, 'gateLow'], [3.5, 52], [8, 64], [16, H - 1.5, 'roofRear'], [92, H, 'roofPeak'], [130, H - 1.5, 'roofFront'], [150, 54], [166, 42, 'cowl'], [184, 38], [198, 34.5, 'hoodFront'], [202, 29], [L, 21], [L, 14], [L - 3, 9.5]]
    default: throw new Error(id)
  }
}
const BELT: Partial<Record<VehicleId, number>> = { sedan: 39, hatchback: 38.5, suv: 45, minivan: 41 }
const CAR_RO: Partial<Record<VehicleId, number>> = { sedan: 8, hatchback: 4, suv: 6, minivan: 6 } // rear bumper to the cargo's x = 0
const TUMBLE = 5 // the greenhouse leans inward this much each side

// Catmull-Rom through the points (open), `n` samples per segment; control i lands at index i*n.
export function spline(pts: XZ[], n = 6, zMax = Infinity): XZ[] {
  const out: XZ[] = []
  const P = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))]
  // never past the control points' ends (a spline overshoots round tight corners)
  const x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0]))
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2)
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
      out.push([Math.max(x0, Math.min(x1, f(p0[0], p1[0], p2[0], p3[0]))), Math.min(zMax, f(p0[1], p1[1], p2[1], p3[1]))])
    }
  }
  out.push(pts[pts.length - 1])
  return out
}
// A thin band under a curve (roof, hood, fascia): the curve and its copy offset t inward (to the
// right of the direction of travel, i.e. below a curve drawn rear to front).
export function band(curve: XZ[], t: number): XZ[] {
  const off = curve.map((p, i) => {
    const a = curve[Math.max(0, i - 1)], b = curve[Math.min(curve.length - 1, i + 1)]
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1
    return [p[0] + (dz / l) * t, p[1] - (dx / l) * t] as XZ
  })
  return [...curve, ...off.reverse()]
}
// The part of an outline (rear bottom ... over the top ... front bottom) below / above z.
export function clipZ(curve: XZ[], z: number, keep: 'below' | 'above'): XZ[] {
  const ok = (p: XZ) => (keep === 'below' ? p[1] <= z : p[1] >= z)
  const out: XZ[] = []
  curve.forEach((p, i) => {
    if (ok(p)) out.push(p)
    const q = curve[i + 1]
    if (q && (p[1] - z) * (q[1] - z) < 0) { const t = (z - p[1]) / (q[1] - p[1]); out.push([p[0] + (q[0] - p[0]) * t, z]) }
  })
  return out
}
// A polygon offset inward by m (each corner moved along its bisector), so a window or its
// black surround stays inside the outline it came from, whatever the shape.
const shrink = (poly: XZ[], m: number): XZ[] => {
  const pts = poly.filter((p, i) => { const q = poly[(i + 1) % poly.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05 })
  let area = 0
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1] })
  const sgn = area > 0 ? 1 : -1 // counter-clockwise: inward is to the left
  const n = (a: XZ, b: XZ): XZ => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [(-dz / l) * sgn, (dx / l) * sgn] }
  return pts.map((p, i) => {
    const a = pts[(i - 1 + pts.length) % pts.length], b = pts[(i + 1) % pts.length]
    const n1 = n(a, p), n2 = n(p, b)
    const bx = n1[0] + n2[0], bz = n1[1] + n2[1], bl = Math.hypot(bx, bz) || 1
    const cos = Math.max(0.35, (bx / bl) * n1[0] + (bz / bl) * n1[1])
    return [p[0] + (bx / bl) * (m / cos), p[1] + (bz / bl) * (m / cos)] as XZ
  })
}

export function vehicleModel(v: Vehicle, opts: ModelOpts = {}): VehicleModel {
  const spec = CLASS[v.id]
  const tStyle = TRAILER_STYLE[v.id]
  const floorH = spec?.floorH ?? tStyle!.floorH
  const side = v.wells ? (v.w - v.wells) / 2 : 0
  const cy0 = -side, cy1 = v.w - side, cyc = (cy0 + cy1) / 2 // cargo y range, centre
  const ground = -floorH
  const parts: Part[] = []
  const add = (p: Part) => { parts.push(p); return p }
  let front: 1 | -1 = -1
  let enclosed = false
  let hitch: VehicleModel['hitch'], coupler: VehicleModel['coupler'], roofAt: VehicleModel['roof']

  // u (from the rear bumper, forward) / ground z -> the model frame. Cars face +x; trucks -x.
  let X = (u: number) => u, Z = (zg: number) => zg - floorH
  const P = (pts: XZ[]): XZ[] => pts.map(([u, zg]) => [X(u), Z(zg)])

  // A wheel: lathe tire, alloy rim with spokes, brake disc and caliper, hub. Outer face at yo.
  const wheel = (u: number, yo: number, r: number, w: number, spokes = 6) => {
    const dir = yo > cyc ? 1 : -1, yc = yo - dir * w / 2, x = X(u), z = ground + r
    add({ kind: 'tire', mat: 'tire', x, y: yc, z, r, w })
    const rr = r * 0.6
    add({ kind: 'cyl', mat: 'rim', x, z, r: rr, y0: yc - w * 0.35, y1: yc + w * 0.35 })           // rim barrel
    add({ kind: 'cyl', mat: 'brake', x, z, r: rr * 0.72, y0: yo - dir * 3.2 - 0.6, y1: yo - dir * 3.2 + 0.6 }) // brake disc
    add({ kind: 'box', mat: 'trim', x: x + rr * 0.45, y: yo - dir * 2.6 - 0.9, z: z + rr * 0.2, l: 3, w: 1.8, h: 4 }) // caliper
    const face = yo - dir * 1.4
    for (let k = 0; k < spokes; k++) {
      const a = (k * 2 * Math.PI) / spokes + Math.PI / 2
      add({ kind: 'beam', mat: 'rim', a: [x + Math.cos(a) * 2.5, face, z + Math.sin(a) * 2.5], b: [x + Math.cos(a) * (rr - 0.5), face, z + Math.sin(a) * (rr - 0.5)], t: 1.7 })
    }
    add({ kind: 'cyl', mat: 'rim', x, z, r: 2.8, y0: Math.min(face, face - dir * 1.5), y1: Math.max(face, face - dir * 1.5) })
  }
  const arches = (outline: XZ[], zb: number, us: number[], r: number) => withArches(outline, Z(zb), us.map(X), ground + r, r + 2.5)
  // a small flare round each wheel arch (black cladding on SUVs / trucks, paint on cars)
  const flare = (u: number, r: number, y0: number, y1: number, mat: Mat, zb: number) => {
    const R = r + 2.5, ring: XZ[] = []
    const dz = Z(zb) - (ground + r), t0 = Math.abs(dz) < R ? Math.atan2(dz, Math.sqrt(R * R - dz * dz)) : 0
    for (let k = 0; k <= 12; k++) { const t = t0 + ((Math.PI - 2 * t0) * k) / 12; ring.push([X(u) + R * Math.cos(t), ground + r + R * Math.sin(t)]) }
    const outer = ring.map(([x, z]) => [X(u) + (x - X(u)) * (R + 2) / R, ground + r + (z - ground - r) * (R + 2) / R] as XZ)
    add({ kind: 'profile', mat, points: [...ring, ...outer.reverse()], y0, y1, bevel: 0.4 })
  }
  // a black frame round a window: thin strips along each edge of its outline
  const frame = (poly: XZ[], y0: number, y1: number, t = 1.4) => poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05) add({ kind: 'plate', mat: 'trim', a: p, b: q, y0, y1, t })
  })
  const seam = (x: number, z0: number, z1: number, y: number) => add({ kind: 'box', mat: 'metal', x: x - 0.12, y: y - 0.1, z: z0, l: 0.25, w: 0.2, h: z1 - z0 })
  const handle = (x: number, z: number, y: number) => add({ kind: 'box', mat: 'trim', x: x - 3, y: y - 0.4, z: z - 0.6, l: 6, w: 0.8, h: 1.2 })

  if (spec && (v.id === 'sedan' || v.id === 'hatchback' || v.id === 'suv' || v.id === 'minivan')) {
    // ---- cars: hollow see-through body (cutaway), facing +x, cargo at the back ----
    front = 1; enclosed = true
    const ro = CAR_RO[v.id]!, belt = BELT[v.id]!
    X = u => u - ro
    const { W, H, L } = spec
    const r = spec.tire / 2
    const uf = L - (v.id === 'sedan' ? 38 : v.id === 'hatchback' ? 36 : v.id === 'suv' ? 38 : 40), ur = uf - spec.wb
    const ctrl = carControls(v.id, spec)
    const N = 6, curve = spline(ctrl.map(c => [c[0], c[1]] as XZ), N, H)
    const at = (tag: string) => ctrl.findIndex(c => c[2] === tag) * N
    const yL = cyc - W / 2, yR = cyc + W / 2, pt = Math.min(3, (W - v.w) / 2 - 1) // side panel thickness
    const sill = spec.clr + 3.5
    // lower body sides (arches cut, flared), the greenhouse leaning in, glass with black trim
    const lower = arches(P(clipZ(curve, belt, 'below')), sill, [ur, uf], r)
    for (const [a, b] of [[yL + 0.6, yL + 0.6 + pt], [yR - 0.6 - pt, yR - 0.6]] as const) add({ kind: 'profile', mat: 'shell', points: lower, y0: a, y1: b, bevel: Math.min(2.5, pt / 2.2) })
    const green = P(clipZ(curve, belt, 'above'))
    for (const [a, b, f] of [[yL + TUMBLE, yL + TUMBLE + 1.2, -1], [yR - TUMBLE - 1.2, yR - TUMBLE, 1]] as const) {
      frame(green, a, b)                                                                                                        // black window surround
      add({ kind: 'profile', mat: 'glass', points: shrink(green, 1.6), y0: a + 0.3, y1: b - 0.3 })                                // side glass
    }
    // roof / windshield / hood / fascia shells across the width (narrower up top)
    const seg = (a: number, b: number) => curve.slice(Math.min(a, b), Math.max(a, b) + 1)
    const gy0 = yL + TUMBLE, gy1 = yR - TUMBLE
    add({ kind: 'profile', mat: 'shell', points: P(band(seg(at('roofRear'), at('roofFront')), 1.5)), y0: gy0, y1: gy1, bevel: 0.6 })
    add({ kind: 'profile', mat: 'glass', points: P(band(seg(at('roofFront'), at('cowl')), 0.6)), y0: gy0 + 1.5, y1: gy1 - 1.5 })
    add({ kind: 'profile', mat: 'trim', points: P(band(seg(at('roofFront'), at('cowl')), 0.9)), y0: gy0, y1: gy0 + 1.6 })   // A-pillars
    add({ kind: 'profile', mat: 'trim', points: P(band(seg(at('roofFront'), at('cowl')), 0.9)), y0: gy1 - 1.6, y1: gy1 })
    add({ kind: 'profile', mat: 'shell', points: P(band(seg(at('cowl'), at('hoodFront')), 1.5)), y0: yL + 2, y1: yR - 2, bevel: 0.6 })
    const nose = curve.slice(at('hoodFront'))
    add({ kind: 'profile', mat: 'shell', points: P(band(nose, 2)), y0: yL + 1.5, y1: yR - 1.5, bevel: 0.8 })
    add({ kind: 'box', mat: 'grille', x: X(L - 2.2), y: cyc - W * 0.28, z: Z(spec.clr + 12), l: 2, w: W * 0.56, h: 9 })       // plain dark grille
    add({ kind: 'box', mat: 'trim', x: X(L - 2.5), y: yL + 3, z: Z(spec.clr + 3), l: 2.5, w: W - 6, h: 5 })                  // lower front bumper
    add({ kind: 'box', mat: 'trim', x: X(L - 0.8), y: cyc - 6, z: Z(spec.clr + 6.5), l: 1, w: 12, h: 6, })                    // plate recess
    const hf = ctrl.find(c => c[2] === 'hoodFront')!
    for (const y of [yL + 3, yR - 19]) add({ kind: 'box', mat: 'head', x: X(hf[0] - 1), y, z: Z(hf[1] - 5), l: 4, w: 16, h: 2.2 }) // slim LED headlights
    // rear: fascia below the opening, slim taillights, plate recess, bumper; the opening is open
    const rearTop = v.id === 'sedan' ? 'deck' : 'gateLow'
    add({ kind: 'profile', mat: 'shell', points: P(band(curve.slice(0, at(rearTop) + 1), 2)), y0: yL + 1.5, y1: yR - 1.5, bevel: 0.8 })
    add({ kind: 'box', mat: 'trim', x: X(0), y: yL + 3, z: Z(spec.clr + 3), l: 2.5, w: W - 6, h: 6 })
    add({ kind: 'box', mat: 'trim', x: X(0.2), y: cyc - 6, z: Z(spec.clr + 14), l: 1, w: 12, h: 6 })
    const rt = ctrl.find(c => c[2] === rearTop)!
    for (const y of [yL + 2, yR - 16]) add({ kind: 'box', mat: 'tail', x: X(rt[0] - 0.5), y, z: Z(rt[1] - 4), l: 2, w: 14, h: 2.4 })
    add({ kind: 'box', mat: 'shell', x: X(0), y: yL + pt, z: -1.5, l: L, w: W - 2 * pt, h: 1.5 })                            // floor
    if (v.id === 'sedan') {
      add({ kind: 'profile', mat: 'glass', points: P(band(seg(at('cpillar'), at('roofRear')), 0.6)), y0: gy0 + 1.5, y1: gy1 - 1.5 }) // rear glass
      const d = ctrl.find(c => c[2] === 'deck')!, c2 = ctrl.find(c => c[2] === 'cpillar')!, ang = (75 * Math.PI) / 180, len = c2[0] - d[0] + 2
      add({ kind: 'plate', mat: 'shell', a: [X(c2[0]), Z(c2[1])], b: [X(c2[0] - len * Math.cos(ang)), Z(c2[1] + len * Math.sin(ang))], y0: yL + 4, y1: yR - 4, t: 1.4, extra: true }) // trunk lid up
    } else {
      const rr2 = ctrl.find(c => c[2] === 'roofRear')!, gl = rr2[1] - rt[1] + 2, ang = (16 * Math.PI) / 180
      const hx = X(rr2[0] - 2), hz = Z(rr2[1]), ex = hx - gl * Math.cos(ang), ez = hz + gl * Math.sin(ang)
      add({ kind: 'plate', mat: 'shell', a: [hx, hz], b: [ex, ez], y0: gy0, y1: gy1, t: 1.4, extra: true })                     // liftgate up
      add({ kind: 'plate', mat: 'glass', a: [hx - 2, hz + 1.2], b: [hx - gl * 0.6 * Math.cos(ang), hz + gl * 0.6 * Math.sin(ang) + 1.2], y0: gy0 + 4, y1: gy1 - 4, t: 0.5, extra: true })
      add({ kind: 'box', mat: 'tail', x: ex - 0.5, y: gy0 + 3, z: ez - 1.5, l: 1.5, w: gy1 - gy0 - 6, h: 1.4, extra: true })
    }
    // doors: seams, handles, B-pillar; mirrors; cladding on the SUV
    const cowlU = ctrl.find(c => c[2] === 'cowl')![0], rf = ctrl.find(c => c[2] === 'roofFront')![0]
    const dFront = cowlU - 4, dB = (rf + cowlU) / 2 - 20, dRear = dB - 40
    for (const [y, f] of [[yL + 0.5, -1], [yR - 0.5, 1]] as const) {
      for (const u of [dFront, dB, ...(v.id === 'sedan' || v.id === 'suv' || v.id === 'hatchback' ? [dRear] : [])]) seam(X(u), Z(sill + 2), Z(belt - 1), y)
      if (v.id === 'minivan') { seam(X(dB - 44), Z(sill + 2), Z(belt - 1), y); add({ kind: 'box', mat: 'metal', x: X(dB - 44), y: y - 0.1, z: Z(belt - 4), l: 44, w: 0.2, h: 0.4 }) } // sliding-door track
      for (const u of [dB + 18, dB - 22]) handle(X(u), Z(belt - 4), y + f * 0.3)
      add({ kind: 'box', mat: 'trim', x: X(dB - 2), y: f > 0 ? gy1 - 0.2 : gy0 - 1, z: Z(belt), l: 4, w: 1.2, h: H - belt - 4 }) // B-pillar
      add({ kind: 'box', mat: 'trim', x: X(cowlU - 7), y: f > 0 ? yR : yL - 6, z: Z(belt + 1), l: 5, w: 6, h: 4.5, extra: true })   // mirror
      for (const u of [ur, uf]) flare(u, r, f > 0 ? yR - 1.2 : yL, f > 0 ? yR : yL + 1.2, v.id === 'suv' ? 'trim' : 'shell', sill)
      if (v.id === 'suv') add({ kind: 'box', mat: 'trim', x: X(ur + r + 3), y: f > 0 ? yR - 1 : yL, z: Z(sill), l: spec.wb - 2 * r - 6, w: 1, h: 5 })
    }
    hitch = { x: X(-6), z: Z(18) }
    roofAt = { x0: X(ctrl.find(c => c[2] === 'roofRear')![0] + 4), x1: X(rf - 4), z: Z(H) + 1 }
    for (const u of [ur, uf]) { wheel(u, yL + 1.5, r, spec.tireW); wheel(u, yR - 1.5, r, spec.tireW) }
  } else if (spec && v.id.startsWith('pickup')) {
    // ---- pickup: separate cab (crew or regular) and bed; faces -x, tailgate at x = l ----
    const { W, H, L } = spec, r = spec.tire / 2, fl = floorH
    X = u => v.l + 6 - u
    const uf = L - 40, ur = uf - spec.wb
    const yL = cyc - W / 2, yR = cyc + W / 2, inner = 32.5 // bed: inner half-width 32.5 (the packer's 50 in sits inside), double walls
    const crew = v.id !== 'pickup8'
    // bed floor, double-skin sides with arch, rail caps, front wall, tailgate
    add({ kind: 'box', mat: 'paint', x: X(v.l + 8), y: cyc - inner, z: -3.5, l: v.l + 4, w: 2 * inner, h: 3.5 })
    const bedSide: XZ[] = [[4, fl - 12], [4, fl + v.h + 1], [v.l + 8, fl + v.h + 1], [v.l + 8, fl - 12]]
    for (const [a, b] of [[yL, cyc - inner], [cyc + inner, yR]] as const) {
      add({ kind: 'profile', mat: 'paint', points: arches(P(rounded(bedSide, 2)), fl - 12, [ur], r), y0: a + 0.3, y1: b, bevel: 2 })
      add({ kind: 'box', mat: 'trim', x: X(v.l + 8), y: a + 0.3, z: v.h + 1, l: v.l + 4, w: b - a - 0.3, h: 1.2 })          // bed rail cap
      flare(ur, r, a < cyc ? yL : yR - 1.2, a < cyc ? yL + 1.2 : yR, 'trim', fl - 12)
    }
    add({ kind: 'box', mat: 'paint', x: -2, y: cyc - inner, z: 0, l: 2, w: 2 * inner, h: v.h + 1 })
    for (const [a, b] of [[cyc - inner, cyc - v.wells! / 2], [cyc + v.wells! / 2, cyc + inner]] as const) add({ kind: 'box', mat: 'paint', x: X(ur + r + 2), y: a, z: 0, l: 2 * r + 4, w: b - a, h: 10 }) // wheel wells
    if (opts.tailgateDown && !opts.bedCover) add({ kind: 'plate', mat: 'paint', a: [v.l, -1], b: [v.l + v.h + 1, -1], y0: cyc - inner, y1: cyc + inner, t: 2.5, extra: true })
    else add({ kind: 'profile', mat: 'paint', points: rounded([[v.l, -12], [v.l, v.h + 1], [v.l + 2.5, v.h + 1], [v.l + 2.5, -12]], 1), y0: cyc - inner, y1: cyc + inner, bevel: 0.8 })
    if (opts.bedCover) add({ kind: 'box', mat: 'shell', x: -2, y: cyc - inner - 1, z: v.h + 2, l: v.l + 4.5, w: 2 * inner + 2, h: 1.5 }) // tonneau cover
    add({ kind: 'box', mat: 'trim', x: X(4), y: yL + 3, z: Z(spec.clr + 6), l: 4, w: W - 6, h: 7 })                          // rear step bumper
    add({ kind: 'box', mat: 'trim', x: X(0.8), y: cyc - 6, z: Z(spec.clr + 14), l: 1, w: 12, h: 6 })
    for (const y of [yL - 0.3, yR - 1.2]) add({ kind: 'box', mat: 'tail', x: X(8), y, z: v.h - 14, l: 3.5, w: 1.5, h: 12 })
    // cab: solid lower body + leaning glass greenhouse + roof
    const cb = v.l + 10, cabLen = crew ? 96 : 62
    const ctrl: Ctrl[] = [[cb, spec.clr + 12], [cb, H - 4], [cb + 3, H - 0.5, 'roofRear'], [cb + cabLen - 34, H, 'roofFront'], [cb + cabLen - 10, H - 13], [cb + cabLen, 58, 'cowl'], [cb + cabLen + 24, 56], [L - 5, 53, 'hoodFront'], [L - 1, 46], [L, 36], [L, 20], [L - 3, spec.clr + 6]]
    const N = 6, curve = spline(ctrl.map(c => [c[0], c[1]] as XZ), N, H)
    const belt = 57
    add({ kind: 'profile', mat: 'paint', points: arches(P(clipZ(curve, belt, 'below')), spec.clr + 12, [uf], r), y0: yL + 0.6, y1: yR - 0.6, bevel: 2.5 })
    const green = P(clipZ(curve, belt, 'above'))
    cabGlass(curve, N, green, yL + TUMBLE, yR - TUMBLE, cb)
    add({ kind: 'profile', mat: 'paint', points: P(band(curve.slice(2 * N, 3 * N + 1), 1.5)), y0: yL + TUMBLE - 0.3, y1: yR - TUMBLE + 0.3, bevel: 0.6 }) // roof
    const pillars = crew ? [cb + 2, cb + cabLen / 2 - 6, cb + cabLen - 34] : [cb + 2, cb + cabLen - 34]
    for (const y of [yL + TUMBLE - 0.6, yR - TUMBLE - 0.2]) {
      for (const u of pillars) add({ kind: 'box', mat: 'paint', x: X(u + 2), y, z: Z(belt), l: 4, w: 0.8, h: H - belt - 1 })
      add({ kind: 'box', mat: 'trim', x: X(cb + cabLen - 8), y: y < cyc ? yL - 6.5 : yR, z: Z(belt + 1), l: 5, w: 6.5, h: 7, extra: true }) // mirror
    }
    for (const [y, f] of [[yL + 0.3, -1], [yR - 0.3, 1]] as const) {
      for (const u of crew ? [cb + 1, cb + cabLen / 2 - 4, cb + cabLen - 2] : [cb + 1, cb + cabLen - 2]) seam(X(u), Z(spec.clr + 14), Z(belt - 1), y)
      for (const u of crew ? [cb + cabLen / 2 - 12, cb + cabLen - 14] : [cb + cabLen - 14]) handle(X(u), Z(belt - 5), y + f * 0.3)
      flare(uf, r, f > 0 ? yR - 1.2 : yL, f > 0 ? yR : yL + 1.2, 'trim', spec.clr + 12)
    }
    add({ kind: 'box', mat: 'grille', x: X(L - 1), y: cyc - W * 0.32, z: Z(32), l: 2, w: W * 0.64, h: 16 })
    add({ kind: 'box', mat: 'trim', x: X(L), y: yL + 2, z: Z(spec.clr + 8), l: 3, w: W - 4, h: 9 })
    add({ kind: 'box', mat: 'trim', x: X(L + 0.2), y: cyc - 6, z: Z(spec.clr + 11), l: 1, w: 12, h: 6 })
    for (const y of [yL + 4, yR - 18]) add({ kind: 'box', mat: 'head', x: X(L - 2), y, z: Z(48), l: 3, w: 14, h: 3 })
    hitch = { x: X(-6), z: Z(20) }
    roofAt = { x0: X(cb + cabLen - 34), x1: X(cb + 4), z: Z(H) + 1 }
    for (const u of [ur, uf]) { wheel(u, yL + 2, r, spec.tireW); wheel(u, yR - 2, r, spec.tireW) }
  } else if (spec && v.id === 'van') {
    // ---- high-roof cargo van: flat sides, hollow see-through body, faces -x, rear doors open ----
    enclosed = true
    const { W, H, L } = spec, r = spec.tire / 2
    X = u => 124 - u
    const uf = L - 38, ur = uf - spec.wb
    const ctrl: Ctrl[] = [[0, 14], [0.5, 24], [1.5, 30, 'rearLow'], [2, H - 6], [5, H - 0.5, 'roofRear'], [150, H, 'roofPeak'], [176, H - 1, 'roofFront'], [188, 82], [196, 74, 'wsTop'], [214, 50, 'cowl'], [228, 45], [234, 42, 'hoodFront'], [L - 1, 36], [L, 26], [L, 16], [L - 3, 11]]
    const N = 6, curve = spline(ctrl.map(c => [c[0], c[1]] as XZ), N, H)
    const at = (tag: string) => ctrl.findIndex(c => c[2] === tag) * N
    const yL = cyc - W / 2, yR = cyc + W / 2
    const sill = spec.clr + 4
    const body = arches(P(curve), sill, [ur, uf], r)
    for (const [a, b] of [[yL + 0.6, yL + 2.6], [yR - 2.6, yR - 0.6]] as const) add({ kind: 'profile', mat: 'shell', points: body, y0: a, y1: b, bevel: 0.9 })
    const seg = (a: number, b: number) => curve.slice(Math.min(a, b), Math.max(a, b) + 1)
    add({ kind: 'profile', mat: 'shell', points: P(band(seg(at('roofRear'), at('wsTop')), 1.5)), y0: yL + 2, y1: yR - 2, bevel: 0.6 })
    add({ kind: 'profile', mat: 'glass', points: P(band(seg(at('wsTop'), at('cowl')), 0.6)), y0: yL + 4, y1: yR - 4 })
    add({ kind: 'profile', mat: 'shell', points: P(band(curve.slice(at('cowl')), 2)), y0: yL + 2, y1: yR - 2, bevel: 0.8 })
    add({ kind: 'box', mat: 'shell', x: X(L - 6), y: yL + 2.6, z: -1.5, l: L - 6, w: W - 5.2, h: 1.5 })
    add({ kind: 'box', mat: 'grille', x: X(L - 0.5), y: cyc - W * 0.3, z: Z(24), l: 1.5, w: W * 0.6, h: 11 })
    add({ kind: 'box', mat: 'trim', x: X(L), y: yL + 2, z: Z(spec.clr + 4), l: 3, w: W - 4, h: 8 })
    for (const y of [yL + 3, yR - 17]) add({ kind: 'box', mat: 'head', x: X(L - 3), y, z: Z(38), l: 3, w: 14, h: 4 })
    add({ kind: 'box', mat: 'trim', x: X(3), y: yL + 2, z: Z(spec.clr + 4), l: 3, w: W - 4, h: 7 })
    for (const y of [yL + 0.2, yR - 1.4]) add({ kind: 'box', mat: 'tail', x: X(2.5), y, z: Z(34), l: 2, w: 1.2, h: 18 })
    for (const [y, f] of [[yL + 0.4, -1], [yR - 0.4, 1]] as const) {
      // cab door window, B-pillar, door seams, sliding-door seam + track (curb side)
      const win: XZ[] = rounded([[192, 50], [192, 72], [206, 72], [214, 52]], 2)
      add({ kind: 'profile', mat: 'glass', points: P(win), y0: f > 0 ? yR - 0.4 : yL - 0.2, y1: f > 0 ? yR + 0.2 : yL + 0.4 })
      for (const u of [190, 214]) seam(X(u), Z(sill + 2), Z(76), y)
      handle(X(196), Z(44), y + f * 0.3)
      if (f < 0) { for (const u of [126, 176]) seam(X(u), Z(sill + 2), Z(84), y); add({ kind: 'box', mat: 'metal', x: X(176), y: y - 0.1, z: Z(78), l: 50, w: 0.2, h: 0.5 }) }
      add({ kind: 'box', mat: 'trim', x: X(206), y: f > 0 ? yR : yL - 7, z: Z(58), l: 4, w: 7, h: 10, extra: true })
      for (const u of [ur, uf]) flare(u, r, f > 0 ? yR - 1 : yL, f > 0 ? yR : yL + 1, 'trim', sill)
    }
    for (const [y0, y1] of [[yL - 1.5, yL], [yR, yR + 1.5]] as const) add({ kind: 'box', mat: 'shell', x: X(2), y: y0, z: Z(sill + 2), l: W / 2 - 2, w: y1 - y0, h: H - sill - 8, extra: true }) // rear doors swung open
    hitch = { x: X(-6), z: Z(18) }
    roofAt = { x0: X(150), x1: X(10), z: Z(H) + 1 }
    for (const u of [ur, uf]) { wheel(u, yL + 1.5, r, spec.tireW); wheel(u, yR - 1.5, r, spec.tireW) }
  } else if (spec) {
    // ---- box truck: cutaway cab + 16 ft box (see-through), faces -x, roll-up door up ----
    enclosed = true
    const { W, H, L } = spec, r = spec.tire / 2
    X = u => 194 - u
    const uf = L - 36, ur = uf - spec.wb
    const yL = cyc - W / 2, yR = cyc + W / 2
    add({ kind: 'box', mat: 'trim', x: X(L - 10), y: yL + 10, z: Z(spec.clr + 16), l: L - 20, w: W - 20, h: 6 })                 // frame rails
    add({ kind: 'box', mat: 'shell', x: X(196), y: yL, z: -5, l: 196, w: W, h: 5 })                                          // box floor
    const wall: XZ[] = [[0, floorH - 5], [0, H], [196, H], [196, floorH - 5]]
    for (const [a, b] of [[yL, yL + 3], [yR - 3, yR]] as const) add({ kind: 'profile', mat: 'shell', points: P(rounded(wall, 3)), y0: a, y1: b, bevel: 1 })
    add({ kind: 'box', mat: 'shell', x: X(196), y: yL, z: v.h, l: 196, w: W, h: H - floorH - v.h })                          // roof
    add({ kind: 'box', mat: 'shell', x: X(196), y: yL + 3, z: 0, l: 2, w: W - 6, h: v.h })                                   // front wall
    add({ kind: 'cyl', mat: 'paint', x: X(4), z: v.h - 5, r: 5, y0: yL + 3, y1: yR - 3 })                                    // door rolled up
    for (const y of [yL, yR - 2]) add({ kind: 'box', mat: 'trim', x: X(2), y, z: -5, l: 2, w: 2, h: H - floorH + 5 })        // rear posts
    add({ kind: 'box', mat: 'trim', x: X(3), y: yL + 4, z: Z(spec.clr + 10), l: 3, w: W - 8, h: 5 })                          // underride bar
    for (const y of [yL - 0.2, yR - 1.2]) add({ kind: 'box', mat: 'tail', x: X(1.5), y, z: Z(floorH - 8), l: 1.5, w: 1.4, h: 7 })
    // cab
    const cw = 80, cy0b = cyc - cw / 2, cy1b = cyc + cw / 2
    const ctrl: Ctrl[] = [[200, spec.clr + 14], [200, 98], [204, 101, 'roofRear'], [234, 101, 'roofFront'], [242, 96], [258, 62, 'cowl'], [276, 57], [L - 5, 54, 'hoodFront'], [L - 1, 46], [L, 36], [L, 20], [L - 3, spec.clr + 7]]
    const N = 6, curve = spline(ctrl.map(c => [c[0], c[1]] as XZ), N, 101)
    const belt = 64
    add({ kind: 'profile', mat: 'paint', points: arches(P(clipZ(curve, belt, 'below')), spec.clr + 14, [uf], r), y0: cy0b, y1: cy1b, bevel: 2.5 })
    cabGlass(curve, N, P(clipZ(curve, belt, 'above')), cy0b + 3, cy1b - 3, 200)
    add({ kind: 'profile', mat: 'paint', points: P(band(curve.slice(2 * N, 3 * N + 1), 1.5)), y0: cy0b + 2.7, y1: cy1b - 2.7, bevel: 0.6 })
    for (const y of [cy0b + 2.4, cy1b - 3.2]) add({ kind: 'box', mat: 'paint', x: X(204), y, z: Z(belt), l: 4, w: 0.8, h: 101 - belt })
    for (const [y, f] of [[cy0b + 0.3, -1], [cy1b - 0.3, 1]] as const) {
      seam(X(203), Z(spec.clr + 16), Z(belt - 1), y); seam(X(240), Z(spec.clr + 16), Z(belt - 1), y)
      handle(X(212), Z(belt - 6), y + f * 0.3)
      add({ kind: 'box', mat: 'trim', x: X(238), y: f > 0 ? cy1b : cy0b - 8, z: Z(belt + 2), l: 4, w: 8, h: 12, extra: true })
      flare(uf, r, f > 0 ? cy1b - 1.2 : cy0b, f > 0 ? cy1b : cy0b + 1.2, 'trim', spec.clr + 14)
    }
    add({ kind: 'box', mat: 'grille', x: X(L - 1), y: cyc - 24, z: Z(30), l: 2, w: 48, h: 16 })
    add({ kind: 'box', mat: 'trim', x: X(L), y: cy0b + 1, z: Z(spec.clr + 9), l: 3, w: cw - 2, h: 9 })
    for (const y of [cy0b + 3, cy1b - 17]) add({ kind: 'box', mat: 'head', x: X(L - 2), y, z: Z(47), l: 3, w: 14, h: 4 })
    hitch = { x: X(-6), z: Z(20) }
    roofAt = { x0: X(190), x1: X(10), z: Z(H) + 1 }
    wheel(ur, yL + 6, r, spec.tireW); wheel(ur, yR - 6, r, spec.tireW)
    wheel(uf, cy0b + 1, r, spec.tireW); wheel(uf, cy1b - 1, r, spec.tireW)
  } else {
    // ---- trailers: faces -x, tongue and coupler ahead of x = 0; ramp gate / ramp door down ----
    const r = tStyle!.r, enc = v.id.startsWith('enc'), tw = 7.5
    add({ kind: 'box', mat: 'deck', x: 0, y: cy0, z: -3, l: v.l, w: v.w, h: 3 })
    const ax = v.l * 0.55
    X = x => x // trailer parts are placed in x directly
    if (!enc) {
      const railH = 14
      for (const y of [cy0 + 0.75, cy1 - 0.75]) {
        add({ kind: 'beam', mat: 'metal', a: [0, y, railH], b: [v.l, y, railH], t: 1.5 })
        for (let x = 0; x <= v.l + 0.1; x += v.l / Math.round(v.l / 24)) add({ kind: 'beam', mat: 'metal', a: [x, y, 0], b: [x, y, railH], t: 1.5 })
      }
      add({ kind: 'beam', mat: 'metal', a: [0.75, cy0, railH], b: [0.75, cy1, railH], t: 1.5 })
      for (const [a, b] of [[cy0 - tw - 2, cy0], [cy1, cy1 + tw + 2]] as const) add({ kind: 'cyl', mat: 'paint', x: ax, z: ground + r, r: r + 3, y0: a, y1: b, half: true }) // fenders
      wheel(ax, cy0 - 1, r, tw, 5); wheel(ax, cy1 + 1, r, tw, 5)
    } else {
      enclosed = true
      const wallTop: XZ[] = [[v.l + 1, -3], [v.l + 1, v.h + 2], [-1, v.h + 2], [-1, -3]]
      for (const [a, b] of [[cy0 - 2, cy0], [cy1, cy1 + 2]] as const) add({ kind: 'profile', mat: 'shell', points: rounded(wallTop, 5), y0: a, y1: b, bevel: 0.6 })
      const nose = v.id === 'enc612' ? 24 : 8
      add({ kind: 'plan', mat: 'shell', points: rounded([[-1, cy0 - 2], [-1 - nose, cyc], [-1, cy1 + 2]], v.id === 'enc612' ? 3 : 10, 6), z0: -3, z1: v.h + 2 })
      add({ kind: 'plan', mat: 'shell', points: [[-1, cy0 - 2], [-1 - nose, cyc], [-1, cy1 + 2], [v.l + 1, cy1 + 2], [v.l + 1, cy0 - 2]], z0: v.h + 2, z1: v.h + 3.5 })
      add({ kind: 'box', mat: 'trim', x: v.l, y: cy0 - 2.5, z: -3, l: 2, w: v.w + 5, h: 3 })
      for (const [y0, y1] of [[cy0 - 2.6, cy0 - 2], [cy1 + 2, cy1 + 2.6]] as const) add({ kind: 'box', mat: 'trim', x: ax - r - 3, y: y0, z: ground + r * 2 - 1, l: 2 * r + 6, w: y1 - y0, h: 4 }) // fender trim
      wheel(ax, cy0 - 1, r, tw, 5); wheel(ax, cy1 + 1, r, tw, 5)
    }
    add({ kind: 'beam', mat: 'metal', a: [0, cy0 + 4, -4], b: [-50, cyc, -4], t: 3 })
    add({ kind: 'beam', mat: 'metal', a: [0, cy1 - 4, -4], b: [-50, cyc, -4], t: 3 })
    coupler = { x: -58, z: -4 }
    add({ kind: 'box', mat: 'metal', x: -58, y: cyc - 2.5, z: -6, l: 9, w: 5, h: 4 })              // coupler
    add({ kind: 'box', mat: 'metal', x: -40, y: cyc - 1, z: ground, l: 2, w: 2, h: floorH - 4 })    // jack stand
    const ang = (30 * Math.PI) / 180, ramp = floorH / Math.sin(ang)
    add({ kind: 'plate', mat: enc ? 'shell' : 'deck', a: [v.l, -1.5], b: [v.l + ramp * Math.cos(ang), ground + 0.8], y0: cy0, y1: cy1, t: 1.5, extra: true })
    for (const y of [cy0 - 0.5, cy1 - 1]) add({ kind: 'box', mat: 'tail', x: v.l - 2, y, z: -3, l: 2, w: 1.5, h: 2.5 })
  }

  // An opaque cab's upper body: painted, with glass on it (side windows with a black surround,
  // windshield, small rear window). curve: the cab outline (spline, N samples per control).
  function cabGlass(curve: XZ[], N: number, green: XZ[], y0: number, y1: number, back: number) {
    add({ kind: 'profile', mat: 'paint', points: green, y0, y1, bevel: 1.2 })
    for (const [a, b] of [[y0 - 0.5, y0 + 0.2], [y1 - 0.2, y1 + 0.5]] as const) {
      frame(shrink(green, 1.6), a, b, 1.8)
      add({ kind: 'profile', mat: 'glass', points: shrink(green, 2.6), y0: a + 0.15, y1: b - 0.15 })
    }
    const ws = curve.slice(3 * N, 5 * N + 1) // roof front -> cowl
    add({ kind: 'profile', mat: 'glass', points: P(band(ws, -0.5)).slice(0), y0: y0 + 2, y1: y1 - 2 })
    const zs = green.map(p => p[1]), zTop = Math.max(...zs), zBot = Math.min(...zs)
    add({ kind: 'box', mat: 'glass', x: X(back) + (front === 1 ? -0.6 : -0.2), y: y0 + 8, z: zBot + 3, l: 0.8, w: y1 - y0 - 16, h: zTop - zBot - 7 })
  }

  const cargo: Bounds = { x0: 0, x1: v.l, y0: cy0, y1: cy1, z0: 0, z1: v.h }
  return { id: v.id, parts, cargo, bounds: partsBounds(parts), floorH, front, enclosed, hitch, coupler, roof: roofAt }
}

// Overall size of the vehicle itself (no mirrors, open gates or ramps), from the ground: L x W x H.
export function overallDims(m: VehicleModel): { L: number; W: number; H: number } {
  const b = partsBounds(m.parts.filter(p => !p.extra))
  return { L: b.x1 - b.x0, W: b.y1 - b.y0, H: b.z1 + m.floorH }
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
    else if (p.kind === 'tire') { pt(p.x - p.r, p.y - p.w / 2, p.z - p.r); pt(p.x + p.r, p.y + p.w / 2, p.z + p.r) }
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
    if (p.kind === 'tire') return { ...p, x: px(t, p.x), z: p.z + t.dz, y: p.y + t.dy }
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
