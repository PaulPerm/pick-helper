// GET  /api/catalog?auctionId=1120  -> the auction's catalog (+ enrichment), catalog data only.
// POST /api/catalog?auctionId=1120  -> upload a catalog CSV (lot,title,description). Admin only.
import { catalogFromCsv } from '../src/enrich/csv.js'
import { fetchHibidCatalog } from './_lib/hibid.js'
import { auctionIdOf, flag, json, requireAdmin } from './_lib/http.js'
import { CATALOG_MAX_AGE_MS, loadCatalog, saveLots } from './_lib/store.js'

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
  return json(cat)
}

export async function POST(req: Request) {
  const denied = requireAdmin(req)
  if (denied) return denied
  const id = auctionIdOf(req)
  if (!id) return json({ error: 'auctionId required' }, 400)
  let lots
  try { lots = catalogFromCsv(await req.text()) } catch (e) { return json({ error: (e as Error).message }, 400) }
  if (!lots.length) return json({ error: 'No lots found in the CSV' }, 400)
  await saveLots(id, 'csv', lots)
  return json({ auctionId: id, lots: lots.length })
}
