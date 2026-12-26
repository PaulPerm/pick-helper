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
    const o = orders.get(r.order_id) ?? { actual: r.equipment, lines: [] }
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
