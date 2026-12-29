// Which scanned lots deserve a "Check" tag, and what the top alternative readings are.
// Pure (no tesseract import) so it can be unit tested.
import { lotContext, needsCheck, suggestLotCandidates, type Lot } from './engine'

export interface Bbox { x0: number; y0: number; x1: number; y1: number }
export interface OcrWord { text: string; confidence: number; bbox?: Bbox }
export interface OcrLine { text: string; confidence: number; words: OcrWord[] }
export interface LotCheck { confidence: number; guesses: string[] } // best first, e.g. ["225r", "2251"]

// Structural subset of tesseract's Page, so this file doesn't depend on tesseract types.
interface PageLike {
  blocks: { paragraphs: { lines: { text: string; confidence: number; words: { text: string; confidence: number; bbox: Bbox }[] }[] }[] }[] | null
}

export function linesOf(page: PageLike): OcrLine[] {
  const out: OcrLine[] = []
  for (const b of page.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
    out.push({
      text: l.text,
      confidence: l.confidence,
      words: l.words.map(w => ({ text: w.text, confidence: w.confidence, bbox: w.bbox })),
    })
  }
  return out
}

const LOT_TOKEN = /^(\d{1,5})(pp|pl|os|ow|ss|r|t|b|w|s|c|o|l)?$/
const clean = (s: string) => s.toLowerCase().replace(/[^0-9a-z]/g, '')
// Last resort only: digits OCR commonly confuses with each other.
const DIGIT_SWAPS: Record<string, string[]> = {
  0: ['8'], 1: ['7'], 3: ['8'], 5: ['6'], 6: ['5', '8'], 7: ['1'], 8: ['0', '3', '6'],
}

// Pure digit swaps (e.g. 1338 -> 1388). Only used when no suffix reading is plausible.
export function digitSwaps(token: string): string[] {
  const m = clean(token).match(LOT_TOKEN)
  if (!m) return []
  const [, num, suf = ''] = m
  const out: string[] = []
  for (let i = 0; i < num.length; i++) {
    for (const r of DIGIT_SWAPS[num[i]] ?? []) out.push(num.slice(0, i) + r + num.slice(i + 1) + suf)
  }
  return out
}

// The OCR line a lot came from (its first word is the lot number as read).
export function lineForLot(l: Lot, lots: Lot[], lines: OcrLine[]): OcrLine | undefined {
  const first = (ln: OcrLine) => (ln.words[0] ? clean(ln.words[0].text) : '')
  // The parser may have turned an OCR "7770" into "777o", so accept that raw form too.
  const ocrForm = l.suffix === 'o' ? `${l.num}0` : l.suffix === 's' ? `${l.num}5` : l.lot
  const taken = new Set(lots.filter(o => o !== l).map(o => o.lot))
  return lines.find(ln => first(ln) === l.lot || first(ln) === ocrForm) ??
    lines.find(ln => first(ln).startsWith(String(l.num)) && !taken.has(first(ln)))
}

// Lots to tag "Check", with their top 2 readings. Confident, unambiguous lots are left out.
// `lots` is the whole sheet (used as context); `only` limits which lot ids are checked.
export function checkLots(lots: Lot[], lines: OcrLine[], only?: string[]): Record<string, LotCheck> {
  const out: Record<string, LotCheck> = {}
  for (const l of lots) {
    if (only && !only.includes(l.id)) continue
    const line = lineForLot(l, lots, lines)
    if (!line) continue
    const w = line.words[0]
    const raw = clean(w.text)
    const cands = suggestLotCandidates(raw, lotContext(l, lots))
    if (!needsCheck(raw, w.confidence, cands)) continue
    const guesses = cands.map(c => c.lot)
    if (guesses.length < 2) for (const g of digitSwaps(raw)) if (!guesses.includes(g)) guesses.push(g)
    out[l.id] = { confidence: Math.round(w.confidence), guesses: guesses.slice(0, 2) }
  }
  return out
}
