import { describe, expect, it } from 'vitest'
import { comboLabel } from './combo'
import { parseLots, plan, sizeLot } from './engine'
import { extractText } from './enrich/text'
import { estimateBox } from './fit'
import { flatPack, knockdownKind } from './knockdown'

const lot = (s: string) => parseLots(s)[0]
const dims = (b: { l: number; w: number; h: number }) => [b.l, b.w, b.h]

describe('knock-down products ship flat', () => {
  const SHELF = '691r HDX 6-Tier Chrome Wire Shelving (48x72x18)'

  it('691r wire shelving listed 48x72x18 is a ~49 x 19 x 6 box and fits a U-boat', () => {
    expect(dims(estimateBox(lot(SHELF)))).toEqual([49, 19, 6])
    expect(estimateBox(lot(SHELF)).note).toBe('listed 48x72x18 assembled → ~49x19x6 boxed')
    expect(sizeLot(lot(SHELF)).size).toBe('M') // not skid-size
    expect(comboLabel(plan(parseLots(SHELF)).combo)).toBe('U-boat')
  })

  it('the catalog enrichment converts it too, at 0.6 with a flag', () => {
    const x = extractText('HDX 6-Tier Chrome Wire Shelving (48x72x18)')
    expect(x.best).toMatchObject({ source: 'title', confidence: 0.6, dims: { l: 49, w: 19, h: 6 } })
    expect(x.estimates[0].flags).toEqual(['assembled dims converted'])
    expect(x.estimates[0].evidence).toEqual(['listed 48x72x18 assembled → ~49x19x6 boxed'])
  })

  it('package dims in the description always win', () => {
    const x = extractText('HDX 6-Tier Chrome Wire Shelving (48x72x18)', 'Package Dimensions: 50 x 20 x 7 in.')
    expect(x.best).toMatchObject({ source: 'package', confidence: 0.95, dims: { l: 50, w: 20, h: 7 } })
  })

  it('1256 RTA cabinet (no size listed) gets a flat-pack box', () => {
    const b = estimateBox(lot('1256 Avondale RTA Plywood Shaker Cabinet'))
    expect(b.h).toBeLessThanOrEqual(8)
    expect(dims(b)).toEqual([42, 26, 6]) // from the large-item guess 40x24x20, as furniture
    expect(b.note).toMatch(/assembled/)
  })

  it('furniture with a listed size: [big + 2, mid + 2, max(4, small x 0.3)]', () => {
    expect(flatPack('furniture', [60, 30, 29])).toEqual([62, 32, 8.7])
    expect(dims(estimateBox(lot('1300 Hampton Bay 47 x 24 x 30 Computer Desk')))).toEqual([49, 32, 7.2])
  })

  it('things that ship assembled are not converted', () => {
    expect(dims(estimateBox(lot('1724 30x13x36 Wall Cabinet')))).toEqual([36, 30, 13])
    for (const t of ['Glacier Bay 30 in. Vanity with Top, assembly required', 'Frigidaire 30 in. Electric Range', 'Delta Shower Base 32x32',
      'Rheem 40 Gal Water Heater', 'Adjustable Shelf Bracket 12 in.', 'Prehung Interior Door 30x80']) {
      expect(knockdownKind(t), t).toBeNull()
    }
    expect(knockdownKind('Hampton Bay RTA Base Cabinet 24 in.')).toBe('furniture') // RTA wins
  })

  it('grills, gazebos and pergolas keep a generic large box', () => {
    const b = estimateBox(lot('1400 Nexgrill 4-Burner Propane Gas Grill 52 x 22 x 45'))
    expect(dims(b)).toEqual([40, 24, 20])
    expect(sizeLot(lot('1400 Nexgrill 4-Burner Propane Gas Grill 52 x 22 x 45')).size).toBe('L')
  })
})

describe('fixes found in the 1124 catalog', () => {
  it('a weight capacity is not the item weight (1255r lag shields)', () => {
    const x = extractText('5/16 x 1-3/4 Zinc-Alloy Lag Shields (20-Pack)',
      'Brand: Everbilt\nModel: 803632\nMaximum Weight Capacity (lb.): 250.\nPackage Quantity: 20.\nProduct Weight (lb.): 0.71 lb.')
    expect(x.weightLb).toBe(0.71)
    expect(x.estimates.filter(e => e.kind === 'title')).toEqual([]) // 5/16 x 1-3/4 in: too small to be a box size
  })

  it('fractions read as fractions', async () => {
    const { dimsInches } = await import('./engine')
    expect(dimsInches('5/16 x 1-3/4 Lag Shields')).toEqual([0.3125, 1.75])
  })

  it('1255 70-in. TV stand: the same flat box with or without the catalog', () => {
    expect(dims(estimateBox(lot('1255 70-in. Black Marble TV Stand with LED Lights')))).toEqual([72, 26, 6])
    const x = extractText('70-in. Black Marble TV Stand with LED Lights',
      'Product Weight (lb.): 57.98 lb.\nWeight Capacity (lb.): 290 lb.\nProduct Depth (in.): 13.78 in.\nProduct Height (in.): 22.2 in.\nProduct Width (in.): 71 in.')
    expect(x.best).toMatchObject({ source: 'assembled', confidence: 0.6, dims: { l: 73, w: 24.2, h: 4.1 } })
    expect(x.weightLb).toBe(57.98)
  })
})

describe('catalog titles for bare lot numbers', () => {
  it('a pasted or scanned lot number with no title takes the catalog title', async () => {
    const { indexCatalogs, snapToCatalog } = await import('./enrich/snap')
    const idx = indexCatalogs([{ auctionId: '1124', lots: [{ lot: '1255', title: '70-in. Black Marble TV Stand with LED Lights', description: '', imageUrls: [] }] }])
    const kept = snapToCatalog(parseLots('1124 HOME IMPROVEMENT\n1255'), idx).kept
    expect(kept.map(l => [l.id, l.text])).toEqual([['1124-1255', '70-in. Black Marble TV Stand with LED Lights']])
  })
})
