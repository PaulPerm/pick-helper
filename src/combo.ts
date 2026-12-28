// Mixed equipment per pickup: a combo is how many of each piece of equipment to bring
// ("Pallet + U-boat", "2 U-boats", "Electric jack + U-boat"). packCombo() splits an order's boxes
// over a given combo; searchCombos() tries the sensible combos and keeps the cheapest that fits.
import { EQUIPMENT, type EquipId } from './equipment.js'
import type { Box } from './fit.js'
import { packLoad, type LoadPack, type PackedBox } from './pack.js'

export interface Combo { hand: boolean; ucart: number; pallet: number; heavy: number }

export const COMBO = {
  cost: { hand: 0, ucart: 1, pallet: 2, heavy: 3 }, // per unit; the cheapest combo that fits wins
  maxUcarts: 2,   // more than 2 U-boats -> a pallet instead
  maxPallets: 12, // search bound
}

export const HAND: Combo = { hand: true, ucart: 0, pallet: 0, heavy: 0 }
export const combo = (c: Partial<Combo>): Combo => ({ hand: false, ucart: 0, pallet: 0, heavy: 0, ...c })
export const singleCombo = (tier: 'hand' | EquipId): Combo => (tier === 'hand' ? HAND : combo({ [tier]: 1 }))

export const comboUnits = (c: Combo) => c.ucart + c.pallet + c.heavy
export const comboCost = (c: Combo) => c.ucart * COMBO.cost.ucart + c.pallet * COMBO.cost.pallet + c.heavy * COMBO.cost.heavy
export const comboEqual = (a: Combo, b: Combo) => a.hand === b.hand && a.ucart === b.ucart && a.pallet === b.pallet && a.heavy === b.heavy
// The biggest piece of equipment in the combo (the old single "tier").
export const primaryOf = (c: Combo): 'hand' | EquipId => (c.heavy ? 'heavy' : c.pallet ? 'pallet' : c.ucart ? 'ucart' : 'hand')

// "Pallet + U-boat", "2 pallets + U-boat", "Electric jack + 2 U-boats", "By hand".
export function comboLabel(c: Combo): string {
  if (c.hand || !comboUnits(c)) return 'By hand'
  const part = (n: number, one: string, many: string) => (n === 0 ? '' : n === 1 ? one : `${n} ${many}`)
  const parts = [part(c.heavy, 'electric jack', 'electric jacks'), part(c.pallet, 'pallet', 'pallets'), part(c.ucart, 'U-boat', 'U-boats')].filter(Boolean)
  const s = parts.join(' + ')
  return s[0].toUpperCase() + s.slice(1)
}

// ---------- packing an order onto a combo ----------

export interface ComboUnit { equip: EquipId; boxes: PackedBox[] } // box coords relative to this unit's deck
export interface ComboPack {
  combo: Combo
  units: ComboUnit[]
  unplaced: string[] // boxes that don't fit this combo
  fits: boolean
}

export interface BoxRoles {
  heavySkid: Set<string> // must ride an electric jack
  skid: Set<string>      // must ride a pallet or electric jack (not a U-boat)
  palletClass: EquipId   // what pallets are: 'heavy' when the whole order is heavy
}

// Small / light / long thin items ride the U-boat; big, heavy, stackable boxes the pallet.
export function prefersUcart(b: Box): boolean {
  if (b.long) return true
  const cu = b.l * b.w * b.h
  return cu <= 24 * 18 * 14 && (b.weightLb ?? 0) <= 40
}

const units = (equip: EquipId, r: LoadPack, offset: number): ComboUnit[] =>
  Array.from({ length: r.units }, (_, u) => ({ equip, boxes: r.boxes.filter(b => b.unit === u).map(b => ({ ...b, unit: u + offset })) }))

// Two ways to split the order, keeping whichever places more boxes (then the preference split):
// A. small / light / long items to the U-boats first, the rest to the pallets;
// B. pallets first (biggest boxes first, as much as they hold), the overflow to the U-boats.
export function packCombo(boxes: Box[], c: Combo, roles: BoxRoles): ComboPack {
  const a = splitPack(boxes, c, roles, true)
  if (a.fits || !c.ucart) return a
  const b = splitPack(boxes, c, roles, false)
  return b.unplaced.length < a.unplaced.length ? b : a
}

function splitPack(boxes: Box[], c: Combo, roles: BoxRoles, preferUcart: boolean): ComboPack {
  const heavy = boxes.filter(b => roles.heavySkid.has(b.id))
  const forced = boxes.filter(b => roles.skid.has(b.id) && !roles.heavySkid.has(b.id))
  const free = boxes.filter(b => !roles.heavySkid.has(b.id) && !roles.skid.has(b.id))
  const palletCount = roles.palletClass === 'heavy' ? c.heavy : c.pallet
  const jackCount = roles.palletClass === 'heavy' ? 0 : c.heavy
  const unplaced: string[] = []

  // 1. heavy skids on the electric jacks (nothing goes on top of them)
  const rh = packLoad(heavy, EQUIPMENT.heavy, jackCount)
  unplaced.push(...rh.unplaced, ...rh.overflow)
  // 2. small / light / long items on the U-boats
  const uWant = preferUcart ? free.filter(prefersUcart) : []
  const ru1 = packLoad(uWant, EQUIPMENT.ucart, c.ucart)
  // 3. skids, big boxes and whatever the U-boats couldn't take on the pallets
  const byId = new Map(boxes.map(b => [b.id, b]))
  const pWant = [...forced, ...free.filter(b => !uWant.includes(b)), ...[...ru1.overflow, ...ru1.unplaced].map(id => byId.get(id)!)]
  const rp = packLoad(pWant, EQUIPMENT[roles.palletClass], palletCount)
  // 4. what the pallets couldn't take: back onto the U-boats with the small items (never skids)
  const back = [...rp.overflow, ...rp.unplaced].map(id => byId.get(id)!)
  let ru = ru1
  if (back.length) {
    const ru2 = packLoad([...uWant, ...back.filter(b => !roles.skid.has(b.id))], EQUIPMENT.ucart, c.ucart)
    if (ru2.overflow.length + ru2.unplaced.length < ru1.overflow.length + ru1.unplaced.length + back.length) ru = ru2
  }
  const placed = new Set([...rh.boxes, ...rp.boxes, ...ru.boxes].map(b => b.id))
  for (const b of boxes) if (!placed.has(b.id) && !unplaced.includes(b.id)) unplaced.push(b.id)

  const out = [
    ...units('heavy', rh, 0),
    ...units(roles.palletClass, rp, rh.units),
    ...units('ucart', ru, rh.units + rp.units),
  ]
  // The combo actually used (a pallet left empty isn't brought).
  const used = combo({
    ucart: out.filter(u => u.equip === 'ucart').length,
    pallet: out.filter(u => u.equip === 'pallet').length,
    heavy: out.filter(u => u.equip === 'heavy').length,
  })
  return { combo: unplaced.length ? c : used, units: out, unplaced, fits: unplaced.length === 0 }
}

// ---------- search ----------

export interface ComboSearch {
  best: ComboPack
  candidates: ComboPack[] // every combo tried, best first (fitting ones before overflowing ones)
}

// Try: U-boats only (up to 2), pallets only, and pallets + U-boat(s); heavy skids always get
// electric jacks. Cheapest fitting combo wins; ties go to fewer units, then fewer U-boats.
export function searchCombos(boxes: Box[], roles: BoxRoles, opts: { allowUcartOnly: boolean }): ComboSearch {
  const heavyBoxes = boxes.filter(b => roles.heavySkid.has(b.id))
  const jacks = heavyBoxes.length ? packLoad(heavyBoxes, EQUIPMENT.heavy).units : 0
  const rest = boxes.filter(b => !roles.heavySkid.has(b.id))
  const palletsOnly = rest.length ? packLoad(rest, EQUIPMENT[roles.palletClass]).units : 0
  const maxP = Math.min(COMBO.maxPallets, Math.max(1, palletsOnly))
  const mk = (p: number, u: number): Combo => roles.palletClass === 'heavy'
    ? combo({ heavy: jacks + p, ucart: u })
    : combo({ heavy: jacks, pallet: p, ucart: u })

  const tried = new Map<string, ComboPack>()
  const tryCombo = (c: Combo) => {
    const k = JSON.stringify(c)
    if (!tried.has(k)) tried.set(k, packCombo(boxes, c, roles))
  }
  const needsPallet = boxes.some(b => roles.skid.has(b.id) && !roles.heavySkid.has(b.id))
  for (let p = 0; p <= maxP; p++) {
    for (let u = 0; u <= COMBO.maxUcarts; u++) {
      if (p + u + jacks === 0) continue
      if (p === 0 && needsPallet) continue
      if (p === 0 && jacks === 0 && !opts.allowUcartOnly) continue
      tryCombo(mk(p, u))
    }
  }
  const rank = (x: ComboPack) => [x.fits ? 0 : 1, x.fits ? comboCost(x.combo) : x.unplaced.length, comboUnits(x.combo), x.combo.ucart]
  const cmp = (a: ComboPack, b: ComboPack) => { const ra = rank(a), rb = rank(b); for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i]; return 0 }
  // Keep one entry per combo actually used, best first.
  const seen = new Set<string>()
  const candidates = [...tried.values()].sort(cmp).filter(x => { const k = JSON.stringify(x.combo); return seen.has(k) ? false : (seen.add(k), true) })
  return { best: candidates[0], candidates }
}
