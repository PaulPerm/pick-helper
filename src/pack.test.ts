import { describe, expect, it } from 'vitest'
import { parseLots, plan } from './engine'
import { EQUIPMENT } from './equipment'
import { boxesFor, type Box } from './fit'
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
      expect(support(b, r.boxes), `${b.id} floats`).toBeGreaterThanOrEqual(PALLET.support * b.l * b.w - 0.01)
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
    for (const b of r.boxes) if (!b.long) expect(b.overhang).toBeLessThanOrEqual(PALLET.overhang.x0)
    const frame = r.boxes.find(b => b.id === '1242')!
    expect(frame.long).toBe(true)
    expect(frame.l).toBeGreaterThan(PALLET.deck.l) // lies lengthwise along the 48 in side
    expect(r.maxLongOverhang).toBeGreaterThan(PALLET.longFlag)
    expect(r.note).toMatch(/^long items overhang \d+ in$/)
  })

  it('stays under the max stack height and puts the biggest boxes at the bottom', () => {
    for (const b of r.boxes) expect(b.z + b.h).toBeLessThanOrEqual(PALLET.maxStack)
    const bottom = r.boxes.filter(b => b.z === 0).map(b => b.l * b.w)
    const upper = r.boxes.filter(b => b.z > 0).map(b => b.l * b.w)
    if (upper.length) expect(Math.max(...bottom)).toBeGreaterThanOrEqual(Math.max(...upper))
  })

  it('a small order fits on one pallet', () => {
    expect(packLoad(boxesFor(parseLots('1t Clip Light\n170t Circular Saw')).boxes).units).toBe(1)
  })
})

// Three small items (3 points, so not "by hand").
const SMALL3 = '1t Clip Light\n170t DEWALT Circular Saw\n64pp Eclipse Blackout Eyeshade'

describe('equipment tiers', () => {
  it('the big test order goes on 2 pallets + a U-boat (was 3 pallets before mixed equipment)', () => {
    const p = plan(parseLots(BIG_ORDER))
    expect(p.tier).toBe('pallet')
    expect(p.combo).toEqual({ hand: false, pallet: 2, ucart: 1, heavy: 0 })
    expect(p.pallets).toBe(2)
    expect(p.load?.units).toBe(3)
    expect(p.load?.unplaced).toEqual([])
  })

  it('a skid of tile needs the electric jack', () => {
    expect(plan(parseLots('1782s Skid Lot of Porcelain Floor Tile')).tier).toBe('heavy')
    expect(plan(parseLots('1790os Skid of Vinyl Plank Flooring')).tier).toBe('heavy')
  })

  it('a heavy skid by weight, or a heavy order overall, needs the electric jack', () => {
    const lots = parseLots('1782s Skid Lot of Assorted Hardware')
    expect(plan(lots).tier).toBe('pallet')
    expect(plan(lots, {}, { [lots[0].id]: { size: 'XL', confidence: 0.9, source: 'package', weightLb: 1600 } }).tier).toBe('heavy')
    const many = parseLots(Array.from({ length: 9 }, (_, i) => `${1700 + i}s Skid Lot of Blinds`).join('\n'))
    expect(plan(many).weightLb).toBeGreaterThanOrEqual(2000)
    expect(plan(many).tier).toBe('heavy')
  })

  it('a skid of blinds is a pallet, not the electric jack', () => {
    expect(plan(parseLots('1782s Skid Lot of Faux Wood Blinds')).tier).toBe('pallet')
  })

  it('3 small boxes go on a U-boat; 2 small items go by hand', () => {
    expect(plan(parseLots(SMALL3)).tier).toBe('ucart')
    expect(plan(parseLots('1t Clip Light\n64pp Eclipse Blackout Eyeshade')).tier).toBe('hand')
  })

  it('U-boat packing: nothing overhangs the handle end, sides overhang at most 4 in, weight limit splits the load', () => {
    const u = EQUIPMENT.ucart
    const r = packLoad(boxesFor(parseLots(SMALL3)).boxes, u)
    expect(r.units).toBe(1)
    for (const b of r.boxes) {
      expect(b.x).toBeGreaterThanOrEqual(0)
      expect(b.x + b.l).toBeLessThanOrEqual(u.deck.l + u.overhang.x1)
      expect(b.y).toBeGreaterThanOrEqual(-u.overhang.y0)
      expect(b.y + b.w).toBeLessThanOrEqual(u.deck.w + u.overhang.y1)
      expect(b.z + b.h).toBeLessThanOrEqual(u.maxStack)
    }
    const heavy = [1, 2].map(i => ({ id: `w${i}`, title: 'Anvil', l: 12, w: 12, h: 12, weightLb: 700, source: 'listing' as const }))
    expect(packLoad(heavy, u).units).toBe(2) // 1400 lb > 1200
    expect(packLoad(heavy, EQUIPMENT.pallet).units).toBe(1)
  })

  it('a long door frame does not fit a U-boat (handle end), so the order goes on a pallet', () => {
    const p = plan(parseLots('1242 1500 Series Pocket Door Frame 24-36 x 80 in.'))
    expect(p.tier).toBe('pallet')
    expect(packLoad(p.boxes, EQUIPMENT.ucart).unplaced).toEqual([p.boxes[0].id])
  })

  it('confident catalog sizes: the packer decides, not points', () => {
    const lots = parseLots('1076 GE Microwave\n1077 GE Microwave\n1078 GE Microwave\n1079 GE Microwave\n1080 GE Microwave\n1081 GE Microwave')
    const cat = Object.fromEntries(lots.map(l => [l.id, { size: 'L' as const, confidence: 0.95, source: 'package', dims: { l: 22, w: 18, h: 14 }, weightLb: 30 }]))
    expect(plan(lots).tier).toBe('pallet')          // keyword guesses: 6 x M = 12 pts > 11
    expect(plan(lots, {}, cat).tier).toBe('ucart')  // real boxes: they pack on one U-boat
  })
})

describe('U-boat: tipping, overhang and better guesses', () => {
  const TRIO = '1724 30x13x36 Wall Cabinet\n1345 Dusk Cherry Stair Tread + Riser Kit (2-Pack)\n1592 Commercial Electric LED High Bay 18000 lm'
  const box = (id: string, l: number, w: number, h: number, title = 'Box'): Box => ({ id, title, l, w, h, source: 'listing' })

  it('wall cabinet + stair tread kit + high bay fit on one U-boat', () => {
    const p = plan(parseLots(TRIO))
    expect(p.load?.unplaced).toEqual([])
    expect(p.load?.units).toBe(1)
    expect(p.tier).toBe('ucart')
  })

  it('better guesses: tread kit 48 x 12 x 6 (long), high bay 24 x 16 x 8', () => {
    const { boxes } = boxesFor(parseLots(TRIO))
    const d = (id: string) => { const b = boxes.find(x => x.id === id)!; return [b.l, b.w, b.h] }
    expect(d('1345')).toEqual([48, 12, 6])
    expect(boxes.find(x => x.id === '1345')!.long).toBe(true)
    expect(d('1592')).toEqual([24, 16, 8])
  })

  it('a box may stand up: a 40 x 34 x 10 panel only fits the 30 in wide U-boat on its edge, against the handle', () => {
    const r = packLoad([box('p', 40, 34, 10)], EQUIPMENT.ucart)
    expect(r.unplaced).toEqual([])
    const b = r.boxes[0]
    expect(b.h).toBeGreaterThan(10)     // stood up
    expect(b.x).toBe(0)                 // leaning on the handle (34 high > 1.5 x 10)
    expect(packLoad([box('p', 40, 34, 10)], EQUIPMENT.pallet).boxes[0].h).toBe(10) // flat when it fits flat
  })

  it('a 30 x 30 x 30 box still does not fit a U-boat', () => {
    expect(packLoad([box('cube', 30, 30, 30)], EQUIPMENT.ucart).unplaced).toEqual(['cube'])
  })

  it('a fridge is never tipped', () => {
    const fridge = { ...box('f', 70, 33, 30, 'GE 21 cu ft Top Freezer Refrigerator'), upright: true }
    const r = packLoad([fridge], EQUIPMENT.pallet)
    expect(r.unplaced).toEqual([])
    expect(r.boxes[0].h).toBe(70) // standing, even past the 60 in stack limit (nothing goes on top)
    expect(packLoad([fridge], EQUIPMENT.ucart).unplaced).toEqual(['f']) // 33 x 30 footprint > 30 in wide
    expect(boxesFor(parseLots('1500 GE Top Freezer Refrigerator')).boxes[0].upright).toBe(true)
    expect(boxesFor(parseLots('1500 Zinc Flat Washers 100-Pack')).boxes[0].upright).toBeUndefined()
  })

  it('U-boat overhang: 6 in each side, 12 in past the open end, none at the handle; long items up to 24 in', () => {
    const u = EQUIPMENT.ucart
    expect(u.overhang).toEqual({ x0: 0, x1: 12, y0: 6, y1: 6 })
    const ok = packLoad([{ ...box('pole', 72, 4, 4, 'Extension Pole'), long: true }], u)
    expect(ok.boxes[0]).toMatchObject({ x: 0, overhang: 24 })
    expect(ok.note).toMatch(/overhang 24 in/)
    expect(packLoad([{ ...box('pole', 80, 4, 4, 'Extension Pole'), long: true }], u).unplaced).toEqual(['pole'])
  })
})
