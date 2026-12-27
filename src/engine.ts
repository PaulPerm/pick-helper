// Pick Helper engine: parse lots -> size each -> recommend equipment.
// All tunable numbers live in RULES / KEYWORDS so feedback can adjust them.

export type Size = 'S' | 'M' | 'L' | 'XL'
export type Tier = 'hand' | 'ucart' | 'flat' | 'pallet'
export type Zone =
  | 'rack' | 'prepick' | 'floor' | 'wall' | 'skid'
  | 'outside' | 'outside-wall' | 'outside-skid'

export interface Lot {
  id: string       // unique key: "1120-1607w" when the auction is known, else "1607w"
  lot: string      // e.g. "1607w"
  num: number      // 1607
  suffix: string   // "w"
  zone: Zone
  text: string     // title (+ any description text that followed it)
  auction?: string // auction id from a header line, e.g. "1120"
  qty: number      // Qty Sold × "(N)" count in the title; 1 if neither is given
}

export interface SizedLot extends Lot {
  size: Size
  points: number
  reason: string
  confident: boolean
  maxDimIn?: number
}

export interface Plan {
  tier: Tier
  points: number
  pallets: number
  items: SizedLot[]
  reasons: string[]
  byZone: [Zone, SizedLot[]][]
}

// ---------- tunables ----------

export const RULES = {
  points: { S: 1, M: 2, L: 8, XL: 20 } as Record<Size, number>,
  handMaxPoints: 2,       // all-S orders at or under this -> carry by hand
  flatAtPoints: 12,       // at/above -> flat cart
  palletAtPoints: 22,     // at/above -> pallet
  palletAtLargeCount: 3,  // this many L items -> pallet
  pointsPerPallet: 40,    // rough capacity for "~N pallets"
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
}

// Walking order for the pick list.
export const ZONE_ORDER: Zone[] = [
  'rack', 'prepick', 'floor', 'wall', 'skid', 'outside', 'outside-wall', 'outside-skid',
]

// Used when a lot has no title or nothing matched.
const ZONE_DEFAULT: Record<Zone, Size> = {
  rack: 'S', prepick: 'S', floor: 'M', wall: 'M',
  outside: 'M', 'outside-wall': 'M', skid: 'XL', 'outside-skid': 'XL',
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

  // L - flat cart
  { re: /christmas tree|\btree\b/, size: 'L', not: /tree (stand|pruner|trimmer|topper|skirt|collar|bag|storage)|pruner/ },
  { re: /microwave|cabinet|shower base|\bsink\b|\bpanel\b|door frame|\bdoor\b|\bchair\b|countertop|drawer|mower|table saw|miter saw|workbench|ladder|toilet|water heater|dresser|\bdesk\b|\btable\b|grill|fire pit|\bwindow\b/, size: 'L' },

  // M - U-cart (no generic "light" catch-all: lights are sized by a specific phrase or dims)
  { re: /drill|impact|driver|\bsaw\b|oscillating|sander|grinder|glue gun|caulk|\bpump\b|blower|compressor|vacuum|\bvac\b|work light|high bay|underlayment|roofing|box lot|assorted|bucket|organizer|tool bag|shelving|tread|coffee|heater|\bfan\b|inverter|jump starter|charger|trimmer|nailer|stapler|tarp|hose|shovel|rake|broom|blinds?\b|shades?\b|fixture|chandelier|tote|mailbox|tree stand|pruner/, size: 'M' },
]

// Items whose listed dims are the *window/product* size, not the box.
// Only the longest dim matters (it's a long thin box).
const LONG_THIN = /blinds?\b|shades?\b|curtain|rod\b/

// ---------- parsing ----------

const LOT_LINE = /^\s*(\d{1,5})(pp|os|ow|r|t|b|w|s|c|o)?\b[\s:.\-]*(.*)$/i
const JUNK = /hammer price|receipt|lot total|premium|tax total|balance|settlement|auction date|bidcard|@|global payments|invoice|page \d|printed|qty sold|^lot #|^title|^description|^charge|^amount|discount|pd cash|gift ?card/i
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

const makeId = (auction: string | undefined, lot: string) => (auction ? `${auction}-${lot}` : lot)

export interface ParseOptions { auctionMaxLot?: Record<string, number> }

export function parseLots(input: string, opts: ParseOptions = {}): Lot[] {
  const maxLot = opts.auctionMaxLot ?? RULES.auctionMaxLot
  const lots: Lot[] = []
  const qtySold = new Map<Lot, number>()
  let current: Lot | null = null
  let auction: string | undefined

  for (const raw of input.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || JUNK.test(line)) continue

    const header = auctionHeader(line)
    if (header) { auction = header; current = null; continue }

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

  let size: Size | null = null
  let reason = ''
  for (const rule of KEYWORDS) {
    const m = t.match(rule.re)
    if (m && !rule.not?.test(t)) { size = rule.size; reason = `"${m[0]}"`; break }
  }

  const dims = dimsInches(lot.text)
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

export function plan(lots: Lot[], overrides: Record<string, Size> = {}): Plan {
  const items = lots.map(l => {
    const s = sizeLot(l)
    const o = overrides[l.id]
    return o && o !== s.size
      ? { ...s, size: o, points: RULES.points[o] * l.qty, reason: `set by you (was ${s.size})`, confident: true }
      : s
  })
  const points = items.reduce((a, i) => a + i.points, 0)
  const count = (s: Size) => items.filter(i => i.size === s).reduce((a, i) => a + i.qty, 0)
  const xl = count('XL'), lg = count('L')
  const reasons: string[] = []
  let tier: Tier

  if (!items.length) tier = 'hand'
  else if (xl > 0) {
    tier = 'pallet'
    reasons.push(`skid-size: ${items.filter(i => i.size === 'XL').map(i => i.lot).join(', ')}`)
  } else if (lg >= RULES.palletAtLargeCount) {
    tier = 'pallet'; reasons.push(`${lg} large items`)
  } else if (points >= RULES.palletAtPoints) {
    tier = 'pallet'; reasons.push(`load ${points} pts ≥ ${RULES.palletAtPoints}`)
  } else if (lg > 0 || points >= RULES.flatAtPoints) {
    tier = 'flat'
    if (lg) reasons.push(`large: ${items.filter(i => i.size === 'L').map(i => i.lot).join(', ')}`)
    else reasons.push(`load ${points} pts ≥ ${RULES.flatAtPoints}`)
  } else if (items.every(i => i.size === 'S') && points <= RULES.handMaxPoints) {
    tier = 'hand'; reasons.push('few small items')
  } else {
    tier = 'ucart'; reasons.push(`load ${points} pts, nothing large`)
  }

  const pallets = tier === 'pallet' ? Math.max(1, Math.ceil(points / RULES.pointsPerPallet)) : 0
  if (items.some(i => !i.confident)) reasons.push('some items guessed — check "?" lots')

  const byZone = ZONE_ORDER
    .map(z => [z, items.filter(i => i.zone === z)] as [Zone, SizedLot[]])
    .filter(([, list]) => list.length)

  return { tier, points, pallets, items, reasons, byZone }
}

