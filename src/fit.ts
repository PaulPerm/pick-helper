// Box estimates per lot (title sizes, rules, catalog dims) for the packer (src/pack.ts).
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
    match: /\b(refrigerator|fridge|freezer|washer|water heater|generator|this side up|paint|stain|primer|sealer|varnish)\b/i,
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
  // Garage doors ship as stacked sections: a box as long as the door is wide ("8x7" is in feet).
  // approx.
  garageDoor: { match: /garage door/i, defaultFt: 8, w: 21, h: 8 },
  // Artificial trees ship folded: box length ≈ this share of tree height, square cross-section.
  tree: { match: /christmas tree|\btree\b/i, lengthFactor: 0.5, minLength: 36, cross: 20 },
  // An item must sit at least this share of its base on the floor or on other boxes.
  minSupport: 0.6,
}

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
  skid?: boolean      // a loaded skid (customer vehicles: forklift only)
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
  const gd = FIT.garageDoor
  if (gd.match.test(text)) {
    const ft = text.match(/\b(\d{1,2})\s*(?:ft\.?|'|feet)?\s*[x×]\s*\d{1,2}\b/i)?.[1]
    const width = ft ? parseInt(ft, 10) : gd.defaultFt
    return { ...box([width * 12, gd.w, gd.h], ft ? 'title' : 'rule'), note: `${width} ft garage door, boxed as sections` }
  }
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

