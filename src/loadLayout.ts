// Shared layout for the load views (Load3D = three.js, LoadIso = 2D SVG fallback), so both draw
// the same scene: each unit (U-boat, pallet, electric jack) side by side on its own equipment.
// Inches; x along a deck's length (x = 0 is the handle / jack end), y across, z up from the floor.
import type { EquipId } from './equipment'
import type { Box } from './fit'
import type { DeckSpec, PackedBox } from './pack'

// A vehicle's cargo space (customer "Will it fit?"), drawn as a cutaway instead of equipment.
// w is the full width; the deck may be narrower (pickup: between the wheel wells).
export interface CargoView { l: number; w: number; h: number; openTop: boolean; wells?: number }
export type ViewEquip = DeckSpec & { cargo?: CargoView }

export const UNIT_GAP = 24   // inches between units shown side by side
export const PERSON_IN = 69  // 5'9"
export const PERSON_R = 7
export const PERSON_GAP = 14 // between the person and the first unit

export interface ViewUnit { equip: ViewEquip; boxes: PackedBox[] } // box coords relative to this unit's deck
export interface Placed { id: string; x: number; y: number; z: number; l: number; w: number; h: number; unit: number }
export interface SceneUnit { equip: ViewEquip; y: number; base: number } // y = where its deck's y = 0 sits

export interface Scene {
  units: SceneUnit[]
  boxes: Placed[]              // packed boxes in scene coordinates (z from the floor)
  packed: Map<string, PackedBox>
  outside: Placed[]            // boxes that can't be loaded: a row past the last unit
  covered: Set<string>         // boxes with something on top (no label)
  person: { x: number; y: number }
  bounds: { minX: number; maxX: number; minY: number; maxY: number; maxZ: number }
}

// Extra drawing room around a deck for the handle / jack head and its handle.
export const EQUIP_EXTENT: Record<EquipId, { back: number; up: number }> = { ucart: { back: 2, up: 58 }, pallet: { back: 30, up: 48 }, heavy: { back: 36, up: 50 } }
export const extentOf = (e: ViewEquip) => (e.cargo ? { back: 1, up: e.cargo.h } : EQUIP_EXTENT[e.id as EquipId] ?? { back: 0, up: 0 })

export function layoutScene(units: ViewUnit[], unplaced: Box[], person: boolean): Scene {
  const placedUnits: SceneUnit[] = []
  let y = 0
  for (const u of units) {
    y += u.equip.overhang.y0
    placedUnits.push({ equip: u.equip, y, base: u.equip.deck.h })
    y += u.equip.deck.w + u.equip.overhang.y1 + UNIT_GAP
  }
  const end = units.length ? y - UNIT_GAP : 0
  const boxes: Placed[] = units.flatMap((u, i) => u.boxes.map(b => ({
    id: b.id, unit: i, x: b.x, y: placedUnits[i].y + b.y, z: placedUnits[i].base + b.z, l: b.l, w: b.w, h: b.h,
  })))
  const packed = new Map(units.flatMap(u => u.boxes.map(b => [b.id, b] as const)))

  let x = 0
  const outside = unplaced.map(b => { const p = { id: b.id, unit: -1, x, y: end + UNIT_GAP, z: 0, l: b.l, w: b.w, h: b.h }; x += b.l + 4; return p })

  const ov = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 0.5
  const covered = new Set(boxes.filter(b => boxes.some(o => o !== b && o.unit === b.unit && Math.abs(o.z - (b.z + b.h)) < 0.6
    && ov(b.x, b.x + b.l, o.x, o.x + o.l) && ov(b.y, b.y + b.w, o.y, o.y + o.w))).map(b => b.id))

  // The person stands beside the first unit, off its near long side.
  const first = units[0]?.equip
  const personAt = { x: (first?.deck.l ?? 48) / 2, y: -(first?.overhang.y0 ?? 0) - PERSON_GAP - PERSON_R }
  const all = [...boxes, ...outside]
  const bounds = {
    minX: Math.min(0, ...units.map(u => -extentOf(u.equip).back), ...all.map(b => b.x)),
    maxX: Math.max(48, ...units.map(u => u.equip.deck.l), ...all.map(b => b.x + b.l)),
    minY: Math.min(person ? personAt.y - PERSON_R : 0, ...units.map((u, i) => placedUnits[i].y - u.equip.overhang.y0), ...all.map(b => b.y)),
    maxY: Math.max(end, ...all.map(b => b.y + b.w)),
    maxZ: Math.max(person ? PERSON_IN : 0, ...placedUnits.map(u => u.base + extentOf(u.equip).up), ...all.map(b => b.z + b.h)),
  }
  return { units: placedUnits, boxes, packed, outside, covered, person: personAt, bounds }
}
