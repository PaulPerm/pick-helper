// Catalog storage in KV. Lots and enrichment results are separate keys so each value stays small.
import type { Catalog, CatalogLot, EnrichedLot, SourceEstimate } from '../../src/enrich/types.js'
import { kvGet, kvSet } from './kv.js'

export const CATALOG_MAX_AGE_MS = 12 * 60 * 60 * 1000 // refetch from HiBid only if older than 12 h

type Meta = Omit<Catalog, 'lots' | 'enriched'>

export async function loadCatalog(auctionId: string): Promise<Catalog | null> {
  const meta = await kvGet<Meta>(`catalog:${auctionId}:meta`)
  if (!meta) return null
  const lots = (await kvGet<CatalogLot[]>(`catalog:${auctionId}:lots`)) ?? []
  const enriched = (await kvGet<Record<string, EnrichedLot>>(`catalog:${auctionId}:enriched`)) ?? undefined
  return { ...meta, lots, enriched }
}

export async function saveLots(auctionId: string, source: Catalog['source'], lots: CatalogLot[]) {
  await kvSet(`catalog:${auctionId}:lots`, lots)
  await kvSet(`catalog:${auctionId}:meta`, { auctionId, fetchedAt: new Date().toISOString(), source } satisfies Meta)
}

export async function saveEnriched(auctionId: string, enriched: Record<string, EnrichedLot>) {
  await kvSet(`catalog:${auctionId}:enriched`, enriched)
  const meta = await kvGet<Meta>(`catalog:${auctionId}:meta`)
  if (meta) await kvSet(`catalog:${auctionId}:meta`, { ...meta, enrichedAt: new Date().toISOString() })
}

// Per-lot caches (kept forever: catalog text and spec lookups don't change).
export const visionKey = (auctionId: string, lot: string) => `vision:${auctionId}:${lot}`
export const getVision = (auctionId: string, lot: string) => kvGet<SourceEstimate>(visionKey(auctionId, lot))
export const setVision = (auctionId: string, lot: string, e: SourceEstimate) => kvSet(visionKey(auctionId, lot), e)
