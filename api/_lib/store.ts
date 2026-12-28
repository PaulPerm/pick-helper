// Catalog storage in KV. Big catalogs (3,000+ lots) are stored in chunks of CHUNK lots so every
// Redis value and request stays small: catalog:{id}:meta points at the current upload's chunks
// (catalog:{id}:lots:{upload}:{n}) and enrichment chunks (catalog:{id}:enriched:{n}).
// Catalogs saved before chunking (single catalog:{id}:lots / :enriched keys) still load.
import type { Catalog, CatalogLot, EnrichedLot, SourceEstimate } from '../../src/enrich/types.js'
import { kvDel, kvExists, kvGet, kvMGet, kvSet } from './kv.js'

export const CATALOG_MAX_AGE_MS = 12 * 60 * 60 * 1000 // refetch from HiBid only if older than 12 h
export const CHUNK = 500

type Meta = Omit<Catalog, 'lots' | 'enriched'> & { upload?: string; chunks?: number; enrichedChunks?: number }

const metaKey = (id: string) => `catalog:${id}:meta`
const lotsKey = (id: string, upload: string, n: number) => `catalog:${id}:lots:${upload}:${n}`
const enrichedKey = (id: string, n: number) => `catalog:${id}:enriched:${n}`
const range = (n: number) => Array.from({ length: n }, (_, i) => i)

export async function loadCatalog(auctionId: string): Promise<Catalog | null> {
  const meta = await kvGet<Meta>(metaKey(auctionId))
  if (!meta) return null
  const lots = meta.upload && meta.chunks
    ? (await Promise.all(range(meta.chunks).map(n => kvGet<CatalogLot[]>(lotsKey(auctionId, meta.upload!, n))))).flatMap(c => c ?? [])
    : (await kvGet<CatalogLot[]>(`catalog:${auctionId}:lots`)) ?? []
  let enriched: Record<string, EnrichedLot> | undefined
  if (meta.enrichedChunks) {
    // one GET per chunk (in parallel) so no single Redis response gets big
    enriched = Object.assign({}, ...(await Promise.all(range(meta.enrichedChunks).map(n => kvGet<Record<string, EnrichedLot>>(enrichedKey(auctionId, n))))).map(c => c ?? {}))
  } else {
    enriched = (await kvGet<Record<string, EnrichedLot>>(`catalog:${auctionId}:enriched`)) ?? undefined
  }
  const { upload: _u, chunks: _c, enrichedChunks: _e, ...rest } = meta
  return { ...rest, lots, enriched }
}

// ---- chunked upload: parts 0..of-1 under one upload id, then the meta switches over ----

export async function saveLotChunk(auctionId: string, upload: string, part: number, lots: CatalogLot[]) {
  await kvSet(lotsKey(auctionId, upload, part), lots)
}

// All parts written: point the meta at this upload and drop the previous upload's chunks.
// Returns false if a part is missing.
export async function finishUpload(auctionId: string, upload: string, of: number, source: Catalog['source']): Promise<boolean> {
  if (await kvExists(...range(of).map(n => lotsKey(auctionId, upload, n))) !== of) return false
  const old = await kvGet<Meta>(metaKey(auctionId))
  await kvSet(metaKey(auctionId), { auctionId, fetchedAt: new Date().toISOString(), source, upload, chunks: of } satisfies Meta)
  if (old?.upload && old.chunks && old.upload !== upload) await kvDel(...range(old.chunks).map(n => lotsKey(auctionId, old.upload!, n)))
  if (!old?.upload) await kvDel(`catalog:${auctionId}:lots`) // pre-chunking key
  return true
}

export async function saveLots(auctionId: string, source: Catalog['source'], lots: CatalogLot[]) {
  const upload = Date.now().toString(36)
  const parts = Math.max(1, Math.ceil(lots.length / CHUNK))
  for (const n of range(parts)) await saveLotChunk(auctionId, upload, n, lots.slice(n * CHUNK, (n + 1) * CHUNK))
  await finishUpload(auctionId, upload, parts, source)
}

export async function saveEnriched(auctionId: string, enriched: Record<string, EnrichedLot>) {
  const entries = Object.entries(enriched)
  const parts = Math.max(1, Math.ceil(entries.length / CHUNK))
  for (const n of range(parts)) await kvSet(enrichedKey(auctionId, n), Object.fromEntries(entries.slice(n * CHUNK, (n + 1) * CHUNK)))
  const meta = await kvGet<Meta>(metaKey(auctionId))
  if (!meta) return
  if (meta.enrichedChunks && meta.enrichedChunks > parts) await kvDel(...range(meta.enrichedChunks).slice(parts).map(n => enrichedKey(auctionId, n)))
  if (!meta.enrichedChunks) await kvDel(`catalog:${auctionId}:enriched`) // pre-chunking key
  await kvSet(metaKey(auctionId), { ...meta, enrichedAt: new Date().toISOString(), enrichedChunks: parts })
}

// Per-lot caches (kept forever: catalog text and spec lookups don't change).
export const visionKey = (auctionId: string, lot: string) => `vision:${auctionId}:${lot}`
export const getVision = (auctionId: string, lot: string) => kvGet<SourceEstimate>(visionKey(auctionId, lot))
export const setVision = (auctionId: string, lot: string, e: SourceEstimate) => kvSet(visionKey(auctionId, lot), e)

// Cached estimates for many lots, CHUNK keys per round trip.
export async function getVisionMany(auctionId: string, lots: string[]): Promise<Map<string, SourceEstimate>> {
  const out = new Map<string, SourceEstimate>()
  for (let i = 0; i < lots.length; i += CHUNK) {
    const part = lots.slice(i, i + CHUNK)
    const vals = await kvMGet<SourceEstimate>(part.map(l => visionKey(auctionId, l)))
    vals.forEach((v, k) => { if (v) out.set(part[k], v) })
  }
  return out
}
