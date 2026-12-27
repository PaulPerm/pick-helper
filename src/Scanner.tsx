// Full-screen auto-capture scanner. Reads the live camera with tesseract.js and captures by
// itself once the same lot numbers are read twice in a row (see capture.ts).
// Frames only ever live in memory; nothing is stored or uploaded.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { parseLots, type Lot } from './engine'
import { lotsKey, nextCapture } from './capture'
import { createOcrWorker, toGrayCanvas, type OcrWorker } from './ocr'

type Phase = 'starting' | 'live' | 'captured' | 'fallback' | 'reading'
type Fallback = 'denied' | 'unavailable'
interface Result { text: string; lots: Lot[] }

const LIVE_WIDTH = 1280
const PHOTO_WIDTH = 1600
const SHUTTER_AFTER_MS = 8000
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export default function Scanner({ onAdd, onClose }: { onAdd: (text: string) => void; onClose: () => void }) {
  const [phase, setPhaseState] = useState<Phase>('starting')
  const [fallback, setFallback] = useState<Fallback>('unavailable')
  const [status, setStatus] = useState('Starting camera…')
  const [result, setResult] = useState<Result | null>(null)
  const [frozen, setFrozen] = useState(false)
  const [flash, setFlash] = useState(false)
  const [showShutter, setShowShutter] = useState(false)
  const [pct, setPct] = useState(0)

  const videoRef = useRef<HTMLVideoElement>(null)
  const guideRef = useRef<HTMLDivElement>(null)
  const freezeRef = useRef<HTMLCanvasElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const workerRef = useRef<Promise<OcrWorker> | null>(null)
  const inflightRef = useRef<Promise<unknown>>(Promise.resolve())
  const phaseRef = useRef<Phase>('starting')
  const sessionRef = useRef(0)   // bumps on unmount so late async work bails out
  const loopRef = useRef(0)      // bumps to cancel the reading loop
  const prevKeyRef = useRef<string | null>(null)
  const manualRef = useRef(false)
  const photoRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout>>()

  const setPhase = (p: Phase) => { phaseRef.current = p; setPhaseState(p) }

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
  }

  // Map the on-screen guide rectangle to video pixels (the video is object-fit: cover).
  const grabGuide = (src: HTMLVideoElement | HTMLCanvasElement) => {
    const v = videoRef.current!, g = guideRef.current!
    const vw = v.videoWidth, vh = v.videoHeight
    const box = v.getBoundingClientRect(), r = g.getBoundingClientRect()
    const scale = Math.max(box.width / vw, box.height / vh)
    const offX = (box.width - vw * scale) / 2, offY = (box.height - vh * scale) / 2
    const sx = Math.max(0, (r.left - box.left - offX) / scale)
    const sy = Math.max(0, (r.top - box.top - offY) / scale)
    const sw = Math.min(vw - sx, r.width / scale)
    const sh = Math.min(vh - sy, r.height / scale)
    return toGrayCanvas(src, sx, sy, sw, sh, LIVE_WIDTH)
  }

  const freeze = () => {
    const v = videoRef.current, c = freezeRef.current
    if (!v || !c || !v.videoWidth) return
    c.width = v.videoWidth; c.height = v.videoHeight
    c.getContext('2d')!.drawImage(v, 0, 0)
    setFrozen(true)
    v.pause()
  }

  const capture = (text: string, withFlash: boolean) => {
    loopRef.current++
    clearTimeout(timerRef.current)
    setPhase('captured')
    setStatus('Got it')
    setShowShutter(false)
    setResult({ text, lots: parseLots(text) })
    if (withFlash) { setFlash(true); setTimeout(() => setFlash(false), 350) }
  }

  const recognize = async (canvas: HTMLCanvasElement) => {
    await inflightRef.current // never overlap jobs on the worker
    const job = workerRef.current!.then(w => w.recognize(canvas))
    inflightRef.current = job.catch(() => {})
    try { return (await job).data } finally { canvas.width = canvas.height = 0 }
  }

  const runLoop = async () => {
    const gen = ++loopRef.current
    const alive = () => loopRef.current === gen && phaseRef.current === 'live'
    try { await workerRef.current } catch { setStatus('Couldn’t load the reader. Check your connection.'); return }
    if (!alive()) return
    setStatus('Looking for lot numbers…')
    while (alive()) {
      const v = videoRef.current
      if (!v || v.readyState < 2 || !v.videoWidth) { await sleep(200); continue }
      const manual = manualRef.current
      let data
      try { data = await recognize(grabGuide(manual ? freezeRef.current! : v)) } catch { await sleep(500); continue }
      if (!alive()) return
      if (manual) { capture(data.text, false); return }
      if (manualRef.current) continue // shutter pressed mid-pass: read the frozen frame next
      const lots = parseLots(data.text)
      const r = nextCapture(prevKeyRef.current, lots, data.confidence)
      prevKeyRef.current = r.candidate
      if (r.capture) { freeze(); capture(data.text, true); return }
      setStatus(lotsKey(lots) ? 'Hold still…' : 'Looking for lot numbers…')
    }
  }

  const goLive = () => {
    setPhase('live')
    setResult(null)
    setFrozen(false)
    setShowShutter(false)
    prevKeyRef.current = null
    manualRef.current = false
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setShowShutter(true), SHUTTER_AFTER_MS)
    videoRef.current?.play().catch(() => {})
    runLoop()
  }

  const startCamera = async () => {
    const session = sessionRef.current
    photoRef.current = false
    setPhase('starting')
    setStatus('Starting camera…')
    if (!navigator.mediaDevices?.getUserMedia) { setFallback('unavailable'); setPhase('fallback'); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      if (session !== sessionRef.current) { stream.getTracks().forEach(t => t.stop()); return }
      streamRef.current = stream
      const v = videoRef.current!
      v.srcObject = stream
      await v.play().catch(() => {})
      goLive()
    } catch (e) {
      if (session !== sessionRef.current) return
      const name = (e as DOMException)?.name
      setFallback(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable')
      setPhase('fallback')
    }
  }

  useEffect(() => {
    const session = ++sessionRef.current
    workerRef.current = createOcrWorker(p => { if (photoRef.current) setPct(p) })
    workerRef.current.catch(() => {})
    startCamera()

    const onVisibility = () => {
      if (document.hidden) {
        loopRef.current++
        clearTimeout(timerRef.current)
        stopCamera()
      } else if (phaseRef.current === 'live' || phaseRef.current === 'starting') {
        startCamera()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      if (sessionRef.current === session) sessionRef.current++
      loopRef.current++
      clearTimeout(timerRef.current)
      stopCamera()
      workerRef.current?.then(w => w.terminate()).catch(() => {})
      if (freezeRef.current) freezeRef.current.width = freezeRef.current.height = 0
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const shutter = () => {
    freeze()
    manualRef.current = true
    setStatus('Reading…')
  }

  const rescan = () => {
    setResult(null)
    if (streamRef.current) goLive()
    else if (phaseRef.current === 'captured' && !photoRef.current) startCamera()
    else setPhase('fallback')
  }

  const onPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // drop the photo reference; nothing is kept
    if (!file) return
    photoRef.current = true
    setPct(0)
    setPhase('reading')
    try {
      const bmp = await createImageBitmap(file)
      const canvas = toGrayCanvas(bmp, 0, 0, bmp.width, bmp.height, PHOTO_WIDTH)
      bmp.close()
      const data = await recognize(canvas)
      capture(data.text, false)
    } catch {
      setPhase('fallback')
      setStatus('Couldn’t read that photo. Check your connection the first time, then try again.')
    }
  }

  const use = () => { if (result) onAdd(result.text); onClose() }
  const next = () => { if (result) onAdd(result.text); rescan() }

  const n = result?.lots.length ?? 0
  const live = phase === 'live' || phase === 'starting' || (phase === 'captured' && !photoRef.current)

  return (
    <div className="scanner" role="dialog" aria-label="Scan pick sheet">
      <video ref={videoRef} className="scanner-video" autoPlay playsInline muted hidden={!live} />
      <canvas ref={freezeRef} className="scanner-video" hidden={!frozen} />

      {live && (
        <div className="scanner-overlay">
          <div ref={guideRef} className="guide">
            <span className="guide-label">Fit the Lot # and Title columns here</span>
          </div>
          {phase !== 'captured' && (
            <div className="scanner-bottom">
              <p className="scanner-status" aria-live="polite">{status}</p>
              {showShutter && (
                <>
                  <p className="scanner-tip">Move closer, more light, hold flat</p>
                  <button className="shutter" onClick={shutter} disabled={manualRef.current} aria-label="Take photo" />
                </>
              )}
            </div>
          )}
        </div>
      )}
      {flash && <div className="flash" />}

      {(phase === 'fallback' || phase === 'reading') && (
        <div className="scanner-fallback">
          <h1 className="large-title compact">Scan Pick Sheet</h1>
          <div className="group fallback-card">
            {fallback === 'denied' ? (
              <>
                <p><b>Camera access is off.</b> To scan live:</p>
                <ul>
                  <li><b>Safari:</b> tap <b>aA</b> in the address bar → Website Settings → Camera → Allow.</li>
                  <li><b>Home-screen app:</b> Settings → Apps → Safari → Camera → Allow.</li>
                </ul>
                <p className="secondary">Then close and reopen the scanner. Or take a photo instead:</p>
              </>
            ) : (
              <p className="secondary">Live camera isn’t available here. Take a photo of the sheet instead; it stays on this phone.</p>
            )}
            <button className="btn primary" onClick={() => fileRef.current?.click()} disabled={phase === 'reading'}>
              {phase === 'reading' ? `Reading sheet… ${pct}%` : 'Take Photo'}
            </button>
            {fallback === 'denied' && phase === 'fallback' && (
              <button className="link try-again" onClick={startCamera}>Try Camera Again</button>
            )}
            {phase === 'fallback' && status.startsWith('Couldn’t') && <p className="error">{status}</p>}
          </div>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={onPhoto} hidden />
        </div>
      )}

      <button className="scanner-close" onClick={onClose} aria-label="Close scanner">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      </button>

      {phase === 'captured' && result && (
        <div className="sheet" role="dialog" aria-label="Scan result">
          <div className="sheet-grabber" />
          <h2 className="sheet-title">{n ? `Found ${n} lot${n === 1 ? '' : 's'}` : 'No lots found'}</h2>
          {n > 0 ? (
            <div className="group sheet-list">
              {result.lots.map(l => (
                <div key={l.id} className="cell">
                  <b className="sheet-lot">{l.lot}{l.qty > 1 ? ` ×${l.qty}` : ''}</b>
                  <span className="cell-body truncate secondary">{l.text || '(no title)'}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="secondary sheet-empty">Try again closer, with more light, and the sheet held flat.</p>
          )}
          {n > 0 && <button className="btn primary" onClick={use}>Use</button>}
          {n > 0 && <button className="btn secondary" onClick={next}>Scan Next Page</button>}
          <button className="link sheet-rescan" onClick={rescan}>Rescan</button>
        </div>
      )}
    </div>
  )
}
