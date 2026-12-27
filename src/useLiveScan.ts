// One camera stream + one OCR worker + one reading loop for the whole app.
// The full-screen scanner and the result-screen strip both attach a <video> view to it,
// so switching between them never restarts the camera (iOS home-screen apps can re-prompt).
// Frames only ever live in memory; nothing is stored or uploaded.
import { useCallback, useEffect, useRef, useState } from 'react'
import { parseLots, type Lot } from './engine'
import { countHammerRows, frameReady, lotsKey, nextCapture, rowsBelow } from './capture'
import { pageText } from './columns'
import { createLotWorker, createOcrWorker, cropScaled, toGrayCanvas, type OcrWorker } from './ocr'
import { linesOf, type OcrLine } from './ocrcheck'

export type CameraState = 'off' | 'starting' | 'on' | 'denied' | 'unavailable'
export type ReadState = 'loading' | 'looking' | 'holding' | 'error'
export interface Region { sx: number; sy: number; sw: number; sh: number }
export interface ScanView { video: HTMLVideoElement; region: (v: HTMLVideoElement) => Region }
export interface Capture { text: string; lines: OcrLine[]; lots: Lot[]; manual: boolean }

const LIVE_WIDTH = 1280
const PHOTO_WIDTH = 1600
type OcrRead = { text: string; confidence: number; lines: OcrLine[] }
const LOT_WORD = /^\d{1,5}[a-z]{0,3}$/i
// What a capture hands to the app: the column-aware page text and its lots.
const capture = (r: OcrRead) => { const text = pageText(r); return { text, lines: r.lines, lots: parseLots(text) } }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export interface LiveScan {
  camera: CameraState
  read: ReadState
  stream: MediaStream | null
  pct: number
  attach: (view: ScanView | null) => void
  shutter: () => void
  resetPage: () => void
  readPhoto: (file: File) => Promise<void>
  retryCamera: () => void
}

export function useLiveScan({ camera: wantCamera, reading, onCapture }: {
  camera: boolean      // keep the camera stream running
  reading: boolean     // run OCR passes on the attached view
  onCapture: (c: Capture) => void
}): LiveScan {
  const [camera, setCamera] = useState<CameraState>('off')
  const [read, setRead] = useState<ReadState>('loading')
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [pct, setPct] = useState(0)
  const [viewVersion, setViewVersion] = useState(0)
  const [visible, setVisible] = useState(!document.hidden)

  const streamRef = useRef<MediaStream | null>(null)
  const workerRef = useRef<Promise<OcrWorker> | null>(null)
  const lotWorkerRef = useRef<Promise<OcrWorker> | null>(null)
  const viewRef = useRef<ScanView | null>(null)
  const inflightRef = useRef<Promise<unknown>>(Promise.resolve())
  const genRef = useRef(0)
  const prevKeyRef = useRef<string | null>(null)
  const lastKeyRef = useRef<string | null>(null) // don't re-capture the page that's still in view
  const manualRef = useRef(false)
  const lotCountRef = useRef(0)   // lots read in the previous pass
  const grewAtRef = useRef(0)     // when that count last went up
  const photoRef = useRef(false)
  const startingRef = useRef(false)
  const onCaptureRef = useRef(onCapture)
  onCaptureRef.current = onCapture

  const worker = () => {
    if (!workerRef.current) {
      workerRef.current = createOcrWorker(p => { if (photoRef.current) setPct(p) })
      workerRef.current.then(() => setRead(r => (r === 'loading' ? 'looking' : r)), () => setRead('error'))
    }
    return workerRef.current
  }

  // The caller owns the canvas (and clears it) so a capture can re-read words from it.
  const recognize = async (canvas: HTMLCanvasElement): Promise<OcrRead> => {
    await inflightRef.current // never overlap jobs on the worker
    const job = worker().then(w => w.recognize(canvas, {}, { text: true, blocks: true }))
    inflightRef.current = job.catch(() => {})
    const { data } = await job
    return { text: data.text, confidence: data.confidence, lines: linesOf(data) }
  }

  // Focused re-read, on capture only: crop each lot line's first word (the lot number),
  // scale it up 2x, and read it alone with the lot worker (single line, digits + suffix
  // letters). Keep the re-read when it is more confident than the first reading.
  const refine = async (canvas: HTMLCanvasElement, data: OcrRead): Promise<OcrRead> => {
    if (!lotWorkerRef.current) lotWorkerRef.current = createLotWorker()
    let lw: OcrWorker
    try { lw = await lotWorkerRef.current } catch { lotWorkerRef.current = null; return data }
    let text = data.text
    const lines: OcrLine[] = []
    for (const ln of data.lines) {
      const w = ln.words[0]
      const token = w ? w.text.replace(/[^0-9a-z]/gi, '') : ''
      if (!w?.bbox || !LOT_WORD.test(token) || !/[a-z]{3,}/i.test(ln.text.slice(w.text.length))) { lines.push(ln); continue }
      const crop = cropScaled(canvas, w.bbox, 4, 2)
      try {
        const { data: d } = await lw.recognize(crop)
        const t = d.text.replace(/\s+/g, '')
        if (t && d.confidence > w.confidence) {
          const fixed: OcrLine = { ...ln, text: ln.text.replace(w.text, t), words: [{ ...w, text: t, confidence: d.confidence }, ...ln.words.slice(1)] }
          text = text.replace(ln.text, fixed.text)
          lines.push(fixed)
          continue
        }
      } catch { /* keep the first reading */ } finally { crop.width = crop.height = 0 }
      lines.push(ln)
    }
    return { ...data, text, lines }
  }

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
    setStream(null)
  }

  const startCamera = useCallback(async () => {
    if (streamRef.current || startingRef.current) return
    if (!navigator.mediaDevices?.getUserMedia) { setCamera('unavailable'); return }
    startingRef.current = true
    setCamera('starting')
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      streamRef.current = s
      setStream(s)
      setCamera('on')
    } catch (e) {
      const name = (e as DOMException)?.name
      setCamera(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable')
    } finally { startingRef.current = false }
  }, [])

  // Camera on only while wanted and the page is visible.
  useEffect(() => {
    if (wantCamera && visible) { worker(); startCamera() }
    else if (streamRef.current) { stopCamera(); setCamera('off') }
  }, [wantCamera, visible, startCamera])

  useEffect(() => {
    const onVis = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      genRef.current++
      stopCamera()
      workerRef.current?.then(w => w.terminate()).catch(() => {})
      lotWorkerRef.current?.then(w => w.terminate()).catch(() => {})
    }
  }, [])

  // The reading loop. Restarts whenever its inputs change; older loops bail out via genRef.
  useEffect(() => {
    const gen = ++genRef.current
    if (!reading || camera !== 'on' || !viewRef.current || !visible) return
    const alive = () => genRef.current === gen
    ;(async () => {
      try { await worker() } catch { return }
      while (alive()) {
        const view = viewRef.current
        const v = view?.video
        if (!view || !v || v.readyState < 2 || !v.videoWidth) { await sleep(200); continue }
        const manual = manualRef.current
        const r = view.region(v)
        const canvas = toGrayCanvas(v, r.sx, r.sy, r.sw, r.sh, LIVE_WIDTH)
        try {
          let data
          try { data = await recognize(canvas) } catch { await sleep(500); continue }
          if (!alive()) return
          if (!manual && manualRef.current) continue // shutter pressed mid-pass: read a fresh frame
          const lots = parseLots(pageText(data)) // column-aware: only Lot # column tokens start lots
          if (manual) {
            manualRef.current = false
            prevKeyRef.current = null
            lastKeyRef.current = lotsKey(lots)
            const fine = await refine(canvas, data)
            if (!alive()) return
            onCaptureRef.current({ ...capture(fine), manual: true })
            continue
          }
          const res = nextCapture(prevKeyRef.current, lots, data.confidence)
          prevKeyRef.current = res.candidate
          // Track when the number of lots last grew, so capture waits for the frame to settle.
          const now = performance.now()
          if (lots.length > lotCountRef.current) grewAtRef.current = now
          lotCountRef.current = lots.length
          const ready = frameReady({
            lots: lots.length,
            hammerRows: countHammerRows(data.lines),
            rowsBelowSingle: lots.length === 1 ? rowsBelow(data.lines, lots[0].lot) : 0,
            msSinceGrowth: now - grewAtRef.current,
          })
          if (res.capture && ready && res.candidate !== lastKeyRef.current) {
            lastKeyRef.current = res.candidate
            prevKeyRef.current = null
            setRead('looking')
            const fine = await refine(canvas, data)
            if (!alive()) return
            onCaptureRef.current({ ...capture(fine), manual: false })
            continue
          }
          setRead(lotsKey(lots) && res.candidate !== lastKeyRef.current ? 'holding' : 'looking')
        } finally { canvas.width = canvas.height = 0 }
      }
    })()
    return () => { genRef.current++ }
  }, [reading, camera, viewVersion, visible])

  const attach = useCallback((view: ScanView | null) => {
    viewRef.current = view
    prevKeyRef.current = null
    setViewVersion(n => n + 1)
  }, [])

  const readPhoto = async (file: File) => {
    photoRef.current = true
    setPct(0)
    try {
      const bmp = await createImageBitmap(file)
      const canvas = toGrayCanvas(bmp, 0, 0, bmp.width, bmp.height, PHOTO_WIDTH)
      bmp.close()
      try {
        const data = await refine(canvas, await recognize(canvas))
        onCaptureRef.current({ ...capture(data), manual: true })
      } finally { canvas.width = canvas.height = 0 }
    } finally { photoRef.current = false }
  }

  return {
    camera, read, stream, pct, attach, readPhoto,
    shutter: () => { manualRef.current = true },
    resetPage: () => { prevKeyRef.current = null; lastKeyRef.current = null; lotCountRef.current = 0 },
    retryCamera: () => { setCamera('off'); startCamera() },
  }
}
