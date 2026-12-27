// Which scanned lots deserve a "Check" tag, and what the top alternative readings are.
// Pure (no tesseract import) so it can be unit tested.
import type { Lot } from './engine'

export interface OcrChoice { text: string; confidence: number }
export interface OcrWord { text: string; confidence: number; choices: OcrChoice[] }
export interface OcrLine { text: string; confidence: number; words: OcrWord[] }
export interface LotCheck { confidence: number; guesses: string[] } // guesses like "777o", "7770"

// A lot number read below this word confidence (0-100) gets a "Check" tag.
export const CHECK_BELOW = 75

// Structural subset of tesseract's Page, so this file doesn't depend on tesseract types.
interface PageLike {
  blocks: { paragraphs: { lines: { text: string; confidence: number; words: { text: string; confidence: number; choices?: OcrChoice[] }[] }[] }[] }[] | null
}

export function linesOf(page: PageLike): OcrLine[] {
  const out: OcrLine[] = []
  for (const b of page.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
    out.push({
      text: l.text,
      confidence: l.confidence,
      words: l.words.map(w => ({ text: w.text, confidence: w.confidence, choices: w.choices ?? [] })),
    })
  }
  return out
}

const LOT_TOKEN = /^(\d{1,5})(pp|os|ow|r|t|b|w|s|c|o)?$/
const clean = (s: string) => s.toLowerCase().replace(/[^0-9a-z]/g, '')
// Digits OCR commonly confuses with each other.
const DIGIT_SWAPS: Record<string, string[]> = {
  0: ['8'], 1: ['7'], 3: ['8'], 5: ['6'], 6: ['5', '8'], 7: ['1'], 8: ['0', '3', '6'],
}

// Top 2 alternative lot readings for an OCR token, best first, never equal to `current`.
// Order: the raw token itself (if the parser changed it), tesseract's own alternatives,
// o/s <-> 0/5 suffix swaps, then single-digit swaps.
export function guessesFor(token: string, current: string, choices: OcrChoice[] = []): string[] {
  const out: string[] = []
  const add = (s: string) => {
    const t = clean(s)
    if (t && t !== current && LOT_TOKEN.test(t) && !out.includes(t)) out.push(t)
  }
  add(token)
  for (const c of [...choices].sort((a, b) => b.confidence - a.confidence)) add(c.text)
  const m = clean(token).match(LOT_TOKEN)
  if (m) {
    const [, num, suf = ''] = m
    if (!suf && num.length > 2 && num.endsWith('0')) add(num.slice(0, -1) + 'o')
    if (!suf && num.length > 2 && num.endsWith('5')) add(num.slice(0, -1) + 's')
    if (suf === 'o') add(num + '0')
    if (suf === 's') add(num + '5')
    for (let i = 0; i < num.length; i++) {
      for (const r of DIGIT_SWAPS[num[i]] ?? []) add(num.slice(0, i) + r + num.slice(i + 1) + suf)
    }
  }
  return out.slice(0, 2)
}

// Low-confidence lots only. Confident lots (and lots not found in the OCR lines) are left out.
export function checkLots(lots: Lot[], lines: OcrLine[], below = CHECK_BELOW): Record<string, LotCheck> {
  const out: Record<string, LotCheck> = {}
  const first = (ln: OcrLine) => (ln.words[0] ? clean(ln.words[0].text) : '')
  const others = (l: Lot) => new Set(lots.filter(o => o !== l).map(o => o.lot))
  for (const l of lots) {
    // The parser may have turned an OCR "7770" into "777o", so accept that raw form too.
    const ocrForm = l.suffix === 'o' ? `${l.num}0` : l.suffix === 's' ? `${l.num}5` : l.lot
    const taken = others(l)
    const line =
      lines.find(ln => first(ln) === l.lot || first(ln) === ocrForm) ??
      lines.find(ln => first(ln).startsWith(String(l.num)) && !taken.has(first(ln)))
    if (!line) continue
    const w = line.words[0]
    if (w.confidence >= below) continue
    out[l.id] = { confidence: Math.round(w.confidence), guesses: guessesFor(w.text, l.lot, w.choices) }
  }
  return out
}
