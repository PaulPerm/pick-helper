import { describe, expect, it } from 'vitest'
import { lotsKey, nextCapture } from './capture'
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
