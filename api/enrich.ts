// "Prepare auction". Admin only.
// POST /api/enrich?auctionId=1120 -> text extraction + (spec lookup) for every lot, saves the fused
//   result, and submits ONE Claude batch for the lots still without confident dims.
// GET  /api/enrich?auctionId=1120 -> checks that batch; when it has ended, caches the estimates per
//   lot and re-fuses. Run it again later (or from a cron) until "pending" is false.
// Nothing here runs per scan: the phone downloads the finished catalog once.
import type { EnrichedLot, SourceEstimate } from '../src/enrich/types.js'
import { fuseLot, isConfident, textEstimates } from './_lib/enrich.js'
import { auctionIdOf, flag, json, requireAdmin } from './_lib/http.js'
import { kvGet, kvSet } from './_lib/kv.js'
import { specLookup } from './_lib/spec.js'
import { getVisionMany, loadCatalog, saveEnriched, setVision } from './_lib/store.js'
import { batchRequest, collectBatch, submitBatch } from './_lib/vision.js'

export const maxDuration = 60

const SPEC_PER_RUN = Number(process.env.SPEC_PER_RUN ?? 25)       // spec lookups per invocation
const VISION_MAX_LOTS = Number(process.env.VISION_MAX_LOTS ?? 400) // lots per batch
type PendingBatch = { id: string; lots: string[]; createdAt: string }

export async function POST(req: Request) {
  const denied = requireAdmin(req)
  if (denied) return denied
  const id = auctionIdOf(req)
  if (!id) return json({ error: 'auctionId required' }, 400)
  const cat = await loadCatalog(id)
  if (!cat) return json({ error: `No catalog for auction ${id}. Upload the CSV first.` }, 404)

  const enriched: Record<string, EnrichedLot> = {}
  const needVision: { lot: typeof cat.lots[number]; photos: boolean }[] = []
  let specCalls = 0
  const cached = await getVisionMany(id, cat.lots.map(l => l.lot)) // one round trip per 500 lots
  for (const lot of cat.lots) {
    const x = textEstimates(lot)
    const sources: SourceEstimate[] = [...x.estimates]
    const hasDims = sources.some(s => s.dims)
    if (!hasDims && (x.model || x.upc) && specCalls < SPEC_PER_RUN) {
      specCalls++
      const s = await specLookup(x.model, x.upc, lot.title)
      if (s) sources.push(s)
    }
    const v = cached.get(lot.lot)
    if (v) sources.push(v)
    if (x.weightLb !== undefined && !sources.some(s => s.weightLb !== undefined)) sources.push({ kind: 'title', weightLb: x.weightLb, confidence: 0.5 })
    const e = fuseLot(lot, sources)
    enriched[lot.lot] = e
    if (!isConfident(e) && !v) needVision.push({ lot, photos: !sources.some(s => s.dims) && lot.imageUrls.length > 0 })
  }
  await saveEnriched(id, enriched)

  let batch: PendingBatch | null = await kvGet<PendingBatch>(`batch:${id}`)
  let queued = 0
  if (!batch && needVision.length && flag('VISION_ENABLED') && process.env.ANTHROPIC_API_KEY) {
    const todo = needVision.slice(0, VISION_MAX_LOTS)
    const requests = await Promise.all(todo.map(t => batchRequest(t.lot, t.photos)))
    batch = { id: await submitBatch(requests), lots: todo.map(t => t.lot.lot), createdAt: new Date().toISOString() }
    await kvSet(`batch:${id}`, batch)
    queued = todo.length
  }

  const vals = Object.values(enriched)
  return json({
    auctionId: id,
    lots: vals.length,
    confident: vals.filter(isConfident).length,
    specLookups: specCalls,
    needVision: needVision.length,
    visionQueued: queued,
    batch: batch?.id ?? null,
    pending: !!batch,
  })
}

export async function GET(req: Request) {
  const denied = requireAdmin(req)
  if (denied) return denied
  const id = auctionIdOf(req)
  if (!id) return json({ error: 'auctionId required' }, 400)
  const batch = await kvGet<PendingBatch>(`batch:${id}`)
  if (!batch) return json({ auctionId: id, pending: false })

  const results = await collectBatch(batch.id)
  if (!results) return json({ auctionId: id, pending: true, batch: batch.id })

  const cat = await loadCatalog(id)
  const enriched = cat?.enriched ?? {}
  for (const [lotNo, est] of Object.entries(results)) {
    await setVision(id, lotNo, est)
    const lot = cat?.lots.find(l => l.lot === lotNo)
    if (!lot) continue
    const prior = (enriched[lotNo]?.sources ?? []).filter(s => s.kind !== 'keyword' && s.kind !== 'vision')
    enriched[lotNo] = fuseLot(lot, [...prior, est])
  }
  await saveEnriched(id, enriched)
  await kvSet(`batch:${id}`, null)
  const vals = Object.values(enriched)
  return json({ auctionId: id, pending: false, merged: Object.keys(results).length, confident: vals.filter(isConfident).length, lots: vals.length })
}
