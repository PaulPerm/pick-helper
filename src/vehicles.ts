// Customer "Will it fit?": an order's items packed into a car, pickup, trailer or truck.
// Pure logic, no UI. Reuses the warehouse packer (src/pack.ts): a vehicle's cargo floor is a
// "deck", and each trip is one unit. Inches.
//
// ALL SIZES ARE APPROXIMATE planning numbers. Real vehicles vary a lot; the app always says to
// measure. Weight / payload is not checked.
import { isSkid, type Lot } from './engine.js'
import { boxesFor, type Box, type CatalogDims } from './fit.js'
import { packLoad, type DeckSpec, type LoadPack } from './pack.js'

export type VehicleId =
  | 'sedan' | 'hatchback' | 'suv' | 'minivan'
  | 'pickup55' | 'pickup65' | 'pickup8'
  | 'trailer58' | 'trailer612' | 'boxtruck16'
  | 'van' | 'enc48' | 'enc58' | 'enc612'

export interface Vehicle {
  id: VehicleId
  label: string
  short: string             // chip label
  icon: 'car' | 'hatch' | 'suv' | 'van' | 'cargovan' | 'pickup' | 'trailer' | 'enclosed' | 'truck'
  l: number; w: number      // cargo floor, front to back x side to side
  h: number                 // cargo height (pickups: bed wall height)
  opening: { w: number; h: number } | null // every box must pass through it; null = open top
  openTop: boolean
  loadH: number             // how high a load may go (open top: strapped above the walls)
  wells?: number            // pickups: width between the wheel wells
  longOver: number          // thin long items may stick out this far (tailgate down / front seat folded)
  longHow?: string          // ... how
  skids: boolean            // a forklift can load a skid into it
}

const PICKUP = { w: 50, h: 20, wells: 41, opening: null, openTop: true, loadH: 48, longOver: 24, longHow: 'tailgate down', skids: true, icon: 'pickup' } as const
const TRAILER = { h: 0, opening: null, openTop: true, loadH: 72, longOver: 24, longHow: 'past the rear', skids: true, icon: 'trailer' } as const
const SEAT = { longOver: 12, longHow: 'front passenger seat folded', openTop: false, skids: false } as const

// approx. Smallest first (the recommendation takes the first that fits in one trip).
export const VEHICLES: Vehicle[] = [
  { id: 'sedan', label: 'Sedan trunk', short: 'Sedan', icon: 'car', l: 40, w: 38, h: 18, loadH: 18, opening: { w: 40, h: 20 }, longOver: 0, openTop: false, skids: false },
  { id: 'hatchback', label: 'Hatchback, seats down', short: 'Hatchback', icon: 'hatch', l: 60, w: 40, h: 28, loadH: 28, opening: { w: 40, h: 28 }, ...SEAT }, // opening: approx. guess
  { id: 'suv', label: 'SUV, seats down', short: 'SUV', icon: 'suv', l: 72, w: 45, h: 32, loadH: 32, opening: { w: 40, h: 30 }, ...SEAT },
  { id: 'minivan', label: 'Minivan, seats stowed', short: 'Minivan', icon: 'van', l: 90, w: 48, h: 46, loadH: 46, opening: { w: 48, h: 44 }, ...SEAT },
  { id: 'pickup55', label: 'Pickup, 5.5 ft bed', short: 'Pickup 5.5′', l: 67, ...PICKUP },
  { id: 'pickup65', label: 'Pickup, 6.5 ft bed', short: 'Pickup 6.5′', l: 78, ...PICKUP },
  { id: 'pickup8', label: 'Pickup, 8 ft bed', short: 'Pickup 8′', l: 97, ...PICKUP }, // 4x8 sheets lie flat on the wheel wells
  { id: 'trailer58', label: 'Utility trailer 5x8', short: 'Trailer 5x8', l: 96, w: 60, ...TRAILER },
  { id: 'trailer612', label: 'Utility trailer 6x12', short: 'Trailer 6x12', l: 144, w: 72, ...TRAILER },
  { id: 'van', label: 'Cargo van', short: 'Cargo van', icon: 'cargovan', l: 120, w: 66, h: 54, loadH: 54, opening: { w: 60, h: 50 }, longOver: 0, openTop: false, skids: false, wells: 52 },
  { id: 'boxtruck16', label: 'Box truck 16 ft', short: 'Box truck', icon: 'truck', l: 192, w: 90, h: 84, loadH: 84, opening: { w: 90, h: 84 }, longOver: 0, openTop: false, skids: true },
]

export const VEHICLE_NOTE = 'Estimate only. Measure your vehicle; box sizes come from listings and may differ.'
export const SKID_NOTE = 'skid: needs a truck or trailer, forklift loads it'

// A skid lot as the customer gets it: a loaded pallet. approx.
export const SKID_BOX = { l: 48, w: 40, h: 40 }
// Long items that may stick out (tailgate, folded seat) must be thin: flat or narrow.
export const THIN = { maxThickness: 6, maxWidth: 26 }
const thin = (b: Box) => {
  const [, m, c] = [b.l, b.w, b.h].sort((x, y) => y - x)
  return c <= THIN.maxThickness && m <= THIN.maxWidth
}

// The vehicle as a packer deck. Pickups: the floor between the wheel wells, and wide items may
// ride over the wells (4.5 in each side).
export function vehicleDeck(v: Vehicle): DeckSpec {
  const side = v.wells ? (v.w - v.wells) / 2 : 0
  return {
    id: v.id,
    deck: { l: v.l, w: v.wells ?? v.w, h: 0 },
    overhang: { x0: 0, x1: 0, y0: side, y1: side }, // x0 = 0: the front wall (items may lean on it)
    maxStack: v.loadH,
    maxLoadLb: Infinity, // payload not checked
    support: 0.7,
    longFlag: 0,
    longMax: v.longOver,
    allowLong: v.longOver > 0,
    longOk: thin,
    ceiling: !v.openTop,
    pallet: false,
  }
}

// Items as the customer loads them: one box per item (no pallets in cars); a skid lot is a
// loaded pallet that only a forklift moves.
export function customerBoxes(lots: Lot[], catalogDims?: CatalogDims): { boxes: Box[]; lot: Record<string, string> } {
  const r = boxesFor(lots, 200, catalogDims)
  const byId = new Map(lots.map(l => [l.id, l]))
  const skid = (l?: Lot) => !!l && (l.suffix === 's' || l.suffix === 'os' || (isSkid(l) && /\bskid\b/i.test(l.text)))
  return {
    lot: r.lot,
    boxes: r.boxes.map(b => (skid(byId.get(r.lot[b.id])) ? { ...b, ...SKID_BOX, upright: false, noTop: true, long: false, skid: true } : b)),
  }
}

// Can a box get through the opening? Lengthwise through it; an upright item stays standing.
export function throughOpening(b: Box, v: Vehicle): boolean {
  if (!v.opening) return true
  const { w, h } = v.opening
  const [a, m, c] = [b.l, b.w, b.h].sort((x, y) => y - x)
  if (b.upright) return a <= h && c <= w
  return (m <= w && c <= h) || (m <= h && c <= w)
}

export type Verdict = 'fits' | 'trips' | 'wont'
export interface Problem { id: string; why: string }
export interface VehicleFit {
  vehicle: Vehicle
  verdict: Verdict
  trips: number            // trips for the items that fit
  pack: LoadPack           // unit = trip
  problems: Problem[]      // items that can't go in this vehicle at all
  notes: string[]          // e.g. skid note, long items sticking out
  text: string             // "Fits (1 trip)", "Fits in 3 trips", "Won't fit"
}

const dimsText = (b: Box) => `${Math.round(b.l)} x ${Math.round(b.w)} x ${Math.round(b.h)} in`

export function fitVehicle(boxes: Box[], v: Vehicle): VehicleFit {
  const problems: Problem[] = []
  const ok: Box[] = []
  for (const b of boxes) {
    if (b.skid && !v.skids) problems.push({ id: b.id, why: SKID_NOTE })
    else if (!throughOpening(b, v)) problems.push({ id: b.id, why: b.upright ? `must stay upright (${dimsText(b)}): too big for the ${v.opening!.w} x ${v.opening!.h} in opening` : `${dimsText(b)}: too big for the ${v.opening!.w} x ${v.opening!.h} in opening` })
    else ok.push(b)
  }
  const pack = packLoad(ok, vehicleDeck(v))
  for (const id of pack.unplaced) {
    const b = ok.find(x => x.id === id)!
    const tall = Math.max(b.l, b.w, b.h)
    problems.push({ id, why: b.upright && tall > v.loadH ? `must stay upright: ${Math.round(tall)} in tall, space is ${v.loadH} in` : `${dimsText(b)}: too big for the space` })
  }
  const notes: string[] = []
  if (boxes.some(b => b.skid) && v.skids) notes.push(SKID_NOTE)
  if (pack.maxLongOverhang > 0) notes.push(`long items stick out ${Math.round(pack.maxLongOverhang)} in (${v.longHow})`)
  const trips = pack.units
  const verdict: Verdict = problems.length ? 'wont' : trips <= 1 ? 'fits' : 'trips'
  const text = verdict === 'wont' ? 'Won’t fit' : verdict === 'fits' ? 'Fits (1 trip)' : `Fits in ${trips} trips`
  return { vehicle: v, verdict, trips, pack, problems, notes, text }
}

export interface WillItFit {
  fits: VehicleFit[]
  // The smallest vehicle that takes everything in one trip; else the one with the fewest trips.
  recommended: { vehicle: Vehicle; trips: number } | null
}

export function willItFit(boxes: Box[], vehicles: Vehicle[] = VEHICLES): WillItFit {
  const fits = vehicles.map(v => fitVehicle(boxes, v))
  const one = fits.find(f => f.verdict === 'fits')
  const few = fits.filter(f => f.verdict === 'trips').sort((a, b) => a.trips - b.trips)[0]
  const best = one ?? few
  return { fits, recommended: best ? { vehicle: best.vehicle, trips: best.trips } : null }
}

// ---------- combos: a vehicle + an optional trailer + an optional roof rack ----------

export type TrailerId = 'open58' | 'open612' | 'enc48' | 'enc58' | 'enc612'
const ENC = { icon: 'enclosed', openTop: false, longOver: 0, skids: false } as const
// Enclosed cargo trailers, approx.: inside length = nominal less the walls and ramp door; the
// box must fit through the rear door.
export const ENCLOSED: Vehicle[] = [
  { id: 'enc48', label: 'Enclosed cargo trailer 4x8', short: 'Enclosed 4x8', l: 92, w: 46, h: 48, loadH: 48, opening: { w: 46, h: 46 }, ...ENC },
  { id: 'enc58', label: 'Enclosed cargo trailer 5x8', short: 'Enclosed 5x8', l: 92, w: 58, h: 60, loadH: 60, opening: { w: 56, h: 56 }, ...ENC },
  { id: 'enc612', label: 'Enclosed cargo trailer 6x12', short: 'Enclosed 6x12', l: 140, w: 70, h: 72, loadH: 72, opening: { w: 68, h: 66 }, ...ENC },
]
const byId = (id: VehicleId) => [...VEHICLES, ...ENCLOSED].find(v => v.id === id)!
export const TRAILERS: Record<TrailerId, Vehicle> = {
  open58: { ...byId('trailer58'), label: 'Open utility trailer 5x8', short: 'Open 5x8' },
  open612: { ...byId('trailer612'), label: 'Open utility trailer 6x12', short: 'Open 6x12' },
  enc48: byId('enc48'), enc58: byId('enc58'), enc612: byId('enc612'),
}
// The customer's vehicles (pickups take a bed cover option; open trailers go in the trailer list).
export const RIG_VEHICLES: VehicleId[] = ['sedan', 'hatchback', 'suv', 'minivan', 'pickup55', 'pickup65', 'pickup8', 'van', 'boxtruck16']

export interface Rig { vehicle: VehicleId; bedCover?: boolean; trailer?: TrailerId | null; roofRack?: boolean; helper?: boolean }

// approx. constants
export const BED_COVER_H = 20      // a cover / cap limits the bed to about its wall height
export const ROOF_RACK = { l: 50, w: 40, maxStack: 10, maxLb: 80, minLength: 48, overhang: 30 }
export const HELPER_LB = 50        // heavier items need a helper
const BIG = { maxDim: 40, volume: 4 * 1728, lb: 50 }

// The vehicle as the rig uses it: a pickup bed under a cover is a low, closed box (no tailgate
// trick, no forklift).
export function rigVehicle(r: Rig): Vehicle {
  const v = byId(r.vehicle)
  if (!r.bedCover || !v.id.startsWith('pickup')) return v
  return { ...v, label: `${v.label}, bed cover`, loadH: BED_COVER_H, openTop: false, opening: { w: v.w, h: BED_COVER_H }, longOver: 0, skids: false }
}

export type CarrierKind = 'vehicle' | 'trailer' | 'rack'
export interface Carrier { kind: CarrierKind; vehicle: Vehicle; deck: DeckSpec }

// Long, light, thin items only: doors, trim, ladders. approx.
export const rackOk = (b: Box) => !b.skid && Math.max(b.l, b.w, b.h) >= ROOF_RACK.minLength && thin(b) && (b.weightLb ?? 0) <= ROOF_RACK.maxLb

function rackCarrier(): Carrier {
  const v: Vehicle = { id: 'sedan', label: 'Roof rack', short: 'Roof rack', icon: 'car', l: ROOF_RACK.l, w: ROOF_RACK.w, h: ROOF_RACK.maxStack, loadH: ROOF_RACK.maxStack, opening: null, openTop: true, longOver: ROOF_RACK.overhang, skids: false }
  return {
    kind: 'rack', vehicle: v,
    deck: { ...vehicleDeck(v), overhang: { x0: 0.01, x1: 0.01, y0: 0, y1: 0 }, maxLoadLb: ROOF_RACK.maxLb, longOk: rackOk }, // centred, overhangs both ends
  }
}

export function rigCarriers(r: Rig): Carrier[] {
  const out: Carrier[] = []
  const v = rigVehicle(r)
  out.push({ kind: 'vehicle', vehicle: v, deck: vehicleDeck(v) })
  if (r.trailer) out.push({ kind: 'trailer', vehicle: TRAILERS[r.trailer], deck: vehicleDeck(TRAILERS[r.trailer]) })
  if (r.roofRack) out.push(rackCarrier())
  return out
}

export const rigLabel = (r: Rig) => [rigVehicle(r).short + (r.bedCover && r.vehicle.startsWith('pickup') ? ' + cover' : ''), r.trailer ? TRAILERS[r.trailer].short : '', r.roofRack ? 'roof rack' : ''].filter(Boolean).join(' + ')

const isBig = (b: Box) => !!b.skid || Math.max(b.l, b.w, b.h) > BIG.maxDim || b.l * b.w * b.h > BIG.volume || (b.weightLb ?? 0) > BIG.lb
// Small items ride in the vehicle first; big, long or heavy ones in the trailer first; the rack
// only takes long light items, last.
function prefs(b: Box, cs: Carrier[]): Carrier[] {
  const v = cs.filter(c => c.kind === 'vehicle'), t = cs.filter(c => c.kind === 'trailer'), r = cs.filter(c => c.kind === 'rack')
  return [...(isBig(b) ? [...t, ...v] : [...v, ...t]), ...(rackOk(b) ? r : [])]
}

// Why a box can't go in a carrier at all (empty), or null.
function cantCarry(b: Box, c: Carrier): string | null {
  const v = c.vehicle
  if (c.kind === 'rack') return rackOk(b) && !packLoad([b], c.deck, 1).unplaced.length ? null : 'not a long light item'
  if (b.skid && !v.skids) return SKID_NOTE
  if (!throughOpening(b, v)) return `${dimsText(b)}: too big for the ${v.opening!.w} x ${v.opening!.h} in ${c.kind === 'trailer' ? 'trailer door' : 'opening'}`
  if (packLoad([b], c.deck, 1).unplaced.length) {
    const tall = Math.max(b.l, b.w, b.h)
    return b.upright && tall > v.loadH ? `must stay upright: ${Math.round(tall)} in tall, space is ${v.loadH} in` : `${dimsText(b)}: too big for the space`
  }
  return null
}

export interface TripLoad { carrier: Carrier; pack: LoadPack }
export interface RigFit {
  rig: Rig
  carriers: Carrier[]
  trips: TripLoad[][]       // per trip, one load per carrier that carries something
  problems: Problem[]       // items that can't go at all
  notes: string[]
  verdict: Verdict
  text: string              // "Fits in one trip" / "Fits in 2 trips" / "These items won't fit: …"
}

export function fitRig(boxes: Box[], rig: Rig): RigFit {
  const carriers = rigCarriers(rig)
  const problems: Problem[] = []
  const can = new Map<string, Carrier[]>()
  for (const b of boxes) {
    if (!rig.helper && (b.weightLb ?? 0) > HELPER_LB) { problems.push({ id: b.id, why: `about ${Math.round(b.weightLb!)} lb: bring a helper` }); continue }
    const ok = prefs(b, carriers).filter(c => !cantCarry(b, c))
    if (ok.length) { can.set(b.id, ok); continue }
    const main = carriers.filter(c => c.kind !== 'rack').reverse() // the trailer's reason first (the bigger space)
    problems.push({ id: b.id, why: main.map(c => cantCarry(b, c)).find(w => w && w !== 'not a long light item') ?? 'too big' })
  }
  // Trip by trip: biggest boxes first, each into its first preferred carrier that still takes
  // it (the carrier is re-packed with it); what fits nowhere waits for the next trip.
  let remaining = boxes.filter(b => can.has(b.id)).sort((a, b) => b.l * b.w * b.h - a.l * a.w * a.h)
  const trips: TripLoad[][] = []
  while (remaining.length && trips.length < 12) {
    const lists = new Map<Carrier, Box[]>(carriers.map(c => [c, []]))
    const packs = new Map<Carrier, LoadPack>()
    const later: Box[] = []
    for (const b of remaining) {
      let placed = false
      for (const c of can.get(b.id)!) {
        const p = packLoad([...lists.get(c)!, b], c.deck, 1)
        if (p.overflow.length || p.unplaced.length) continue
        lists.get(c)!.push(b); packs.set(c, p); placed = true
        break
      }
      if (!placed) later.push(b)
    }
    if (later.length === remaining.length) { // nothing fits even an empty rig (shouldn't happen)
      for (const b of later) problems.push({ id: b.id, why: 'too big' })
      break
    }
    trips.push([...packs].map(([carrier, pack]) => ({ carrier, pack })))
    remaining = later
  }
  const notes: string[] = []
  if (boxes.some(b => b.skid && !problems.some(p => p.id === b.id))) notes.push(SKID_NOTE)
  const long = trips.flat().filter(t => t.pack.maxLongOverhang > 0 && t.carrier.kind !== 'rack')
  for (const t of long) notes.push(`long items stick out ${Math.round(t.pack.maxLongOverhang)} in (${t.carrier.vehicle.longHow})`)
  if (trips.flat().some(t => t.carrier.kind === 'rack')) notes.push('long items on the roof rack: strap them down')
  const n = trips.length
  const verdict: Verdict = problems.length ? 'wont' : n <= 1 ? 'fits' : 'trips'
  const text = problems.length ? `These items won’t fit: ${problems.map(p => p.id).join(', ')}` : n <= 1 ? 'Fits in one trip' : `Fits in ${n} trips`
  return { rig, carriers, trips, problems, notes: [...new Set(notes)], verdict, text }
}

const TRAILER_ORDER: (TrailerId | null)[] = [null, 'enc48', 'open58', 'enc58', 'open612', 'enc612']
const rigVolume = (r: Rig) => rigCarriers(r).reduce((a, c) => a + c.vehicle.l * c.vehicle.w * Math.max(c.vehicle.loadH, 24), 0)

// The smallest combo (by cargo volume) that takes everything in one trip, keeping the
// customer's helper / roof rack choices. null when none does.
export function smallestRig(boxes: Box[], base: Pick<Rig, 'helper' | 'roofRack'> = {}): Rig | null {
  const need = boxes.reduce((a, b) => a + b.l * b.w * b.h, 0)
  const rigs = RIG_VEHICLES.flatMap(vehicle => TRAILER_ORDER.map(trailer => ({ vehicle, trailer, ...base } as Rig)))
    .sort((a, b) => rigVolume(a) - rigVolume(b))
  for (const r of rigs) {
    if (rigVolume(r) < need) continue
    if (fitRig(boxes, r).verdict === 'fits') return r
  }
  return null
}
