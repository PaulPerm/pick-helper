// Minimal Upstash Redis REST client (Vercel's former "KV"). Connecting an Upstash for Redis store
// from the Vercel Marketplace adds the credentials as env vars; either naming style works:
// KV_REST_API_URL / KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.

async function cmd<T = unknown>(...args: (string | number)[]): Promise<T> {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) throw new Error('Redis is not configured: connect an Upstash for Redis store to the project in Vercel (Storage / Marketplace)')
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
  if (!res.ok) throw new Error(`KV ${args[0]} failed: ${res.status}`)
  return ((await res.json()) as { result: T }).result
}

export async function kvGet<T>(key: string): Promise<T | null> {
  const v = await cmd<string | null>('GET', key)
  return v ? (JSON.parse(v) as T) : null
}

export async function kvSet(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
  if (ttlSeconds) await cmd('SET', key, JSON.stringify(value), 'EX', ttlSeconds)
  else await cmd('SET', key, JSON.stringify(value))
}

// Several keys in one round trip (missing keys come back as null).
export async function kvMGet<T>(keys: string[]): Promise<(T | null)[]> {
  if (!keys.length) return []
  const vals = await cmd<(string | null)[]>('MGET', ...keys)
  return vals.map(v => (v ? (JSON.parse(v) as T) : null))
}

export const kvExists = (...keys: string[]) => cmd<number>('EXISTS', ...keys)
export const kvDel = (...keys: string[]) => (keys.length ? cmd<number>('DEL', ...keys) : Promise.resolve(0))

export const kvPing = () => cmd<string>('PING')

// All keys matching a pattern (SCAN, so it never blocks Redis). Fine for a few hundred keys.
export async function kvKeys(pattern: string): Promise<string[]> {
  const out: string[] = []
  let cursor = '0'
  for (let i = 0; i < 100; i++) {
    const [next, keys] = await cmd<[string, string[]]>('SCAN', cursor, 'MATCH', pattern, 'COUNT', 500)
    out.push(...keys)
    cursor = String(next)
    if (cursor === '0') break
  }
  return [...new Set(out)]
}

export const kvIncr = (key: string) => cmd<number>('INCR', key)
export const kvExpire = (key: string, seconds: number) => cmd('EXPIRE', key, seconds)
