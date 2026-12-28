// End-to-end tests of the catalog/enrich functions against an in-memory fake of the KV REST API.
// Paid stages (spec lookup, Claude batches) stay off: their flags are not set here.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as catalog from './catalog'
import * as enrich from './enrich'
import * as health from './health'

const store = new Map<string, string>()
const kvCalls: string[] = []
beforeEach(() => {
  store.clear()
  kvCalls.length = 0
  process.env.KV_REST_API_URL = 'https://kv.test'
  process.env.KV_REST_API_TOKEN = 't'
  process.env.ADMIN_TOKEN = 'secret'
  delete process.env.VISION_ENABLED
  delete process.env.SPEC_LOOKUP_ENABLED
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    if (url !== 'https://kv.test') throw new Error(`unexpected network call to ${url}`)
    const [cmd, key, value] = JSON.parse(init.body) as string[]
    let result: unknown = null
    if (cmd === 'PING') result = 'PONG'
    if (cmd === 'SCAN') {
      // Glob -> regex; only "*" is used by the app, and keys here are plain letters, digits and ":".
      const pattern = new RegExp('^' + String(JSON.parse(init.body)[3]).split('*').join('.*') + '$')
      result = ['0', [...store.keys()].filter(k => pattern.test(k))]
    }
    if (cmd === 'GET') result = store.get(key) ?? null
    if (cmd === 'SET') { store.set(key, value); result = 'OK' }
    if (cmd === 'INCR') { const n = Number(store.get(key) ?? 0) + 1; store.set(key, String(n)); result = n }
    const args = (JSON.parse(init.body) as string[]).slice(1)
    if (cmd === 'MGET') result = args.map(k => store.get(k) ?? null)
    if (cmd === 'DEL') result = args.filter(k => store.delete(k)).length
    if (cmd === 'EXISTS') result = args.filter(k => store.has(k)).length
    kvCalls.push(cmd)
    return new Response(JSON.stringify({ result }))
  })
})

const CSV = [
  'lot,title,description',
  '1076,GE 1.1 Cu. Ft. Countertop Microwave Oven,"Package Dimensions: 22.6 x 18.3 x 14.2 in. Product Weight (lb.) 28.6"',
  '85r,Chrome 3-Tier Steel Garage Wire Shelving Unit,"Assembled Width (in.) 36 Assembled Depth (in.) 14 Assembled Height (in.) 54"',
  '64pp,Eclipse Blackout Eyeshade,',
].join('\n')

const req = (method: string, path: string, body?: string, token?: string) =>
  new Request(`https://app.test${path}`, { method, body, headers: token ? { 'x-admin-token': token } : {} })

describe('catalog + enrich functions', () => {
  it('requires the admin token to upload, and validates the auction id', async () => {
    expect((await catalog.POST(req('POST', '/api/catalog?auctionId=1120', CSV))).status).toBe(401)
    expect((await catalog.POST(req('POST', '/api/catalog?auctionId=abc', CSV, 'secret'))).status).toBe(400)
  })

  it('uploads a CSV, serves it, and enriches it from the text without paid calls', async () => {
    const up = await catalog.POST(req('POST', '/api/catalog?auctionId=1120', CSV, 'secret'))
    expect(await up.json()).toEqual({ auctionId: '1120', lots: 3 })

    const got = await (await catalog.GET(req('GET', '/api/catalog?auctionId=1120'))).json()
    expect(got.lots.map((l: { lot: string }) => l.lot)).toEqual(['1076', '85r', '64pp'])
    expect(got.source).toBe('csv')

    const run = await (await enrich.POST(req('POST', '/api/enrich?auctionId=1120', undefined, 'secret'))).json()
    expect(run).toMatchObject({ lots: 3, confident: 2, needVision: 1, visionQueued: 0, pending: false })

    const after = await (await catalog.GET(req('GET', '/api/catalog?auctionId=1120'))).json()
    expect(after.enriched['1076']).toMatchObject({ confidence: 0.95, sizeClass: 'M' })
    expect(after.enriched['1076'].sources[0].kind).toBe('package')
    expect(after.enriched['64pp']).toMatchObject({ confidence: 0.3, sizeClass: 'S' })

    expect(await (await enrich.GET(req('GET', '/api/enrich?auctionId=1120', undefined, 'secret'))).json()).toEqual({ auctionId: '1120', pending: false })
  })

  it('404s for an auction with no catalog', async () => {
    expect((await catalog.GET(req('GET', '/api/catalog?auctionId=9999'))).status).toBe(404)
  })
})

describe('health', () => {
  it('reports redis, whether the admin token is set (never its value), and stored catalogs', async () => {
    let body = await (await health.GET()).json()
    expect(body).toEqual({ ok: true, redis: 'ok', adminTokenSet: true, catalogs: 0, auctions: [] })

    await catalog.POST(req('POST', '/api/catalog?auctionId=1120', CSV, 'secret'))
    await catalog.POST(req('POST', '/api/catalog?auctionId=1119', CSV, 'secret'))
    body = await (await health.GET()).json()
    expect(body).toMatchObject({ catalogs: 2, auctions: ['1119', '1120'] })
    expect(JSON.stringify(body)).not.toContain('secret')

    delete process.env.ADMIN_TOKEN
    expect(await (await health.GET()).json()).toMatchObject({ ok: false, adminTokenSet: false })
  })

  it('says when Redis is not configured', async () => {
    delete process.env.KV_REST_API_URL
    delete process.env.UPSTASH_REDIS_REST_URL
    const res = await health.GET()
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ ok: false, redis: 'error', catalogs: null })
  })
})

describe('big catalogs (3,700 lots)', () => {
  const N = 3700
  const lots = Array.from({ length: N }, (_, i) => ({
    lot: `${100 + i}${['', 'r', 'pp', 'o', 'w'][i % 5]}`,
    title: `Item ${i} GE Countertop Microwave Oven Stainless`,
    description: `Brand: GE
Model: JES${i}
Package Dimensions: 22.6 x 18.3 x 14.2 in.
Product Weight (lb.) 28.6
${'Assembled width 20 in. '.repeat(30)}`.slice(0, 800), // the pull script's cap
    imageUrls: [],
  }))
  const post = (body: unknown, token = 'secret') => catalog.POST(new Request('https://app.test/api/catalog?auctionId=1124', {
    method: 'POST', body: JSON.stringify(body), headers: { 'x-admin-token': token, 'content-type': 'application/json' },
  }))
  const upload = async (id: string) => {
    const of = Math.ceil(N / 500)
    let last: Response | undefined
    for (let part = 0; part < of; part++) last = await post({ upload: id, part, of, lots: lots.slice(part * 500, (part + 1) * 500) })
    return last!
  }

  it('uploads in parts, serves every lot, and Prepare Auction handles them', async () => {
    const res = await upload('up1abc')
    expect(await res.json()).toMatchObject({ done: true, of: 8 })
    const get = await catalog.GET(req('GET', '/api/catalog?auctionId=1124'))
    expect((await get.json()).lots).toHaveLength(N)

    kvCalls.length = 0
    const run = await (await enrich.POST(req('POST', '/api/enrich?auctionId=1124', undefined, 'secret'))).json()
    expect(run).toMatchObject({ lots: N, confident: N })
    expect(kvCalls.length).toBeLessThan(40) // batched cache reads, not one call per lot

    const body = await (await catalog.GET(req('GET', '/api/catalog?auctionId=1124'))).text()
    console.log(`phone download for ${N} lots: ${(body.length / 1e6).toFixed(2)} MB`)
    expect(body.length).toBeLessThan(4.5e6) // Vercel's response limit
    for (const v of store.values()) expect(v.length).toBeLessThan(1e6) // every Redis value stays small
  })

  it('a re-upload replaces the old chunks; a part out of range or a missing part is refused', async () => {
    await upload('up1abc')
    const before = [...store.keys()].filter(k => k.includes(':lots:up1abc:')).length
    expect(before).toBe(8)
    await upload('up2def')
    expect([...store.keys()].filter(k => k.includes(':lots:up1abc:'))).toEqual([])
    expect((await post({ upload: 'up3ghi', part: 2, of: 2, lots: [] })).status).toBe(400)
    expect((await post({ upload: 'up3ghi', part: 1, of: 2, lots: lots.slice(0, 5) })).status).toBe(409) // part 0 never sent
    expect((await post({ upload: 'up3ghi', part: 0, of: 1, lots: lots.slice(0, 5) }, 'wrong')).status).toBe(401)
  })
})
