// "Will it fit?": estimate a box per lot and pack the boxes into a vehicle's cargo area.
// Pure logic, no UI. All sizes are inches. Estimates are rough by design.
import { dimsInches, sizeLot, type Lot, type Size } from './engine.js'
import { flatPack, knockdownEvidence, knockdownKind } from './knockdown.js'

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
  // Items that must stay upright (the packer never tips them). Hardware washers are excluded.
  upright: {
    match: /\b(refrigerator|fridge|freezer|washer|water heater|this side up|paint|stain|primer|sealer|varnish)\b/i,
    not: /\b(flat|lock|split|fender|rubber|nylon|steel|zinc|sealing|pressure)\s+washers?\b|\bwashers\b|stain(less)?\s*steel|stainless/i,
  },
  // Stair treads ship flat: 48 x 12 x 3 each; a "(2-Pack)" stacks them.
  tread: { match: /\bstair tread|\btreads?\b/i, l: 48, w: 12, h: 3 },
  // High bay / shop lights with no size in the title.
  highBay: { match: /high bay|shop light/i, dims: [24, 16, 8] as [number, number, number] },
  // Long-handled tools are thin: length = the longest dim in the title, a head width if one is
  // listed (rake "22 in."), and a thin handle. They lie lengthwise and stack on each other.
  // (\b at the start so "shoe", "brake", "taxes" don't match hoe / rake / axe.)
  longTool: {
    match: /\b(shovel|spade|rake|broom|hoe|edger|scraper|squeegee|post hole digger|pitchfork|fork|mop|pole|axe|maul|pry bar|wrecking bar)s?\b|\blevel\b.*\d+\s*(in|ft)\b/i,
    thin: /\b(rake|broom)/i, // flat heads: thinner bundle
    fallbackLength: 54,
    maxHead: 30,
    head: 9,
    thickness: 4,
    thinThickness: 3,
  },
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

export type BoxSource = 'listing' | 'title' | 'rule' | 'size-class'

export interface Box {
  id: string        // lot number, e.g. "1338"
  title: string
  l: number; w: number; h: number   // l >= w >= h
  weightLb?: number
  source: BoxSource // listing = full l×w×h given; title = partial dims; size-class = default
  confidence?: number // from the catalog enrichment when available (keyword boxes ~0.3)
  catalog?: boolean   // dims came from the catalog enrichment
  long?: boolean      // a long item: lies lengthwise and may overhang the deck ends
  stackable?: boolean // identical ones can be stacked into one bundle (long-handled tools)
  upright?: boolean   // never tip: its tallest side stays up (fridge, washer, paint...)
  noTop?: boolean     // nothing may be stacked on it (a heavy skid of tile, stone...)
  bundle?: { count: number; lots: string[]; name: string } // several identical items packed as one
  note?: string       // how the box was estimated, when not obvious (e.g. assembled dims converted)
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

  // Checked before the generic dims rules: a "47 in." shovel is not a 47 x 18 x 14 box.
  const lt = FIT.longTool
  if (lt.match.test(text)) {
    const d = desc([...new Set(all)])
    const head = d[1] !== undefined && d[1] <= lt.maxHead ? d[1] : lt.head
    const t = lt.thin.test(text) ? lt.thinThickness : lt.thickness
    return { ...box([d[0] ?? lt.fallbackLength, head, t], d.length ? 'title' : 'size-class'), long: true, stackable: true }
  }
  if (FIT.tread.match.test(text)) {
    const n = text.match(/\((\d{1,2})\s*-?\s*pack\)|\b(\d{1,2})\s*-\s*pack\b/i)
    const count = n ? parseInt(n[1] ?? n[2], 10) : 1
    return { ...box([FIT.tread.l, FIT.tread.w, FIT.tread.h * count], 'rule'), long: true }
  }
  if (FIT.highBay.match.test(text) && !dims.length) return box(FIT.highBay.dims, 'rule')
  // Shelving / racks / RTA furniture: the listed size is assembled; it ships flat.
  const kd = knockdownKind(text)
  if (kd === 'bulky') return { ...box(FIT.sizeClass.L, 'size-class'), note: 'ships bulky: generic large box' }
  if (kd) {
    // One listed size ("70-in. TV Stand") is the assembled length; the rest from the size guess.
    const listed = dims.length >= 2 ? dims : dims.length === 1 ? [Math.max(dims[0], def[0]), def[1], def[2]] : def
    const fp = flatPack(kd, listed)!
    return { ...box(fp, dims.length >= 2 ? 'title' : 'rule'), note: knockdownEvidence(listed, fp) }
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

// Picker equipment (U-boat cart, pallet jacks) lives in src/equipment.ts.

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
    if (FIT.longTool.match.test(l.text)) { b.long = true; b.stackable = true }
    if (FIT.upright.match.test(l.text) && !FIT.upright.not.test(l.text)) b.upright = true
    for (let i = 1; i <= Math.max(1, l.qty) && boxes.length < max; i++) {
      const id = i === 1 ? l.id : `${l.id}#${i}`
      boxes.push({ ...b, id })
      lot[id] = l.id
    }
  }
  return bundleBoxes(boxes, lot, lots)
}

// Identical stackable items in a row from pre-pick (pp) lots (same title, same box) are packed
// as one stacked bundle: same length and width, thickness x count. The bundle keeps the first
// box's id; `bundle.lots` lists every lot in it.
export function bundleBoxes(boxes: Box[], lot: Record<string, string>, lots: Lot[]): { boxes: Box[]; lot: Record<string, string> } {
  const byId = new Map(lots.map(l => [l.id, l]))
  const key = (b: Box) => {
    const l = byId.get(lot[b.id])
    return b.stackable && l?.suffix === 'pp' ? `${l.text.trim().toLowerCase()}|${b.l}|${b.w}|${b.h}` : null
  }
  const out: Box[] = []
  for (let i = 0; i < boxes.length;) {
    const k = key(boxes[i])
    let j = i + 1
    while (k && j < boxes.length && key(boxes[j]) === k) j++
    const run = boxes.slice(i, j)
    if (run.length < 2) { out.push(boxes[i]); i++; continue }
    const first = run[0]
    const lotIds = [...new Set(run.map(b => lot[b.id]))]
    out.push({
      ...first,
      h: first.h * run.length,
      weightLb: first.weightLb === undefined ? undefined : first.weightLb * run.length,
      bundle: { count: run.length, lots: lotIds, name: bundleName(first.title) },
    })
    i = j
  }
  return { boxes: out, lot }
}

// "Husky 47 in. Wood-Handle Digging Shovel" -> "Husky shovel".
function bundleName(title: string): string {
  const tool = title.match(FIT.longTool.match)?.[0]?.toLowerCase().replace(/\s+\d.*$/, '') ?? 'item'
  const brand = title.trim().split(/\s+/)[0] ?? ''
  return /^\d/.test(brand) || brand.toLowerCase() === tool ? tool : `${brand} ${tool}`
}

// Smallest vehicle (by cargo volume) that fits everything, or null if none does.
export function smallestVehicleThatFits(boxes: Box[], vehicles: Vehicle[] = VEHICLES): Vehicle | null {
  const bySize = [...vehicles].sort((a, b) => a.l * a.w * a.h - b.l * b.w * b.h)
  return bySize.find(v => pack(boxes, v).fits) ?? null
}
