// Catalog-mode scan pipeline: when a catalog is downloaded, the camera only has to read LOT
// NUMBERS. Titles come from the catalog, never from OCR. Shared by the phone (canvas crops, see
// useLiveScan.ts) and the Node fixture test (sharp crops), so both run the same logic.
//
// 1. locate(): read the frame small with the main worker to find the columns (the "Lot #" /
//    "Title" / "Qty" header words, or the lot-token column), auction header lines, the footer and
//    the number of "Hammer Price" rows.
// 2. readLotColumn(): crop the Lot # column, upscale it (>= 2x), read it with the column worker
//    (whitelist = lot characters, PSM 6; PSM 11 again if rows are missing).
//    readQty(): the Qty column the same way: one number per row, used to count rows.
// 3. catalogRead(): every token must snap to a lot of the sheet's auction catalog, or it is
//    dropped. Rows seen vs lots kept gives "N lots not read" instead of a guess.
import { COLUMN_PAD, findLayout, FOOTER, wordsOf, type PageWord } from '../columns'
import { isAuctionHeaderLine, parseLots, RULES, suggestLotCandidates, type Lot } from '../engine'
import type { CatalogIndex } from '../enrich/snap'
import type { CatalogLot } from '../enrich/types'
import type { OcrLine } from '../ocrcheck'

export interface Rect { x: number; y: number; w: number; h: number } // frame pixels
export interface OcrRead { text: string; confidence: number; lines: OcrLine[] }

// What the pipeline needs from the platform: a frame it can crop and scale, and two readers.
export interface Imaging<I = unknown> {
  width: number
  height: number
  crop(rect: Rect, scale: number): Promise<I> // grayscale crop, scaled by `scale`
}
export type Psm = 6 | 7 | 11 // single block | single line | sparse text
export interface Readers<I = unknown> {
  main: (img: I) => Promise<OcrRead>              // full English, for locate()
  column: (img: I, psm: Psm) => Promise<OcrRead>  // lot characters only
}

// Characters a lot number (digits + suffix) can contain, both cases.
export const COLUMN_CHARS = '0123456789prtbwsocaplPRTBWSOCAPL'

export type Span = [number, number] // fractions of the frame (0..1)
export interface HeaderBand { y0: number; y1: number; auction: string; line: string } // fractions
export interface ColumnCache {
  lot: Span
  qty?: Span
  top: number          // below the table header row, at the Lot # column
  qtyTop?: number      // the same at the Qty column (a tilted sheet's header row isn't level)
  bottom: number       // above the footer (Lot Total...) or the frame bottom
  headers: HeaderBand[] // auction header lines (they cross the lot column)
  hammerRows: number   // "Hammer Price" lines in view = lot rows in view
  textH: number        // median word height, fraction of frame height
  skew: number         // x drift per px of y (a tilted sheet), from the lot tokens' left edges
}

export const SCAN = {
  locateWidth: 1000,   // px wide for the locate pass
  targetTextPx: 34,    // upscale crops so text is about this tall
  minScale: 2,         // always at least 2x
  maxScale: 3,
  lineScale: 3,        // a row read on its own: >= 3x
  lineScales: [3, 2],  // each lot line is re-read at these sizes (x text-size factor)
  lineTextPx: 40,
  stablePasses: 2,     // same lot set on this many passes in a row (and no rows missing) -> capture
  forcePasses: 4,      // ... or this many even if rows are missing (the picker types them)
}

const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0)
const now = () => performance.now()

// Map a read of a crop back to frame pixels.
function toFrame(r: OcrRead, rect: Rect, scale: number): OcrRead {
  const m = (b?: { x0: number; y0: number; x1: number; y1: number }) => b && ({
    x0: rect.x + b.x0 / scale, x1: rect.x + b.x1 / scale, y0: rect.y + b.y0 / scale, y1: rect.y + b.y1 / scale,
  })
  return { ...r, lines: r.lines.map(l => ({ ...l, words: l.words.map(w => ({ ...w, bbox: m(w.bbox) })) })) }
}

const lineBox = (l: OcrLine) => {
  const bs = l.words.flatMap(w => (w.bbox ? [w.bbox] : []))
  return bs.length ? { y0: Math.min(...bs.map(b => b.y0)), y1: Math.max(...bs.map(b => b.y1)) } : null
}

// ---------- 1. locate the columns ----------

export async function locate<I>(img: Imaging<I>, readers: Readers<I>): Promise<{ cache: ColumnCache | null; ms: number }> {
  const t = now()
  const scale = Math.min(1, SCAN.locateWidth / img.width)
  const rect = { x: 0, y: 0, w: img.width, h: img.height }
  const r = toFrame(await readers.main(await img.crop(rect, scale)), rect, scale)
  return { cache: cacheFrom(r.lines, img.width, img.height), ms: Math.round(now() - t) }
}

const LOTISH = /^\d{1,5}[a-z]{0,2}[.,]?$/i

// Lot numbers are left-aligned: the drift of their left edges down the page is the tilt.
function skewOf(toks: PageWord[], h: number): number {
  const slopes: number[] = []
  for (let i = 0; i < toks.length; i++) for (let j = i + 1; j < toks.length; j++) {
    const dy = toks[j].bbox.y0 - toks[i].bbox.y0
    if (Math.abs(dy) > h * 3) slopes.push((toks[j].bbox.x0 - toks[i].bbox.x0) / dy)
  }
  const m = median(slopes)
  return Math.abs(m) < 0.05 ? m : 0
}

export function cacheFrom(lines: OcrLine[], W: number, H: number): ColumnCache | null {
  const words: PageWord[] = wordsOf(lines)
  const layout = findLayout(words)
  if (!layout) return null
  const fx = (x: number) => Math.max(0, Math.min(1, x / W)), fy = (y: number) => Math.max(0, Math.min(1, y / H))
  const h = median(words.map(w => w.bbox.y1 - w.bbox.y0)) || 12
  // An inferred lot column ends where its widest token ends (findLayout only knows token starts).
  let lotX1 = layout.lot.x1
  if (layout.source === 'inferred') {
    const toks = words.filter(w => LOTISH.test(w.text.trim()) && w.bbox.x0 >= layout.lot.x0 && w.bbox.x0 <= layout.lot.x1)
    lotX1 = Math.max(lotX1, ...toks.map(w => w.bbox.x1 + h * 0.6))
  }
  const below = (y: number) => layout.headerBottom === undefined || y > layout.headerBottom
  const footers = lines.filter(l => FOOTER.test(l.text)).map(lineBox).filter((b): b is { y0: number; y1: number } => !!b && below(b.y0))
  // The header row's bottom over one column: the header words in that column ("Lot #", "Qty").
  const headerY = layout.headerBottom
  const colTop = (x0: number, x1: number) => {
    if (headerY === undefined) return 0
    const ws = words.filter(w => w.bbox.y1 <= headerY + 1 && w.bbox.y1 > headerY - h * 2.5 && w.bbox.x0 >= x0 - h && w.bbox.x0 < x1)
    return ws.length ? Math.max(...ws.map(w => w.bbox.y1)) : headerY
  }
  const headers: HeaderBand[] = []
  for (const l of lines) {
    const b = lineBox(l)
    const text = l.text.trim()
    if (!b || !isAuctionHeaderLine(text)) continue
    headers.push({ y0: fy(b.y0 - h * 0.3), y1: fy(b.y1 + h * 0.3), auction: text.match(/(\d{3,5})/)![1], line: text })
  }
  return {
    lot: [fx(layout.lot.x0), fx(Math.min(lotX1, layout.title.x0 + h))],
    // Qty starts at the header word itself: description text can run up to it.
    qty: layout.qty && [fx(layout.qty.x0 + COLUMN_PAD - h * 0.3), fx(Number.isFinite(layout.qty.x1) ? layout.qty.x1 : layout.qty.x0 + h * 4)],
    top: fy(colTop(layout.lot.x0, Math.min(lotX1, layout.title.x0))),
    qtyTop: layout.qty && fy(colTop(layout.qty.x0, layout.qty.x1)),
    bottom: footers.length ? fy(Math.min(...footers.map(b => b.y0))) : 1,
    headers,
    hammerRows: lines.filter(l => /hammer\s*price/i.test(l.text) && (lineBox(l)?.y0 ?? 0) > (layout.headerBottom ?? -1)).length,
    textH: fy(h),
    skew: skewOf(words.filter(w => LOTISH.test(w.text.trim()) && w.bbox.x0 >= layout.lot.x0 - h && w.bbox.x0 <= lotX1), h),
  }
}

// ---------- 2. read columns ----------

const colRect = (c: ColumnCache, s: Span, W: number, H: number, padLeft = true, top = c.top): Rect => {
  const pad = c.textH * H * 0.5
  const y = Math.max(0, top * H), y1 = Math.min(H, c.bottom * H + pad / 2)
  const x = Math.max(0, s[0] * W - (padLeft ? pad : 0)), x1 = Math.min(W, s[1] * W + pad)
  // a tilted column drifts sideways down the crop: widen it on that side
  const drift = (c.skew ?? 0) * (y1 - y)
  const xa = Math.max(0, x + Math.min(0, drift)), xb = Math.min(W, x1 + Math.max(0, drift))
  return { x: xa, y, w: Math.max(1, xb - xa), h: Math.max(1, y1 - y) }
}
// One row's piece of a column: the column as it is at the header row, shifted by the tilt.
const rowX = (c: ColumnCache, s: Span, W: number, H: number, y: number, padLeft = true) => {
  const pad = c.textH * H * 0.5
  const shift = (c.skew ?? 0) * (y - c.top * H)
  const x = Math.max(0, s[0] * W - (padLeft ? pad : 0) + shift), x1 = Math.min(W, s[1] * W + pad + shift)
  return { x, w: Math.max(1, x1 - x) }
}
const scaleFor = (c: ColumnCache, H: number) => Math.max(SCAN.minScale, Math.min(SCAN.maxScale, SCAN.targetTextPx / (c.textH * H)))

// One line of a column read. `alts`: the same row read again on its own (PSM 7, two sizes).
export interface ColLine { y: number; y0: number; y1: number; text: string; first: string; confidence: number; alts?: string[] }

async function readColumn<I>(img: Imaging<I>, readers: Readers<I>, c: ColumnCache, s: Span, psm: Psm, padLeft = true, top = c.top): Promise<ColLine[]> {
  const rect = colRect(c, s, img.width, img.height, padLeft, top)
  const scale = scaleFor(c, img.height)
  const r = toFrame(await readers.column(await img.crop(rect, scale), psm), rect, scale)
  return r.lines.flatMap(l => {
    const b = lineBox(l)
    const first = l.words.find(w => w.text.trim())
    return b && first ? [{ y: (b.y0 + b.y1) / 2, y0: b.y0, y1: b.y1, text: l.text.trim(), first: first.text.trim(), confidence: first.confidence }] : []
  })
}

// The Lot # column, PSM 6; when it gives fewer lot lines than `rowYs`, PSM 11 too, and any row
// PSM 6 missed is taken from it. A row still missing (its Qty was read, its lot wasn't) is read
// on its own at the Qty's height. Then every lot line is read again on its own (PSM 7, at two
// sizes): independent readings for catalogRead() to vote on.
// A lot-column line worth reading again: has a digit, or is a short token ("64r" can come out
// of the column read as "oar").
const lotish = (l: ColLine) => /\d/.test(l.first) || /^[0-9a-z]{2,6}$/i.test(l.first)

export async function readLotColumn<I>(img: Imaging<I>, readers: Readers<I>, c: ColumnCache, rowYs: number[] = [], rows = rowYs.length): Promise<{ lines: ColLine[]; ms: number; psm11: boolean }> {
  const t = now()
  const th = c.textH * img.height
  const gap = th * 0.7
  let lines = await readColumn(img, readers, c, c.lot, 6)
  const lotLines = (ls: ColLine[]) => ls.filter(lotish)
  let psm11 = false
  if (lotLines(lines).length < rows) {
    psm11 = true
    const sparse = await readColumn(img, readers, c, c.lot, 11)
    const extra = sparse.filter(s => lotish(s) &&!lines.some(l => Math.abs(l.y - s.y) < gap))
    lines = [...lines, ...extra].sort((a, b) => a.y - b.y)
  }
  const col = colRect(c, c.lot, img.width, img.height)
  const readLine = async (y0: number, y1: number, scale: number) => {
    // Not above the rule under the header row (a black bar garbles the first lot): it sits
    // between the header words and the first row, nearer the header.
    const top = c.top * img.height
    const y = Math.max(top + Math.max(0, y0 - top) * 0.6, y0 - th * 0.4), yEnd = Math.min(img.height, y1 + th * 0.4)
    const r = await readers.column(await img.crop({ ...rowX(c, c.lot, img.width, img.height, (y + yEnd) / 2), y, h: yEnd - y }, scale), 7)
    return r.text.trim().split(/\s+/)[0] ?? ''
  }
  for (const y of rowYs) {
    if (lotLines(lines).some(l => Math.abs(l.y - y) < gap)) continue
    const first = await readLine(y - th / 2, y + th / 2, SCAN.lineScale)
    if (/\d/.test(first)) lines = [...lines, { y, y0: y - th / 2, y1: y + th / 2, text: first, first, confidence: 0 }].sort((a, b) => a.y - b.y)
  }
  for (const l of lotLines(lines)) {
    l.alts = []
    for (const s of SCAN.lineScales) l.alts.push(await readLine(l.y0, l.y1, Math.max(s, Math.min(4, s * SCAN.lineTextPx / 3 / th))))
  }
  return { lines, ms: Math.round(now() - t), psm11 }
}

const qtyOf = (s: string) => {
  const m = s.match(/^[a-z]*(\d{1,3})$/i) // "or2": the end of a description that ran into the column
  const n = m ? parseInt(m[1], 10) : NaN
  return n > 0 ? n : undefined
}

// The Qty column: one small number per lot row (its positions also count and locate the rows).
export async function readQty<I>(img: Imaging<I>, readers: Readers<I>, c: ColumnCache): Promise<{ qty: { y: number; n: number }[]; ms: number }> {
  const t = now()
  if (!c.qty) return { qty: [], ms: 0 }
  const lines = await readColumn(img, readers, c, c.qty, 6, false, c.qtyTop)
  const qty = lines.flatMap(l => { const n = qtyOf(l.first); return n ? [{ y: l.y, n }] : [] })
  return { qty, ms: Math.round(now() - t) }
}

// On a tilted sheet a row's Qty sits higher or lower than its lot number. Measured directly:
// the median offset from each Qty line to the nearest lot line.
function qtyDy(qtyYs: number[], lotYs: number[], th: number): number {
  const d = qtyYs.flatMap(q => {
    const near = lotYs.reduce((a, b) => (Math.abs(b - q) < Math.abs(a - q) ? b : a), Infinity)
    return Math.abs(near - q) < th * 1.5 ? [q - near] : []
  })
  return median(d)
}

// The Qty cell of each lot row, read on its own (PSM 7, 3x). Used over the column read.
async function readQtyCells<I>(img: Imaging<I>, readers: Readers<I>, c: ColumnCache, ys: number[], dy: number): Promise<{ y: number; n: number }[]> {
  if (!c.qty) return []
  const th = c.textH * img.height
  const out: { y: number; n: number }[] = []
  for (const y of ys) {
    const yq = y + dy
    const y0 = Math.max(0, yq - th * 0.9), y1 = Math.min(img.height, yq + th * 0.9)
    const r = await readers.column(await img.crop({ ...rowX(c, c.qty, img.width, img.height, yq, false), y: y0, h: y1 - y0 }, SCAN.lineScale), 7)
    const n = qtyOf(r.text.trim().split(/\s+/)[0] ?? '')
    if (n) out.push({ y, n })
  }
  return out
}

// Both columns of one frame: Qty column (rows), Lot # column, then each row's Qty cell.
// Qty positions are returned in lot-row coordinates.
export async function readFrame<I>(img: Imaging<I>, readers: Readers<I>, c: ColumnCache) {
  const q = await readQty(img, readers, c)
  const t = now()
  const rows = c.hammerRows || q.qty.length
  const lot = await readLotColumn(img, readers, c, q.qty.map(x => x.y), rows)
  const t2 = now()
  const lotYs = lot.lines.filter(lotish).map(l => l.y)
  const dy = qtyDy(q.qty.map(x => x.y), lotYs, c.textH * img.height)
  const colQty = q.qty.map(x => ({ y: x.y - dy, n: x.n }))
  const cells = await readQtyCells(img, readers, c, lotYs, dy)
  const gap = c.textH * img.height * 0.7
  // per row: the cell read, else the column read
  const qty = [...cells, ...colQty.filter(x => !cells.some(cl => Math.abs(cl.y - x.y) < gap))]
  return { lines: lot.lines, qty, rows, psm11: lot.psm11, ms: { lot: Math.round(t2 - t), qty: q.ms + Math.round(now() - t2) } }
}

// ---------- 3. snap to the catalog ----------

// Letters OCR puts inside a number ("l076", "b4r"): fixed before the last digit; whatever
// follows the last digit is the suffix. A suffix letter then "1" is an "l" ("700p1" -> 700pl).
const IN_NUMBER: Record<string, string> = { l: '1', i: '1', o: '0', b: '6', s: '5', z: '2', g: '9' }
export function normalizeToken(raw: string): string | null {
  const s = raw.toLowerCase().replace(/[^0-9a-z]/g, '').replace(/([a-z])1$/, '$1l')
  const last = s.search(/\d(?!.*\d)/)
  if (last < 0) return null
  const num = s.slice(0, last + 1).replace(/[a-z]/g, ch => IN_NUMBER[ch] ?? ch).replace(/^[a-z]+/, '') // "c122r": row shading
  const m = (num + s.slice(last + 1)).match(/^(\d{1,5})([a-z]{0,2})$/)
  return m ? m[0] : null
}

// How far a read suffix is from a catalog suffix: 0 same, 1 one letter missing / extra / added
// (p -> pp, ss -> s, '' -> r), 1.5 one letter misread (r -> t), 2 otherwise.
function suffixCost(read: string, cat: string): number {
  if (read === cat) return 0
  if (!read || !cat) return 1
  if (cat.startsWith(read) || read.startsWith(cat)) return 1
  if (read.length === cat.length && [...read].filter((ch, i) => ch !== cat[i]).length === 1) return 1.5 // a misread letter (r / t)
  return 2
}

export type Snap =
  | { ok: true; lot: string; auction: string; from?: string; title: string }
  | { ok: false; why: string }

// Snap one lot token to the catalog of `auction` (or to any downloaded catalog when the auction
// isn't known). Exact match first; else the closest reading, but only if it is the ONLY closest
// one ("64" with both 64pp and 64r in the catalog is not guessed).
export function snapToken(raw: string, auction: string | undefined, idx: CatalogIndex): Snap {
  const tok = normalizeToken(raw)
  if (!tok) return { ok: false, why: 'not a lot number' }
  const scopes: [string, Map<string, CatalogLot>][] = auction && idx.byAuction.has(auction)
    ? [[auction, idx.byAuction.get(auction)!]]
    : auction ? [] : [...idx.byAuction]
  if (!scopes.length) return { ok: false, why: `auction ${auction} not downloaded` }
  const [, digits, suffix] = tok.match(/^(\d+)([a-z]*)$/)!
  const num = String(parseInt(digits, 10))

  const hits = new Map<string, { lot: string; auction: string; cost: number; title: string }>()
  const add = (lot: string, cost: number) => {
    for (const [a, m] of scopes) {
      const c = m.get(lot)
      const k = `${a}-${lot}`
      if (c && (!hits.has(k) || hits.get(k)!.cost > cost)) hits.set(k, { lot, auction: a, cost, title: c.title })
    }
  }
  add(`${num}${suffix}`, 0)
  // Same number, another suffix (dropped, extra or misread suffix letter).
  for (const [, m] of scopes) for (const lot of m.keys()) {
    const mm = lot.match(/^(\d+)([a-z]*)$/)
    if (mm && mm[1] === num && mm[2] !== suffix) add(lot, suffixCost(suffix, mm[2]))
  }
  // A suffix read as a digit ("2251" for 225r, "4807" for 480t).
  for (const c of suggestLotCandidates(tok)) if (!c.asRead && String(c.num) !== num) add(c.lot, 1)
  // An "o" / "s" suffix letter read as a digit in front of the last letter ("15300s" for
  // 1530os, "16755s" for 1675ss).
  if (num.endsWith('0') && /^[sw]?$/.test(suffix)) add(`${num.slice(0, -1)}o${suffix}`, 1)
  if (num.endsWith('5') && suffix === 's') add(`${num.slice(0, -1)}ss`, 1)

  const all = [...hits.values()]
  if (!all.length) return { ok: false, why: auction ? `not in catalog ${auction}` : 'not in any downloaded catalog' }
  const best = Math.min(...all.map(h => h.cost))
  if (best >= 2) return { ok: false, why: `not in catalog (closest: ${all.filter(h => h.cost === best).map(h => h.lot).slice(0, 3).join(', ')})` }
  const top = all.filter(h => h.cost === best)
  if (top.length > 1) return { ok: false, why: `could be ${top.map(h => h.lot).slice(0, 3).join(' or ')}` }
  const h = top[0]
  // A lone digit ("1" from a stroke or the edge of a shaded row) is only kept as an exact lot.
  if (h.cost && num.length < 2) return { ok: false, why: `too short to correct (${h.lot}?)` }
  return { ok: true, lot: h.lot, auction: h.auction, title: h.title, ...(h.lot !== tok || h.cost ? { from: raw } : {}) }
}

// Several readings of one row (column read + line re-reads) vote. A reading that matches a
// catalog lot exactly counts 1, one that needed a correction counts 0.6. The winner must beat
// every other lot; a tie (1255r / 1256r read equally often) is not guessed.
export function vote(snaps: Snap[]): Snap {
  const ok = snaps.filter((s): s is Extract<Snap, { ok: true }> => s.ok)
  // none snapped: say why for a reading that at least looked like a lot number
  if (!ok.length) return snaps.find(s => !s.ok && s.why !== 'not a lot number') ?? snaps[0] ?? { ok: false, why: 'nothing read' }
  const score = new Map<string, { s: Extract<Snap, { ok: true }>; v: number }>()
  for (const s of ok) {
    const k = `${s.auction}-${s.lot}`
    const e = score.get(k)
    const v = s.from ? 0.6 : 1
    if (!e) score.set(k, { s, v })
    else { e.v += v; if (e.s.from && !s.from) e.s = s }
  }
  const ranked = [...score.values()].sort((a, b) => b.v - a.v)
  if (ranked.length > 1 && ranked[1].v >= ranked[0].v) return { ok: false, why: `read as ${ranked.map(r => r.s.lot).join(' / ')}` }
  return ranked[0].s
}

// ---------- 4. one catalog-mode read of a frame ----------

export interface ScanRow { raw: string; y: number; auction?: string; lot?: string; from?: string; why?: string; header?: boolean }
export interface CatalogScan {
  lots: Lot[]
  text: string                         // page text for the app (headers + "lot title" + qty lines)
  key: string                          // stable key of the lot set
  rows: ScanRow[]                      // every lot-column line: snapped, corrected or dropped
  rowsSeen: number                     // lot rows in view (Hammer Price / Qty / lot lines)
  missing: number                      // rowsSeen - lots kept
  corrections: Record<string, string>  // lot id -> what was read ("851")
  rawText: string                      // the lot column as read
  lastAuction?: string                 // auction in effect at the bottom of the frame
}

const STRICT_HEADER = /^\s*\d{3,5}\s+[A-Z&~ ]*(AUCTION|HOME IMPROVEMENT|TOOL\s*&\s*BATTERY)/
const keyOf = (lots: Lot[]) => [...new Set(lots.map(l => l.id))].sort().join(',')

// `hint`: the auction in effect at the top of the frame (from the previous page), used until a
// header line in view says otherwise.
export function catalogRead(lines: ColLine[], c: ColumnCache, H: number, idx: CatalogIndex, hint?: string,
  qty: { y: number; n: number }[] = [], rowsHint = c.hammerRows): CatalogScan {
  const auctions = new Set(idx.byAuction.keys())
  // Header lines: a downloaded auction's number, or the words of a header. ("869 ONE+ 18V
  // Battery ... ~~ $11.00" passes the loose header test because of the "~"; it is a lot row.)
  const bands = c.headers.filter(b => auctions.has(b.auction) || STRICT_HEADER.test(b.line)).sort((a, b) => a.y0 - b.y0)
  const headerAt = (y: number) => bands.find(b => y >= b.y0 * H && y <= b.y1 * H)
  const rows: ScanRow[] = []
  let auction = hint
  const sorted = [...lines].sort((a, b) => a.y - b.y)
  let prevY = -Infinity
  for (const l of sorted) {
    // a header line found by locate() between the previous line and this one
    for (const b of bands) if (b.y1 * H >= prevY && b.y1 * H < l.y) auction = b.auction
    prevY = l.y
    const band = headerAt(l.y)
    const firstNum = l.first.replace(/\D/g, '')
    // An auction header line crossing the column: "1124 HOME IMPROVEMENT" reads as "1124" + junk.
    if (band || (auctions.has(firstNum) && l.text.length > l.first.length + 2)) {
      auction = band?.auction ?? firstNum
      rows.push({ raw: l.text, y: l.y, auction, header: true })
      continue
    }
    const reads = [l.first, ...(l.alts ?? [])].filter(Boolean)
    if (!reads.some(r => /\d/.test(r))) continue // stray letters (row shading, part of a Hammer Price line)
    const raw = [...new Set(reads)].join(' / ')
    const s = vote(reads.map(r => snapToken(r, auction, idx)))
    rows.push(s.ok
      ? { raw, y: l.y, auction: s.auction, lot: s.lot, ...(s.from ? { from: s.from } : {}) }
      : { raw, y: l.y, auction, why: s.why })
  }

  // Page text: auction header lines, then "lot title" and a qty line per kept lot.
  const gap = c.textH * H * 0.7
  const out: string[] = []
  let cur: string | undefined
  const corrections: Record<string, string> = {}
  const seen = new Set<string>()
  for (const r of rows) {
    if (!r.lot) continue
    const id = `${r.auction}-${r.lot}`
    if (seen.has(id)) continue
    seen.add(id)
    if (r.auction !== cur) { cur = r.auction; out.push(`${cur} AUCTION`) }
    const title = idx.byAuction.get(r.auction!)?.get(r.lot)?.title ?? ''
    out.push(`${r.lot} ${title}`.trim())
    const n = qty.find(q => Math.abs(q.y - r.y) < gap)?.n
    if (n && n > 1 && n <= RULES.maxQty) out.push(String(n)) // a bigger number is a misread (and would parse as a lot)
    if (r.from) corrections[id] = r.from
  }
  const text = out.join('\n')
  const lots = parseLots(text)
  const lotLines = rows.filter(r => !r.header).length
  // Rows in view: the Hammer Price lines (one per lot), else the Qty column, else the lot lines.
  const rowsSeen = rowsHint || lotLines
  return {
    lots, text, key: keyOf(lots), rows, rowsSeen, missing: Math.max(0, rowsSeen - lots.length), corrections,
    rawText: sorted.map(l => l.text).join('\n'),
    lastAuction: auction,
  }
}

// Auto-capture: the same lot set on SCAN.stablePasses passes in a row with no rows missing; or
// the same set on SCAN.forcePasses passes (a row stays unreadable: the picker types it).
export function shouldCapture(history: string[], missing: number): boolean {
  const last = history[history.length - 1]
  if (!last) return false
  let run = 0
  for (let i = history.length - 1; i >= 0 && history[i] === last; i--) run++
  return (run >= SCAN.stablePasses && missing === 0) || run >= SCAN.forcePasses
}

// What "Scan details" shows for one captured page (lot column only: no customer data).
export interface ScanDetails {
  at: string
  auction?: string
  rawText: string
  rows: ScanRow[]
  rowsSeen: number
  kept: number
  missing: number
  passes: number
  ms: { locate: number; lot: number; qty: number; total: number }
}

export function detailsText(d: ScanDetails, page?: number): string {
  const lines = [
    `Page ${page ?? '?'} · ${d.at} · ${d.passes} pass${d.passes === 1 ? "" : "es"} · ${d.ms.total} ms (locate ${d.ms.locate}, lot column ${d.ms.lot}, qty ${d.ms.qty})`,
    `Rows seen ${d.rowsSeen} · lots kept ${d.kept} · not read ${d.missing}`,
    'Lot column as read:', ...d.rawText.split('\n').map(l => `  | ${l}`),
    'Result:',
    ...d.rows.map(r => r.header ? `  [header] ${r.raw} -> auction ${r.auction}`
      : r.lot ? `  ${r.raw} -> ${r.auction}-${r.lot}${r.from ? ' (corrected)' : ''}`
        : `  ${r.raw} -> dropped: ${r.why}`),
  ]
  return lines.join('\n')
}
