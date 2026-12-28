import { describe, expect, it } from 'vitest'
import { parseLots, plan } from './engine'
import { boxesFor, estimateBox, pack, smallestVehicleThatFits, VEHICLES, type Placement, type Vehicle } from './fit'
import { EQUIPMENT } from './equipment'
import { packLoad } from './pack'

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

  it('the 9 ft tree order packs on one pallet', () => {
    const r = packLoad(boxesFor(parseLots(TREE_ORDER)).boxes, EQUIPMENT.pallet)
    expect(r.unplaced).toEqual([])
    expect(r.units).toBe(1)
  })
})

describe('long-handled tools', () => {
  const box = (title: string) => estimateBox(parseLots(`1500 ${title}`)[0])
  const dims = (b: { l: number; w: number; h: number }) => [b.l, b.w, b.h]

  it('a 47 in shovel is 47 x 9 x 4, long and stackable', () => {
    const b = box('Husky 47 in. Wood-Handle Digging Shovel')
    expect(dims(b)).toEqual([47, 9, 4])
    expect(b).toMatchObject({ long: true, stackable: true })
  })

  it('a 53 in leaf rake with a 22 in head is 53 x 22 x 3', () => {
    expect(dims(box('53 in. Fiberglass Handle 22 in. Steel Leaf Rake'))).toEqual([53, 22, 3])
  })

  it('a tool with no size listed is 54 in long', () => {
    expect(dims(box('Wood Handle Push Broom'))).toEqual([54, 9, 3])
  })

  it('does not catch words that only contain a tool name', () => {
    for (const t of ['Shoe Rack Organizer', 'Brake Pad Set', 'Polestar Lamp']) expect(box(t).long).toBeUndefined()
  })

  it('sizes as small, 1 point each', () => {
    const p = plan(parseLots('1500 Husky 47 in. Wood-Handle Digging Shovel\n1501 53 in. Fiberglass Handle 22 in. Steel Leaf Rake'))
    expect(p.items.map(i => [i.size, i.points, i.long])).toEqual([['S', 1, true], ['S', 1, true]])
  })

  it('5 identical shovels from consecutive pp lots pack as one 47 x 9 x 20 bundle', () => {
    const lots = parseLots([60, 62, 64, 66, 68].map(n => `${n}pp Husky 47 in. Wood-Handle Digging Shovel`).join('\n'))
    const { boxes } = boxesFor(lots)
    expect(boxes).toHaveLength(1)
    expect(dims(boxes[0])).toEqual([47, 9, 20])
    expect(boxes[0].bundle).toEqual({ count: 5, lots: ['60pp', '62pp', '64pp', '66pp', '68pp'], name: 'Husky shovel' })
  })

  it('does not bundle different tools, or tools outside pre-pick', () => {
    expect(boxesFor(parseLots('60pp Husky 47 in. Wood-Handle Digging Shovel\n62pp 53 in. Fiberglass Handle 22 in. Steel Leaf Rake')).boxes).toHaveLength(2)
    expect(boxesFor(parseLots('600 Husky 47 in. Wood-Handle Digging Shovel\n601 Husky 47 in. Wood-Handle Digging Shovel')).boxes).toHaveLength(2)
  })

  it('a U-boat carries several long tools, overhanging the open end only', () => {
    const p = plan(parseLots('1500 53 in. Fiberglass Handle 22 in. Steel Leaf Rake\n1501 Husky 60 in. Fiberglass Handle Digging Shovel\n1502 Clip Light'))
    expect(p.tier).toBe('ucart')
    for (const b of p.load!.boxes) expect(b.x).toBeGreaterThanOrEqual(0) // never past the handle end
    expect(Math.max(...p.load!.boxes.map(b => b.x + b.l))).toBeGreaterThan(EQUIPMENT.ucart.deck.l)
  })
})

describe('long tools on a U-boat', () => {
  it('a bundle of 5 shovels, a leaf rake and a drill fit one U-boat', () => {
    const lots = parseLots([60, 62, 64, 66, 68].map(n => `${n}pp Husky 47 in. Wood-Handle Digging Shovel`).join('\n')
      + '\n1501 53 in. Fiberglass Handle 22 in. Steel Leaf Rake\n77r Cordless Hammer Drill')
    const p = plan(lots)
    expect(p.load?.units).toBe(1)
    expect(p.tier).toBe('ucart')
  })
})
