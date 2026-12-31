// Customer "Will it fit?": an order's items packed into a car, pickup, trailer or truck.
// Pure logic, no UI. Reuses the warehouse packer (src/pack.ts): a vehicle's cargo floor is a
// "deck", and each trip is one unit. Inches.
//
// ALL SIZES ARE APPROXIMATE planning numbers. Real vehicles vary a lot; the app always says to
// measure. Weight / payload is not checked.
import { isSkid, type Lot } from './engine.js'
import { boxesFor, type Box, type CatalogDims } from './fit.js'
import { packLoad, type DeckSpec, type LoadPack } from './pack.js'
import type { ViewEquip } from './loadLayout.js'

export type VehicleId =
  | 'sedan' | 'hatchback' | 'suv' | 'minivan'
  | 'pickup55' | 'pickup65' | 'pickup8'
  | 'trailer58' | 'trailer612' | 'boxtruck16'

export interface Vehicle {
  id: VehicleId
  label: string
  short: string             // chip label
  icon: 'car' | 'hatch' | 'suv' | 'van' | 'pickup' | 'trailer' | 'truck'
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

// The vehicle for the load views (src/Load3D.tsx, src/LoadIso.tsx): the deck plus its cargo outline.
export function vehicleView(v: Vehicle): ViewEquip {
  return { ...vehicleDeck(v), cargo: { l: v.l, w: v.w, h: v.openTop ? v.h : v.loadH, openTop: v.openTop, wells: v.wells } }
}
