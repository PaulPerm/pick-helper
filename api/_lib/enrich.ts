// Server-side enrichment of one catalog lot: text extraction -> (spec lookup) -> (vision) -> fuse.
import { parseLots, sizeLot } from '../../src/engine.js'
import { FIT } from '../../src/fit.js'
import { fuse, FUSE } from '../../src/enrich/fuse.js'
import { extractText } from '../../src/enrich/text.js'
import { sortDims, type CatalogLot, type EnrichedLot, type SourceEstimate } from '../../src/enrich/types.js'

// The keyword engine's size-class box, as the 0.3 fallback.
export function keywordFor(lot: CatalogLot) {
  const parsed = parseLots(`${lot.lot} ${lot.title}`)[0]
  const size = parsed ? sizeLot(parsed).size : 'M'
  const [a, b, c] = FIT.sizeClass[size]
  return { size, dims: sortDims(a, b, c) }
}

export function textEstimates(lot: CatalogLot) {
  return extractText(lot.title, lot.description)
}

export function fuseLot(lot: CatalogLot, estimates: SourceEstimate[]): EnrichedLot {
  return fuse(lot.lot, estimates, keywordFor(lot))
}

export const isConfident = (e: EnrichedLot) => e.confidence >= FUSE.confidentAt
