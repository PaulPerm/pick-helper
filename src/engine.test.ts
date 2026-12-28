import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { dimsInches, parseLots, plan, sizeLot } from './engine'

// Minimal CSV parser (handles quoted fields).
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  for (const line of text.trim().split(/\r?\n/)) {
    const cells: string[] = []
    let cur = '', q = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (q) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
        else if (ch === '"') q = false
        else cur += ch
      } else if (ch === '"') q = true
      else if (ch === ',') { cells.push(cur); cur = '' }
      else cur += ch
    }
    cells.push(cur)
    rows.push(cells)
  }
  const [head, ...body] = rows
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
}

describe('ground truth orders', () => {
  const rows = parseCsv(readFileSync('data/ground_truth.csv', 'utf8'))
  const orders = new Map<string, { actual: string; lines: string[] }>()
  for (const r of rows) {
    // The warehouse has no flat carts any more: orders that used one now go on a pallet + jack.
    const o = orders.get(r.order_id) ?? { actual: r.equipment === 'flat' ? 'pallet' : r.equipment, lines: [] }
    o.lines.push(`${r.lot.replace('?', '')} ${r.title}`)
    orders.set(r.order_id, o)
  }

  const results: string[] = []
  let right = 0, known = 0
  for (const [id, o] of orders) {
    const p = plan(parseLots(o.lines.join('\n')))
    const ok = o.actual === p.tier
    if (o.actual !== 'unknown') { known++; if (ok) right++ }
    results.push(`${id.padEnd(4)} actual=${o.actual.padEnd(7)} predicted=${p.tier.padEnd(7)} ${o.actual === 'unknown' ? '' : ok ? 'OK' : 'MISS'}  pts=${p.points}`)
  }

  it('prints a scorecard', () => {
    console.log('\n' + results.join('\n') + `\n\nScore: ${right}/${known}\n`)
    expect(known).toBeGreaterThan(0)
  })

  it('gets every known order right', () => {
    expect(right).toBe(known)
  })
})

describe('parser', () => {
  it('reads lot + suffix + zone', () => {
    const lots = parseLots('1607w White Cordless Faux Wood Blind\n1108pp Eclipse Blackout Eyeshade\n735os Garage Door\n1076 GE Microwave')
    expect(lots.map(l => [l.lot, l.zone])).toEqual([
      ['1607w', 'wall'], ['1108pp', 'prepick'], ['735os', 'outside-skid'], ['1076', 'floor'],
    ])
  })

  it('skips sheet junk and joins wrapped lines', () => {
    const sheet = `Bidcard #: 1234
Lot # Title Description Qty Sold Charge
818 Brown Leather Massage
Power Lift Recliner
1
Hammer Price
Receipt Global Payments`
    const lots = parseLots(sheet)
    expect(lots).toHaveLength(1)
    expect(lots[0].text).toContain('Recliner')
  })

  it('accepts bare lot numbers typed by hand', () => {
    expect(parseLots('22r\n1338\n2900c').map(l => l.lot)).toEqual(['22r', '1338', '2900c'])
  })
})

describe('dims', () => {
  it('ignores cu ft / sq ft and long cords', () => {
    expect(dimsInches('GE 1.1 Cu. Ft. Countertop Microwave')).toEqual([])
    expect(dimsInches('AirGuard Underlayment 300 sq ft')).toEqual([])
    expect(dimsInches("Bergen's 100-ft LED string")).toEqual([])
  })
  it('reads common formats', () => {
    expect(Math.max(...dimsInches('9 ft Pre-Lit Tree'))).toBe(108)
    expect(Math.max(...dimsInches('30" x 13" x 36" Wall Cabinet'))).toBe(36)
    expect(Math.max(...dimsInches('Pocket Door Frame, 24-36 x 80 in.'))).toBe(80)
  })
  it('door lock is small, not a door', () => {
    expect(sizeLot(parseLots('312r Smart Door Lock with WiFi')[0]).size).toBe('S')
  })
})

describe('auction-aware parsing', () => {
  it('reads auction headers and attaches auctionId', () => {
    const lots = parseLots('1120 HOME IMPROVEMENT\n22r Chrome shelving\n1119 TOOL & BATTERY\n480t Rotary Tool')
    expect(lots.map(l => [l.auction, l.lot])).toEqual([['1120', '22r'], ['1119', '480t']])
  })
  it('keeps the same lot number from two auctions, dedupes within one', () => {
    const lots = parseLots('1120 HOME IMPROVEMENT\n480t Drill\n480t Drill\n1119 TOOL & BATTERY\n480t Rotary Tool')
    expect(lots.map(l => l.id)).toEqual(['1120-480t', '1119-480t'])
  })
  it('does not mistake all-caps lot titles for headers', () => {
    const lots = parseLots('1076 DEWALT 20V MAX BATTERY\n1500 DEWALT DRILL')
    expect(lots.map(l => [l.lot, l.auction])).toEqual([['1076', undefined], ['1500', undefined]])
  })
})

describe('qty', () => {
  it('reads Qty Sold as a bare number after the title/description', () => {
    const lots = parseLots('1076 GE Microwave\nStainless, 1.1 cu ft\n3\n1338 9 ft tree\n1')
    expect(lots.map(l => [l.lot, l.qty])).toEqual([['1076', 3], ['1338', 1]])
  })
  it('reads "(2) ..." in the title and multiplies by Qty Sold', () => {
    expect(parseLots('894o (2) White Faux Wood Blinds')[0].qty).toBe(2)
    expect(parseLots('894o (2) White Faux Wood Blinds\n3')[0].qty).toBe(6)
  })
  it('multiplies points by qty', () => {
    const one = plan(parseLots('170t DEWALT Circular Saw'))
    const four = plan(parseLots('170t DEWALT Circular Saw\n4'))
    expect(four.points).toBe(one.points * 4)
  })
  it('still accepts typed bare lot numbers', () => {
    expect(parseLots('22r\n1338\n2900c').map(l => l.lot)).toEqual(['22r', '1338', '2900c'])
  })
})

describe('OCR suffix fix (0 -> o, 5 -> s)', () => {
  it('leaves a legit lot like 3600 alone', () => {
    expect(parseLots('3600 Cordless Drill')[0].lot).toBe('3600')
    expect(parseLots('1120 HOME IMPROVEMENT\n3600 Cordless Drill', { auctionMaxLot: { 1120: 4000 } })[0].lot).toBe('3600')
  })
  it('leaves 7770 alone when there is no evidence', () => {
    expect(parseLots('7770 White Blinds')[0].lot).toBe('7770')
  })
  it('7770 -> 777o when above the auction max lot', () => {
    const l = parseLots('1120 HOME IMPROVEMENT\n7770 White Blinds', { auctionMaxLot: { 1120: 2000 } })[0]
    expect([l.lot, l.zone]).toEqual(['777o', 'outside'])
  })
  it('7770 -> 777o when 777 appears with a letter suffix on the sheet', () => {
    expect(parseLots('777w Blinds\n7770 White Blinds').map(l => l.lot)).toEqual(['777w', '777o'])
  })
  it('17825 -> 1782s with evidence', () => {
    expect(parseLots('1782w Blinds\n17825 Skid Lot of Blinds').map(l => l.lot)).toEqual(['1782w', '1782s'])
  })
})

describe('keyword false positives', () => {
  for (const title of ['door mat', 'door stop', 'tree stand', 'tree pruner', 'flat washers', 'LED display light', 'light bulb', 'washer hose', 'refrigerator water filter', 'generator cover', 'dryer vent clamp']) {
    it(`"${title}" is not large`, () => {
      expect(['S', 'M']).toContain(sizeLot(parseLots(`100 ${title}`)[0]).size)
    })
  }
  it('real big items still size big', () => {
    expect(sizeLot(parseLots('100 LG Front Load Washer')[0]).size).toBe('XL')
    expect(sizeLot(parseLots('100 Interior Door')[0]).size).toBe('L')
    expect(sizeLot(parseLots('100 9 ft Christmas Tree')[0]).size).toBe('L')
    expect(sizeLot(parseLots('816s LG Display')[0]).size).toBe('XL')
  })
})

describe('"c" suffix', () => {
  it('is unconfirmed, not a hard skid rule', () => {
    const s = sizeLot(parseLots('2900c Box of Drills')[0])
    expect(s.confident).toBe(false)
    expect(s.size).toBe('M')
    expect(sizeLot(parseLots('2900c')[0])).toMatchObject({ size: 'XL', confident: false })
    expect(sizeLot(parseLots('1782s Blinds')[0])).toMatchObject({ size: 'XL', confident: true })
  })
})

describe('auction header lines are not lots', () => {
  it('"1120 HOME IMPROVEMENT ~NORRY~ & ~LEWISBURG~" is a header', () => {
    const lots = parseLots('1120 HOME IMPROVEMENT ~NORRY~ & ~LEWISBURG~\n22r Chrome Shelving')
    expect(lots.map(l => [l.lot, l.auction])).toEqual([['22r', '1120']])
  })
  it('"1119 TOOL & BATTERY ~NORRY~" is a header', () => {
    const lots = parseLots('1119 TOOL & BATTERY ~NORRY~\n480t Rotary Tool')
    expect(lots.map(l => [l.lot, l.auction])).toEqual([['480t', '1119']])
  })
  it('mixed-case "860 Box Lot Home Improvement" is still a lot', () => {
    expect(parseLots('860 Box Lot Home Improvement').map(l => l.lot)).toEqual(['860'])
  })
  it('OCR variant without tildes: "1121 ONLINE AUCTION WILLIAMSPORT"', () => {
    const lots = parseLots('1121 ONLINE AUCTION WILLIAMSPORT\n5r Drill')
    expect(lots.map(l => [l.lot, l.auction])).toEqual([['5r', '1121']])
  })
  it('skips Auction Date and Settlement lines', () => {
    expect(parseLots('Auction Date: 12/20/2026\n1500 Settlement Summary\n22r Shelving').map(l => l.lot)).toEqual(['22r'])
  })
})

describe('junk lines vs real titles', () => {
  it('keeps titles that contain premium/balance/printed', () => {
    const lots = parseLots('896 AirGuard Premium Underlayment\n900 Balance Ball Chair\n901 Printed Shower Curtain')
    expect(lots.map(l => l.lot)).toEqual(['896', '900', '901'])
  })
  it('still skips receipt lines', () => {
    expect(parseLots("22r Shelving\nBuyer's Premium $5.00\nPremium: $3.00\nBalance Due $20.00\nPrinted 12/20/2026")[0].text).toBe('Shelving')
  })
})
