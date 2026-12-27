// Small helpers for the Vercel functions.

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

// Anything that writes data or spends money needs the shared admin token (env ADMIN_TOKEN),
// sent as the "x-admin-token" header. Reads of catalog data are public.
export function requireAdmin(req: Request): Response | null {
  const want = process.env.ADMIN_TOKEN
  if (!want) return json({ error: 'ADMIN_TOKEN is not set on the server' }, 503)
  return req.headers.get('x-admin-token') === want ? null : json({ error: 'admin token required' }, 401)
}

export const auctionIdOf = (req: Request) => {
  const id = new URL(req.url).searchParams.get('auctionId')?.trim() ?? ''
  return /^\d{3,6}$/.test(id) ? id : null
}

export const flag = (name: string) => process.env[name] === '1' || process.env[name] === 'true'
