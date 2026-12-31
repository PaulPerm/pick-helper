import { describe, expect, it } from 'vitest'
import { parseLots } from './engine'
import { estimateBox, type Box } from './fit'
import { customerBoxes, fitVehicle, SKID_NOTE, throughOpening, VEHICLES, willItFit, type VehicleId } from './vehicles'

const V = (id: VehicleId) => VEHICLES.find(v => v.id === id)!
const order = (s: string) => customerBoxes(parseLots(s)).boxes
const box = (id: string, l: number, w: number, h: number, extra: Partial<Box> = {}): Box => ({ id, title: id, l, w, h, source: 'listing', ...extra })
const verdicts = (boxes: Box[]) => Object.fromEntries(willItFit(boxes).fits.map(f => [f.vehicle.id, f.verdict]))
const fitsIn = (boxes: Box[]) => willItFit(boxes).fits.filter(f => f.verdict === 'fits').map(f => f.vehicle.id)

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
2
1093 Metalux 2-ft x 2-ft Switchable White LED Panel
1242 1500 Series Pocket Door Frame 24-36 x 80 in.
1338 9 ft Pre-Lit LED Noble Fir Christmas Tree
1345 Dusk Cherry Stair Tread + Riser Kit (2-Pack)
1592 Commercial Electric LED High Bay 18000 lm
1724 30x13x36 Wall Cabinet`

describe('vehicles (approx.)', () => {
  it('are listed smallest first, each with an opening rule', () => {
    expect(VEHICLES.map(v => v.id)).toEqual(['sedan', 'hatchback', 'suv', 'minivan', 'pickup55', 'pickup65', 'pickup8', 'trailer58', 'trailer612', 'boxtruck16'])
    expect(V('sedan').opening).toEqual({ w: 40, h: 20 })
    expect(V('pickup8').opening).toBeNull() // open top
  })

  it('a box must pass through the opening, not just fit inside', () => {
    const cube = box('cube', 30, 30, 30) // fits in the sedan trunk's 40 x 38 floor, not through 40 x 20
    expect(throughOpening(cube, V('sedan'))).toBe(false)
    expect(fitVehicle([cube], V('sedan')).problems[0].why).toMatch(/opening/)
  })
})

describe('Will it fit?', () => {
  it('2 small tools -> a sedan fits', () => {
    const b = order('170t DEWALT 20V Cordless Drill\n171t Milwaukee M18 Impact Driver')
    expect(b).toHaveLength(2)
    const r = willItFit(b)
    expect(r.fits[0]).toMatchObject({ verdict: 'fits', text: 'Fits (1 trip)' })
    expect(r.recommended?.vehicle.id).toBe('sedan')
  })

  it('70-in. TV stand (73 x 24 x 4) -> not a sedan; fits SUV, minivan and pickups', () => {
    const tv = [box('1255', 73, 24, 4, { title: '70-in. Black Marble TV Stand with LED Lights' })]
    const v = verdicts(tv)
    expect(v.sedan).toBe('wont')
    for (const id of ['suv', 'minivan', 'pickup55', 'pickup65', 'pickup8'] as const) expect(v[id], id).toBe('fits')
    expect(fitVehicle(tv, V('suv')).notes.join()).toMatch(/front passenger seat folded/)
    expect(willItFit(tv).recommended?.vehicle.id).toBe('suv')
  })

  it('8x7 garage door -> only an 8 ft pickup bed, a trailer (or the box truck)', () => {
    const b = order('1300 Clopay 8x7 Garage Door')
    expect(b[0]).toMatchObject({ l: 96, w: 21, h: 8 })
    expect(fitsIn(b)).toEqual(['pickup8', 'trailer58', 'trailer612', 'boxtruck16'])
    expect(willItFit(b).recommended?.vehicle.id).toBe('pickup8')
  })

  it('tile skid -> truck / trailer / pickup only, flagged "forklift loads it"', () => {
    const b = order('1530os Skid of Valeria White 16x32 Marble-Look Porcelain Tile')
    expect(b[0]).toMatchObject({ l: 48, w: 40, h: 40, skid: true })
    const r = willItFit(b)
    for (const f of r.fits) {
      if (f.vehicle.skids) { expect(f.verdict, f.vehicle.id).toBe('fits'); expect(f.notes).toContain(SKID_NOTE) }
      else { expect(f.verdict, f.vehicle.id).toBe('wont'); expect(f.problems[0].why).toBe(SKID_NOTE) }
    }
    expect(r.recommended?.vehicle.id).toBe('pickup55')
  })

  it('upright items never tip: a fridge too tall to stand says so', () => {
    const fridge = order('1400 Frigidaire 18 cu. ft. Top Freezer Refrigerator 66 in. x 30 in. x 29 in.')
    expect(fridge[0].upright).toBe(true)
    const minivan = fitVehicle(fridge, V('minivan'))
    expect(minivan.verdict).toBe('wont')
    expect(minivan.problems[0].why).toMatch(/upright/)
    expect(fitVehicle(fridge, V('pickup8')).verdict).toBe('fits') // open top, strapped standing
  })

  it('the big 24-item test order -> a box truck, or several trailer trips', () => {
    const b = order(BIG_ORDER)
    expect(b).toHaveLength(24)
    const r = willItFit(b)
    const rec = r.recommended!
    expect(rec.vehicle.id === 'boxtruck16' || (rec.vehicle.id.startsWith('trailer') && rec.trips > 1)).toBe(true)
    const sedan = r.fits.find(f => f.vehicle.id === 'sedan')!
    expect(sedan.verdict).toBe('wont')
    expect(sedan.problems.length).toBeGreaterThan(0)
    const trailer = r.fits.find(f => f.vehicle.id === 'trailer58')!
    expect(trailer.trips).toBeGreaterThanOrEqual(1)
    console.log('big order:', r.fits.map(f => `${f.vehicle.short}: ${f.text}${f.problems.length ? ` (${f.problems.length} items)` : ''}`).join(' · '), '-> recommended', rec.vehicle.label, rec.trips)
  })

  it('packed boxes stay inside the cargo space (wide items may ride over pickup wheel wells)', () => {
    const r = willItFit(order(BIG_ORDER))
    for (const f of r.fits) {
      const v = f.vehicle, side = v.wells ? (v.w - v.wells) / 2 : 0
      for (const p of f.pack.boxes) {
        expect(p.y, v.id).toBeGreaterThanOrEqual(-side - 1e-6)
        expect(p.y + p.w, v.id).toBeLessThanOrEqual((v.wells ?? v.w) + side + 1e-6)
        expect(p.z + p.h, v.id).toBeLessThanOrEqual(v.loadH + 1e-6)
        expect(p.x, v.id).toBeGreaterThanOrEqual(0)
        expect(p.x + p.l, v.id).toBeLessThanOrEqual(v.l + v.longOver + 1e-6)
      }
    }
  })

  it('garage door estimate reads the width in feet', () => {
    expect(estimateBox(parseLots('1 Clopay 9 ft. x 7 ft. Garage Door')[0])).toMatchObject({ l: 108 })
  })
})
