import { describe, expect, it } from 'vitest'
import { parseLots, plan } from '../engine.js'
import { catalogFromCsv } from './csv.js'
import { extractText } from './text.js'
import { fuse, sizeClassOf } from './fuse.js'
import { indexCatalogs, snapToCatalog } from './snap.js'
import type { SourceEstimate } from './types.js'

// STAND-IN fixtures in the style of Home Depot listing text, for products in data/ground_truth.csv.
// TODO: replace with 10 real lot descriptions copied from Rockey's catalog (catalog text only).
const FIXTURES: { title: string; description: string; expect: Record<string, unknown> }[] = [
  {
    title: 'GE 1.1 Cu. Ft. Countertop Microwave Oven',
    description: 'Model # GCST11N1WSS. Product Weight (lb.) 28.6. Assembled Width (in.) 19.8 Assembled Depth (in.) 15.7 Assembled Height (in.) 11.6. Package Dimensions: 22.6 x 18.3 x 14.2 in',
    expect: { model: 'GCST11N1WSS', weightLb: 28.6, source: 'package', l: 22.6, confidence: 0.95 },
  },
  {
    title: 'Delta Classic 500 White Shower Base 32x32',
    description: 'Model B12135-3232-WH. Assembled Width (in.) 32 Assembled Depth (in.) 32 Assembled Height (in.) 5. Product Weight (lb.) 21',
    expect: { model: 'B12135-3232-WH', weightLb: 21, source: 'assembled', l: 35.2, confidence: 0.75 },
  },
  {
    title: '30x13x36 Wall Cabinet',
    description: 'Unfinished oak wall cabinet. Ships assembled.',
    expect: { source: 'title', l: 36, confidence: 0.6 },
  },
  {
    title: 'Courtland Polar White Wall Microwave Shelf',
    description: 'Model #: WMS301812-CSW. Pack Size (mm) 790 x 470 x 330. Weight/unit (kgs) 11.6',
    expect: { model: 'WMS301812-CSW', weightLb: 25.6, source: 'package', l: 31.1 },
  },
  {
    title: 'Chrome 3-Tier Steel Garage Wire Shelving Unit',
    description: 'Model E304567OH301LB. Assembled Width (in.) 36 Assembled Depth (in.) 14 Assembled Height (in.) 54. Product Weight (lb.) 19.5',
    expect: { source: 'assembled', confidence: 0.6, flat: true }, // shelving ships knocked down
  },
  {
    title: 'Dusk Cherry Stair Tread + Riser Kit (2-Pack)',
    description: 'Model 1004815592-TRRD. UPC 885978123456',
    expect: { packCount: 2, upc: '885978123456', source: undefined },
  },
  {
    title: 'Metalux 2-ft x 2-ft Switchable White LED Panel',
    description: 'Model 22CGTS-L3C3R. Shipping Dimensions (in) 26 x 26 x 4. Product Weight (lb.) 9.8',
    expect: { source: 'package', l: 26, h: 4, weightLb: 9.8 },
  },
  {
    title: 'RIDGID 6 gal. 150 PSI Pancake Compressor',
    description: 'Model # OF6000. Case Wt: 31.5 lbs',
    expect: { model: 'OF6000', weightLb: 31.5, source: undefined },
  },
  {
    title: 'Sterilite Stacking Drawer 16 Qt',
    description: 'Model 23018006. Package Size: 17.5"L x 13.75"W x 7.25"H',
    expect: { source: 'package', l: 17.5, w: 13.8 },
  },
  {
    title: '1500 Series Pocket Door Frame 24-36 x 80 in.',
    description: 'Model 153068PF. Fits 24 in. to 36 in. doors.',
    expect: { source: 'title', l: 80 },
  },
]

describe('text extraction', () => {
  for (const f of FIXTURES) {
    it(f.title, () => {
      const x = extractText(f.title, f.description)
      const e = f.expect
      if ('model' in e) expect(x.model).toBe(e.model)
      if ('upc' in e) expect(x.upc).toBe(e.upc)
      if ('packCount' in e) expect(x.packCount).toBe(e.packCount)
      if ('weightLb' in e) expect(x.weightLb).toBeCloseTo(e.weightLb as number, 1)
      expect(x.best?.source).toBe(e.source)
      if ('confidence' in e) expect(x.best?.confidence).toBe(e.confidence)
      if ('l' in e) expect(x.best!.dims!.l).toBeCloseTo(e.l as number, 1)
      if ('w' in e) expect(x.best!.dims!.w).toBeCloseTo(e.w as number, 1)
      if ('h' in e) expect(x.best!.dims!.h).toBeCloseTo(e.h as number, 1)
      if (e.flat) expect(x.best!.dims!.h).toBeLessThanOrEqual(10) // shelving ships flat
    })
  }
})

describe('fusion', () => {
  const kw = { dims: { l: 40, w: 24, h: 20 }, size: 'L' as const }
  const pkg: SourceEstimate = { kind: 'package', dims: { l: 22.6, w: 18.3, h: 14.2 }, weightLb: 28.6, confidence: 0.95 }

  it('agreeing sources raise confidence (capped at 0.98)', () => {
    const r = fuse('1076', [pkg, { kind: 'vision', dims: { l: 24, w: 18, h: 14 }, confidence: 0.7 }], kw)
    expect(r.confidence).toBe(0.98)
    expect(r.flags).toEqual([])
    expect(r.sources[0].kind).toBe('package')
    expect(r.sizeClass).toBe('M')
  })

  it('a conflicting source lowers confidence and flags it', () => {
    const r = fuse('1076', [pkg, { kind: 'vision', dims: { l: 48, w: 40, h: 40 }, confidence: 0.7 }], kw)
    expect(r.confidence).toBe(0.75)
    expect(r.flags).toContain('conflict')
  })

  it('flags impossible density and over-long items', () => {
    expect(fuse('x', [{ kind: 'package', dims: { l: 10, w: 10, h: 10 }, weightLb: 500, confidence: 0.95 }], kw).flags).toContain('density')
    expect(fuse('x', [{ kind: 'title', dims: { l: 144, w: 4, h: 4 }, confidence: 0.6 }], kw).flags).toContain('too-long')
  })

  it('falls back to the keyword size class at 0.3', () => {
    const r = fuse('x', [], kw)
    expect(r).toMatchObject({ confidence: 0.3, sizeClass: 'L' })
    expect(r.sources[0].kind).toBe('keyword')
  })

  it('derives size class from dims and weight', () => {
    expect(sizeClassOf({ l: 12, w: 10, h: 6 })).toBe('S')
    expect(sizeClassOf({ l: 30, w: 20, h: 10 }, 20)).toBe('M')
    expect(sizeClassOf({ l: 60, w: 20, h: 20 })).toBe('L')
    expect(sizeClassOf({ l: 48, w: 40, h: 40 })).toBe('XL')
    expect(sizeClassOf({ l: 20, w: 12, h: 10 }, 80)).toBe('L')
  })
})

describe('OCR snapping to the catalog', () => {
  const catalog = indexCatalogs([{
    auctionId: '1120',
    lots: [
      { lot: '85r', title: 'Chrome 3-Tier Steel Garage Wire Shelving Unit', description: '', imageUrls: [] },
      { lot: '721o', title: 'Delta Classic 500 White Shower Base 32x32', description: '', imageUrls: [] },
      { lot: '918o', title: 'Sterilite Stacking Drawer 16 Qt', description: '', imageUrls: [] },
      { lot: '1076', title: 'GE 1.1 Cu. Ft. Countertop Microwave Oven', description: '', imageUrls: [] },
    ],
  }])
  const scan = parseLots(['851 Chrome Wire Shelving', '7210 Delta White Shower Base', '9180 Sterilite Drawer', '1076 GE Microwave', '24', '18 in wide'].join('\n'))

  it('maps 851->85r, 7210->721o, 9180->918o and keeps exact 1076', () => {
    const r = snapToCatalog(scan, catalog)
    expect(r.kept.map(l => l.lot)).toEqual(['85r', '721o', '918o', '1076'])
    expect(r.snapped).toEqual([{ from: '851', to: '85r' }, { from: '7210', to: '721o' }, { from: '9180', to: '918o' }])
  })

  it('rejects 24 and 18', () => {
    expect(snapToCatalog(scan, catalog).dropped).toEqual(expect.arrayContaining(['24', '18']))
  })

  it('does nothing when no catalog is loaded', () => {
    expect(snapToCatalog(scan, indexCatalogs([])).kept).toHaveLength(scan.length)
  })
})

describe('catalog CSV import', () => {
  it('reads lot,title,description with quoted fields', () => {
    const lots = catalogFromCsv('Lot #,Title,Description\n85R,"Wire Shelving, 3-Tier","Assembled Width (in.) 36"\n,blank,\n721o,Shower Base,\n')
    expect(lots).toEqual([
      { lot: '85r', title: 'Wire Shelving, 3-Tier', description: 'Assembled Width (in.) 36', imageUrls: [] },
      { lot: '721o', title: 'Shower Base', description: '', imageUrls: [] },
    ])
  })
})

describe('title dims are only trusted when they make sense', () => {
  const t = (title: string) => extractText(title).best
  it('blinds/shades ship in a long thin box as long as the listed width', () => {
    expect(t('White Cordless Faux Wood Blind 54.5W x 64L')!.dims).toEqual({ l: 54.5, w: 6, h: 6 })
    expect(sizeClassOf(t('White Cordless Faux Wood Blind 54.5W x 64L')!.dims!)).toBe('M')
    expect(t('Snow Drift Cordless Cellular Shades 60x48')!.dims!.l).toBe(60)
  })
  it('ignores tiny ambiguous numbers (feet vs inches)', () => {
    expect(t('Lithonia 1x4 LED Panel Light')).toBeUndefined()
    expect(t('Classic Steel Short Panel 9x7 Insulated Door')).toBeUndefined()
  })
  it('keeps all three dims of an A x B x C title', () => {
    expect(t('Traverse 60x60x30 Bath Wall Surround')!.dims).toEqual({ l: 60, w: 60, h: 30 })
  })
})

describe('catalog sizes never override a confirmed skid lot', () => {
  it('735os stays skid-size even if the listing says small', () => {
    const p = plan(parseLots('735os Garage Door'), {}, { '735os': { size: 'S', confidence: 0.95, source: 'package' } })
    expect(p.items[0].size).toBe('XL')
    const q = plan(parseLots('1076 GE Microwave'), {}, { '1076': { size: 'M', confidence: 0.95, source: 'package' } })
    expect(q.items[0]).toMatchObject({ size: 'M', source: 'package' })
  })
})
