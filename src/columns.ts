// Column-aware parsing of a scanned pick sheet, from tesseract's word boxes.
//
// A new lot starts ONLY where a lot-number token sits in the Lot # column. Every other word
// is assigned to the lot whose row band it falls in, by y position, and to a column by x
// position: Title and Description build the lot's text, Qty becomes its quantity, and
// Charge/Amount columns are ignored. Numbers in the Title/Description columns (sizes, model
// numbers) can therefore never become lots.
//
// The output is plain text, one line per row ("896 AirGuard Underlayment 300 sq ft" then the
// qty on its own line), which goes through the normal parseLots() so auction headers, qty,
// OCR suffix fixes and de-duping all still apply. Only auction header lines are kept from
// above the "Lot #" header row, so the customer block never reaches the text.
import { isAuctionHeaderLine, isJunkLine } from './engine'
import type { Bbox, OcrLine } from './ocrcheck'

export interface PageWord { text: string; confidence: number; bbox: Bbox }
export interface Range { x0: number; x1: number }
export interface Layout {
  source: 'header' | 'inferred'
  lot: Range
  title: Range
  desc?: Range
  qty?: Range
  headerBottom?: number // y below the header row; everything above it is ignored
}
export interface Row { lot: string; title: string; desc: string; qty?: number; header?: boolean; y: number }
export interface ColumnParse { layout: Layout; rows: Row[]; text: string }

export const COLUMN_PAD = 15 // px tolerance around a column's edges
const LOT_TOKEN = /^\d{1,5}[a-z]{0,2}$/i
// Lines that only appear once, after the last lot. (Not "Hammer Price": that repeats per lot.)
export const FOOTER = /lot total|tax total|subtotal|balance\s*(due|[:$])|settlement|receipt|amount due|grand total|total due/i

const clean = (s: string) => s.replace(/[^0-9a-z#]/gi, '')
// A lot number as printed: "1076", "225r", "64pp" (a trailing period/comma from OCR is allowed).
// "$128.00" or "70-105-300" are not lot tokens even though their digits would be.
const isLotToken = (s: string) => LOT_TOKEN.test(s.trim().replace(/[.,:;]$/, ''))
const cx = (w: PageWord) => (w.bbox.x0 + w.bbox.x1) / 2
const cy = (w: { bbox: Bbox }) => (w.bbox.y0 + w.bbox.y1) / 2
const hgt = (w: { bbox: Bbox }) => w.bbox.y1 - w.bbox.y0
const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}
const inRange = (x: number, r?: Range) => !!r && x >= r.x0 && x < r.x1

export function wordsOf(lines: OcrLine[]): PageWord[] {
  const out: PageWord[] = []
  for (const l of lines) for (const w of l.words) if (w.bbox && w.text.trim()) out.push({ text: w.text, confidence: w.confidence, bbox: w.bbox })
  return out
}

// Locate the columns from the header row ("Lot #", "Title", "Description", "Qty", "Charge"),
// or infer the lot column as the leftmost cluster of lot-number-looking tokens.
export function findLayout(words: PageWord[]): Layout | null {
  const is = (w: PageWord, re: RegExp) => re.test(clean(w.text))
  for (const L of words.filter(w => is(w, /^lot#?$/i))) {
    const sameRow = (w: PageWord) => Math.abs(cy(w) - cy(L)) < hgt(L) * 1.2
    const right = (w: PageWord, of: PageWord) => w.bbox.x0 > of.bbox.x0
    const title = words.find(w => is(w, /^title$/i) && sameRow(w) && right(w, L))
    if (!title) continue
    const desc = words.find(w => is(w, /^description$/i) && sameRow(w) && right(w, title))
    const qty = words.find(w => is(w, /^qty/i) && sameRow(w) && right(w, desc ?? title))
    const stop = words
      .filter(w => is(w, /^(charge|amount|price|total)/i) && sameRow(w) && right(w, qty ?? desc ?? title))
      .sort((a, b) => a.bbox.x0 - b.bbox.x0)[0]
    const edge = (w?: PageWord) => (w ? w.bbox.x0 - COLUMN_PAD : Infinity)
    const headerBottom = Math.max(...words.filter(sameRow).map(w => w.bbox.y1))
    return {
      source: 'header',
      lot: { x0: edge(L), x1: edge(title) },
      title: { x0: edge(title), x1: edge(desc ?? qty ?? stop) },
      desc: desc && { x0: edge(desc), x1: edge(qty ?? stop) },
      qty: qty && { x0: edge(qty), x1: edge(stop) },
      headerBottom,
    }
  }

  // No header row: the lot column is the leftmost cluster of lot-number tokens.
  const toks = words.filter(w => isLotToken(w.text)).sort((a, b) => a.bbox.x0 - b.bbox.x0)
  if (!toks.length) return null
  const groups: PageWord[][] = []
  for (const t of toks) {
    const g = groups[groups.length - 1]
    if (g && t.bbox.x0 - g[g.length - 1].bbox.x0 <= 20) g.push(t)
    else groups.push([t])
  }
  const g = groups.find(x => x.length >= 2) ?? groups[0]
  const x0 = g[0].bbox.x0, x1 = g[g.length - 1].bbox.x0
  return {
    source: 'inferred',
    lot: { x0: x0 - COLUMN_PAD, x1: x1 + COLUMN_PAD },
    title: { x0: x1 + COLUMN_PAD, x1: Infinity },
  }
}

// Join words into reading order: visual lines top to bottom, words left to right.
function joinWords(ws: PageWord[]): string {
  if (!ws.length) return ''
  const h = median(ws.map(hgt)) || 10
  const sorted = [...ws].sort((a, b) => cy(a) - cy(b))
  const lines: PageWord[][] = []
  for (const w of sorted) {
    const cur = lines[lines.length - 1]
    if (cur && cy(w) - cy(cur[0]) < h * 0.6) cur.push(w)
    else lines.push([w])
  }
  return lines.map(l => l.sort((a, b) => a.bbox.x0 - b.bbox.x0).map(w => w.text).join(' ')).join(' ')
}

type Start = { y: number; token?: PageWord; headerText?: string }

export function parseColumns(lines: OcrLine[]): ColumnParse | null {
  const words = wordsOf(lines)
  const layout = findLayout(words)
  if (!layout) return null

  const lineBox = (l: OcrLine) => {
    const bs = l.words.filter(w => w.bbox).map(w => w.bbox!)
    return bs.length ? { y0: Math.min(...bs.map(b => b.y0)), y1: Math.max(...bs.map(b => b.y1)) } : null
  }
  const below = (y: number) => layout.headerBottom === undefined || y > layout.headerBottom

  // Row starts: lot tokens in the lot column, plus auction header lines anywhere in the body.
  const starts: Start[] = []
  const headerLines = new Set<OcrLine>()
  for (const l of lines) {
    const b = lineBox(l)
    if (b && isAuctionHeaderLine(l.text)) { headerLines.add(l); starts.push({ y: b.y0, headerText: l.text.trim() }) }
  }
  // wordsOf() copies words but keeps their bbox objects, so match header words by bbox.
  const headerBox = new Set([...headerLines].flatMap(l => l.words.map(w => w.bbox)))
  const junkBox = new Set<unknown>()
  // End-of-table lines (Lot Total, Subtotal, Balance Due...) end the last row and no lot can
  // start below them. Per-lot receipt lines ("Hammer Price $12.00" under EVERY lot, "Buyer's
  // Premium") must NOT end the table: they are only left out of the row text.
  const stops = lines.filter(l => FOOTER.test(l.text))
    .map(lineBox).filter((b): b is { y0: number; y1: number } => !!b && below(b.y0)).map(b => b.y0)
  const footerY = stops.length ? Math.min(...stops) : Infinity
  for (const l of lines) {
    if (!FOOTER.test(l.text) && isJunkLine(l.text) && !isAuctionHeaderLine(l.text)) for (const w of l.words) junkBox.add(w.bbox)
  }

  for (const w of words) {
    if (!below(cy(w)) || headerBox.has(w.bbox) || junkBox.has(w.bbox) || w.bbox.y0 >= footerY) continue
    if (inRange(w.bbox.x0, layout.lot) && isLotToken(w.text)) starts.push({ y: w.bbox.y0, token: w })
  }
  // Header lines above the table (e.g. "1120 HOME IMPROVEMENT" above "Lot #") are kept too.
  starts.sort((a, b) => a.y - b.y)

  const h = median(words.map(hgt)) || 10
  const gaps = starts.slice(1).map((s, i) => s.y - starts[i].y).filter(g => g > h)
  const rowH = median(gaps) || h * 3

  const rows: Row[] = []
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i]
    if (s.headerText) { rows.push({ lot: '', title: s.headerText, desc: '', header: true, y: s.y }); continue }
    const top = s.y - h * 0.5
    const nextY = starts[i + 1]?.y ?? s.y + Math.max(rowH * 1.5, h * 3)
    const stopY = stops.filter(y => y > s.y + h * 0.5).sort((a, b) => a - b)[0] ?? Infinity
    const bottom = Math.min(nextY - h * 0.5, stopY - h * 0.25)
    const tok = s.token!
    let lot = clean(tok.text)
    const title: PageWord[] = [], desc: PageWord[] = []
    let qty: number | undefined
    for (const w of words) {
      if (w === tok || headerBox.has(w.bbox) || junkBox.has(w.bbox) || cy(w) < top || cy(w) >= bottom) continue
      const x = cx(w)
      if (inRange(w.bbox.x0, layout.lot)) {
        // A suffix OCR split off the number ("225" "r") sits right next to it.
        if (/^[a-z]{1,2}$/i.test(w.text) && /^\d+$/.test(lot) && Math.abs(cy(w) - cy(tok)) < h * 0.6) lot += w.text.toLowerCase()
        continue
      }
      if (inRange(x, layout.qty)) { const n = parseInt(clean(w.text), 10); if (qty === undefined && n > 0) qty = n; continue }
      if (inRange(x, layout.desc)) { desc.push(w); continue }
      if (inRange(x, layout.title)) title.push(w)
      // anything else (Charge, Amount, margins) is ignored
    }
    rows.push({ lot, title: joinWords(title), desc: joinWords(desc), qty, y: s.y })
  }

  const text = rows
    .map(r => (r.header ? r.title : [`${r.lot} ${r.title} ${r.desc}`.replace(/\s+/g, ' ').trim(), r.qty ? String(r.qty) : ''].filter(Boolean).join('\n')))
    .join('\n')
  return { layout, rows, text }
}

// Text for parseLots from an OCR result: column-aware when word boxes are available.
export function pageText(ocr: { text: string; lines: OcrLine[] }): string {
  const hasBoxes = ocr.lines.some(l => l.words.some(w => w.bbox))
  return (hasBoxes && parseColumns(ocr.lines)?.text) || (hasBoxes ? '' : ocr.text)
}
