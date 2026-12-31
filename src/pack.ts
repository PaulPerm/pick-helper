// Layer-based packing onto a deck (U-boat cart or pallet). Pure: no DOM, no three.js.
//
// Boxes are sorted by footprint, then height (biggest at the bottom). Each layer is filled
// with rows (a simple shelf packer); when a layer is full the next one stacks on top of it.
// A box resting on boxes needs >= deck.support of its base supported. When the stack would pass
// maxStack, or the load would pass maxLoadLb, the rest goes onto the next unit. Long items
// (shovels, rakes, door frames, tread kits, or anything longer than the deck) lie lengthwise,
// and may overhang more than the normal limit (flagged), on decks that allow it: centered on a
// pallet; on a U-boat pushed against the handle (no overhang there) and out over the open end.
import { EQUIPMENT, TIP_RATIO, type Equipment } from './equipment.js'
import type { Box } from './fit.js'

// What the packer packs onto: the picker's equipment, or a vehicle's cargo floor (src/vehicles.ts).
export interface DeckSpec extends Omit<Equipment, 'id'> {
  id: string
  longOk?: (b: Box) => boolean // which items may overhang as "long" (vehicles: thin ones only)
  ceiling?: boolean            // a roof: upright items may not pass maxStack either
}
export const PALLET: DeckSpec = EQUIPMENT.pallet

export interface PackedBox {
  id: string
  unit: number        // which pallet (0-based)
  x: number; y: number; z: number // corner, relative to that pallet's deck corner; z = 0 is the deck top
  l: number; w: number; h: number // x, y, z extents
  overhang: number    // furthest it sticks out past the deck edge
  long: boolean       // a long item allowed to overhang more than the normal limit
}

export interface LoadPack {
  units: number              // pallets (or carts) used
  boxes: PackedBox[]
  unplaced: string[]         // too big (or too heavy) for even an empty deck
  unitWeights: number[]      // load per unit, lb (boxes without a weight count as 0)
  overflow: string[]         // boxes left over because maxUnits units were full
  maxLongOverhang: number    // largest overhang among long items
  note: string               // e.g. "long items overhang 9 in"
}

type Orient = [number, number, number]

const LONG_WORDS = /shovel|rake|broom|door frame|tread|ladder|trim|molding|moulding|baseboard|pipe|lumber|curtain rod/i

// A layer is one pass of rows across the deck; each box in it settles onto what's below it.
interface Layer { boxes: PackedBox[]; rows: { y: number; depth: number; x: number }[] }
interface Unit { layers: Layer[] }

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))

export function isLong(b: Box, deck: DeckSpec = PALLET): boolean {
  if (!deck.allowLong || b.upright || (deck.longOk && !deck.longOk(b))) return false
  return !!b.long || LONG_WORDS.test(b.title) || b.l > deck.deck.l + deck.overhang.x0 + deck.overhang.x1
}

// Packs twice, biggest footprint first and long items first (long items need whole rows, which
// matters on a narrow U-boat), and keeps the result with fewer units, then fewer left over.
// maxUnits caps how many carts/pallets may be used; boxes that don't fit go to `overflow`.
export function packLoad(boxes: Box[], deck: DeckSpec = PALLET, maxUnits = Infinity): LoadPack {
  const a = packOrdered(boxes, deck, false, maxUnits)
  if (!boxes.some(b => isLong(b, deck))) return a
  const b = packOrdered(boxes, deck, true, maxUnits)
  const score = (r: LoadPack) => (r.unplaced.length + r.overflow.length) * 1000 + r.units
  return score(b) < score(a) ? b : a
}

function packOrdered(boxes: Box[], deck: DeckSpec, longFirst: boolean, maxUnits: number): LoadPack {
  const o = deck.overhang, L = deck.deck.l, W = deck.deck.w
  const X0 = 0 - o.x0, X1 = L + o.x1, Y0 = 0 - o.y0, Y1 = W + o.y1 // 0 - x: never -0
  const lb = (b: Box) => b.weightLb ?? 0
  const handle = o.x0 === 0 // a handle at the x = 0 end: nothing overhangs it
  // Biggest footprint first, then tallest (optionally long items before everything else).
  const longRank = (b: Box) => (longFirst && isLong(b, deck) ? 1 : 0)
  const order = [...boxes].sort((a, b) => longRank(b) - longRank(a) || b.l * b.w - a.l * a.w || b.h - a.h)
  const units: Unit[] = []
  const placed: PackedBox[] = []
  const unplaced: string[] = []

  // Where a box at (x, y) settles: on the highest box under its footprint (or the deck).
  // Returns its z, or null if less than deck.support of its base would be supported there.
  // On the deck itself the same share of the base must be on the deck (long items excepted:
  // they are allowed to overhang).
  const rest = (lower: PackedBox[], x: number, y: number, l: number, w: number, long = false): number | null => {
    let z = 0
    const under = lower.filter(p => overlap(x, x + l, p.x, p.x + p.l) > 0 && overlap(y, y + w, p.y, p.y + p.w) > 0)
    for (const p of under) z = Math.max(z, p.z + p.h)
    if (under.some(p => noTop.has(p.id))) return null // nothing goes on a heavy skid
    if (z === 0) return long || overlap(x, x + l, 0, L) * overlap(y, y + w, 0, W) >= deck.support * l * w ? 0 : null
    let area = 0
    for (const p of under) if (p.z + p.h >= z - 0.5) area += overlap(x, x + l, p.x, p.x + p.l) * overlap(y, y + w, p.y, p.y + p.w)
    return area >= deck.support * l * w ? z : null
  }

  // Try to put a box into a layer at its next free shelf slot. Returns the placement or null.
  // Ways a box can sit (l along x, w along y, h up), flattest first. Long items lie lengthwise;
  // upright items (fridges, paint...) keep their tallest side up. A box standing on its side or
  // end must be stable (height <= TIP_RATIO x its smallest footprint side) unless it leans
  // against a handle.
  const orientations = (b: Box, long: boolean) => {
    const [a, m, c] = [b.l, b.w, b.h].sort((p, q) => q - p)
    const list: Orient[] = long ? [[a, m, c]]
      : b.upright ? [[m, c, a], [c, m, a]]
      : [[a, m, c], [m, a, c], [a, c, m], [c, a, m], [m, c, a], [c, m, a]]
    const seen = new Set<string>()
    return list
      .filter(o => { const k = o.join('x'); return seen.has(k) ? false : (seen.add(k), true) })
      .sort((p, q) => p[2] - q[2])
      .map(o => ({ o, needsHandle: !b.upright && o[2] > TIP_RATIO * Math.min(o[0], o[1]) + 1e-9 }))
      .filter(({ needsHandle }) => !needsHandle || handle)
  }
  const tallOk = (b: Box, z: number, h: number) => z + h <= deck.maxStack || (!!b.upright && z === 0 && !deck.ceiling)
  // How far a long item would overhang the ends, placed as it would be.
  const longOverhang = (l: number) => (handle ? l - L : (l - L) / 2)

  // Try to put a box into a layer at its next free shelf slot. Returns the placement or null.
  const tryLayer = (unit: number, layer: Layer, lower: PackedBox[], b: Box, long: boolean): PackedBox | null => {
    const at = (x: number, y: number, l: number, w: number, h: number) => {
      const z = rest(lower, x, y, l, w, long)
      return z !== null && tallOk(b, z, h) ? z : null
    }
    for (const { o: [l, w, h], needsHandle } of orientations(b, long)) {
      // Too long for the deck: centered (overhangs both ends), or against a handle end that
      // allows no overhang (overhangs the open end only).
      const longX = long && l > X1 - X0 ? (handle ? 0 : (L - l) / 2) : null
      const xOk = (x: number) => !needsHandle || x === X0 // standing up: only against the handle
      // existing rows
      for (const row of layer.rows) {
        const x = longX ?? row.x
        if (w > row.depth || row.y + w > Y1 || !xOk(x)) continue
        if (longX === null && x + l > X1) continue
        if (longX !== null && row.x > X0) continue // a long item needs the whole row
        const z = at(x, row.y, l, w, h)
        if (z === null) continue
        row.x = longX !== null ? X1 : x + l
        return { id: b.id, unit, x, y: row.y, z, l, w, h, overhang: 0, long }
      }
      // new row: right after the last row (or at the overhang edge), else at the deck edge, else
      // (first row) centered on the deck
      const next = layer.rows.length ? Math.max(...layer.rows.map(r => r.y + r.depth)) : Y0
      const ys = [...new Set([next, Math.max(next, 0), ...(layer.rows.length ? [] : [Math.max(Y0, (W - w) / 2)])])]
      const x = longX ?? X0
      for (const y of ys) {
        const z = y + w <= Y1 && (longX !== null || x + l <= X1) && xOk(x) ? at(x, y, l, w, h) : null
        if (z !== null) {
          layer.rows.push({ y, depth: w, x: longX !== null ? X1 : x + l })
          return { id: b.id, unit, x, y, z, l, w, h, overhang: 0, long }
        }
      }
    }
    return null
  }

  // Boxes too big (or too heavy) for even an empty deck, in every allowed way, can't be loaded.
  let remaining = order.filter(b => {
    const long = isLong(b, deck)
    const ok = lb(b) <= deck.maxLoadLb && orientations(b, long).some(({ o: [l, w, h] }) =>
      w <= Y1 - Y0 && tallOk(b, 0, h) && (long ? longOverhang(l) <= deck.longMax || l <= X1 - X0
        : l <= X1 - X0 && Math.min(l, L) * Math.min(w, W) >= deck.support * l * w))
    if (!ok) unplaced.push(b.id)
    return ok
  })

  // Fill a layer with every remaining box that fits (biggest first), then stack the next
  // layer on top; when nothing more fits on this pallet, start the next one.
  const noTop = new Set(boxes.filter(b => b.noTop).map(b => b.id))
  while (remaining.length && units.length < maxUnits) {
    const u = units.length
    units.push({ layers: [] })
    let weight = 0
    for (;;) {
      const lower = placed.filter(p => p.unit === u) // everything already on this pallet
      const layer: Layer = { boxes: [], rows: [] }
      for (const b of remaining) {
        if (weight + lb(b) > deck.maxLoadLb) continue
        const p = tryLayer(u, layer, lower, b, isLong(b, deck))
        if (p) { layer.boxes.push(p); placed.push(p); weight += lb(b) }
      }
      if (!layer.boxes.length) break
      const used = new Set(layer.boxes.map(p => p.id))
      remaining = remaining.filter(b => !used.has(b.id))
      units[u].layers.push(layer)
      if (!remaining.length) break
    }
    if (!units[u].layers.length) { // the next box can't go on an empty pallet either
      units.pop()
      unplaced.push(remaining[0].id)
      remaining = remaining.slice(1)
    }
  }
  for (const p of placed) p.overhang = Math.max(0, -p.x, p.x + p.l - L, -p.y, p.y + p.w - W)
  const byId = new Map(boxes.map(b => [b.id, b]))
  const unitWeights = units.map((_, u) => placed.filter(p => p.unit === u).reduce((a, p) => a + lb(byId.get(p.id)!), 0))

  const longOver = placed.filter(p => p.long && p.overhang > deck.longFlag)
  const maxLongOverhang = longOver.length ? Math.max(...longOver.map(p => p.overhang)) : 0
  return {
    units: units.length,
    overflow: remaining.map(b => b.id),
    boxes: placed,
    unplaced,
    unitWeights,
    maxLongOverhang,
    note: maxLongOverhang ? `long items overhang ${Math.round(maxLongOverhang)} in` : '',
  }
}
