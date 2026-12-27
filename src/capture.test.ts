import { describe, expect, it } from 'vitest'
import { countHammerRows, frameReady, lotsKey, nextCapture, rowsBelow } from './capture'
import { parseLots } from './engine'

const lots = (s: string) => parseLots(s)
const A = '22r Chrome shelving\n1076 GE microwave'

describe('auto-capture rule', () => {
  it('captures only when the same lots are read twice in a row', () => {
    const first = nextCapture(null, lots(A), 80)
    expect(first.capture).toBe(false)
    const second = nextCapture(first.candidate, lots(A), 75)
    expect(second.capture).toBe(true)
  })

  it('ignores order of lots between passes', () => {
    const first = nextCapture(null, lots(A), 80)
    expect(nextCapture(first.candidate, lots('1076 GE microwave\n22r Chrome shelving'), 80).capture).toBe(true)
  })

  it('does not capture when the lot set changes', () => {
    const first = nextCapture(null, lots(A), 80)
    expect(nextCapture(first.candidate, lots(`${A}\n1338 9 ft tree`), 80).capture).toBe(false)
  })

  it('needs confidence >= 60 on both passes', () => {
    const low = nextCapture(null, lots(A), 59)
    expect(low.candidate).toBeNull()
    expect(nextCapture(low.candidate, lots(A), 90).capture).toBe(false)
    const ok = nextCapture(null, lots(A), 60)
    expect(nextCapture(ok.candidate, lots(A), 59).capture).toBe(false)
  })

  it('needs 2+ lots, or 1 lot with a title', () => {
    expect(lotsKey(lots(''))).toBeNull()
    expect(lotsKey(lots('22r'))).toBeNull()
    expect(lotsKey(lots('22r Chrome shelving'))).toBe('22r')
    expect(lotsKey(lots('22r\n1076'))).toBe('1076,22r')
  })
})

describe('auto-capture guard (never just the first row)', () => {
  const ok = { lots: 5, hammerRows: 5, rowsBelowSingle: 0, msSinceGrowth: 900 }
  it('captures a settled, complete frame', () => expect(frameReady(ok)).toBe(true))
  it('waits while fewer lots than Hammer Price rows are read', () => expect(frameReady({ ...ok, lots: 1 })).toBe(false))
  it('waits 600 ms after a new lot appears', () => expect(frameReady({ ...ok, msSinceGrowth: 300 })).toBe(false))
  it('never captures a single lot with more rows below it', () => {
    expect(frameReady({ lots: 1, hammerRows: 0, rowsBelowSingle: 2, msSinceGrowth: 900 })).toBe(false)
    expect(frameReady({ lots: 1, hammerRows: 1, rowsBelowSingle: 0, msSinceGrowth: 900 })).toBe(true)
  })
  it('counts Hammer Price lines and lot-like rows below a single lot', () => {
    const w = (text: string, y: number) => ({ text, bbox: { y0: y, y1: y + 20 } })
    const lines = [
      { text: '64pp Eyeshade', words: [w('64pp', 100), w('Eyeshade', 100)] },
      { text: 'Hammer Price $1.00', words: [w('Hammer', 125)] },
      { text: '66pp Tote', words: [w('66pp', 160)] },
      { text: 'Hammer Price $2.00', words: [w('Hammer', 185)] },
    ]
    expect(countHammerRows(lines)).toBe(2)
    expect(rowsBelow(lines, '64pp')).toBe(1)
  })
})
