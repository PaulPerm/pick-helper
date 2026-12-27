// Phase 3: spec lookup for lots that have a model number or UPC but no dims (paid, behind a flag).
// SerpApi home_depot / home_depot_product (env SERPAPI_KEY) and UPCitemdb's trial endpoint.
// Results are cached by model/UPC forever (including misses); a daily cap limits paid calls.
import { extractText } from '../../src/enrich/text.js'
import type { SourceEstimate } from '../../src/enrich/types.js'
import { flag } from './http.js'
import { kvExpire, kvGet, kvIncr, kvSet } from './kv.js'

export const SPEC_CONFIDENCE = 0.85
const dailyCap = () => Number(process.env.SPEC_DAILY_CAP ?? 100)
type Cached = { estimate: SourceEstimate | null }

export const specEnabled = () => flag('SPEC_LOOKUP_ENABLED')

// Flatten any JSON into "name value" lines so the text extractor can read spec tables.
function flatten(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach(x => flatten(x, out))
  else if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    if (typeof o.name === 'string' && (typeof o.value === 'string' || typeof o.value === 'number')) out.push(`${o.name} ${o.value}`)
    else for (const [k, x] of Object.entries(o)) {
      if (typeof x === 'string' || typeof x === 'number') out.push(`${k} ${x}`)
      else flatten(x, out)
    }
  }
  return out
}

async function underCap(): Promise<boolean> {
  const key = `spec:count:${new Date().toISOString().slice(0, 10)}`
  const n = await kvIncr(key)
  if (n === 1) await kvExpire(key, 2 * 24 * 3600)
  return n <= dailyCap()
}

const asSpec = (title: string, text: string, evidence: string): SourceEstimate | null => {
  const x = extractText(title, text)
  const best = x.estimates.find(e => e.kind === 'package' || e.kind === 'assembled')
  return best ? { ...best, kind: 'spec', confidence: SPEC_CONFIDENCE, evidence: [evidence, ...(best.evidence ?? [])] } : null
}

async function homeDepot(model: string, title: string): Promise<SourceEstimate | null> {
  const key = process.env.SERPAPI_KEY
  if (!key) return null
  const q = new URLSearchParams({ engine: 'home_depot', q: model, api_key: key })
  const search = await (await fetch(`https://serpapi.com/search.json?${q}`)).json() as { products?: { product_id?: string }[] }
  const id = search.products?.[0]?.product_id
  if (!id) return null
  const p = new URLSearchParams({ engine: 'home_depot_product', product_id: String(id), api_key: key })
  const product = await (await fetch(`https://serpapi.com/search.json?${p}`)).json()
  return asSpec(title, flatten(product).join('\n'), `Home Depot specs for model ${model}`)
}

async function upcItemDb(upc: string, title: string): Promise<SourceEstimate | null> {
  const res = await fetch(`https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(upc)}`)
  if (!res.ok) return null
  const item = ((await res.json()) as { items?: { dimension?: string; weight?: string }[] }).items?.[0]
  if (!item?.dimension) return null
  return asSpec(title, `Package Dimensions: ${item.dimension}\nWeight ${item.weight ?? ''}`, `UPCitemdb for UPC ${upc}`)
}

// Look up by model, then UPC. Returns null when disabled, over the cap, or nothing found.
export async function specLookup(model: string | undefined, upc: string | undefined, title: string): Promise<SourceEstimate | null> {
  if (!specEnabled()) return null
  for (const [kind, id, fn] of [['model', model, homeDepot], ['upc', upc, upcItemDb]] as const) {
    if (!id) continue
    const cacheKey = `spec:${kind}:${id.toLowerCase()}`
    const cached = await kvGet<Cached>(cacheKey)
    if (cached) { if (cached.estimate) return cached.estimate; continue }
    if (!(await underCap())) return null
    let estimate: SourceEstimate | null = null
    try { estimate = await fn(id, title) } catch { /* treat as a miss */ }
    await kvSet(cacheKey, { estimate } satisfies Cached)
    if (estimate) return estimate
  }
  return null
}
