// Phone-side catalog store: downloaded once per auction into IndexedDB, so lookups work offline
// on the warehouse floor. Catalog data only (lot numbers, titles, descriptions, size estimates).
import { del, get, keys, set } from 'idb-keyval'
import type { Catalog, EnrichedLot } from './enrich/types.js'
import type { Lot } from './engine.js'

const key = (auctionId: string) => `catalog:${auctionId}`

export async function loadCatalogs(): Promise<Record<string, Catalog>> {
  try {
    const ks = (await keys()).filter((k): k is string => typeof k === 'string' && k.startsWith('catalog:'))
    const out: Record<string, Catalog> = {}
    for (const k of ks) { const c = await get<Catalog>(k); if (c) out[c.auctionId] = c }
    return out
  } catch { return {} } // private mode / storage blocked: run without catalogs
}

export async function downloadCatalog(auctionId: string): Promise<Catalog> {
  const res = await fetch(`/api/catalog?auctionId=${encodeURIComponent(auctionId)}`)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `Download failed (${res.status})`)
  const cat = body as Catalog
  if (!cat || cat.auctionId !== auctionId || !Array.isArray(cat.lots)) throw new Error('The server did not return a catalog. Is the API deployed?')
  await set(key(auctionId), cat)
  return cat
}

export const removeCatalog = (auctionId: string) => del(key(auctionId))

// The enrichment record for a scanned lot: its own auction's catalog first, else any catalog.
export function enrichedFor(l: Lot, catalogs: Record<string, Catalog>): EnrichedLot | undefined {
  const lotNo = l.lot.toLowerCase()
  if (l.auction && catalogs[l.auction]) return catalogs[l.auction].enriched?.[lotNo]
  for (const c of Object.values(catalogs)) { const e = c.enriched?.[lotNo]; if (e) return e }
  return undefined
}

// ---- admin actions (need the shared admin token; nothing here runs per scan) ----

const TOKEN_KEY = 'pick-helper-admin-token'
export const loadToken = () => { try { return localStorage.getItem(TOKEN_KEY) ?? '' } catch { return '' } }
export const saveToken = (t: string) => { try { localStorage.setItem(TOKEN_KEY, t) } catch { /* blocked */ } }

async function admin(method: 'GET' | 'POST', path: string, token: string, body?: BodyInit) {
  const res = await fetch(path, { method, body, headers: { 'x-admin-token': token } })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(out.error ?? `${res.status}`)
  return out as Record<string, unknown>
}

export const uploadCsv = (auctionId: string, file: File, token: string) =>
  file.text().then(text => admin('POST', `/api/catalog?auctionId=${auctionId}`, token, text))
export const prepareAuction = (auctionId: string, token: string) => admin('POST', `/api/enrich?auctionId=${auctionId}`, token)
export const checkPrepare = (auctionId: string, token: string) => admin('GET', `/api/enrich?auctionId=${auctionId}`, token)
