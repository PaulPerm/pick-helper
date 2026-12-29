// Pick Helper engine: parse lots -> size each -> recommend equipment.
// All tunable numbers live in RULES / KEYWORDS so feedback can adjust them; equipment sizes and
// limits live in src/equipment.ts.
//
// Note: fit.ts imports this module and this module imports fit.ts. That is safe because neither
// uses the other's exports while loading, only inside functions.
import { EQUIPMENT, type EquipId } from './equipment.js'
import { boxesFor, FIT, type Box } from './fit.js'
import { type LoadPack } from './pack.js'
import { flatPack, knockdownKind } from './knockdown.js'
import { comboUnits, HAND, primaryOf, searchCombos, type BoxRoles, type Combo, type ComboPack, type ComboSearch, type ComboUnit } from './combo.js'

export type Size = 'S' | 'M' | 'L' | 'XL'
// hand = by hand, ucart = U-boat cart, pallet = pallet + manual jack, heavy = electric jack.
export type Tier = 'hand' | EquipId
export type Zone =
  | 'rack' | 'prepick' | 'floor' | 'wall' | 'skid'
  | 'outside' | 'outside-wall' | 'outside-skid'
  | 'unknown' // ss / l / pl (seen on 1124): where these live isn't known yet

export interface Lot {
  id: string       // unique key: "1120-1607w" when the auction is known, else "1607w"
  lot: string      // e.g. "1607w"
  num: number      // 1607
  suffix: string   // "w"
  zone: Zone
  text: string     // title (+ any description text that followed it)
  auction?: string // auction id from a header line, e.g. "1120"
  sheet?: SheetType // kind of auction from the header line, when known
  qty: number      // Qty Sold × "(N)" count in the title; 1 if neither is given
}

// TOOL & BATTERY sheets use t/b suffixes; HOME IMPROVEMENT sheets use r/pp/w/o/s/none.
export type SheetType = 'tool' | 'home'

export interface SizedLot extends Lot {
  size: Size
  points: number
  reason: string
  confident: boolean
  maxDimIn?: number
  long?: boolean      // a long-handled tool: small (1 point) but must lie lengthwise
  source?: string     // where the size came from: "keyword", or a catalog source like "package"
  estimated?: Size    // the size before the picker corrected it
  sourceConfidence?: number
}

// A confident size for a lot from the auction catalog (src/enrich), used instead of keywords.
export interface CatalogSize {
  size: Size; confidence: number; source: string
  dims?: { l: number; w: number; h: number } // box size, used for packing when confident
  weightLb?: number
}
export const CATALOG_CONFIDENT = 0.6

export interface Plan {
  tier: Tier
  points: number
  pallets: number        // units of the chosen equipment (pallets for pallet/heavy, else 0)
  items: SizedLot[]
  reasons: string[]
  byZone: [Zone, SizedLot[]][]
  boxes: Box[]           // one per unit of qty (capped), with weights filled in
  lotOf: Record<string, string> // box id -> lot id
  capped: boolean        // the order has more units than boxes
  weightLb: number       // estimated total
  confidentSizes: boolean // every lot sized from a confident catalog listing: the packer decides alone
  load: LoadPack | null  // all units together (box.unit = index into `units`)
  combo: Combo           // what to bring, e.g. 1 pallet + 1 U-boat
  units: ComboUnit[]     // each cart / pallet with the boxes on it
  candidates: ComboPack[] // other combos tried, best first (for the equipment picker)
}

// ---------- tunables ----------

export const RULES = {
  points: { S: 1, M: 2, L: 8, XL: 20 } as Record<Size, number>,
  handMaxPoints: 2,       // all-S orders at or under this -> carry by hand
  // For lots sized only by title keywords the packer can't be trusted alone, so these also apply
  // (counting those lots only):
  ucartMaxPoints: 11,     // above this -> pallet
  ucartMaxLarge: 0,       // more L items than this -> pallet
  pointsPerPallet: 40,    // rough pallet count when the packer couldn't see every box
  // Estimated weight per item when the listing gives none (lb).
  weightLb: { S: 5, M: 20, L: 60, XL: 250 } as Record<Size, number>,
  // Electric jack: a skid lot that is heavy or of heavy material, or a heavy order overall.
  heavy: {
    skidLb: 1500,
    totalLb: 2000,
    words: /\b(tiles?|flooring|laminate|vinyl plank|stone|pavers?|concrete|mortar|grout|underlayment)\b/i,
  },
  maxBoxes: 200,          // boxes packed per order (one per unit of qty)
  maxFeet: 16,            // ignore ft values above this (cords, hoses, tarps)
  maxInches: 120,
  maxQty: 20,             // a bare number up to this, right after a titled lot, is its Qty Sold
  // Highest lot number per auction, when known. A suffix-less lot above it that ends in
  // 0/5 is treated as an OCR misread of o/s (e.g. "7770" -> "777o"). Empty = unknown.
  auctionMaxLot: {} as Record<string, number>,
}

// Words that make up an auction header line, e.g. "1120 HOME IMPROVEMENT", "1119 TOOL & BATTERY".
// A header is an auction number followed ONLY by these words (all caps), so an all-caps
// lot title like "1076 DEWALT 20V MAX BATTERY" is not mistaken for one.
export const AUCTION_WORDS = new Set([
  'AUCTION', 'HOME', 'IMPROVEMENT', 'TOOL', 'TOOLS', 'BATTERY', 'BATTERIES', 'GENERAL', 'MERCHANDISE',
  'FURNITURE', 'APPLIANCE', 'APPLIANCES', 'ELECTRONICS', 'OUTDOOR', 'LAWN', 'GARDEN', 'HOUSEHOLD',
  'HARDWARE', 'HOLIDAY', 'DECOR', 'LIGHTING', 'PLUMBING', 'ELECTRICAL', 'FLOORING', 'BUILDING',
  'SUPPLIES', 'MATERIALS', 'KITCHEN', 'BATH', 'RETURNS', 'OVERSTOCK', 'MISC', '&', 'AND', '-', '/',
])

export const SUFFIX_ZONE: Record<string, Zone> = {
  r: 'rack', t: 'rack', b: 'rack',
  pp: 'prepick',
  '': 'floor',
  w: 'wall',
  s: 'skid', c: 'skid',
  o: 'outside',
  ow: 'outside-wall',
  os: 'outside-skid',
  // Seen on 1124, meaning not confirmed yet (l lots look like Lewisburg skids).
  ss: 'unknown', l: 'unknown', pl: 'unknown',
}

export const ZONE_LABEL: Record<Zone, string> = {
  rack: 'Rack (inside)',
  prepick: 'Pre-pick',
  floor: 'Floor (inside)',
  wall: 'Wall (inside)',
  skid: 'Skid (inside)',
  outside: 'Outside floor',
  'outside-wall': 'Outside wall',
  'outside-skid': 'Outside skid',
  unknown: 'Unknown spot (ss / l / pl)',
}

// Walking order for the pick list.
export const ZONE_ORDER: Zone[] = [
  'rack', 'prepick', 'floor', 'wall', 'skid', 'outside', 'outside-wall', 'outside-skid', 'unknown',
]

// Used when a lot has no title or nothing matched.
const ZONE_DEFAULT: Record<Zone, Size> = {
  rack: 'S', prepick: 'S', floor: 'M', wall: 'M',
  outside: 'M', 'outside-wall': 'M', skid: 'XL', 'outside-skid': 'XL', unknown: 'M',
}

// A keyword rule: `re` matches the title; `not` (optional) vetoes the rule when it also
// matches, so the search moves on to the next rule.
export interface KeywordRule { re: RegExp; size: Size; not?: RegExp }

// First match wins, so specific/small phrases come before generic big words
// ("door lock" must hit S before "door" hits L).
export const KEYWORDS: KeywordRule[] = [
  // specific overrides
  { re: /stacking kit/, size: 'M' },
  { re: /pressure washer/, size: 'L' },

  // XL - needs a pallet / pallet jack
  { re: /\bskid\b|\bpallet\b|garage door|insulated door|surround|recliner|freezer|dishwasher|vanity|bathtub|\btub\b|sofa|couch|loveseat|treadmill|riding mower|skid steer/, size: 'XL' },
  { re: /refrigerator|fridge/, size: 'XL', not: /filter|thermometer|magnet|organizer|\bbins?\b/ },
  { re: /\brange\b/, size: 'XL', not: /range hood|extension|\bcord\b/ },
  { re: /generator/, size: 'XL', not: /cover|\bcord\b|cable|transfer switch|interlock/ },
  { re: /display/, size: 'XL', not: /display (light|case|stand|shelf|rack)|with display|digital display|lcd display|\bled display light/ },
  { re: /mattress/, size: 'XL', not: /mattress (pad|cover|topper|protector)/ },
  { re: /\bwasher\b/, size: 'XL', not: /\b(flat|lock|split|fender|rubber|nylon|steel|zinc|sealing)\s+washers?\b|washers\b|washer (hoses?|pan|drain|outlet box)/ },
  { re: /\bdryer\b/, size: 'XL', not: /dryer (vent|duct|sheets?|balls?|cord|clamp)|hair dryer|vent/ },

  // S - one hand
  { re: /batter(y|ies)|clip light|flashlight|filter|detector|eyeshade|burner|\btips\b|\block\b|deadbolt|\bknob|lever|hinge|bit set|\bbits?\b|blade|hole saw|hole dozer|attachment|accessor|register|\bvest\b|jacket|gloves|pants|\btape\b|socket|wrench|pliers|screwdriver|rotary tool|path light|bulb|cabinet pull|\bpulls?\b|cylinder|handle ?set|mailbox mount|door ?stops?|door ?mats?|washers\b/, size: 'S' },

  // L - large (U-boat if it packs, else pallet)
  { re: /christmas tree|\btree\b/, size: 'L', not: /tree (stand|pruner|trimmer|topper|skirt|collar|bag|storage)|pruner/ },
  { re: /microwave|cabinet|shower base|\bsink\b|\bpanel\b|door frame|\bdoor\b|\bchair\b|countertop|drawer|mower|table saw|miter saw|workbench|ladder|toilet|water heater|dresser|\bdesk\b|\btable\b|grill|fire pit|\bwindow\b/, size: 'L' },

  // M - U-boat cart (no generic "light" catch-all: lights are sized by a specific phrase or dims)
  { re: /drill|impact|driver|\bsaw\b|oscillating|sander|grinder|glue gun|caulk|\bpump\b|blower|compressor|vacuum|\bvac\b|work light|high bay|underlayment|roofing|box lot|assorted|bucket|organizer|tool bag|shelving|tread|coffee|heater|\bfan\b|inverter|jump starter|charger|trimmer|nailer|stapler|tarp|hose|shovel|rake|broom|blinds?\b|shades?\b|fixture|chandelier|tote|mailbox|tree stand|pruner/, size: 'M' },
]

// Items whose listed dims are the *window/product* size, not the box.
// Only the longest dim matters (it's a long thin box).
const LONG_THIN = /blinds?\b|shades?\b|curtain|rod\b/

// ---------- parsing ----------

const LOT_LINE = /^\s*(\d{1,5})(pp|pl|os|ow|ss|r|t|b|w|s|c|o|l)?\b[\s:.\-]*(.*)$/i
// Sheet lines that are never lots. Kept narrow: words like premium/balance/printed also appear in
// real titles ("AirGuard Premium Underlayment"), so only their receipt forms are matched.
const JUNK = /hammer price|receipt|lot total|buyer'?s premium|premium\s*[:($]|tax total|balance\s*(due|[:$])|settlement|auction date|bidcard|@|global payments|invoice|page \d|^printed|qty sold|^lot #|^title|^description|^charge|^amount|discount|pd cash|gift ?card/i
const AUCTION_HEADER = /^\s*(?:auction\s*#?\s*)?(\d{3,5})\s+(.+)$/i
const AUCTION_ONLY = /^\s*auction\s*#?\s*(\d{3,5})\s*$/i
// Sheet header lines like "1120 HOME IMPROVEMENT ~NORRY~ & ~LEWISBURG~" or "1119 TOOL & BATTERY ~NORRY~".
// Case-SENSITIVE on purpose: a mixed-case title like "860 Box Lot Home Improvement" is a lot, not a header.
const AUCTION_LINE = /~|AUCTION|HOME IMPROVEMENT|TOOL\s*&\s*BATTERY/
const AUCTION_LINE_NUM = /^\s*(\d{3,4})\b/
const TITLE_COUNT = /^\(\s*(\d{1,2})\s*\)/ // "(2) White Faux Wood Blinds"
const hasTitle = (text: string) => /[a-z]{3,}/i.test(text)

// Returns the auction id if the line is an auction header, else null.
function auctionHeader(line: string): string | null {
  const only = line.match(AUCTION_ONLY)
  if (only) return only[1]
  const num = line.match(AUCTION_LINE_NUM)
  if (num && AUCTION_LINE.test(line)) return num[1]
  // "1120 HOME IMPROVEMENT": all caps, and every word is an auction word.
  const m = line.match(AUCTION_HEADER)
  if (!m || /[a-z]/.test(m[2])) return null
  const words = m[2].trim().split(/\s+/)
  return words.length && words.every(w => AUCTION_WORDS.has(w)) && words.some(w => w.length > 1) ? m[1] : null
}

const sheetType = (line: string): SheetType | undefined =>
  /TOOL\s*&\s*BATTERY/.test(line) ? 'tool' : /HOME IMPROVEMENT/.test(line) ? 'home' : undefined

// Used by the column-aware scanner parser (columns.ts).
export const isAuctionHeaderLine = (line: string) => auctionHeader(line.trim()) !== null
export const isJunkLine = (line: string) => JUNK.test(line.trim())

const makeId = (auction: string | undefined, lot: string) => (auction ? `${auction}-${lot}` : lot)

export interface ParseOptions { auctionMaxLot?: Record<string, number> }

export function parseLots(input: string, opts: ParseOptions = {}): Lot[] {
  const maxLot = opts.auctionMaxLot ?? RULES.auctionMaxLot
  const lots: Lot[] = []
  const qtySold = new Map<Lot, number>()
  let current: Lot | null = null
  let auction: string | undefined
  let sheet: SheetType | undefined

  for (const raw of input.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || JUNK.test(line)) continue

    const header = auctionHeader(line)
    if (header) { auction = header; sheet = sheetType(line); current = null; continue }

    // A bare number on its own line: Qty Sold for the lot above, or noise, or a typed lot.
    if (/^\d{1,5}$/.test(line)) {
      const n = parseInt(line, 10)
      if (current && hasTitle(current.text) && !qtySold.has(current) && n >= 1 && n <= RULES.maxQty) {
        qtySold.set(current, n)
        continue
      }
      if (n < 10) continue
    }

    const m = line.match(LOT_LINE)
    if (m) {
      const num = parseInt(m[1], 10)
      const suffix = (m[2] || '').toLowerCase()
      const rest = (m[3] || '').trim()
      if (hasTitle(rest) || !rest) {
        const lot = `${num}${suffix}`
        current = {
          id: makeId(auction, lot),
          lot,
          num,
          suffix,
          zone: SUFFIX_ZONE[suffix] ?? 'floor',
          text: rest,
          auction,
          sheet,
          qty: 1,
        }
        lots.push(current)
        continue
      }
    }
    // Continuation line (wrapped title / description) for the current lot.
    if (current) current.text = `${current.text} ${line}`.trim()
  }

  for (const l of lots) {
    const count = l.text.match(TITLE_COUNT)
    l.qty = (qtySold.get(l) ?? 1) * (count ? Math.max(1, parseInt(count[1], 10)) : 1)
  }

  // OCR often reads a trailing "o"/"s" suffix as 0/5 ("777o" -> "7770"). Only undo that when
  // there is evidence: the number is above the auction's known max lot, or the base number
  // appears with a letter suffix elsewhere on the same sheet (same auction).
  for (const l of lots) {
    if (l.suffix || l.num < 100) continue
    const last = l.num % 10
    if (last !== 0 && last !== 5) continue
    const base = Math.floor(l.num / 10)
    const max = l.auction !== undefined ? maxLot[l.auction] : undefined
    const overMax = max !== undefined && l.num > max
    const seenWithSuffix = lots.some(o => o !== l && o.num === base && o.suffix !== '' && o.auction === l.auction)
    if (!overMax && !seenWithSuffix) continue
    l.num = base
    l.suffix = last === 0 ? 'o' : 's'
    l.lot = `${base}${l.suffix}`
    l.id = makeId(l.auction, l.lot)
    l.zone = SUFFIX_ZONE[l.suffix]
  }

  // De-dupe exact repeats (same sheet scanned twice) by auction + lot.
  const seen = new Set<string>()
  return lots.filter(l => (seen.has(l.id) ? false : (seen.add(l.id), true)))
}

// ---------- sizing ----------

export function dimsInches(text: string): number[] {
  const s = text.toLowerCase().replace(/,/g, '')
    // fractions: "1-3/4" / "1 3/4" -> 1.75, "5/16" -> 0.3125 (else "5/16 x 1-3/4" reads as 16 x 4)
    .replace(/(\d+)[\s-]+(\d+)\/(\d+)/g, (_, a, b, c) => String(+a + +b / +c))
    .replace(/(\d+)\/(\d+)/g, (_, a, b) => (+b ? String(+a / +b) : _))
    // drop volume/area so "1.1 cu. ft." and "300 sq ft" aren't lengths
    .replace(/\d+(\.\d+)?[\s-]*(cu|sq|square|cubic)\.?\s*(ft|feet)\.?/g, ' ')
  const out: number[] = []
  const U = `(?:in\\.?|"|”|w|l|h|d)?`

  // A x B (x C), optional trailing ft
  const axb = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${U}\\s*[x×]\\s*(\\d+(?:\\.\\d+)?)(?:\\s*${U}\\s*[x×]\\s*(\\d+(?:\\.\\d+)?))?\\s*(ft|')?`, 'g')
  for (const m of s.matchAll(axb)) {
    const feet = !!m[4]
    for (const v of [m[1], m[2], m[3]]) {
      if (!v) continue
      const n = parseFloat(v)
      if (feet && n > RULES.maxFeet) continue
      out.push(feet ? n * 12 : n)
    }
  }
  // N ft
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*-?\s*(?:ft|feet|foot|')(?![a-z])/g)) {
    const n = parseFloat(m[1])
    if (n <= RULES.maxFeet) out.push(n * 12)
  }
  // N in
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*-?\s*(?:in\b|in\.|"|”|inch)/g)) {
    out.push(parseFloat(m[1]))
  }
  return out.filter(n => n > 0 && n <= RULES.maxInches)
}

function sizeFromDims(dims: number[], longThin: boolean): Size | null {
  if (!dims.length) return null
  const d = [...dims].sort((a, b) => b - a)
  const max = d[0]
  const second = longThin ? 0 : d[1] ?? 0
  if (max >= 48 && second >= 48) return 'XL'
  if (max >= 60 || second >= 30) return 'L'
  if (max >= 36) return 'M'
  return null // small dims never shrink a keyword guess
}

const RANK: Record<Size, number> = { S: 0, M: 1, L: 2, XL: 3 }
const bigger = (a: Size, b: Size) => (RANK[a] >= RANK[b] ? a : b)

export function sizeLot(lot: Lot): SizedLot {
  const t = lot.text.toLowerCase()

  // "s" / "os" are confirmed skid lots. "c" is unconfirmed: size it normally (XL if nothing
  // matches) and mark it as a guess.
  if (lot.suffix === 's' || lot.suffix === 'os') {
    return { ...lot, size: 'XL', points: RULES.points.XL * lot.qty, reason: 'skid lot', confident: true }
  }

  // Long-handled tools (shovel, rake, broom...) are "S-long": 1 point each, but they lie
  // lengthwise (the packer places them; a U-boat carries several with overhang).
  const tool = lot.text.match(FIT.longTool.match)
  if (tool) {
    const dims = dimsInches(lot.text)
    return {
      ...lot, size: 'S', points: RULES.points.S * lot.qty, confident: true, long: true,
      reason: `"${tool[0].toLowerCase().replace(/\s+\d.*$/, '')}" · long${lot.qty > 1 ? ` · qty ${lot.qty}` : ''}`,
      maxDimIn: dims.length ? Math.max(...dims) : undefined,
    }
  }

  let size: Size | null = null
  let reason = ''
  for (const rule of KEYWORDS) {
    const m = t.match(rule.re)
    if (m && !rule.not?.test(t)) { size = rule.size; reason = `"${m[0]}"`; break }
  }

  // Knock-down products (shelving, RTA furniture) list their assembled size: size the flat box.
  let dims = dimsInches(lot.text)
  const kd = knockdownKind(lot.text)
  if (kd === 'bulky') { dims = []; if (!size || RANK[size] < RANK.L) { size = 'L'; reason = `${reason ? reason + ' + ' : ''}ships bulky` } }
  else if (kd && dims.length >= 2) {
    const box = flatPack(kd, dims)
    if (box) { dims = box; reason = `${reason ? reason + ' · ' : ''}flat-pack` }
  }
  const dimSize = sizeFromDims(dims, LONG_THIN.test(t))
  const maxDimIn = dims.length ? Math.max(...dims) : undefined
  if (dimSize && (!size || RANK[dimSize] > RANK[size])) {
    size = size ? bigger(size, dimSize) : dimSize
    reason = `${reason ? reason + ' + ' : ''}${Math.round(maxDimIn!)}in`
  }

  let confident = true
  if (!size) {
    size = ZONE_DEFAULT[lot.zone]
    reason = `guess from zone (${lot.zone})`
    confident = false
  }
  if (lot.suffix === 'c') {
    confident = false
    reason = `${reason} · "c" suffix unconfirmed`
  }
  if (lot.qty > 1) reason = `${reason} · qty ${lot.qty}`

  return { ...lot, size, points: RULES.points[size] * lot.qty, reason, confident, maxDimIn }
}

// ---------- recommendation ----------

export function plan(lots: Lot[], overrides: Record<string, Size> = {}, catalog: Record<string, CatalogSize> = {}): Plan {
  const items = lots.map(l => {
    let s: SizedLot = { ...sizeLot(l), source: 'keyword', sourceConfidence: 0.3 }
    const c = catalog[l.id]
    // Confirmed skid lots (s / os) stay skid-size whatever the listing says about the item.
    const skid = l.suffix === 's' || l.suffix === 'os'
    if (c && c.confidence >= CATALOG_CONFIDENT && !skid) {
      s = { ...s, size: c.size, points: RULES.points[c.size] * l.qty, confident: true, source: c.source, sourceConfidence: c.confidence,
        reason: `catalog: ${c.source} (${Math.round(c.confidence * 100)}%)${l.qty > 1 ? ` · qty ${l.qty}` : ''}` }
    }
    const o = overrides[l.id]
    return o && o !== s.size
      ? { ...s, size: o, points: RULES.points[o] * l.qty, reason: `set by you (was ${s.size})`, confident: true, estimated: s.size }
      : s
  })
  const points = items.reduce((a, i) => a + i.points, 0)
  const count = (s: Size) => items.filter(i => i.size === s).reduce((a, i) => a + i.qty, 0)
  const xl = count('XL')
  const byId = new Map(items.map(i => [i.id, i]))
  const list = (xs: SizedLot[]) => xs.map(i => i.lot).join(', ')

  // One box per unit. Sizes set by the picker use that size's box; confident catalog dims are
  // used as-is (never for skid lots, which stay pallet-size).
  const { boxes, lot: lotOf } = boxesFor(lots, RULES.maxBoxes, l => {
    const o = overrides[l.id]
    if (o) { const [a, b, c] = FIT.sizeClass[o]; return { dims: { l: a, w: b, h: c }, confidence: 1 } }
    const c = catalog[l.id]
    return c?.dims && !isSkid(l) ? { dims: c.dims, weightLb: c.weightLb, confidence: c.confidence } : undefined
  })
  for (const b of boxes) {
    const i = byId.get(lotOf[b.id])!
    // A skid of tile / flooring / stone with no listed weight is assumed to be a heavy skid.
    const guess = isSkid(i) && RULES.heavy.words.test(i.text) ? RULES.heavy.skidLb : RULES.weightLb[i.size]
    b.weightLb = b.weightLb ?? (catalog[i.id]?.weightLb ?? guess) * (b.bundle?.count ?? 1)
  }
  const capped = items.reduce((a, i) => a + i.qty, 0) > boxes.reduce((a, b) => a + (b.bundle?.count ?? 1), 0)
  const lotLb = (id: string) => boxes.filter(b => lotOf[b.id] === id).reduce((a, b) => a + (b.weightLb ?? 0), 0)
  const weightLb = Math.round(boxes.reduce((a, b) => a + (b.weightLb ?? 0), 0))
  const confidentSizes = items.length > 0 && items.every(i => i.source !== 'keyword' && !i.estimated && (i.sourceConfidence ?? 0) >= CATALOG_CONFIDENT)

  // Lots whose box is only a size-class guess from title keywords: the packer can't be trusted
  // with them, so the points rules also apply. Listing/title dims, specific guesses (treads,
  // long tools...), confident catalog sizes and sizes set by the picker are left to the packer.
  const boxSource = new Map(boxes.map(b => [lotOf[b.id], b.source]))
  const guessed = confidentSizes ? [] : items.filter(i => boxSource.get(i.id) === 'size-class' && !overrides[i.id])
  const guessedPts = guessed.reduce((a, i) => a + i.points, 0)
  const guessedLarge = guessed.filter(i => i.size === 'L')

  const skids = items.filter(isSkid)
  const heavySkids = skids.filter(i => lotLb(i.id) >= RULES.heavy.skidLb || RULES.heavy.words.test(i.text))
  const heavyIds = new Set(heavySkids.map(i => i.id))
  const skidIds = new Set(items.filter(i => isSkid(i) || i.size === 'XL').map(i => i.id))
  for (const b of boxes) if (heavyIds.has(lotOf[b.id])) b.noTop = true // nothing goes on a heavy skid
  const roles: BoxRoles = {
    heavySkid: new Set(boxes.filter(b => heavyIds.has(lotOf[b.id])).map(b => b.id)),
    skid: new Set(boxes.filter(b => skidIds.has(lotOf[b.id])).map(b => b.id)),
    // A heavy order overall: its pallets go on the electric jack.
    palletClass: !heavySkids.length && weightLb >= RULES.heavy.totalLb ? 'heavy' : 'pallet',
  }
  const guessedTooBig = guessedPts > RULES.ucartMaxPoints || guessedLarge.length > RULES.ucartMaxLarge

  const reasons: string[] = []
  let search: ComboSearch | null = null
  let mix: Combo = HAND
  if (!items.length) { /* nothing to carry */ }
  else if (!skidIds.size && items.every(i => i.size === 'S') && points <= RULES.handMaxPoints) reasons.push('few small items')
  else {
    search = searchCombos(boxes, roles, { allowUcartOnly: !guessedTooBig })
    mix = search.best.combo
    if (heavySkids.length) reasons.push(`heavy skid: ${list(heavySkids)}`)
    else if (roles.palletClass === 'heavy') reasons.push(`about ${weightLb} lb`)
    const plainSkids = items.filter(i => skidIds.has(i.id) && !heavyIds.has(i.id))
    if (plainSkids.length) reasons.push(`skid-size: ${list(plainSkids)}`)
    const units = comboUnits(mix)
    if (mix.ucart && units === mix.ucart) reasons.push(`fits ${mix.ucart === 1 ? 'one U-boat' : `${mix.ucart} U-boats`} (${points} pts)`)
    else if (mix.ucart) reasons.push('small items on the U-boat')
    else if (!plainSkids.length && !heavySkids.length && roles.palletClass === 'pallet') {
      reasons.push(guessedTooBig
        ? (guessedLarge.length > RULES.ucartMaxLarge ? `large: ${list(guessedLarge)}` : `load ${guessedPts} pts > ${RULES.ucartMaxPoints}`)
        : 'too much for U-boats')
    }
    if (!search.best.fits) reasons.unshift(`${search.best.unplaced.length} box(es) won’t fit any equipment`)
  }
  const tier: Tier = primaryOf(mix)
  const best = search?.best ?? null
  const load: LoadPack | null = best && {
    units: best.units.length,
    boxes: best.units.flatMap(u => u.boxes),
    unplaced: best.unplaced,
    overflow: [],
    unitWeights: best.units.map(u => u.boxes.reduce((a, b) => a + (boxes.find(x => x.id === b.id)?.weightLb ?? 0), 0)),
    maxLongOverhang: Math.max(0, ...best.units.flatMap(u => u.boxes.filter(b => b.long && b.overhang > EQUIPMENT[u.equip].longFlag).map(b => b.overhang))),
    note: '',
  }
  if (load?.maxLongOverhang) load.note = `long items overhang ${Math.round(load.maxLongOverhang)} in`
  const pallets = capped && (mix.pallet || mix.heavy) ? Math.max(1, Math.ceil(points / RULES.pointsPerPallet)) : mix.pallet + mix.heavy
  if (items.some(i => !i.confident)) reasons.push('some items guessed — check "?" lots')

  const byZone = ZONE_ORDER
    .map(z => [z, items.filter(i => i.zone === z)] as [Zone, SizedLot[]])
    .filter(([, list]) => list.length)

  return { tier, combo: mix, units: best?.units ?? [], candidates: search?.candidates ?? [], points, pallets, items, reasons, byZone, boxes, lotOf, capped, weightLb, confidentSizes, load }
}

// A skid lot: s / os / c suffix, or "skid" in the title.
export const isSkid = (l: Lot) => l.suffix === 's' || l.suffix === 'os' || l.suffix === 'c' || /\bskid\b/i.test(l.text)


// ---------- lot-number OCR candidates ----------

// OCR misreads of a lot's trailing suffix: "225r" -> "2251", "480t" -> "4807", "777o" -> "7770".
const SUFFIX_CONFUSION: Record<string, string[]> = {
  1: ['r', 't', 'l'], 7: ['t', 'r'], 5: ['s'], 0: ['o'], 6: ['b'], 8: ['b'], e: ['c'],
}
export const VALID_SUFFIXES = new Set(['', 'r', 't', 'b', 'pp', 'w', 'o', 'ow', 's', 'os', 'c', 'ss', 'l', 'pl'])
const HOME_SUFFIXES = new Set(['', 'r', 'pp', 'w', 'o', 'ow', 's', 'os', 'ss', 'l', 'pl'])
const TOOL_WORDS = /\b(tools?|batter(y|ies)|drill|driver|impact|saw|grinder|sander|charger|blower|nailer|m12|m18|fuel|flexvolt|dewalt|milwaukee|ryobi|ridgid|makita|\d{2}v)\b|one\+/i
const LOT_PARTS = /^(\d{1,5})([a-z]{0,2})$/

export interface LotContext {
  sheet?: SheetType        // from the auction header
  seenSuffixes?: string[]  // suffixes of the other lots on the same sheet
  maxLot?: number          // highest other lot number on the same sheet
  title?: string
}

export interface LotCandidate { lot: string; num: number; suffix: string; score: number; asRead: boolean }

// The context a lot was read in: its sheet type, and the other lots on the same sheet.
export function lotContext(lot: Lot, lots: Lot[]): LotContext {
  const same = lots.filter(o => o !== lot && o.id !== lot.id && o.auction === lot.auction)
  return {
    sheet: lot.sheet,
    seenSuffixes: same.map(o => o.suffix),
    maxLot: same.length ? Math.max(...same.map(o => o.num)) : undefined,
    title: lot.text,
  }
}

// Possible readings of an OCR'd lot token, best first. Only the trailing 1-2 characters are
// swapped (digit -> suffix letter), so pure digit swaps like 2251 -> 2261 are never offered here.
export function suggestLotCandidates(raw: string, ctx: LotContext = {}): LotCandidate[] {
  const s = raw.toLowerCase().replace(/[^0-9a-z]/g, '')
  const variants = new Set<string>([s])
  const n = s.length
  if (s.endsWith('vv')) variants.add(s.slice(0, -2) + 'w')
  // last character
  for (const r of SUFFIX_CONFUSION[s[n - 1]] ?? []) variants.add(s.slice(0, -1) + r)
  // last two characters, each kept or swapped
  if (n >= 3) {
    const a = [s[n - 2], ...(SUFFIX_CONFUSION[s[n - 2]] ?? [])]
    const b = [s[n - 1], ...(SUFFIX_CONFUSION[s[n - 1]] ?? [])]
    for (const x of a) for (const y of b) variants.add(s.slice(0, -2) + x + y)
  }

  const toolTitle = !!ctx.title && TOOL_WORDS.test(ctx.title)
  const out: LotCandidate[] = []
  for (const v of variants) {
    const m = v.match(LOT_PARTS)
    if (!m || !VALID_SUFFIXES.has(m[2])) continue
    const num = parseInt(m[1], 10), suffix = m[2], asRead = v === s
    const tb = suffix === 't' || suffix === 'b'
    let score = asRead ? 1 : 0
    if (ctx.sheet === 'tool') score += tb ? 3 : -1
    if (ctx.sheet === 'home') score += HOME_SUFFIXES.has(suffix) ? 2 : -2
    if (ctx.seenSuffixes?.includes(suffix)) score += 2
    if (ctx.maxLot !== undefined && num > ctx.maxLot * 1.1) score -= 3
    if (toolTitle && tb) score += 2
    out.push({ lot: `${num}${suffix}`, num, suffix, score, asRead })
  }
  return out.sort((x, y) => y.score - x.score || Number(y.asRead) - Number(x.asRead))
}

export const CHECK_CONFIDENCE = 70

// Tag a lot "Check" when the OCR was unsure, or when its last character is a common
// misread AND another reading ranks above the one OCR gave.
export function needsCheck(raw: string, confidence: number, candidates: LotCandidate[]): boolean {
  if (confidence < CHECK_CONFIDENCE) return true
  const s = raw.toLowerCase()
  const confusable = s.endsWith('vv') || s.slice(-1) in SUFFIX_CONFUSION
  return confusable && candidates.length > 0 && !candidates[0].asRead
}
