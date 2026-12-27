import { describe, expect, it } from 'vitest'
import { parseLots, plan } from './engine'
import { checkLots, guessesFor, type OcrLine } from './ocrcheck'
import { answerEntry, isDecided, makeLogEntry, shouldSpotCheck, toCsv } from './log'

const line = (text: string, firstConf: number, choices: { text: string; confidence: number }[] = []): OcrLine => {
  const [first, ...rest] = text.split(' ')
  return {
    text, confidence: firstConf,
    words: [{ text: first, confidence: firstConf, choices }, ...rest.map(w => ({ text: w, confidence: 95, choices: [] }))],
  }
}

describe('Check tags (low-confidence lots only)', () => {
  const text = '22r Chrome Shelving\n1338 9 ft Tree'
  const lots = parseLots(text)

  it('confident lots never get a Check tag', () => {
    expect(checkLots(lots, [line('22r Chrome Shelving', 96), line('1338 9 ft Tree', 91)])).toEqual({})
  })

  it('a low-confidence lot gets a tag with its confidence and top 2 guesses', () => {
    const c = checkLots(lots, [line('22r Chrome Shelving', 96), line('1338 9 ft Tree', 52, [{ text: '1388', confidence: 40 }])])
    expect(Object.keys(c)).toEqual(['1338'])
    expect(c['1338'].confidence).toBe(52)
    expect(c['1338'].guesses).toHaveLength(2)
    expect(c['1338'].guesses[0]).toBe('1388') // tesseract's own alternative ranks first
  })

  it('offers the raw reading when the parser changed it (7770 -> 777o)', () => {
    const l = parseLots('777w Blinds\n7770 White Blinds')
    const c = checkLots(l, [line('777w Blinds', 95), line('7770 White Blinds', 60)])
    expect(c['777o'].guesses[0]).toBe('7770')
  })

  it('guesses are valid lot numbers and never the current reading', () => {
    for (const g of guessesFor('7770', '7770')) expect(g).toMatch(/^\d{1,5}(pp|os|ow|r|t|b|w|s|c|o)?$/)
    expect(guessesFor('7770', '7770')).not.toContain('7770')
    expect(guessesFor('7770', '7770')[0]).toBe('777o')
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
    expect(makeLogEntry(p, {}, 'pallet')).toMatchObject({ status: 'corrected', actual: 'pallet' })
    expect(answerEntry(makeLogEntry(p, {}), p.tier)).toMatchObject({ status: 'confirmed', actual: p.tier })
  })

  it('spot-checks about 1 in 10', () => {
    expect(shouldSpotCheck(() => 0.05)).toBe(true)
    expect(shouldSpotCheck(() => 0.5)).toBe(false)
  })
})
