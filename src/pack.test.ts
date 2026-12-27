import { describe, expect, it } from 'vitest'
import { parseLots, RULES } from './engine'
import { boxesFor } from './fit'
import { packLoad, PALLET, type PackedBox } from './pack'

// The 23-lot test order. pp/r titles are typical items; the rest are from ground_truth.csv.
const BIG_ORDER = `64pp Eclipse Blackout Eyeshade
66pp 18 Gal Haul-it-All Moving Tote Bag 2-Pack
68pp 10-Year Battery Smoke & CO Detector
70pp LED Light Bulb 4-Pack
72pp Smart Door Lock with Keypad
84pp Cabinet Pull 10-Pack
86pp Burner Tips Plumber Set
88pp Work Gloves Large
90pp Tape Measure 25 ft
85r Chrome 3-Tier Steel Garage Wire Shelving Unit
77r Cordless Hammer Drill
721o Delta Classic 500 White Shower Base 32x32
783o Assorted Blinds
918o Sterilite Stacking Drawer 16 Qt
896 AirGuard Premium Underlayment 300 sq ft 2 mm
976 Courtland Polar White Wall Microwave Shelf
1076 GE 1.1 Cu. Ft. Countertop Microwave Oven
1093 Metalux 2-ft x 2-ft Switchable White LED Panel
1242 1500 Series Pocket Door Frame 24-36 x 80 in.
1338 9 ft Pre-Lit LED Noble Fir Christmas Tree
1345 Dusk Cherry Stair Tread + Riser Kit (2-Pack)
1592 Commercial Electric LED High Bay 18000 lm
1724 30x13x36 Wall Cabinet`

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))
const support = (b: PackedBox, all: PackedBox[]) =>
  all.filter(o => o !== b && o.unit === b.unit && Math.abs(o.z + o.h - b.z) < 0.6)
    .reduce((a, o) => a + overlap(b.x, b.x + b.l, o.x, o.x + o.l) * overlap(b.y, b.y + b.w, o.y, o.y + o.w), 0)

describe('pallet packing', () => {
  const lots = parseLots(BIG_ORDER)
  const { boxes } = boxesFor(lots)
  const r = packLoad(boxes)

  it('packs the big order onto 2-3 pallets with nothing left over', () => {
    expect(lots).toHaveLength(23)
    expect(r.unplaced).toEqual([])
    expect(r.boxes).toHaveLength(boxes.length)
    expect(r.units).toBeGreaterThanOrEqual(2)
    expect(r.units).toBeLessThanOrEqual(3)
  })

  it('nothing floats: every box is on the deck or >= 70% supported', () => {
    for (const b of r.boxes) {
      if (b.z === 0) continue
      expect(support(b, r.boxes), `${b.id} floats`).toBeGreaterThanOrEqual(RULES.pallet.support * b.l * b.w - 0.01)
    }
  })

  it('no two boxes overlap', () => {
    for (let i = 0; i < r.boxes.length; i++) for (let j = i + 1; j < r.boxes.length; j++) {
      const a = r.boxes[i], b = r.boxes[j]
      if (a.unit !== b.unit) continue
      const vol = overlap(a.x, a.x + a.l, b.x, b.x + b.l) * overlap(a.y, a.y + a.w, b.y, b.y + b.w) * overlap(a.z, a.z + a.h, b.z, b.z + b.h)
      expect(vol, `${a.id} overlaps ${b.id}`).toBe(0)
    }
  })

  it('no box passes the overhang limit unless it is a long item, and long overhang is flagged', () => {
    for (const b of r.boxes) if (!b.long) expect(b.overhang).toBeLessThanOrEqual(PALLET.overhang)
    const frame = r.boxes.find(b => b.id === '1242')!
    expect(frame.long).toBe(true)
    expect(frame.l).toBeGreaterThan(PALLET.l) // lies lengthwise along the 48 in side
    expect(r.maxLongOverhang).toBeGreaterThan(RULES.pallet.longFlag)
    expect(r.note).toMatch(/^long items overhang \d+ in$/)
  })

  it('stays under the max stack height and puts the biggest boxes at the bottom', () => {
    for (const b of r.boxes) expect(b.z + b.h).toBeLessThanOrEqual(RULES.pallet.maxStack)
    const bottom = r.boxes.filter(b => b.z === 0).map(b => b.l * b.w)
    const upper = r.boxes.filter(b => b.z > 0).map(b => b.l * b.w)
    if (upper.length) expect(Math.max(...bottom)).toBeGreaterThanOrEqual(Math.max(...upper))
  })

  it('a small order fits on one pallet', () => {
    expect(packLoad(boxesFor(parseLots('1t Clip Light\n170t Circular Saw')).boxes).units).toBe(1)
  })
})
