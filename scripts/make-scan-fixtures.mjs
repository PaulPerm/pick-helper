// Builds the scan fixtures: synthetic pick-sheet pages rendered to PNG with headless Chrome,
// plus matching catalog CSVs. The buyer block is a placeholder; no real customer data.
//
//   node scripts/make-scan-fixtures.mjs 1120    4 pages, the 23-lot big test order (src/pack.test.ts)
//   node scripts/make-scan-fixtures.mjs trial   5 pages, 27 real lots from auctions 1123 + 1124
//                                               (titles from data/catalogs/, pulled with pull-hibid.mjs)
// Needs Google Chrome (set CHROME to its path if it isn't in the default place).
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const OUT = 'src/fixtures/scan'
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const SET = process.argv[2] ?? '1120'

// ---- set "1120": lot, title, description, qty ----
const LOTS_1120 = [
  ['64pp', 'Eclipse Blackout Eyeshade', 'Contoured sleep mask, 2 pack', 1],
  ['66pp', '18 Gal Haul-it-All Moving Tote Bag 2-Pack', 'Heavy duty reusable bags', 1],
  ['68pp', '10-Year Battery Smoke & CO Detector', 'Model KN-COSM-IBCA', 1],
  ['70pp', 'LED Light Bulb 4-Pack', '60W equivalent A19 daylight', 1],
  ['72pp', 'Smart Door Lock with Keypad', 'Satin nickel, Model 99140', 1],
  ['84pp', 'Cabinet Pull 10-Pack', '3 in. matte black', 1],
  ['86pp', 'Burner Tips Plumber Set', 'Assorted sizes', 1],
  ['88pp', 'Work Gloves Large', 'Leather palm, 3 pair', 1],
  ['90pp', 'Tape Measure 25 ft', 'Magnetic tip', 1],
  ['85r', 'Chrome 3-Tier Steel Garage Wire Shelving Unit', 'Model 85-3T', 1],
  ['77r', 'Cordless Hammer Drill', 'Tool only, Model DCD778', 1],
  ['721o', 'Delta Classic 500 White Shower Base 32x32', 'B12135-3232-WH', 1],
  ['783o', 'Assorted Blinds', 'Various sizes', 1],
  ['918o', 'Sterilite Stacking Drawer 16 Qt', 'Clear with white frame', 1],
  ['896', 'AirGuard Premium Underlayment 300 sq ft 2 mm', '70-105-300 ROBERTS', 1],
  ['976', 'Courtland Polar White Wall Microwave Shelf', 'Model 976-PW', 1],
  ['1076', 'GE 1.1 Cu. Ft. Countertop Microwave Oven', 'Stainless steel', 2],
  ['1093', 'Metalux 2-ft x 2-ft Switchable White LED Panel', 'Model 22CZ2', 1],
  ['1242', '1500 Series Pocket Door Frame 24-36 x 80 in.', 'Model 1500', 1],
  ['1338', '9 ft Pre-Lit LED Noble Fir Christmas Tree', 'Model 21WL10159', 1],
  ['1345', 'Dusk Cherry Stair Tread + Riser Kit (2-Pack)', 'Prefinished oak', 1],
  ['1592', 'Commercial Electric LED High Bay 18000 lm', 'Model HB18K', 1],
  ['1724', '30x13x36 Wall Cabinet', 'Unfinished oak', 1],
]

// ---- set "trial": real lot numbers + titles from the 1123 / 1124 catalogs ----
// Picked to be hard: every suffix (t b r pp w s os ss l pl, none), and look-alike pairs that
// both exist in 1124 (64pp / 64r, 1255 / 1255r), so a dropped or misread suffix is caught.
const TRIAL = {
  1123: { header: '1123 TOOL & BATTERY ~NORRY~', lots: '114t 607t 869b 1231t 1731t' },
  1124: { header: '1124 HOME IMPROVEMENT ~NORRY~ & ~LEWISBURG~', lots: '64pp 64r 122r 452pp 657r 700pl 902pp 1037r 1201 1209r 1255 1255r 1444 1530os 1624s 1675ss 1708w 1927w 2017 2180ss 3001l 3049l' },
}
const QTY = { '869b': 2, '2180ss': 11, '1675ss': 15, '452pp': 3 }
const PER_PAGE = 6

function parseCsv(t) {
  const rows = []; let f = '', r = [], q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++ } else q = false } else f += c }
    else if (c === '"') q = true
    else if (c === ',') { r.push(f); f = '' }
    else if (c === '\n') { r.push(f.replace(/\r$/, '')); rows.push(r); r = []; f = '' }
    else f += c
  }
  return rows.slice(1)
}

// Rows of a sheet: { header } lines and { lot, title, desc, qty } lots, in print order.
function sheetRows() {
  if (SET === '1120') return [{ header: '1120 HOME IMPROVEMENT ~NORRY~ & ~LEWISBURG~' }, ...LOTS_1120.map(([lot, title, desc, qty]) => ({ lot, title, desc, qty }))]
  const rows = []
  for (const [auction, { header, lots }] of Object.entries(TRIAL)) {
    const cat = new Map(parseCsv(readFileSync(`data/catalogs/catalog-${auction}.csv`, 'utf8')).map(r => [r[0], r]))
    rows.push({ header })
    const sorted = lots.split(' ').sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b))
    for (const lot of sorted) {
      const c = cat.get(lot)
      if (!c) throw new Error(`lot ${lot} is not in catalog ${auction}`)
      const desc = (c[2].split('\n').find(l => !/^(brand|model|retail)\b/i.test(l)) ?? '').slice(0, 60)
      rows.push({ lot, auction, title: c[1], desc, qty: QTY[lot] ?? 1 })
    }
  }
  return rows
}

// Split into pages of PER_PAGE lots (headers ride along with the lot after them).
function paginate(rows) {
  const pages = [[]]; let n = 0
  for (const r of rows) {
    if (r.lot && n === PER_PAGE) { pages.push([]); n = 0 }
    pages[pages.length - 1].push(r)
    if (r.lot) n++
  }
  return pages
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
const page = (rows, i, last) => {
  let k = 0
  const body = rows.map(r => {
    if (r.header) return `<tr><td colspan=5 style="padding:8px 0;font-weight:bold">${esc(r.header)}</td></tr>`
    const j = k++
    return `<tr style="${j % 2 ? '' : 'background:#e6e6e6'}"><td>${r.lot}</td><td>${esc(r.title)}</td><td>${esc(r.desc)}</td><td>${r.qty}</td><td>$${(5 + j * 3).toFixed(2)}</td></tr>
<tr><td></td><td colspan=2>Hammer Price $${(4 + j * 3).toFixed(2)} &nbsp; Buyer's Premium $1.00</td><td></td><td></td></tr>`
  }).join('\n')
  return `<html><head><style>td{vertical-align:top;padding:4px 0}</style></head>
<body style="margin:0;width:1600px;background:#fff;font-family:Arial;color:#111;font-size:22px"><div style="padding:30px 40px">
${i === 0 ? '<div>Pat Example</div><div>100 Sample Rd, Exampleville</div><div>Bidcard #: 0000</div>' : `<div style="color:#555">Page ${i + 1}</div>`}
<table style="width:100%;margin-top:30px;border-collapse:collapse;font-size:22px">
<tr style="font-weight:bold;border-bottom:2px solid #000"><td style="width:120px">Lot #</td><td style="width:520px">Title</td><td style="width:560px">Description</td><td style="width:80px">Qty</td><td>Charge</td></tr>
${body}
</table>
${last ? '<div style="margin-top:30px">Lot Total: $128.00</div>' : ''}
</div></body></html>`
}

const rows = sheetRows()
const pages = SET === '1120' ? [rows.slice(0, 7), rows.slice(7, 13), rows.slice(13, 19), rows.slice(19)] : paginate(rows)
const name = i => (SET === '1120' ? `page${i + 1}.png` : `trial-p${i + 1}.png`)

mkdirSync(OUT, { recursive: true })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9351', '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'])
let targets
for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:9351/json')).json(); if (targets.some(t => t.type === 'page')) break } catch {} await sleep(200) }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl)
await new Promise(r => ws.addEventListener('open', r))
let id = 0; const pending = new Map()
ws.addEventListener('message', e => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id) })
const send = (method, params = {}) => new Promise(r => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) })

for (let i = 0; i < pages.length; i++) {
  const html = page(pages[i], i, i === pages.length - 1)
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1200, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: 'data:text/html;base64,' + Buffer.from(html).toString('base64') })
  await sleep(600)
  const { result } = await send('Runtime.evaluate', { expression: 'document.body.scrollHeight', returnByValue: true })
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: result.value, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(OUT, name(i)), Buffer.from(shot.result.data, 'base64'))
}
ws.close(); proc.kill()

const q = s => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
if (SET === '1120') {
  writeFileSync(join(OUT, 'catalog-1120.csv'), ['lot,title,description', ...LOTS_1120.map(([l, t, d]) => [l, t, d].map(q).join(','))].join('\n') + '\n')
} else {
  // Only the fixture lots (lot + title): full catalogs stay out of git. The OCR test uses the
  // full catalogs in data/catalogs/ when they are there.
  for (const auction of Object.keys(TRIAL)) {
    const mine = rows.filter(r => r.auction === auction)
    writeFileSync(join(OUT, `catalog-${auction}.csv`), ['lot,title,description', ...mine.map(r => [r.lot, r.title, ''].map(q).join(','))].join('\n') + '\n')
  }
  // What each page should read: auction-lot ids and qty.
  writeFileSync(join(OUT, 'trial-expected.json'), JSON.stringify(pages.map(p => p.filter(r => r.lot).map(r => ({ id: `${r.auction}-${r.lot}`, qty: r.qty }))), null, 1) + '\n')
}
console.log(`wrote ${pages.length} pages to ${OUT}`)
process.exit(0)
