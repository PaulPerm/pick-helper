// GET /api/health -> is the catalog server set up? Public, so it never returns a secret:
// only whether Redis answers, whether ADMIN_TOKEN is set (yes/no), and which catalogs are stored.
import { json } from './_lib/http.js'
import { kvKeys, kvPing } from './_lib/kv.js'

export async function GET(): Promise<Response> {
  const adminTokenSet = !!process.env.ADMIN_TOKEN
  try {
    const pong = await kvPing()
    const auctions = (await kvKeys('catalog:*:meta'))
      .map(k => k.split(':')[1])
      .filter(id => /^\d{3,6}$/.test(id))
      .sort()
    return json({ ok: pong === 'PONG' && adminTokenSet, redis: pong === 'PONG' ? 'ok' : 'error', adminTokenSet, catalogs: auctions.length, auctions })
  } catch (e) {
    return json({ ok: false, redis: 'error', redisError: (e as Error).message, adminTokenSet, catalogs: null, auctions: [] }, 503)
  }
}
