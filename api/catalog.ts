// GET  /api/catalog?auctionId=1120  -> the auction's catalog (+ enrichment), catalog data only.
// POST /api/catalog?auctionId=1120  -> upload a catalog. Admin only. Either a CSV body
//   (lot,title,description), or for big catalogs JSON parts {upload, part, of, lots} sent one
//   after another (each well under Vercel's 4.5 MB body limit); the last part switches over.
import { catalogFromCsv } from '../src/enrich/csv.js'
import { fetchHibidCatalog } from './_lib/hibid.js'
import { auctionIdOf, flag, json, requireAdmin } from './_lib/http.js'
import { CATALOG_MAX_AGE_MS, finishUpload, loadCatalog, saveLotChunk, saveLots } from './_lib/store.js'
import type { CatalogLot } from '../src/enrich/types.js'

const MAX_PART_LOTS = 1000
const PHONE_DESC_CHARS = 200
const isLot = (l: unknown): l is CatalogLot => {
  const x = l as CatalogLot
  return !!x && typeof x.lot === 'string' && /^\d{1,5}[a-z]{0,2}$/.test(x.lot) && typeof x.title === 'string' && x.title.length > 0
    && x.title.length <= 500 && typeof x.description === 'string' && x.description.length <= 1500
    && Array.isArray(x.imageUrls) && x.imageUrls.every(u => typeof u === 'string' && /^https:\/\//.test(u))
}

export async function GET(req: Request) {
  const id = auctionIdOf(req)
  if (!id) return json({ error: 'auctionId required' }, 400)
  let cat = await loadCatalog(id)
  const stale = !cat || Date.now() - Date.parse(cat.fetchedAt) > CATALOG_MAX_AGE_MS
  if (stale && cat?.source !== 'csv' && flag('HIBID_ENABLED')) {
    try {
      await saveLots(id, 'hibid', await fetchHibidCatalog(id))
      cat = await loadCatalog(id)
    } catch (e) {
      if (!cat) return json({ error: (e as Error).message }, 502)
    }
  }
  if (!cat) return json({ error: `No catalog for auction ${id} yet. Upload the catalog CSV.` }, 404)
  // The phone only needs the start of each description (brand / model, for matching); the full
  // text stays on the server for Prepare Auction. Keeps a 3,700-lot catalog well under 4.5 MB.
  return json({ ...cat, lots: cat.lots.map(l => ({ ...l, description: l.description.slice(0, PHONE_DESC_CHARS) })) })
}

export async function POST(req: Request) {
  const denied = requireAdmin(req)
  if (denied) return denied
  const id = auctionIdOf(req)
  if (!id) return json({ error: 'auctionId required' }, 400)
  if (req.headers.get('content-type')?.includes('application/json')) {
    const body = await req.json().catch(() => null) as { upload?: unknown; part?: unknown; of?: unknown; lots?: unknown } | null
    const { upload, part, of, lots } = body ?? {}
    if (typeof upload !== 'string' || !/^[a-z0-9]{4,24}$/.test(upload) || !Number.isInteger(part) || !Number.isInteger(of)
      || (of as number) < 1 || (of as number) > 50 || (part as number) < 0 || (part as number) >= (of as number)
      || !Array.isArray(lots) || lots.length > MAX_PART_LOTS || !lots.every(isLot)) {
      return json({ error: 'bad catalog part' }, 400)
    }
    await saveLotChunk(id, upload, part as number, lots)
    if (part !== (of as number) - 1) return json({ auctionId: id, part, of, received: lots.length })
    if (!(await finishUpload(id, upload, of as number, 'csv'))) return json({ error: 'some parts are missing; upload again' }, 409)
    return json({ auctionId: id, part, of, received: lots.length, done: true })
  }
  let lots
  try { lots = catalogFromCsv(await req.text()) } catch (e) { return json({ error: (e as Error).message }, 400) }
  if (!lots.length) return json({ error: 'No lots found in the CSV' }, 400)
  await saveLots(id, 'csv', lots)
  return json({ auctionId: id, lots: lots.length })
}
