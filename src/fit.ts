// "Will it fit?": estimate a box per lot and pack the boxes into a vehicle's cargo area.
// Pure logic, no UI. All sizes are inches. Estimates are rough by design.
import { dimsInches, sizeLot, type Lot, type Size } from './engine.js'

// ---------- config ----------

export const FIT = {
  // Box used when the listing gives no usable dims, by engine size class (l x w x h).
  sizeClass: {
    S: [12, 10, 6],
    M: [24, 18, 14],
    L: [40, 24, 20],
    XL: [48, 40, 40],
  } as Record<Size, [number, number, number]>,
  // Blinds/shades ship in a long thin box: length = listed width, square cross-section.
  longThin: { match: /blinds?\b|shades?\b|curtain|\brod\b/i, cross: 6 },
  // Artificial trees ship folded: box length ≈ this share of tree height, square cross-section.
  tree: { match: /christmas tree|\btree\b/i, lengthFactor: 0.5, minLength: 36, cross: 20 },
  // An item must sit at least this share of its base on the floor or on other boxes.
  minSupport: 0.6,
}

export interface Vehicle {
  id: string
  label: string
  l: number   // length (front to back)
  w: number   // width
  h: number   // height
  openTop?: boolean // pickup beds / trailers: h is a practical stacking limit, not a roof
}

// APPROXIMATE cargo areas. Real vehicles vary a lot; these are rough planning numbers only.
export const VEHICLES: Vehicle[] = [
  { id: 'sedan', label: 'Sedan trunk', l: 40, w: 36, h: 18 },
  { id: 'suv', label: 'SUV (seats folded)', l: 64, w: 40, h: 30 },
  { id: 'minivan', label: 'Minivan (seats folded)', l: 80, w: 48, h: 40 },
  { id: 'pickup65', label: 'Pickup, 6.5 ft bed', l: 78, w: 50, h: 60, openTop: true },
  { id: 'pickup8', label: 'Pickup, 8 ft bed', l: 96, w: 50, h: 60, openTop: true },
  { id: 'trailer58', label: '5x8 trailer', l: 96, w: 60, h: 60, openTop: true },
]

// ---------- box estimate ----------

export type BoxSource = 'listing' | 'title' | 'size-class'

export interface Box {
  id: string        // lot number, e.g. "1338"
  title: string
  l: number; w: number; h: number   // l >= w >= h
  weightLb?: number
  source: BoxSource // listing = full l×w×h given; title = partial dims; size-class = default
  confidence?: number // from the catalog enrichment when available (keyword boxes ~0.3)
  catalog?: boolean   // dims came from the catalog enrichment
}

// Real dims for a lot from the auction catalog (src/enrich), when known.
export type CatalogDims = (l: Lot) => { dims: { l: number; w: number; h: number }; weightLb?: number; confidence: number } | undefined

const desc = (a: number[]) => [...a].sort((x, y) => y - x)

function weightOf(text: string): number | undefined {
  const m = text.match(/(\d+(?:\.\d+)?)\s*(?:lbs?|pounds)\b/i)
  return m ? parseFloat(m[1]) : undefined
}

export function estimateBox(lot: Lot): Box {
  const text = lot.text
  const def = FIT.sizeClass[sizeLot(lot).size]
  // The same size can match twice ("24-36 x 80 in." gives 80 from "36 x 80" and from "80 in").
  // Without an "A x B x C" in the title, a third dim that repeats one of the others is that echo.
  const all = dimsInches(text)
  const triple = /\d[^x×\d]*[x×]\s*\d[\d.]*[^x×\d]*[x×]\s*\d/i.test(text)
  const dims = all.length >= 3 && !triple ? [...new Set(all)] : all
  const base = { id: lot.lot, title: text, weightLb: weightOf(text) }
  const box = (d: number[], source: BoxSource): Box => {
    const [l, w, h] = desc(d)
    return { ...base, l, w, h, source }
  }

  if (FIT.longThin.match.test(text) && dims.length) {
    const c = FIT.longThin.cross
    return box([dims[0], c, c], 'title') // first listed dim is the width ("36x64", "54.5W x 64L")
  }
  if (FIT.tree.match.test(text) && dims.length) {
    const { lengthFactor, minLength, cross } = FIT.tree
    return box([Math.max(minLength, Math.max(...dims) * lengthFactor), cross, cross], 'title')
  }
  if (dims.length >= 3) return box(dims.slice(0, 3), 'listing')
  if (dims.length === 2) {
    const [a, b] = desc(dims)
    return box([a, b, Math.min(def[2], b)], 'title')
  }
  if (dims.length === 1 && dims[0] > def[0]) {
    return box([dims[0], def[1], def[2]], 'title') // one long dim (e.g. "8 ft countertop")
  }
  return box(def, 'size-class')
}

// ---------- packing ----------

export interface Placement { id: string; x: number; y: number; z: number; l: number; w: number; h: number }

export interface PackResult {
  fits: boolean
  placements: Placement[]
  unplaced: string[]   // box ids
  tooBig: string[]     // box ids that can't fit this vehicle in any orientation
  reason: string
}

// Can the box fit the empty cargo area in some orientation?
export function fitsAlone(b: Box, v: Vehicle): boolean {
  const bd = desc([b.l, b.w, b.h]), vd = desc([v.l, v.w, v.h])
  return bd.every((d, i) => d <= vd[i])
}

const overlap1 = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))

function rotations(b: Box): [number, number, number][] {
  const { l, w, h } = b
  const all: [number, number, number][] = [[l, w, h], [w, l, h], [l, h, w], [h, l, w], [w, h, l], [h, w, l]]
  const seen = new Set<string>()
  return all
    .filter(r => { const k = r.join('x'); return seen.has(k) ? false : (seen.add(k), true) })
    .sort((a, b2) => a[2] - b2[2]) // lie flat first
}

// First-fit decreasing by volume, extreme-point placement, all 6 rotations.
export function pack(boxes: Box[], v: Vehicle): PackResult {
  const tooBig = boxes.filter(b => !fitsAlone(b, v))
  const order = boxes.filter(b => fitsAlone(b, v)).sort((a, b) => b.l * b.w * b.h - a.l * a.w * a.h)
  const placed: Placement[] = []
  const unplaced: string[] = tooBig.map(b => b.id)
  let points: [number, number, number][] = [[0, 0, 0]]

  const canPlace = (x: number, y: number, z: number, l: number, w: number, h: number) => {
    if (x + l > v.l || y + w > v.w || z + h > v.h) return false
    for (const p of placed) {
      if (overlap1(x, x + l, p.x, p.x + p.l) > 0 && overlap1(y, y + w, p.y, p.y + p.w) > 0 && overlap1(z, z + h, p.z, p.z + p.h) > 0) return false
    }
    if (z === 0) return true
    let support = 0
    for (const p of placed) {
      if (p.z + p.h === z) support += overlap1(x, x + l, p.x, p.x + p.l) * overlap1(y, y + w, p.y, p.y + p.w)
    }
    return support >= FIT.minSupport * l * w
  }

  for (const b of order) {
    // Prefer low, then toward the back (x), then one side (y).
    points.sort((a, c) => a[2] - c[2] || a[0] - c[0] || a[1] - c[1])
    let done = false
    for (const [x, y, z] of points) {
      for (const [l, w, h] of rotations(b)) {
        if (!canPlace(x, y, z, l, w, h)) continue
        placed.push({ id: b.id, x, y, z, l, w, h })
        points = points.filter(p => !(p[0] === x && p[1] === y && p[2] === z))
        points.push([x + l, y, z], [x, y + w, z], [x, y, z + h])
        done = true
        break
      }
      if (done) break
    }
    if (!done) unplaced.push(b.id)
  }

  let reason = ''
  if (tooBig.length) {
    reason = `${tooBig.map(b => `${b.id} (${short(b.title)})`).join(', ')} ${tooBig.length === 1 ? 'is' : 'are'} too big for ${v.label}`
  } else if (unplaced.length) {
    reason = `Not enough room in ${v.label} for ${unplaced.length} item${unplaced.length === 1 ? '' : 's'}: ${unplaced.join(', ')}`
  }
  return { fits: unplaced.length === 0, placements: placed, unplaced, tooBig: tooBig.map(b => b.id), reason }
}

const short = (t: string) => (t.length > 40 ? t.slice(0, 39) + '…' : t) || 'no title'

// ---------- picker equipment decks ----------

export interface Deck extends Vehicle {
  overhang: number // inches a load may stick out past each edge of the deck
}

// APPROXIMATE deck sizes for the picker's equipment (l x w, h = practical stack limit).
// Measure the real carts and adjust these.
export const DECKS: Record<'ucart' | 'flat' | 'pallet', Deck> = {
  ucart: { id: 'ucart', label: 'U-cart deck', l: 48, w: 18, h: 60, openTop: true, overhang: 6 },
  flat: { id: 'flat', label: 'Flat cart deck', l: 48, w: 24, h: 60, openTop: true, overhang: 6 },
  pallet: { id: 'pallet', label: '40×48 pallet', l: 48, w: 40, h: 72, openTop: true, overhang: 3 },
}

export const MAX_PREVIEW_BOXES = 60

// One box per unit: a lot with qty 3 becomes 3 boxes ("1338", "1338#2", "1338#3").
// `lot` maps each box id back to its lot id. Capped so huge orders stay fast to draw.
// Packing uses catalog dims when their confidence is >= 0.6, else the size-class/title box.
export function boxesFor(lots: Lot[], max = MAX_PREVIEW_BOXES, catalogDims?: CatalogDims): { boxes: Box[]; lot: Record<string, string> } {
  const boxes: Box[] = []
  const lot: Record<string, string> = {}
  for (const l of lots) {
    const c = catalogDims?.(l)
    const b: Box = c && c.confidence >= 0.6
      ? { id: l.id, title: l.text, ...c.dims, weightLb: c.weightLb, source: 'listing', confidence: c.confidence, catalog: true }
      : { ...estimateBox(l), id: l.id, confidence: c?.confidence }
    for (let i = 1; i <= Math.max(1, l.qty) && boxes.length < max; i++) {
      const id = i === 1 ? l.id : `${l.id}#${i}`
      boxes.push({ ...b, id })
      lot[id] = l.id
    }
  }
  return { boxes, lot }
}

// Pack onto a deck, letting the load overhang each edge by deck.overhang.
// Placement coordinates are relative to the deck corner, so x/y may be slightly negative.
export function packOnDeck(boxes: Box[], deck: Deck): PackResult {
  const o = deck.overhang
  const r = pack(boxes, { ...deck, l: deck.l + 2 * o, w: deck.w + 2 * o })
  return { ...r, placements: r.placements.map(p => ({ ...p, x: p.x - o, y: p.y - o })) }
}

// Smallest vehicle (by cargo volume) that fits everything, or null if none does.
export function smallestVehicleThatFits(boxes: Box[], vehicles: Vehicle[] = VEHICLES): Vehicle | null {
  const bySize = [...vehicles].sort((a, b) => a.l * a.w * a.h - b.l * b.w * b.h)
  return bySize.find(v => pack(boxes, v).fits) ?? null
}
