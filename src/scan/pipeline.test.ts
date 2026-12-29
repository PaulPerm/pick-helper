// Catalog-mode scan logic without OCR: token clean-up, snapping, voting, row counts.
// (Real-OCR runs on the fixture pages: src/scan/trial.ocr.test.ts, npm run test:ocr.)
import { describe, expect, it } from 'vitest'
import { parseLots } from '../engine'
import { indexCatalogs } from '../enrich/snap'
import type { CatalogLot } from '../enrich/types'
import { catalogRead, detailsText, normalizeToken, shouldCapture, snapToken, vote, type ColLine, type ColumnCache } from './pipeline'

const cat = (lots: [string, string][]): CatalogLot[] => lots.map(([lot, title]) => ({ lot, title, description: '' }) as CatalogLot)
const idx = indexCatalogs([
  { auctionId: '1123', lots: cat([['114t', 'Backpack Blower'], ['869b', 'ONE+ 2.0Ah Battery'], ['1t', 'Oscillating Tool']]) },
  { auctionId: '1124', lots: cat([
    ['64pp', 'Halloween Bucket'], ['64r', 'Flame Welding Tip'], ['122r', 'Keypad Safe'], ['225r', 'Lag Bolts'],
    ['851', 'Area Rug'], ['1255', 'TV Stand'], ['1255r', 'Lag Shields'], ['1256r', 'Drawer Pulls'], ['1530os', 'Tile Skid'],
    ['1675ss', 'Insulation'], ['3001l', 'Skid of tile'], ['700pl', 'PlayStation 5'], ['44', 'Mailbox'],
  ]) },
])

describe('lot tokens', () => {
  it('fixes letters inside the number and keeps the suffix', () => {
    expect(normalizeToken('l076')).toBe('1076')
    expect(normalizeToken('b4r')).toBe('64r')
    expect(normalizeToken('c122r')).toBe('122r')   // row shading read as a letter
    expect(normalizeToken('700p1')).toBe('700pl')  // "l" suffix read as "1"
    expect(normalizeToken('1675SS')).toBe('1675ss')
    expect(normalizeToken('oar')).toBeNull()
    expect(normalizeToken('Ross')).toBeNull()
  })
})

describe('snapping a token to the sheet\'s catalog', () => {
  it('keeps exact lots, with the catalog title', () => {
    expect(snapToken('1255r', '1124', idx)).toMatchObject({ ok: true, lot: '1255r', title: 'Lag Shields' })
    expect(snapToken('1255r', '1124', idx)).not.toHaveProperty('from')
  })
  it('corrects near misses and says what was read', () => {
    expect(snapToken('2251', '1124', idx)).toMatchObject({ ok: true, lot: '225r', from: '2251' }) // r read as 1
    expect(snapToken('15300s', '1124', idx)).toMatchObject({ ok: true, lot: '1530os' })             // o read as 0
    expect(snapToken('16755s', '1124', idx)).toMatchObject({ ok: true, lot: '1675ss' })
    expect(snapToken('30011', '1124', idx)).toMatchObject({ ok: true, lot: '3001l' })
    expect(snapToken('122', '1124', idx)).toMatchObject({ ok: true, lot: '122r', from: '122' })      // suffix dropped
  })
  it('does not guess when two lots fit equally well', () => {
    expect(snapToken('64', '1124', idx)).toMatchObject({ ok: false, why: expect.stringContaining('64pp') })
    expect(snapToken('64p', '1124', idx)).toMatchObject({ ok: true, lot: '64pp' }) // one letter short of pp only
  })
  it('drops what the catalog does not have, and what belongs to an auction not downloaded', () => {
    expect(snapToken('9999', '1124', idx)).toMatchObject({ ok: false })
    expect(snapToken('114t', '1124', idx)).toMatchObject({ ok: false }) // a 1123 lot under the 1124 header
    expect(snapToken('114t', '1125', idx)).toMatchObject({ ok: false, why: 'auction 1125 not downloaded' })
    expect(snapToken('114t', undefined, idx)).toMatchObject({ ok: true, auction: '1123' }) // no header yet: any catalog
  })
  it('never corrects a lone digit (a stroke or the edge of a shaded row)', () => {
    expect(snapToken('1', '1123', idx)).toMatchObject({ ok: false })
  })
})

describe('voting between readings of one row', () => {
  const s = (lot: string, from?: string) => ({ ok: true as const, lot, auction: '1124', title: '', ...(from ? { from } : {}) })
  it('takes the reading most readings agree on; an exact match beats a corrected one', () => {
    expect(vote([s('1255r'), s('1256r'), s('1255r')])).toMatchObject({ lot: '1255r' })
    expect(vote([s('1530os', '15300s'), { ok: false, why: 'x' }])).toMatchObject({ lot: '1530os' })
  })
  it('a tie is "not read", never a guess', () => {
    expect(vote([s('1255r'), s('1256r')])).toMatchObject({ ok: false, why: 'read as 1255r / 1256r' })
  })
})

const line = (y: number, first: string, alts: string[] = [], text = first): ColLine => ({ y, y0: y - 6, y1: y + 6, text, first, confidence: 90, alts })
const H = 1000
const cache = (over: Partial<ColumnCache> = {}): ColumnCache => ({
  lot: [0.02, 0.09], qty: [0.77, 0.81], top: 0.1, bottom: 1, headers: [], hammerRows: 0, textH: 0.013, skew: 0, ...over,
})

describe('a catalog-mode read of a page', () => {
  it('uses the auction header lines, catalog titles, qty, and counts rows not read', () => {
    const c = cache({
      hammerRows: 5,
      headers: [
        { y0: 0.115, y1: 0.135, auction: '1123', line: '1123 TOOL & BATTERY ~NORRY~' },
        { y0: 0.395, y1: 0.415, auction: '1124', line: '1124 HOME IMPROVEMENT ~NORRY~' },
        // a lot row that passed the loose header test because of "~~": ignored
        { y0: 0.235, y1: 0.265, auction: '869', line: '869 ONE+ 18V Li-Ion 2.0Ah Battery ~~ $11.00' },
      ],
    })
    const lines = [
      line(125, '1123TOO', [], '1123TOO'), // the header line crossing the column
      line(180, '114t'),
      line(250, '869b', ['869b', '8690']),
      line(405, '1124'),
      line(450, '2251', ['2251']),
      line(520, 'oar', ['64', '64']), // both 64pp and 64r exist: not read
      line(560, '1', ['1']),          // a stroke: dropped, not a row
    ]
    const qty = [{ y: 250, n: 2 }, { y: 450, n: 1 }]
    const s = catalogRead(lines, c, H, idx, undefined, qty)
    expect(s.lots.map(l => l.id)).toEqual(['1123-114t', '1123-869b', '1124-225r'])
    expect(s.lots.find(l => l.lot === '869b')).toMatchObject({ qty: 2, text: 'ONE+ 2.0Ah Battery' })
    expect(s.corrections).toEqual({ '1124-225r': '2251' })
    expect(s.rowsSeen).toBe(5)
    expect(s.missing).toBe(2) // 64 (ambiguous) + the 5th Hammer Price row
    expect(s.lastAuction).toBe('1124')
    expect(s.rows.find(r => r.raw.startsWith('oar'))?.why).toMatch(/64pp|64r/)
    // the text round-trips through parseLots (the app re-parses every page)
    expect(parseLots(s.text).map(l => l.id)).toEqual(s.lots.map(l => l.id))
    expect(detailsText({ at: '', rawText: s.rawText, rows: s.rows, rowsSeen: 5, kept: 3, missing: 2, passes: 2, ms: { locate: 1, lot: 2, qty: 3, total: 6 } }, 1))
      .toContain('2251 -> 1124-225r (corrected)')
  })

  it('carries the auction over from the previous page until a header says otherwise', () => {
    const s = catalogRead([line(200, '1255'), line(260, '1255r')], cache(), H, idx, '1124')
    expect(s.lots.map(l => l.id)).toEqual(['1124-1255', '1124-1255r'])
    expect(s.rowsSeen).toBe(2) // no Hammer Price count: the lot lines
  })

  it('never turns a misread qty into a lot', () => {
    const s = catalogRead([line(200, '700pl')], cache(), H, idx, '1124', [{ y: 200, n: 44 }])
    expect(s.lots.map(l => l.id)).toEqual(['1124-700pl'])
  })
})

describe('auto-capture in catalog mode', () => {
  it('fires after 2 identical passes with nothing missing, or 4 with rows missing', () => {
    expect(shouldCapture(['a', 'a'], 0)).toBe(true)
    expect(shouldCapture(['b', 'a'], 0)).toBe(false)
    expect(shouldCapture(['a', 'a', 'a'], 1)).toBe(false)
    expect(shouldCapture(['a', 'a', 'a', 'a'], 1)).toBe(true)
  })
})

describe('new suffixes ss / l / pl', () => {
  it('are parsed, not stripped, and go to the unknown zone', () => {
    const lots = parseLots('1124 HOME IMPROVEMENT\n1675ss Insulation\n3001l Skid of tile\n700pl PlayStation 5')
    expect(lots.map(l => [l.lot, l.zone])).toEqual([['1675ss', 'unknown'], ['3001l', 'unknown'], ['700pl', 'unknown']])
  })
})
