// The picker's equipment at the warehouse. Pure constants, no imports, so the engine, the packer
// and the 3D view can all use them. Inches and pounds.
//
// TODO MEASURE: every number here is a placeholder until the real equipment is measured.

export type EquipId = 'ucart' | 'pallet' | 'heavy'

// How far a load may stick out past each deck edge. x runs along the deck's length (x0 = the
// handle / jack end), y across its width.
export interface Sides { x0: number; x1: number; y0: number; y1: number }

export interface Equipment {
  id: EquipId
  deck: { l: number; w: number; h: number } // h = deck top above the floor
  overhang: Sides
  maxStack: number   // load height above the deck
  maxLoadLb: number
  support: number    // a box on boxes needs this share of its base supported
  longFlag: number   // long items (shovels, door frames) may overhang more; flag past this
  longMax: number    // ... but never more than this
  allowLong: boolean // can long items overhang the ends? (not past a handle)
  pallet: boolean    // the deck is a wooden pallet on a jack
}

// A box may stand on its side or end if its height is at most this times its smallest footprint
// side (else it would tip over), or if it leans against a U-boat's handle. TODO MEASURE
export const TIP_RATIO = 1.5

const PALLET_DECK = { l: 48, w: 40, h: 5.5 } // standard GMA pallet. TODO MEASURE

export const EQUIPMENT: Record<EquipId, Equipment> = {
  // Grey U-boat cart: diamond-plate deck, one tall handle at one end. TODO MEASURE
  ucart: {
    id: 'ucart',
    deck: { l: 48, w: 18, h: 8 },
    overhang: { x0: 0, x1: 12, y0: 6, y1: 6 }, // none at the handle end, 12 in past the open end, 6 in each side
    maxStack: 48,
    maxLoadLb: 1200,
    support: 0.7,
    longFlag: 12,
    longMax: 24,
    allowLong: true, // shovels, rakes... lie lengthwise and overhang the open end (never the handle end)
    pallet: false,
  },
  // Wooden pallet on a manual pallet jack. TODO MEASURE
  pallet: {
    id: 'pallet',
    deck: PALLET_DECK,
    overhang: { x0: 3, x1: 3, y0: 3, y1: 3 },
    maxStack: 60,
    maxLoadLb: 2500,
    support: 0.7,
    longFlag: 6,
    longMax: Infinity,
    allowLong: true,
    pallet: true,
  },
  // Same pallet on the electric jack (heavy skids; the forklift loads it). TODO MEASURE
  heavy: {
    id: 'heavy',
    deck: PALLET_DECK,
    overhang: { x0: 3, x1: 3, y0: 3, y1: 3 },
    maxStack: 60,
    maxLoadLb: 4500,
    support: 0.7,
    longFlag: 6,
    longMax: Infinity,
    allowLong: true,
    pallet: true,
  },
}

// Drawing-only sizes for the 3D / 2D views. TODO MEASURE
export const UCART_PARTS = { handleH: 48, wheelD: 8, casterD: 4, deckT: 1.5 }
export const JACK_PARTS = { forkL: 48, forkW: 27, forkBladeW: 7, forkT: 2 }
