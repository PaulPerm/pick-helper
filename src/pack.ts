// Layer-based packing onto a deck (U-boat cart or pallet). Pure: no DOM, no three.js.
//
// Boxes are sorted by footprint, then height (biggest at the bottom). Each layer is filled
// with rows (a simple shelf packer); when a layer is full the next one stacks on top of it.
// A box resting on boxes needs >= deck.support of its base supported. When the stack would pass
// maxStack, or the load would pass maxLoadLb, the rest goes onto the next unit. Long items
// (shovels, rakes, door frames, tread kits, or anything longer than the deck) lie lengthwise,
// centered, and may overhang more than the normal limit (flagged), on decks that allow it;
// a U-boat's handle end allows no overhang.
import { EQUIPMENT, type Equipment } from './equipment'
import type { Box } from './fit'

export type DeckSpec = Equipment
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
  maxLongOverhang: number    // largest overhang among long items
  note: string               // e.g. "long items overhang 9 in"
}

const LONG_WORDS = /shovel|rake|broom|door frame|tread|ladder|trim|molding|moulding|baseboard|pipe|lumber|curtain rod/i

// A layer is one pass of rows across the deck; each box in it settles onto what's below it.
interface Layer { boxes: PackedBox[]; rows: { y: number; depth: number; x: number }[] }
interface Unit { layers: Layer[] }

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))

export function isLong(b: Box, deck: DeckSpec = PALLET): boolean {
  if (!deck.allowLong) return false
  return LONG_WORDS.test(b.title) || b.l > deck.deck.l + deck.overhang.x0 + deck.overhang.x1
}

export function packLoad(boxes: Box[], deck: DeckSpec = PALLET): LoadPack {
  const o = deck.overhang, L = deck.deck.l, W = deck.deck.w
  const X0 = -o.x0, X1 = L + o.x1, Y0 = -o.y0, Y1 = W + o.y1
  const lb = (b: Box) => b.weightLb ?? 0
  const order = [...boxes].sort((a, b) => b.l * b.w - a.l * a.w || b.h - a.h)
  const units: Unit[] = []
  const placed: PackedBox[] = []
  const unplaced: string[] = []

  // Where a box at (x, y) settles: on the highest box under its footprint (or the deck).
  // Returns its z, or null if less than deck.support of its base would be supported there.
  const rest = (lower: PackedBox[], x: number, y: number, l: number, w: number): number | null => {
    let z = 0
    const under = lower.filter(p => overlap(x, x + l, p.x, p.x + p.l) > 0 && overlap(y, y + w, p.y, p.y + p.w) > 0)
    for (const p of under) z = Math.max(z, p.z + p.h)
    if (z === 0) return 0
    let area = 0
    for (const p of under) if (p.z + p.h >= z - 0.5) area += overlap(x, x + l, p.x, p.x + p.l) * overlap(y, y + w, p.y, p.y + p.w)
    return area >= deck.support * l * w ? z : null
  }

  // Try to put a box into a layer at its next free shelf slot. Returns the placement or null.
  const tryLayer = (unit: number, layer: Layer, lower: PackedBox[], b: Box, long: boolean): PackedBox | null => {
    const orients: [number, number][] = long ? [[b.l, b.w]] : [[b.l, b.w], [b.w, b.l]]
    const at = (x: number, y: number, l: number, w: number) => {
      const z = rest(lower, x, y, l, w)
      return z !== null && z + b.h <= deck.maxStack ? z : null
    }
    for (const [l, w] of orients) {
      const longX = long && l > X1 - X0 ? (L - l) / 2 : null // centered, overhangs both ends
      // existing rows
      for (const row of layer.rows) {
        const x = longX ?? row.x
        if (w > row.depth || row.y + w > Y1) continue
        if (longX === null && x + l > X1) continue
        if (longX !== null && row.x > X0) continue // a long item needs the whole row
        const z = at(x, row.y, l, w)
        if (z === null) continue
        row.x = longX !== null ? X1 : x + l
        return { id: b.id, unit, x, y: row.y, z, l, w, h: b.h, overhang: 0, long }
      }
      // new row
      const y = layer.rows.length ? Math.max(...layer.rows.map(r => r.y + r.depth)) : Y0
      const x = longX ?? X0
      const z = y + w <= Y1 && (longX !== null || x + l <= X1) ? at(x, y, l, w) : null
      if (z !== null) {
        layer.rows.push({ y, depth: w, x: longX !== null ? X1 : x + l })
        return { id: b.id, unit, x, y, z, l, w, h: b.h, overhang: 0, long }
      }
    }
    return null
  }

  // Boxes too big for even an empty deck can't be loaded at all.
  let remaining = order.filter(b => {
    const long = isLong(b, deck)
    const ok = (long ? b.w <= Y1 - Y0 : Math.min(b.l, b.w) <= Y1 - Y0 && Math.max(b.l, b.w) <= X1 - X0) && b.h <= deck.maxStack
      && lb(b) <= deck.maxLoadLb
    if (!ok) unplaced.push(b.id)
    return ok
  })

  // Fill a layer with every remaining box that fits (biggest first), then stack the next
  // layer on top; when nothing more fits on this pallet, start the next one.
  while (remaining.length) {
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
    boxes: placed,
    unplaced,
    unitWeights,
    maxLongOverhang,
    note: maxLongOverhang ? `long items overhang ${Math.round(maxLongOverhang)} in` : '',
  }
}
