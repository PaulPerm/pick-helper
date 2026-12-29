// Pull a Rockey Auctions catalog from HiBid's public GraphQL into a CSV for Catalog tools.
// One-time pulls for personal testing. Polite: 1 request per second, a clear User-Agent, and
// ONLY public lot fields (lot number, title, description, quantity) - never bidder/buyer data.
//
//   node scripts/pull-hibid.mjs <hibidAuctionId> <auctionNumber>
//   node scripts/pull-hibid.mjs 804943 1124
//
// Writes data/catalogs/catalog-<auctionNumber>.csv (lot,title,description). data/catalogs/ is
// git-ignored: full catalogs are not committed. Node 18+, no dependencies.
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const ENDPOINT = 'https://rockeyauctions.hibid.com/graphql'
const USER_AGENT = 'SeeMyPallets personal test'
const PAGE = 100
const DELAY_MS = 1000
const DESC_MAX = 800
// Only these fields. Do not add bidder, buyer, winner or contact fields.
const QUERY = 'query($n:Int!,$a:Int!){ lotSearch(input:{auctionId:$a}, pageNumber:$n, pageLength:100, sortDirection:ASC){ pagedResults{ totalCount results{ lotNumber lead description quantity } } } }'

const sleep = ms => new Promise(r => setTimeout(r, ms))
const ws = s => String(s ?? '').replace(/\s+/g, ' ').trim()

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }
export function stripHtml(html) {
  return String(html ?? '')
    .replace(/<\s*(br|\/p|\/div|\/li|\/tr|\/h\d)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
      return ENTITIES[e.toLowerCase()] ?? m
    })
}

// Lines worth keeping: Brand / Model / Retail, plus anything about size, weight or pack contents.
const KEEP_LINE = /^\s*(brand|model|retail)\b/i
const KEEP_FACT = /\b(weight|width|height|depth|length|dimensions?|assembled|pack size|package|pieces?)\b|\d\s*(in\.|in\b|inch(es)?\b|ft\.|ft\b|feet\b|lbs?\b|pounds?\b|gal\b|gallons?\b|cu\.?\s*ft\b)|\bcu\.?\s*ft\b/i

export function cleanDescription(html) {
  let text = stripHtml(html)
  const cut = text.search(/disclaimer\s*:/i)
  if (cut >= 0) text = text.slice(0, cut)
  const kept = []
  for (const raw of text.split('\n')) {
    const line = ws(raw)
    if (!line || /^site\s*:/i.test(line)) continue
    if (KEEP_LINE.test(line)) { kept.push(line); continue }
    // Long lines: judge sentence by sentence (". " followed by a capital, so "24 in. x" stays whole).
    for (const s of line.split(/(?<=[.!?])\s+(?=[A-Z])/)) if (KEEP_FACT.test(s)) kept.push(ws(s))
  }
  let out = ''
  for (const k of [...new Set(kept)]) {
    const next = out ? `${out}\n${k}` : k
    if (next.length > DESC_MAX) { if (!out) out = k.slice(0, DESC_MAX); break }
    out = next
  }
  return out
}

// Announcements (WELCOME, NO SHIPPING, TERMS...) have an "a" lot number (1a, 11a, 999a). Titles
// alone aren't a signal: "Welcome Bow ... Layering Mat" (1124 lot 1427) is a real item.
export const isAnnouncement = r => /^\d*a$/i.test(ws(r.lotNumber)) || /\bdo not bid\b/i.test(ws(r.lead))

export function toRow(r) {
  return { lot: ws(r.lotNumber).toLowerCase(), title: ws(r.lead), description: cleanDescription(r.description) }
}

const q = v => `"${String(v).replace(/"/g, '""')}"`
export const toCsv = rows => ['lot,title,description', ...rows.map(r => [r.lot, r.title, r.description].map(q).join(','))].join('\r\n') + '\r\n'

async function fetchPage(auctionId, n) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT },
      body: JSON.stringify({ query: QUERY, variables: { n, a: auctionId } }),
    })
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      const wait = 5000 * attempt
      console.log(`  page ${n}: HTTP ${res.status}, waiting ${wait / 1000} s`)
      await sleep(wait)
      continue
    }
    if (!res.ok) throw new Error(`page ${n}: HTTP ${res.status}`)
    const body = await res.json()
    if (body.errors?.length) throw new Error(`page ${n}: ${body.errors.map(e => e.message).join('; ')}`)
    const paged = body.data?.lotSearch?.pagedResults
    if (!paged) throw new Error(`page ${n}: unexpected response`)
    return paged
  }
}

async function main() {
  const [hibidId, auctionNumber] = process.argv.slice(2)
  if (!/^\d+$/.test(hibidId ?? '') || !/^\d{3,6}$/.test(auctionNumber ?? '')) {
    console.error('usage: node scripts/pull-hibid.mjs <hibidAuctionId> <auctionNumber>\n  e.g. node scripts/pull-hibid.mjs 804943 1124')
    process.exit(1)
  }
  const auctionId = Number(hibidId)
  const results = []
  let total = Infinity
  for (let n = 1; (n - 1) * PAGE < total; n++) {
    if (n > 1) await sleep(DELAY_MS)
    const paged = await fetchPage(auctionId, n)
    total = paged.totalCount
    results.push(...paged.results)
    console.log(`  page ${n}/${Math.ceil(total / PAGE)}: ${results.length} of ${total}`)
    if (!paged.results.length) break
  }

  const announcements = results.filter(isAnnouncement)
  const rows = results.filter(r => !isAnnouncement(r)).map(toRow)
  const bad = rows.filter(r => !/^\d{1,5}[a-z]{0,2}$/.test(r.lot) || !r.title)
  const seen = new Set()
  const good = rows.filter(r => !bad.includes(r) && !seen.has(r.lot) && seen.add(r.lot))

  mkdirSync('data/catalogs', { recursive: true })
  const file = `data/catalogs/catalog-${auctionNumber}.csv`
  writeFileSync(file, toCsv(good))
  // What was left out, for checking (catalog data only: lot number + title).
  const skippedFile = `data/catalogs/skipped-${auctionNumber}.txt`
  writeFileSync(skippedFile, [...announcements.map(r => `announcement\t${ws(r.lotNumber)}\t${ws(r.lead)}`),
    ...bad.map(r => `unusable\t${r.lot}\t${r.title}`)].join('\n') + '\n')
  const kb = statSync(file).size / 1024
  console.log(`\n${file}: ${good.length} lots, ${kb >= 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${Math.round(kb)} KB`}`)
  console.log(`skipped ${announcements.length} announcement lots${bad.length ? `, ${bad.length} with an unusable lot number or no title (e.g. ${bad.slice(0, 3).map(r => r.lot || '?').join(', ')})` : ''}${rows.length - bad.length - good.length ? `, ${rows.length - bad.length - good.length} duplicates` : ''}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch(e => { console.error(e.message); process.exit(1) })
}
