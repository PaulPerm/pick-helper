// Catalog-mode scan on the 1123 / 1124 trial fixtures (scripts/make-scan-fixtures.mjs trial):
// 5 synthetic pick-sheet pages with 27 real lots, incl. look-alikes that both exist (64pp / 64r,
// 1255 / 1255r) and every suffix. Real tesseract in Node, same pipeline code as the phone.
// Uses the FULL catalogs in data/catalogs/ when present (thousands of near neighbours to snap
// to wrongly), else the fixture subsets. Run with: npm run test:ocr
import { existsSync, readFileSync } from 'node:fs'
import sharp from 'sharp'
import { createWorker, PSM, type Worker } from 'tesseract.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { catalogFromCsv } from '../enrich/csv'
import { indexCatalogs, type CatalogIndex } from '../enrich/snap'
import { linesOf } from '../ocrcheck'
import { catalogRead, COLUMN_CHARS, detailsText, locate, readFrame, type Imaging, type Psm, type Readers } from './pipeline'

const DIR = 'src/fixtures/scan'
const CACHE = 'node_modules/.cache/tesseract'
const EXPECTED: { id: string; qty: number }[][] = JSON.parse(readFileSync(`${DIR}/trial-expected.json`, 'utf8'))
const ms = (t: number) => Math.round(performance.now() - t)

function catalogs(): { index: CatalogIndex; full: boolean } {
  const full = ['1123', '1124'].every(a => existsSync(`data/catalogs/catalog-${a}.csv`))
  const path = (a: string) => (full ? `data/catalogs/catalog-${a}.csv` : `${DIR}/catalog-${a}.csv`)
  return { full, index: indexCatalogs(['1123', '1124'].map(a => ({ auctionId: a, lots: catalogFromCsv(readFileSync(path(a), 'utf8')) }))) }
}

// A phone-camera-like frame: smaller, slightly soft, slightly tilted, JPEG.
async function frame(path: string, variant: 'clean' | 'phone'): Promise<Buffer> {
  const img = sharp(readFileSync(path)).grayscale()
  if (variant === 'clean') return img.png().toBuffer()
  return sharp(await img.rotate(0.7, { background: '#ffffff' }).resize({ width: 1000 }).blur(0.6).jpeg({ quality: 70 }).toBuffer()).png().toBuffer()
}

async function imaging(buf: Buffer): Promise<Imaging<Buffer>> {
  const meta = await sharp(buf).metadata()
  return {
    width: meta.width!, height: meta.height!,
    crop: async (r, scale) => {
      const left = Math.round(r.x), top = Math.round(r.y)
      const width = Math.min(meta.width! - left, Math.round(r.w)), height = Math.min(meta.height! - top, Math.round(r.h))
      return sharp(buf).extract({ left, top, width, height }).resize({ width: Math.max(1, Math.round(width * scale)), kernel: 'lanczos3' }).png().toBuffer()
    },
  }
}

let main: Worker, column: Worker
let psmNow: Psm | 0 = 0
const readers: Readers<Buffer> = {
  main: async img => { const { data } = await main.recognize(img, {}, { text: true, blocks: true }); return { text: data.text, confidence: data.confidence, lines: linesOf(data as never) } },
  column: async (img, psm) => {
    if (psm !== psmNow) { await column.setParameters({ tessedit_pageseg_mode: psm === 6 ? PSM.SINGLE_BLOCK : PSM.SPARSE_TEXT }); psmNow = psm }
    const { data } = await column.recognize(img, {}, { text: true, blocks: true })
    return { text: data.text, confidence: data.confidence, lines: linesOf(data as never) }
  },
}

beforeAll(async () => {
  main = await createWorker('eng', 1, { cachePath: CACHE })
  column = await createWorker('eng', 1, { cachePath: CACHE })
  await column.setParameters({ tessedit_char_whitelist: COLUMN_CHARS, tessedit_pageseg_mode: PSM.SINGLE_BLOCK })
  psmNow = 6
}, 120_000)
afterAll(async () => { await main?.terminate(); await column?.terminate() })

describe.each(['clean', 'phone'] as const)('catalog-mode scan, 1123/1124 trial sheets (%s)', variant => {
  it('reads every lot, no fake lots, and reports per-page times', async () => {
    const { index, full } = catalogs()
    const report: string[] = [`catalogs: ${full ? 'FULL data/catalogs (1123: ' + index.byAuction.get('1123')!.size + ', 1124: ' + index.byAuction.get('1124')!.size + ' lots)' : 'fixture subsets'}`]
    let hint: string | undefined
    let total = 0
    const got: string[] = [], want: string[] = [], qtyBad: string[] = []
    for (let p = 0; p < EXPECTED.length; p++) {
      const img = await imaging(await frame(`${DIR}/trial-p${p + 1}.png`, variant))
      // pass 1: locate, then read the columns
      let t = performance.now()
      const loc = await locate(img, readers)
      expect(loc.cache, `page ${p + 1}: table not found`).toBeTruthy()
      const r1 = await readFrame(img, readers, loc.cache!)
      const s1 = catalogRead(r1.lines, loc.cache!, img.height, index, hint, r1.qty, r1.rows)
      const pass1 = ms(t)
      // pass 2 (what the phone does next): locate again in parallel with the column reads
      t = performance.now()
      const [loc2, r2] = await Promise.all([locate(img, readers), readFrame(img, readers, loc.cache!)])
      const s2 = catalogRead(r2.lines, loc2.cache!, img.height, index, hint, r2.qty, loc2.cache!.hammerRows || r2.rows)
      const pass2 = ms(t)
      expect(s2.key).toBe(s1.key) // same frame, same read: auto-capture fires after pass 2
      total += pass1 + pass2
      hint = s2.lastAuction
      const ids = s2.lots.map(l => l.id)
      got.push(...ids); want.push(...EXPECTED[p].map(e => e.id))
      for (const e of EXPECTED[p]) {
        const l = s2.lots.find(x => x.id === e.id)
        // the app multiplies Qty by a "(3) ..." count in the title
        const wantQty = l ? e.qty * parseInt(l.text.match(/^\(\s*(\d{1,2})\s*\)/)?.[1] ?? '1', 10) : e.qty
        if (l && l.qty !== wantQty) qtyBad.push(`${e.id} qty ${l.qty} (want ${wantQty})`)
      }
      report.push(`page ${p + 1}: ${pass1 + pass2} ms to capture (pass 1 ${pass1} = locate ${loc.ms} + qty ${r1.ms.qty} + lot ${r1.ms.lot}${r1.psm11 ? ' incl. PSM 11' : ''}; pass 2 ${pass2}) · ${ids.length}/${EXPECTED[p].length} lots · rows seen ${s2.rowsSeen} · not read ${s2.missing}`)
      if (ids.length !== EXPECTED[p].length || ids.some(id => !EXPECTED[p].some(e => e.id === id)) || s2.missing) {
        report.push(detailsText({ at: '', rawText: s2.rawText, rows: s2.rows, rowsSeen: s2.rowsSeen, kept: s2.lots.length, missing: s2.missing, passes: 2, ms: { locate: loc.ms, lot: r1.ms.lot, qty: r1.ms.qty, total: pass1 } }, p + 1))
      }
    }
    const fake = got.filter(id => !want.includes(id))
    const lost = want.filter(id => !got.includes(id))
    report.push(`TOTAL ${total} ms for ${EXPECTED.length} pages · ${got.length - fake.length}/${want.length} lots read · fake ${fake.length ? fake.join(', ') : 0} · missed ${lost.length ? lost.join(', ') : 0}${qtyBad.length ? ' · qty wrong: ' + qtyBad.join(', ') : ''}`)
    console.log(`\nCATALOG MODE (${variant})\n` + report.join('\n'))
    expect(fake).toEqual([])
    expect(lost).toEqual([])
    // Qty is exact on clean pages; on the soft, tilted "phone" frames a cell can misread (11 / 1),
    // reported above but not (yet) required.
    if (variant === 'clean') expect(qtyBad).toEqual([])
  }, 600_000)
})
