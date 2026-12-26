// Pick Helper engine: parse lots -> size each -> recommend equipment.
// All tunable numbers live in RULES / KEYWORDS so feedback can adjust them.

export type Size = 'S' | 'M' | 'L' | 'XL'
export type Tier = 'hand' | 'ucart' | 'flat' | 'pallet'
export type Zone =
  | 'rack' | 'prepick' | 'floor' | 'wall' | 'skid'
  | 'outside' | 'outside-wall' | 'outside-skid'

export interface Lot {
  lot: string      // e.g. "1607w"
  num: number      // 1607
  suffix: string   // "w"
  zone: Zone
  text: string     // title (+ any description text that followed it)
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
}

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

// First match wins, so specific/small phrases come before generic big words
// ("door lock" must hit S before "door" hits L).
export const KEYWORDS: [RegExp, Size][] = [
  // specific overrides
  [/stacking kit/, 'M'],
  [/pressure washer/, 'L'],

  // XL - needs a pallet / pallet jack
  [/\bskid\b|\bpallet\b|garage door|insulated door|surround|recliner|refrigerator|fridge|freezer|dishwasher|\brange\b|vanity|generator|display|bathtub|\btub\b|sofa|couch|loveseat|mattress|treadmill|riding mower|skid steer|\bwasher\b|\bdryer\b/, 'XL'],

  // S - one hand
  [/batter(y|ies)|clip light|flashlight|filter|detector|eyeshade|burner|\btips\b|\block\b|deadbolt|\bknob|lever|hinge|bit set|\bbits?\b|blade|hole saw|hole dozer|attachment|accessor|register|\bvest\b|jacket|gloves|pants|\btape\b|socket|wrench|pliers|screwdriver|rotary tool|path light|bulb|cabinet pull|\bpulls?\b|cylinder|handle ?set|mailbox mount/, 'S'],

  // L - flat cart
  [/christmas tree|\btree\b|microwave|cabinet|shower base|\bsink\b|\bpanel\b|door frame|\bdoor\b|\bchair\b|countertop|drawer|mower|table saw|miter saw|workbench|ladder|toilet|water heater|dresser|\bdesk\b|\btable\b|grill|fire pit|\bwindow\b/, 'L'],

  // M - U-cart
  [/drill|impact|driver|\bsaw\b|oscillating|sander|grinder|glue gun|caulk|\bpump\b|blower|compressor|vacuum|\bvac\b|work light|high bay|underlayment|roofing|box lot|assorted|bucket|organizer|tool bag|shelving|tread|coffee|heater|\bfan\b|inverter|jump starter|charger|trimmer|nailer|stapler|tarp|hose|shovel|rake|broom|blinds?\b|shades?\b|fixture|chandelier|tote|mailbox|light/, 'M'],
]

// Items whose listed dims are the *window/product* size, not the box.
// Only the longest dim matters (it's a long thin box).
const LONG_THIN = /blinds?\b|shades?\b|curtain|rod\b/

// ---------- parsing ----------

const LOT_LINE = /^\s*(\d{1,4})(pp|os|ow|r|t|b|w|s|c|o)?\b[\s:.\-]*(.*)$/i
const JUNK = /hammer price|receipt|lot total|premium|tax total|balance|settlement|bidcard|@|global payments|invoice|page \d|printed|qty sold|^lot #|^title|^description|^charge|^amount|discount|pd cash|gift ?card/i

export function parseLots(input: string): Lot[] {
  const lots: Lot[] = []
  let current: Lot | null = null

  for (const raw of input.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || JUNK.test(line)) continue

    const m = line.match(LOT_LINE)
    if (m) {
      const num = parseInt(m[1], 10)
      const suffix = (m[2] || '').toLowerCase()
      const rest = (m[3] || '').trim()
      const hasWords = /[a-z]{3,}/i.test(rest)
      // A bare small number with no suffix is probably the Qty column.
      const bareQty = !suffix && !rest && num < 10
      if ((hasWords || !rest) && !bareQty) {
        current = {
          lot: `${num}${suffix}`,
          num,
          suffix,
          zone: SUFFIX_ZONE[suffix] ?? 'floor',
          text: rest,
        }
        lots.push(current)
        continue
      }
    }
    // Continuation line (wrapped title / description) for the current lot.
    if (current) current.text = `${current.text} ${line}`.trim()
  }

  // De-dupe exact repeats (same sheet scanned twice).
  const seen = new Set<string>()
  return lots.filter(l => (seen.has(l.lot) ? false : (seen.add(l.lot), true)))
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

  if (lot.zone === 'skid' || lot.zone === 'outside-skid') {
    return { ...lot, size: 'XL', points: RULES.points.XL, reason: 'skid lot', confident: true }
  }

  let size: Size | null = null
  let reason = ''
  for (const [re, sz] of KEYWORDS) {
    const m = t.match(re)
    if (m) { size = sz; reason = `"${m[0]}"`; break }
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

  return { ...lot, size, points: RULES.points[size], reason, confident, maxDimIn }
}

// ---------- recommendation ----------

export function plan(lots: Lot[], overrides: Record<string, Size> = {}): Plan {
  const items = lots.map(l => {
    const s = sizeLot(l)
    const o = overrides[l.lot]
    return o && o !== s.size
      ? { ...s, size: o, points: RULES.points[o], reason: `set by you (was ${s.size})`, confident: true }
      : s
  })
  const points = items.reduce((a, i) => a + i.points, 0)
  const count = (s: Size) => items.filter(i => i.size === s).length
  const xl = count('XL'), lg = count('L')
  const reasons: string[] = []
  let tier: Tier

  if (!items.length) tier = 'hand'
  else if (xl > 0) {
    tier = 'pallet'
    reasons.push(`XL/skid: ${items.filter(i => i.size === 'XL').map(i => i.lot).join(', ')}`)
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

export const TIER_LABEL: Record<Tier, string> = {
  hand: 'Carry by hand',
  ucart: 'Skinny U-cart',
  flat: 'Flat cart',
  pallet: 'Pallet + jack',
}
