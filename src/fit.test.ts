import { describe, expect, it } from 'vitest'
import { parseLots } from './engine'
import { boxesFor, DECKS, estimateBox, pack, packOnDeck, smallestVehicleThatFits, VEHICLES, type Placement, type Vehicle } from './fit'

const boxes = (s: string) => parseLots(s).map(estimateBox)
const vehicle = (id: string) => VEHICLES.find(v => v.id === id)!

const TREE_ORDER = `22r Chrome 3-Tier Steel Garage Wire Shelving Unit
225r BROKEN TANK Cuisinart Coffee Center Barista 4-in-1
1076 GE 1.1 Cu. Ft. Countertop Microwave Oven
1338 9 ft Pre-Lit LED Noble Fir Christmas Tree T23`

function assertValid(ps: Placement[], v: Vehicle) {
  for (const p of ps) {
    expect(p.x).toBeGreaterThanOrEqual(0); expect(p.y).toBeGreaterThanOrEqual(0); expect(p.z).toBeGreaterThanOrEqual(0)
    expect(p.x + p.l).toBeLessThanOrEqual(v.l); expect(p.y + p.w).toBeLessThanOrEqual(v.w); expect(p.z + p.h).toBeLessThanOrEqual(v.h)
  }
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], b = ps[j]
    const sep = a.x + a.l <= b.x || b.x + b.l <= a.x || a.y + a.w <= b.y || b.y + b.w <= a.y || a.z + a.h <= b.z || b.z + b.h <= a.z
    expect(sep, `${a.id} overlaps ${b.id}`).toBe(true)
  }
}

describe('estimateBox', () => {
  it('uses full dims from the listing', () => {
    expect(estimateBox(parseLots('1724 30x13x36 Wall Cabinet')[0])).toMatchObject({ l: 36, w: 30, h: 13, source: 'listing' })
  })
  it('falls back to the size class', () => {
    expect(estimateBox(parseLots('225r Cuisinart Coffee Center')[0])).toMatchObject({ l: 24, w: 18, h: 14, source: 'size-class' })
  })
  it('blinds are a long thin box as long as the listed width', () => {
    expect(estimateBox(parseLots('1607w White Cordless Faux Wood Blind 54.5W x 64L')[0])).toMatchObject({ l: 54.5, w: 6, h: 6 })
  })
  it('reads a weight', () => {
    expect(estimateBox(parseLots('900 Big Box Case Wt: 76.5 lbs')[0]).weightLb).toBe(76.5)
  })
})

describe('pack', () => {
  it('a single small item fits a sedan', () => {
    const r = pack(boxes('1t Rechargeable Clip Light'), vehicle('sedan'))
    expect(r.fits).toBe(true)
    expect(r.placements).toHaveLength(1)
  })

  it('the 9 ft tree order does not fit a sedan but fits an SUV', () => {
    const b = boxes(TREE_ORDER)
    const sedan = pack(b, vehicle('sedan'))
    expect(sedan.fits).toBe(false)
    expect(sedan.tooBig).toContain('1338')
    expect(sedan.reason).toContain('1338')
    const suv = pack(b, vehicle('suv'))
    expect(suv.fits).toBe(true)
    assertValid(suv.placements, vehicle('suv'))
    expect(smallestVehicleThatFits(b)?.id).toBe('suv')
  })

  it('an item too long for every vehicle is named', () => {
    const b = boxes('1t Clip Light\n500 10 ft Fiberglass Extension Ladder')
    for (const v of VEHICLES) {
      const r = pack(b, v)
      expect(r.fits).toBe(false)
      expect(r.tooBig).toEqual(['500'])
      expect(r.reason).toContain('500')
    }
    expect(smallestVehicleThatFits(b)).toBeNull()
  })

  it('placements never overlap and stay inside the cargo', () => {
    const b = boxes(Array.from({ length: 30 }, (_, i) => `${100 + i} ${['Drill', 'Microwave', 'Shelving', 'Clip Light'][i % 4]}`).join('\n'))
    for (const v of VEHICLES) assertValid(pack(b, v).placements, v)
  })
})

describe('equipment decks (load preview)', () => {
  it('boxesFor makes one box per unit of qty', () => {
    const { boxes, lot } = boxesFor(parseLots('170t DEWALT Circular Saw\n3\n22r Shelving'))
    expect(boxes.map(b => b.id)).toEqual(['170t', '170t#2', '170t#3', '22r'])
    expect(lot['170t#3']).toBe('170t')
  })

  it('caps the number of boxes', () => {
    expect(boxesFor(parseLots('170t Saw\n20\n171t Saw\n20\n172t Saw\n20\n173t Saw\n20'), 50).boxes).toHaveLength(50)
  })

  it('the 9 ft tree order fits a flat cart deck (with overhang), inside deck ± overhang', () => {
    const d = DECKS.flat
    const r = packOnDeck(boxesFor(parseLots(TREE_ORDER)).boxes, d)
    expect(r.fits).toBe(true)
    for (const p of r.placements) {
      expect(p.x).toBeGreaterThanOrEqual(-d.overhang); expect(p.y).toBeGreaterThanOrEqual(-d.overhang)
      expect(p.x + p.l).toBeLessThanOrEqual(d.l + d.overhang); expect(p.y + p.w).toBeLessThanOrEqual(d.w + d.overhang)
      expect(p.z + p.h).toBeLessThanOrEqual(d.h)
    }
  })

  it('pallet deck is 40x48', () => {
    expect([DECKS.pallet.l, DECKS.pallet.w].sort()).toEqual([40, 48])
  })
})
