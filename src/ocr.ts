// In-browser OCR for pick sheets. The photo never leaves the phone:
// it is decoded into a canvas, read by tesseract.js locally, then dropped.
// (The OCR engine + English data are downloaded once and cached by the browser.)

const TARGET_WIDTH = 1600

// Downscale to ~1600px wide and convert to grayscale.
async function prepare(file: File): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file) // honors EXIF rotation in modern browsers
  const scale = Math.min(1, TARGET_WIDTH / bmp.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close()

  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    d[i] = d[i + 1] = d[i + 2] = y
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

export async function readSheet(file: File, onProgress: (pct: number) => void): Promise<string> {
  onProgress(0)
  const canvas = await prepare(file)
  // Lazy-load so tesseract isn't in the main bundle.
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng', undefined, {
    logger: m => { if (m.status === 'recognizing text') onProgress(Math.round(m.progress * 100)) },
  })
  try {
    const { data } = await worker.recognize(canvas)
    return data.text
  } finally {
    await worker.terminate()
    canvas.width = canvas.height = 0 // release pixels
  }
}
