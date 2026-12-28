import { describe, expect, it } from 'vitest'
import { lotContext, needsCheck, parseLots, plan, suggestLotCandidates } from './engine'
import { checkLots, type OcrLine } from './ocrcheck'
import { answerEntry, exportOverdue, isDecided, makeLogEntry, mergeLog, shouldSpotCheck, sourceMetrics, toCsv, trialStats, migrateLog, type LogEntry } from './log'
import { combo, comboLabel, singleCombo } from './combo'

const line = (text: string, firstConf: number): OcrLine => {
  const [first, ...rest] = text.split(' ')
  return { text, confidence: firstConf, words: [{ text: first, confidence: firstConf }, ...rest.map(w => ({ text: w, confidence: 95 }))] }
}
const top = (sheet: string, lotNo: string) => {
  const lots = parseLots(sheet)
  const l = lots.find(x => x.lot === lotNo)!
  return suggestLotCandidates(l.lot, lotContext(l, lots))
}
const HOME_SHEET = [
  '1120 HOME IMPROVEMENT ~NORRY~',
  '22r Chrome Shelving',
  '466r Oscillating Tool',
  '2251 BROKEN TANK Cuisinart Coffee',
].join('\n')

describe('lot-number candidates (suffix misreads)', () => {
  it('"2251" on a HOME IMPROVEMENT sheet with other r lots -> 225r first', () => {
    const c = top(HOME_SHEET, '2251')
    expect(c[0].lot).toBe('225r')
    expect(c.map(x => x.lot)).toContain('2251') // the reading as-is is still offered
  })
  it('"4801 ONE+ Rotary Tool" on a TOOL & BATTERY sheet -> 480t first', () => {
    expect(top(['1119 TOOL & BATTERY ~NORRY~', '4801 ONE+ Rotary Tool'].join('\n'), '4801')[0].lot).toBe('480t')
  })
  it('never offers pure digit swaps (2251 -> 2261)', () => {
    expect(suggestLotCandidates('2251').every(c => c.lot.startsWith('225'))).toBe(true)
  })
  it('handles vv -> w, 05 -> os, e -> c', () => {
    expect(suggestLotCandidates('612vv').map(c => c.lot)).toContain('612w')
    expect(suggestLotCandidates('73505').map(c => c.lot)).toContain('735os')
    expect(suggestLotCandidates('2900e').map(c => c.lot)).toContain('2900c')
  })
})

describe('Check tags', () => {
  const lots = parseLots(['22r Chrome Shelving', '1076 GE Microwave', '1338 9 ft Tree'].join('\n'))

  it('"1076 GE Microwave" read confidently stays 1076 and is not tagged', () => {
    expect(checkLots(lots, [line('22r Chrome Shelving', 96), line('1076 GE Microwave', 93), line('1338 9 ft Tree', 91)])).toEqual({})
    expect(needsCheck('1076', 93, suggestLotCandidates('1076'))).toBe(false)
    expect(lots.map(l => l.lot)).toContain('1076')
  })

  it('confidence under 70 is tagged, with 2 readings', () => {
    const c = checkLots(lots, [line('22r Chrome Shelving', 96), line('1076 GE Microwave', 93), line('1338 9 ft Tree', 52)])
    expect(Object.keys(c)).toEqual(['1338'])
    expect(c['1338']).toMatchObject({ confidence: 52 })
    expect(c['1338'].guesses).toHaveLength(2)
  })

  it('a confident but suspicious suffix is tagged when another reading ranks higher (2251 -> 225r)', () => {
    const sheet = parseLots(HOME_SHEET)
    const c = checkLots(sheet, [
      line('22r Chrome Shelving', 95), line('466r Oscillating Tool', 95), line('2251 BROKEN TANK Cuisinart Coffee', 88),
    ])
    expect(Object.keys(c)).toEqual(['1120-2251'])
    expect(c['1120-2251'].guesses[0]).toBe('225r')
  })

  it('only checks the lots it is asked to', () => {
    expect(checkLots(lots, [line('1338 9 ft Tree', 40)], ['22r'])).toEqual({})
  })
})

describe('exception-based feedback', () => {
  const p = plan(parseLots('22r Chrome Shelving\n1338 9 ft Tree'))

  it('an unflagged pickup is logged as unconfirmed, never as correct', () => {
    const e = makeLogEntry(p, {})
    expect(e.status).toBe('unconfirmed')
    expect(e.actual).toBeNull()
    expect(isDecided(e)).toBe(false)
    const row = toCsv([e]).split('\n')[1].split(',')
    expect(row[1]).toBe('unconfirmed')
    expect(row[4]).toBe('') // match column blank
  })

  it('"Wrong?" logs a correction; answering yes confirms', () => {
    const used = combo({ heavy: 1 })
    expect(makeLogEntry(p, {}, used)).toMatchObject({ status: 'corrected', actual: used })
    expect(answerEntry(makeLogEntry(p, {}), p.combo)).toMatchObject({ status: 'confirmed', actual: p.combo })
    // only the whole combo counts: the right equipment type but one pallet short is a miss
    const twoPallets = combo({ pallet: 2 })
    expect(answerEntry({ ...makeLogEntry(p, {}), predicted: combo({ pallet: 1 }) }, twoPallets).status).toBe('corrected')
  })

  it('spot-checks about 1 in 10', () => {
    expect(shouldSpotCheck(() => 0.05)).toBe(true)
    expect(shouldSpotCheck(() => 0.5)).toBe(false)
  })
})

describe('size source metrics', () => {
  it('reports share, mean confidence and correction rate per source', () => {
    const lot = (src: string, conf: number, corrected: boolean) => ({ lot: '1', size: 'M' as const, guessed: false, corrected, title: '', src, conf })
    const e = { ts: '', predicted: singleCombo('pallet'), actual: null, points: 0, note: '', lots: [lot('package', 0.95, false), lot('package', 0.95, true), lot('keyword', 0.3, true), lot('keyword', 0.3, false)] }
    const m = sourceMetrics([e])
    expect(m.find(x => x.src === 'package')).toMatchObject({ lots: 2, share: 0.5, correctionRate: 0.5 })
    expect(m.find(x => x.src === 'package')!.meanConf).toBeCloseTo(0.95)
    expect(m.find(x => x.src === 'keyword')!.meanConf).toBeCloseTo(0.3)
  })
})

describe('field-trial timing', () => {
  const p = plan(parseLots('22r Chrome Shelving\n1338 9 ft Tree'))

  it('logs scan time and fixes per pickup, and exports them', () => {
    const e = makeLogEntry(p, {}, null, '', { scanMs: 4321.6, fixes: 2 })
    expect(e).toMatchObject({ scanMs: 4322, fixes: 2 })
    const [head, row] = toCsv([e]).split('\n').map(r => r.split(','))
    expect(row[head.indexOf('scan_ms')]).toBe('4322')
    expect(row[head.indexOf('fixes')]).toBe('2')
  })

  it('leaves scan time out when lots were typed', () => {
    const e = makeLogEntry(p, {}, null, '', { fixes: 0 })
    expect('scanMs' in e).toBe(false)
    expect(e.fixes).toBe(0)
  })
})

describe('re-trip answer', () => {
  it('exports yes/no, blank when not answered', () => {
    const p = plan(parseLots('22r Chrome Shelving'))
    const e = makeLogEntry(p, {})
    const col = (x: typeof e) => { const [h, r] = toCsv([x]).split('\n').map(l => l.split(',')); return r[h.indexOf('retrip')] }
    expect(col(e)).toBe('')
    expect(col({ ...e, retrip: true })).toBe('true')
    expect(col({ ...e, retrip: false })).toBe('false')
  })
})

describe('log storage helpers', () => {
  const entry = (ts: string) => ({ ts, predicted: 'hand' as const, actual: null, points: 1, note: '', lots: [] })
  const DAY = 86_400_000

  it('migrates old entries without duplicating any', () => {
    const merged = mergeLog([entry('2026-12-02'), entry('2026-12-01')], [entry('2026-12-01'), entry('2026-11-30')])
    expect(merged.map(e => e.ts)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02'])
  })

  it('reminds to export after 7 days with new entries', () => {
    const now = Date.parse('2026-12-20T12:00:00Z')
    const log = [entry('2026-12-01T10:00:00Z'), entry('2026-12-15T10:00:00Z')]
    expect(exportOverdue([], null, now)).toBeNull()
    expect(exportOverdue(log, null, now)).toBe(19)                          // never exported
    expect(exportOverdue(log, '2026-12-14T00:00:00Z', now)).toBeNull()     // 6 days ago
    expect(exportOverdue(log, '2026-12-10T00:00:00Z', now)).toBe(10)       // 10 days, new entries since
    expect(exportOverdue(log, '2026-12-16T00:00:00Z', now + 30 * DAY)).toBeNull() // nothing new since
  })
})

describe('trial stats', () => {
  const lot = (src?: string) => ({ lot: '1', size: 'M' as const, guessed: false, corrected: false, title: '', src })
  const e = (ts: string, x: Partial<LogEntry>): LogEntry => ({ ts, predicted: combo({ pallet: 1, ucart: 1 }), actual: null, status: 'unconfirmed', points: 0, note: '', lots: [], ...x })

  it('summarises pickups, accuracy, re-trips, scan time, fixes and size sources', () => {
    const s = trialStats([
      e('2026-12-03', { actual: combo({ pallet: 1, ucart: 1 }), status: 'confirmed', scanMs: 9000, fixes: 1, retrip: false, lots: [lot('package'), lot('keyword')] }),
      e('2026-12-01', { actual: combo({ pallet: 1 }), status: 'corrected', scanMs: 3000, fixes: 0, retrip: true, lots: [lot()] }),
      e('2026-12-02', { scanMs: 5000, fixes: 2, lots: [lot('title'), lot('vision')] }),
      e('2026-12-04', { fixes: 3 }), // typed: no scan time
    ])
    expect(s).toMatchObject({
      since: '2026-12-01', pickups: 4, decided: 2, correct: 1, retripAnswered: 2, retrips: 1,
      scanned: 3, medianScanMs: 5000, fixesLogged: 4, avgFixes: 1.5, lots: 5, catalogLots: 3, keywordLots: 2,
    })
  })

  it('is empty-safe', () => {
    expect(trialStats([])).toMatchObject({ since: null, pickups: 0, medianScanMs: null, avgFixes: null })
  })
})

describe('log migration: single tiers (and flat carts) -> combos', () => {
  const old = (predicted: string, actual: string | null, status: string) =>
    ({ ts: '2026-12-01', predicted, actual, status, points: 12, note: '', lots: [] }) as unknown as LogEntry

  it('turns old single values into one-unit combos; flat becomes a pallet; originals kept', () => {
    const { entries, changed } = migrateLog([
      old('flat', 'flat', 'confirmed'),
      old('flat', 'pallet', 'corrected'),
      old('ucart', 'flat', 'corrected'),
      old('flat', null, 'unconfirmed'),
      old('heavy', 'hand', 'corrected'),
    ])
    expect(changed).toBe(true)
    expect(entries.map(e => [comboLabel(e.predicted), e.actual && comboLabel(e.actual), e.status])).toEqual([
      ['Pallet', 'Pallet', 'confirmed'],
      ['Pallet', 'Pallet', 'confirmed'], // flat suggested, pallet used: the same equipment now
      ['U-boat', 'Pallet', 'corrected'],
      ['Pallet', null, 'unconfirmed'],
      ['Electric jack', 'By hand', 'corrected'],
    ])
    expect(entries[0].migratedFrom).toEqual({ predicted: 'flat', actual: 'flat' })
    expect(entries[2].note).toBe('was: suggested ucart, used flat')
    expect(entries[3].note).toBe('was: suggested flat')
    expect(entries[4].note).toBe('') // only flat ones get a note
  })

  it('leaves combo entries alone', () => {
    const e = { ...old('ucart', 'ucart', 'confirmed'), predicted: combo({ ucart: 2 }), actual: combo({ ucart: 2 }) }
    const r = migrateLog([e])
    expect(r.changed).toBe(false)
    expect(r.entries[0]).toBe(e)
  })
})
