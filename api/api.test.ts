// End-to-end tests of the catalog/enrich functions against an in-memory fake of the KV REST API.
// Paid stages (spec lookup, Claude batches) stay off: their flags are not set here.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as catalog from './catalog'
import * as enrich from './enrich'
import * as health from './health'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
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
