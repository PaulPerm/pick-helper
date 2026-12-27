// Minimal Vercel KV (Upstash Redis REST) client. Env: KV_REST_API_URL, KV_REST_API_TOKEN
// (set automatically when a KV / Upstash store is connected to the Vercel project).

async function cmd<T = unknown>(...args: (string | number)[]): Promise<T> {
  const url = process.env.KV_REST_API_URL, token = process.env.KV_REST_API_TOKEN
  if (!url || !token) throw new Error('KV is not configured (KV_REST_API_URL / KV_REST_API_TOKEN)')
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

export const kvIncr = (key: string) => cmd<number>('INCR', key)
export const kvExpire = (key: string, seconds: number) => cmd('EXPIRE', key, seconds)
