// OCR validation against the auction catalog. Every scanned lot must exist in the catalog:
// exact matches are kept, near misses are snapped to the closest valid lot using the OCR
// confusion map (1<->r, 0<->o, 5<->s, dropped/extra suffix), and anything with no plausible
// match is dropped (kills "24", "18" and other numbers read from descriptions).
import { SUFFIX_ZONE, suggestLotCandidates, type Lot } from '../engine.js'
import type { CatalogLot } from './types.js'

export interface CatalogIndex {
  byAuction: Map<string, Map<string, CatalogLot>> // auctionId -> lot -> catalog lot
  all: Map<string, CatalogLot[]>                  // lot -> catalog lots (any auction)
}

export function indexCatalogs(catalogs: { auctionId: string; lots: CatalogLot[] }[]): CatalogIndex {
  const byAuction = new Map<string, Map<string, CatalogLot>>()
  const all = new Map<string, CatalogLot[]>()
  for (const c of catalogs) {
    const m = new Map<string, CatalogLot>()
    for (const l of c.lots) {
      const k = l.lot.toLowerCase()
      m.set(k, l)
      all.set(k, [...(all.get(k) ?? []), l])
    }
    byAuction.set(c.auctionId, m)
  }
  return { byAuction, all }
}

const words = (s: string) => new Set((s.toLowerCase().match(/[a-z]{3,}/g) ?? []))
// Jaccard overlap of title words (0..1).
export function titleSimilarity(a: string, b: string): number {
  const A = words(a), B = words(b)
  if (!A.size || !B.size) return 0
  let n = 0
  for (const w of A) if (B.has(w)) n++
  return n / (A.size + B.size - n)
}

export const SNAP = { dropTitleBelow: 0.1 } // an exact number whose title clearly isn't this lot is dropped

export interface SnapResult {
  kept: Lot[]
  snapped: { from: string; to: string }[]
  dropped: string[]
}

export function snapToCatalog(lots: Lot[], idx: CatalogIndex): SnapResult {
  const res: SnapResult = { kept: [], snapped: [], dropped: [] }
  if (!idx.all.size) return { ...res, kept: lots } // no catalog loaded: nothing to validate against

  for (const l of lots) {
    const scope = l.auction && idx.byAuction.has(l.auction) ? idx.byAuction.get(l.auction)! : null
    const find = (lot: string) => (scope ? scope.get(lot) : idx.all.get(lot)?.[0])
    const hasTitle = /[a-z]{3,}/i.test(l.text)

    const exact = find(l.lot)
    if (exact) {
      if (hasTitle && l.text.split(/\s+/).length >= 2 && titleSimilarity(l.text, exact.title) < SNAP.dropTitleBelow
        && titleSimilarity(l.text, `${exact.title} ${exact.description}`) < SNAP.dropTitleBelow) {
        res.dropped.push(l.lot)
        continue
      }
      res.kept.push(hasTitle ? l : { ...l, text: exact.title }) // a bare lot number gets its catalog title
      continue
    }

    // Candidate readings: suffix misreads, plus a dropped or extra suffix.
    const cands = new Set(suggestLotCandidates(l.lot).map(c => c.lot))
    const digits = String(l.num)
    if (!l.suffix) for (const s of Object.keys(SUFFIX_ZONE)) if (s) cands.add(digits + s) // suffix dropped by OCR
    if (l.suffix) cands.add(digits)                                                    // suffix added by OCR
    const hits = [...cands].map(c => ({ c, cat: find(c) })).filter((x): x is { c: string; cat: CatalogLot } => !!x.cat)
    if (!hits.length) { res.dropped.push(l.lot); continue }
    // Prefer the candidate whose catalog title matches what the scan read.
    hits.sort((a, b) => titleSimilarity(l.text, b.cat.title) - titleSimilarity(l.text, a.cat.title))
    const best = hits[0]
    if (hasTitle && hits.length > 1 && titleSimilarity(l.text, best.cat.title) === 0 && l.text.split(/\s+/).length >= 3) {
      // several catalog lots fit the number but none matches the title: too ambiguous to guess
      res.dropped.push(l.lot)
      continue
    }
    const m = best.c.match(/^(\d+)([a-z]*)$/)!
    const suffix = m[2]
    res.kept.push({
      ...l,
      lot: best.c,
      num: parseInt(m[1], 10),
      suffix,
      zone: SUFFIX_ZONE[suffix] ?? 'floor',
      id: l.auction ? `${l.auction}-${best.c}` : best.c,
      text: hasTitle ? l.text : best.cat.title,
    })
    res.snapped.push({ from: l.lot, to: best.c })
  }
  return res
}
