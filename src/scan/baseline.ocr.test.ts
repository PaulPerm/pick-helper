// BEFORE numbers: the scan pipeline as it was before the speed work (commit 4ba0c1e), replayed
// in Node on the 4 fixture pages. Each live pass reads the whole frame (1280 px wide) with the
// main worker; auto-capture needs the same lot set on 2 passes; then every lot number is re-read
// alone (cropped, 2x, single-line lot worker). Run with: npm run test:ocr
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { createWorker, PSM } from 'tesseract.js'
import { describe, expect, it } from 'vitest'
import { pageText } from '../columns'
import { parseLots } from '../engine'
import { linesOf, type OcrLine } from '../ocrcheck'

const PAGES = [1, 2, 3, 4].map(n => `src/fixtures/scan/page${n}.png`)
const CACHE = 'node_modules/.cache/tesseract'
const LOT_WORD = /^\d{1,5}[a-z]{0,3}$/i
const ms = (t: number) => Math.round(performance.now() - t)

describe('scan speed: BEFORE (full-frame passes + per-lot re-read)', () => {
  it('reads the 4 fixture pages and reports timings', async () => {
    let t = performance.now()
    const main = await createWorker('eng', 1, { cachePath: CACHE })
    const initMain = ms(t)
    t = performance.now()
    const lotW = await createWorker('eng', 1, { cachePath: CACHE })
    await lotW.setParameters({ tessedit_char_whitelist: '0123456789rtbwoscpa', tessedit_pageseg_mode: PSM.SINGLE_LINE })
    const initLot = ms(t)

    const all: string[] = []
    const report: string[] = [`worker init: main ${initMain} ms, lot ${initLot} ms`]
    let total = 0
    for (const path of PAGES) {
      const src = sharp(readFileSync(path)).grayscale()
      const frame = await src.clone().resize({ width: 1280 }).png().toBuffer()
      const passes: number[] = []
      let data!: { text: string; lines: OcrLine[] }
      for (let i = 0; i < 2; i++) { // two identical passes before auto-capture
        const p0 = performance.now()
        const { data: d } = await main.recognize(frame, {}, { text: true, blocks: true })
        data = { text: d.text, lines: linesOf(d as never) }
        parseLots(pageText(data))
        passes.push(ms(p0))
      }
      // final read: re-read each lot word alone at 2x
      const f0 = performance.now()
      for (const ln of data.lines) {
        const w = ln.words[0]
        const token = w ? w.text.replace(/[^0-9a-z]/gi, '') : ''
        if (!w?.bbox || !LOT_WORD.test(token) || !/[a-z]{3,}/i.test(ln.text.slice(w.text.length))) continue
        const { x0, y0, x1, y1 } = w.bbox
        const crop = await sharp(frame).extract({ left: Math.max(0, x0 - 4), top: Math.max(0, y0 - 4), width: x1 - x0 + 8, height: y1 - y0 + 8 })
          .resize({ width: (x1 - x0 + 8) * 2 }).png().toBuffer()
        await lotW.recognize(crop)
      }
      const finalMs = ms(f0)
      const p1 = performance.now()
      const lots = parseLots(pageText(data))
      const parseMs = ms(p1)
      all.push(...lots.map(l => l.lot))
      const capture = passes.reduce((a, b) => a + b, 0) + finalMs + parseMs
      total += capture
      report.push(`${path.split('/').pop()}: passes ${passes.join(' + ')} ms, final re-read ${finalMs} ms, parse ${parseMs} ms -> ${capture} ms to capture, ${lots.length} lots`)
    }
    report.push(`TOTAL ${total} ms for 4 pages, ${new Set(all).size} distinct lots`)
    console.log('\nBEFORE\n' + report.join('\n'))
    await main.terminate(); await lotW.terminate()
    expect(new Set(all).size).toBeGreaterThan(0)
  }, 600_000)
})
