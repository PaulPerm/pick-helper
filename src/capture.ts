// Auto-capture rule for the live scanner (pure, no camera, so it can be unit tested).
import type { Lot } from './engine'

export const MIN_CONFIDENCE = 60

const hasTitle = (l: Lot) => /[a-z]{3,}/i.test(l.text)

// A stable key for the set of lots a pass found, or null if it isn't enough to capture:
// at least 2 lots, or 1 lot that has a title.
export function lotsKey(lots: Lot[]): string | null {
  if (lots.length === 0) return null
  if (lots.length === 1 && !hasTitle(lots[0])) return null
  return [...new Set(lots.map(l => l.id))].sort().join(',')
}

// Feed each OCR pass in. Capture when the same qualifying lot set shows up in two
// passes in a row, each with average confidence >= MIN_CONFIDENCE.
// Pass the returned `candidate` back in as `prev` on the next pass.
export function nextCapture(prev: string | null, lots: Lot[], confidence: number) {
  const candidate = confidence >= MIN_CONFIDENCE ? lotsKey(lots) : null
  return { candidate, capture: candidate !== null && candidate === prev }
}

// Extra conditions before an auto-capture fires, so it never grabs the first row while the
// phone is still moving down the sheet:
// - at least as many lots as "Hammer Price" lines in view (each lot row has one),
// - no new lot has appeared for SETTLE_MS,
// - never a single lot when there are more lot-like rows below it.
export const SETTLE_MS = 600

export interface FrameInfo { lots: number; hammerRows: number; rowsBelowSingle: number; msSinceGrowth: number }

export function frameReady(f: FrameInfo): boolean {
  if (f.lots < f.hammerRows) return false
  if (f.msSinceGrowth < SETTLE_MS) return false
  if (f.lots === 1 && f.rowsBelowSingle > 0) return false
  return true
}

export const countHammerRows = (lines: { text: string }[]) => lines.filter(l => /hammer\s*price/i.test(l.text)).length

// With exactly one lot read, how many lines below it start with something lot-like
// (a number, maybe with a suffix) - i.e. rows the OCR saw but didn't read as lots.
export function rowsBelow(lines: { text: string; words: { text: string; bbox?: { y0: number; y1: number } }[] }[], lotText: string): number {
  const first = (l: { words: { text: string }[] }) => l.words[0]?.text.replace(/[^0-9a-z]/gi, '') ?? ''
  const own = lines.find(l => first(l) === lotText)
  const y = own?.words[0]?.bbox?.y1
  if (y === undefined) return 0
  return lines.filter(l => l !== own && (l.words[0]?.bbox?.y0 ?? -1) > y && /^\d{1,5}[a-z]{0,2}$/i.test(first(l))).length
}
