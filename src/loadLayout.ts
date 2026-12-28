// Shared layout for the load views (Load3D = three.js, LoadIso = 2D SVG fallback), so both draw
// the same scene. Inches; x along the deck's length (x = 0 is the handle / jack end), y across
// it, z up from the floor.
import type { Equipment } from './equipment'
import type { Box } from './fit'
import type { PackedBox } from './pack'

export const UNIT_GAP = 24   // inches between units (carts / pallets) shown side by side
export const PERSON_IN = 69  // 5'9"
export const PERSON_R = 7
export const PERSON_GAP = 14 // between the person and the first unit

export interface Placed { id: string; x: number; y: number; z: number; l: number; w: number; h: number; unit: number }

export interface Scene {
  pitch: number                // y offset from one unit to the next
  base: number                 // deck top above the floor
  boxes: Placed[]              // packed boxes in scene coordinates (z from the floor)
  outside: Placed[]            // boxes that can't be loaded: a row past the last unit
  covered: Set<string>         // boxes with something on top (no label)
  person: { x: number; y: number }
  bounds: { minX: number; maxX: number; minY: number; maxY: number; maxZ: number }
}

// Extra drawing room around the deck for the handle / jack head and its handle.
export const EQUIP_EXTENT = { ucart: { back: 2, up: 58 }, pallet: { back: 30, up: 48 }, heavy: { back: 36, up: 50 } }

export function layoutScene(equip: Equipment, units: number, packed: PackedBox[], unplaced: Box[], person: boolean): Scene {
  const { l: L, w: W, h: base } = equip.deck
  const pitch = W + equip.overhang.y0 + equip.overhang.y1 + UNIT_GAP
  const n = Math.max(1, units)
  const boxes = packed.map(b => ({ id: b.id, unit: b.unit, x: b.x, y: b.unit * pitch + b.y, z: base + b.z, l: b.l, w: b.w, h: b.h }))

  let x = 0
  const outside = unplaced.map(b => { const p = { id: b.id, unit: -1, x, y: n * pitch, z: 0, l: b.l, w: b.w, h: b.h }; x += b.l + 4; return p })

  const ov = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 0.5
  const covered = new Set(boxes.filter(b => boxes.some(o => o !== b && o.unit === b.unit && Math.abs(o.z - (b.z + b.h)) < 0.6
    && ov(b.x, b.x + b.l, o.x, o.x + o.l) && ov(b.y, b.y + b.w, o.y, o.y + o.w))).map(b => b.id))

  // The person stands beside the first unit, off its near long side.
  const personAt = { x: L / 2, y: -equip.overhang.y0 - PERSON_GAP - PERSON_R }
  const ext = EQUIP_EXTENT[equip.id]
  const all = [...boxes, ...outside]
  const bounds = {
    minX: Math.min(-ext.back, ...all.map(b => b.x)),
    maxX: Math.max(L, ...all.map(b => b.x + b.l)),
    minY: Math.min(person ? personAt.y - PERSON_R : -equip.overhang.y0, ...all.map(b => b.y)),
    maxY: Math.max((n - 1) * pitch + W, ...all.map(b => b.y + b.w)),
    maxZ: Math.max(person ? PERSON_IN : 0, base + ext.up, ...all.map(b => b.z + b.h)),
  }
  return { pitch, base, boxes, outside, covered, person: personAt, bounds }
}
