// In-browser OCR helpers. Images never leave the phone: frames are drawn into
// in-memory canvases, read by tesseract.js locally, then dropped.
// (The OCR engine + English data are downloaded once and cached by the browser.)
import type { Worker } from 'tesseract.js'
import { linesOf, type OcrLine } from './ocrcheck'
import { COLUMN_CHARS, type Imaging } from './scan/pipeline'

export type OcrWorker = Worker

// Crop a region of an image/video/canvas, downscale to at most `maxWidth`, and grayscale it.
export function toGrayCanvas(
  src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, maxWidth: number,
): HTMLCanvasElement {
  const scale = Math.min(1, maxWidth / sw)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(sw * scale))
  canvas.height = Math.max(1, Math.round(sh * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i + 1] = d[i + 2] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

// One reusable English worker. Lazy-loaded so tesseract isn't in the main bundle.
export async function createOcrWorker(onProgress?: (pct: number) => void): Promise<OcrWorker> {
  const { createWorker } = await import('tesseract.js')
  return createWorker('eng', undefined, {
    logger: m => { if (m.status === 'recognizing text') onProgress?.(Math.round(m.progress * 100)) },
  })
}

// Characters a lot number can contain (digits + suffix letters).
export const LOT_CHARS = '0123456789rtbwoscpa'

// A second worker tuned for re-reading one lot-number word at a time: single-line page mode
// and a digits+suffix whitelist. Kept separate so the main worker's settings never change.
export async function createLotWorker(): Promise<OcrWorker> {
  const { createWorker, PSM } = await import('tesseract.js')
  const w = await createWorker('eng')
  await w.setParameters({ tessedit_char_whitelist: LOT_CHARS, tessedit_pageseg_mode: PSM.SINGLE_LINE })
  return w
}

// Crop a box from a canvas with padding and scale it up (small text reads better bigger).
export function cropScaled(
  src: HTMLCanvasElement, box: { x0: number; y0: number; x1: number; y1: number }, pad: number, scale: number,
): HTMLCanvasElement {
  const x = Math.max(0, box.x0 - pad), y = Math.max(0, box.y0 - pad)
  const w = Math.min(src.width - x, box.x1 - box.x0 + 2 * pad)
  const h = Math.min(src.height - y, box.y1 - box.y0 + 2 * pad)
  const out = document.createElement('canvas')
  out.width = Math.max(1, Math.round(w * scale))
  out.height = Math.max(1, Math.round(h * scale))
  const ctx = out.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, x, y, w, h, 0, 0, out.width, out.height)
  return out
}

// Catalog mode: a worker that reads only lot-number characters from a cropped column. The page
// segmentation mode changes per read (block for the column, single line for one row).
export interface ColumnReader { worker: OcrWorker; read: (img: HTMLCanvasElement, psm: 6 | 7 | 11) => Promise<{ text: string; confidence: number; lines: OcrLine[] }> }
export async function createColumnReader(): Promise<ColumnReader> {
  const { createWorker, PSM } = await import('tesseract.js')
  const w = await createWorker('eng')
  const MODE = { 6: PSM.SINGLE_BLOCK, 7: PSM.SINGLE_LINE, 11: PSM.SPARSE_TEXT }
  await w.setParameters({ tessedit_char_whitelist: COLUMN_CHARS, tessedit_pageseg_mode: MODE[6] })
  let cur: 6 | 7 | 11 = 6
  return {
    worker: w,
    read: async (img, psm) => {
      if (psm !== cur) { await w.setParameters({ tessedit_pageseg_mode: MODE[psm] }); cur = psm }
      const { data } = await w.recognize(img, {}, { text: true, blocks: true })
      return { text: data.text, confidence: data.confidence, lines: linesOf(data) }
    },
  }
}

// A canvas as the scan pipeline's Imaging: crops are new canvases, scaled with smoothing.
export function canvasImaging(src: HTMLCanvasElement): Imaging<HTMLCanvasElement> {
  return {
    width: src.width,
    height: src.height,
    crop: async (r, scale) => {
      const out = document.createElement('canvas')
      out.width = Math.max(1, Math.round(r.w * scale))
      out.height = Math.max(1, Math.round(r.h * scale))
      const ctx = out.getContext('2d')!
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, out.width, out.height)
      return out
    },
  }
}
