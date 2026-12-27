// Full-screen live scanner view. The camera, OCR worker and auto-capture loop live in
// useLiveScan (shared with the result-screen strip); this view just shows the camera with
// a guide box and tells the loop which part of the frame to read.
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import type { LiveScan } from './useLiveScan'

const SHUTTER_AFTER_MS = 8000

export default function Scanner({ scan, message, onClose, onType, children }: {
  scan: LiveScan
  message: string          // e.g. "No lots found" after a manual shot
  onClose: () => void
  onType: () => void       // "Can't scan?" -> keypad
  children?: ReactNode     // sheets shown over the camera (spot check)
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const guideRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [showShutter, setShowShutter] = useState(false)
  const [reading, setReading] = useState(false)
  const [photoError, setPhotoError] = useState('')

  // Attach this view's video to the shared stream and tell the loop to read the guide box.
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.srcObject = scan.stream
    if (scan.stream) v.play().catch(() => {})
    scan.attach({
      video: v,
      region: vid => {
        // Map the on-screen guide rectangle to video pixels (the video is object-fit: cover).
        const g = guideRef.current
        const vw = vid.videoWidth, vh = vid.videoHeight
        if (!g) return { sx: 0, sy: 0, sw: vw, sh: vh }
        const box = vid.getBoundingClientRect(), r = g.getBoundingClientRect()
        const scale = Math.max(box.width / vw, box.height / vh)
        const offX = (box.width - vw * scale) / 2, offY = (box.height - vh * scale) / 2
        const sx = Math.max(0, (r.left - box.left - offX) / scale)
        const sy = Math.max(0, (r.top - box.top - offY) / scale)
        return { sx, sy, sw: Math.min(vw - sx, r.width / scale), sh: Math.min(vh - sy, r.height / scale) }
      },
    })
    return () => scan.attach(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scan.stream])

  // Manual shutter after 8 s without a capture (restarts after each "no lots" message).
  useEffect(() => {
    setShowShutter(false)
    const t = setTimeout(() => setShowShutter(true), SHUTTER_AFTER_MS)
    return () => clearTimeout(t)
  }, [message])

  const onPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // drop the photo reference; nothing is kept
    if (!file) return
    setPhotoError(''); setReading(true)
    try { await scan.readPhoto(file) } catch {
      setPhotoError('Couldn’t read that photo. Check your connection the first time, then try again.')
    } finally { setReading(false) }
  }

  const fallback = scan.camera === 'denied' || scan.camera === 'unavailable'
  const status = scan.read === 'loading' ? 'Getting ready…'
    : scan.read === 'error' ? 'Couldn’t load the reader. Check your connection.'
    : scan.read === 'holding' ? 'Hold still…'
    : 'Looking for lot numbers…'

  return (
    <div className="scanner" role="dialog" aria-label="Scan pick sheet">
      <video ref={videoRef} className="scanner-video" autoPlay playsInline muted hidden={fallback} />

      {!fallback && (
        <div className="scanner-overlay">
          <div ref={guideRef} className="guide">
            <span className="guide-label">Fit the Lot # and Title columns here</span>
          </div>
          <div className="scanner-bottom">
            {message && <p className="scanner-message" role="alert">{message}</p>}
            <p className="scanner-status" aria-live="polite">{scan.camera === 'starting' ? 'Starting camera…' : status}</p>
            {showShutter && (
              <>
                <p className="scanner-tip">Move closer, more light, hold flat</p>
                <button className="shutter" onClick={scan.shutter} aria-label="Take photo" />
              </>
            )}
            <button className="scanner-type" onClick={onType}>Can’t scan?</button>
          </div>
        </div>
      )}

      {fallback && (
        <div className="scanner-fallback">
          <h1 className="large-title compact">Scan Pick Sheet</h1>
          <div className="group fallback-card">
            {scan.camera === 'denied' ? (
              <>
                <p><b>Camera access is off.</b> To scan live:</p>
                <ul>
                  <li><b>Safari:</b> tap <b>aA</b> in the address bar → Website Settings → Camera → Allow.</li>
                  <li><b>Home-screen app:</b> Settings → Apps → Safari → Camera → Allow.</li>
                </ul>
                <p className="secondary">Then try again. Or take a photo instead:</p>
              </>
            ) : (
              <p className="secondary">Live camera isn’t available here. Take a photo of the sheet instead; it stays on this phone.</p>
            )}
            <button className="btn primary" onClick={() => fileRef.current?.click()} disabled={reading}>
              {reading ? `Reading sheet… ${scan.pct}%` : 'Take Photo'}
            </button>
            {scan.camera === 'denied' && !reading && (
              <button className="link try-again" onClick={scan.retryCamera}>Try Camera Again</button>
            )}
            {(photoError || message) && <p className="error">{photoError || message}</p>}
          </div>
          <button className="link entry-link" onClick={onType}>Can’t scan? Type lot numbers</button>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={onPhoto} hidden />
        </div>
      )}

      <button className="scanner-close" onClick={onClose} aria-label="Close scanner">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      </button>

      {children}
    </div>
  )
}
