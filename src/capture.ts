// Auto-capture rule for the live scanner (pure, no camera, so it can be unit tested).
import type { Lot } from './engine'

export const MIN_CONFIDENCE = 60

const hasTitle = (l: Lot) => /[a-z]{3,}/i.test(l.text)

// A stable key for the set of lots a pass found, or null if it isn't enough to capture:
// at least 2 lots, or 1 lot that has a title.
export function lotsKey(lots: Lot[]): string | null {
  if (lots.length === 0) return null
  if (lots.length === 1 && !hasTitle(lots[0])) return null
  return [...new Set(lots.map(l => l.lot))].sort().join(',')
}

// Feed each OCR pass in. Capture when the same qualifying lot set shows up in two
// passes in a row, each with average confidence >= MIN_CONFIDENCE.
// Pass the returned `candidate` back in as `prev` on the next pass.
export function nextCapture(prev: string | null, lots: Lot[], confidence: number) {
  const candidate = confidence >= MIN_CONFIDENCE ? lotsKey(lots) : null
  return { candidate, capture: candidate !== null && candidate === prev }
}
