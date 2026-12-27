import { describe, expect, it } from 'vitest'
import { findLayout, pageText, parseColumns, wordsOf } from './columns'
import { parseLots } from './engine'
import type { OcrLine } from './ocrcheck'

// Build fake tesseract lines from cells placed at (x, y). Each word is 9 px per char, 20 px tall.
// Cells on the same y form one OCR line (tesseract reads a table row across columns).
type Cell = [x: number, y: number, text: string]
function sheet(cells: Cell[]): OcrLine[] {
  const byY = new Map<number, Cell[]>()
  for (const c of cells) byY.set(c[1], [...(byY.get(c[1]) ?? []), c])
  return [...byY.entries()].sort((a, b) => a[0] - b[0]).map(([y, cs]) => {
    const words = cs.sort((a, b) => a[0] - b[0]).flatMap(([x, , text]) => {
      let cur = x
      return text.split(' ').map(t => {
        const w = { text: t, confidence: 90, bbox: { x0: cur, y0: y, x1: cur + t.length * 9, y1: y + 20 } }
        cur += t.length * 9 + 6
        return w
      })
    })
    return { text: words.map(w => w.text).join(' '), confidence: 90, words }
  })
}

// Columns: Lot 40, Title 140, Description 420, Qty 700, Charge 780. Names/addresses are made up.
const WITH_HEADER = sheet([
  [40, 10, 'Pat Example'],
  [40, 40, '100 Sample Rd'],
  [40, 100, 'Lot #'], [140, 100, 'Title'], [420, 100, 'Description'], [700, 100, 'Qty'], [780, 100, 'Charge'],
  [40, 140, '1120 HOME IMPROVEMENT ~NORRY~ & ~LEWISBURG~'],
  [40, 180, '896'], [140, 180, 'AirGuard Premium Underlayment'], [420, 180, '300 sq ft 2 mm'], [700, 180, '1'], [780, 180, '$12.00'],
  [420, 205, '70-105-300 ROBERTS'],
  [40, 240, '1076'], [140, 240, 'GE Countertop Microwave'], [420, 240, '1.1 cu ft'], [700, 240, '2'], [780, 240, '$40.00'],
  [420, 265, '24'],
  [140, 290, '18'],
  [40, 320, '225'], [76, 320, 'r'], [140, 320, 'Cuisinart Coffee Center'], [700, 320, '1'], [780, 320, '$5.00'],
  [420, 400, 'Lot Total'], [780, 400, '$57.00'],
  [40, 430, 'Lot Total: $57.00'],
])

describe('column-aware parsing', () => {
  it('finds the columns from the header row', () => {
    const l = findLayout(wordsOf(WITH_HEADER))!
    expect(l.source).toBe('header')
    expect(l.lot.x0).toBeLessThan(40)
    expect(l.title.x0).toBeLessThan(140)
    expect(l.qty).toBeDefined()
  })

  it('only lot-column tokens start lots; numbers in Title/Description never do', () => {
    const lots = parseLots(pageText({ text: '', lines: WITH_HEADER }))
    expect(lots.map(l => l.lot)).toEqual(['896', '1076', '225r'])
    expect(lots.every(l => l.auction === '1120')).toBe(true)
  })

  it('assigns words to the right row and column; reads Qty, ignores Charge', () => {
    const p = parseColumns(WITH_HEADER)!
    const r896 = p.rows.find(r => r.lot === '896')!
    expect(r896.title).toBe('AirGuard Premium Underlayment')
    expect(r896.desc).toBe('300 sq ft 2 mm 70-105-300 ROBERTS')
    const r1076 = p.rows.find(r => r.lot === '1076')!
    expect(r1076.qty).toBe(2)
    expect(r1076.desc).toContain('24')
    expect(r1076.title).toContain('18')
    expect(p.text).not.toContain('$')
    expect(parseLots(p.text).find(l => l.lot === '1076')!.qty).toBe(2)
  })

  it('never includes the customer block above the header row', () => {
    const text = pageText({ text: '', lines: WITH_HEADER })
    expect(text).not.toMatch(/Pat|Example|Sample/)
  })

  it('does not glue footer lines onto the last lot', () => {
    expect(parseColumns(WITH_HEADER)!.rows.find(r => r.lot === '225r')!.desc).not.toMatch(/Total/)
  })

  it('without a header row, infers the lot column as the leftmost cluster of lot tokens', () => {
    const lines = sheet([
      [40, 100, '22r'], [140, 100, 'Chrome Wire Shelving'],
      [140, 125, '24 in wide'],
      [40, 160, '1338'], [140, 160, '9 ft Pre-Lit Christmas Tree'],
      [140, 185, '18'],
    ])
    expect(findLayout(wordsOf(lines))!.source).toBe('inferred')
    expect(parseLots(pageText({ text: '', lines })).map(l => l.lot)).toEqual(['22r', '1338'])
  })

  it('falls back to the plain-text parser when there are no word boxes', () => {
    const lines: OcrLine[] = [{ text: '22r Chrome Shelving', confidence: 90, words: [{ text: '22r', confidence: 90 }] }]
    expect(pageText({ text: '22r Chrome Shelving', lines })).toBe('22r Chrome Shelving')
  })
})

describe('lot tokens', () => {
  it('a price or model number in the lot column is not a lot', () => {
    const lines = sheet([
      [40, 100, 'Lot #'], [140, 100, 'Title'],
      [40, 140, '22r'], [140, 140, 'Chrome Shelving'],
      [40, 170, '$128.00'], [40, 200, '70-105-300'],
    ])
    expect(parseLots(pageText({ text: '', lines })).map(l => l.lot)).toEqual(['22r'])
  })
})

describe('per-lot "Hammer Price" lines (phone bug: only the first lot was read)', () => {
  it('reads every lot when each row has a Hammer Price line under it', () => {
    const lines = sheet([
      [40, 100, 'Lot #'], [140, 100, 'Title'], [420, 100, 'Description'], [700, 100, 'Qty'], [780, 100, 'Charge'],
      [40, 140, '64pp'], [140, 140, 'Eclipse Blackout Eyeshade'], [700, 140, '1'], [780, 140, '$1.00'],
      [140, 165, 'Hammer Price $1.00'],
      [40, 200, '66pp'], [140, 200, 'Moving Tote Bag'], [700, 200, '1'], [780, 200, '$2.00'],
      [140, 225, 'Hammer Price $2.00'],
      [40, 260, '68pp'], [140, 260, 'Smoke Detector'], [700, 260, '1'], [780, 260, '$3.00'],
      [140, 285, 'Hammer Price $3.00'],
      [420, 330, 'Lot Total'], [780, 330, '$6.00'],
      [40, 360, '99'], [140, 360, 'not a lot (below the total)'],
    ])
    const p = parseColumns(lines)!
    expect(parseLots(p.text).map(l => l.lot)).toEqual(['64pp', '66pp', '68pp'])
    expect(p.text).not.toMatch(/Hammer/)
  })
})
