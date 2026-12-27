// Collapsed live camera at the top of the result screen. Reads the middle of the frame and
// auto-appends new pages (handled by the shared useLiveScan loop and App's onCapture).
import { useEffect, useRef } from 'react'
import type { LiveScan } from './useLiveScan'

export default function ScanStrip({ scan, paused, note, onTogglePause, onExpand }: {
  scan: LiveScan
  paused: boolean
  note: string            // e.g. "+3 lots"
  onTogglePause: () => void
  onExpand: () => void    // open the full-screen scanner
}) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.srcObject = scan.stream
    if (scan.stream) v.play().catch(() => {})
    // Read the central 90% x 60% of the frame, like the full-screen guide box.
    scan.attach({
      video: v,
      region: vid => {
        const vw = vid.videoWidth, vh = vid.videoHeight
        return { sx: vw * 0.05, sy: vh * 0.2, sw: vw * 0.9, sh: vh * 0.6 }
      },
    })
    return () => scan.attach(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scan.stream])

  if (scan.camera === 'denied' || scan.camera === 'unavailable') return null

  const label = paused ? 'Paused'
    : scan.read === 'holding' ? 'Hold still…'
    : 'Point at next page'

  return (
    <div className="strip">
      <video ref={videoRef} className="strip-video" autoPlay playsInline muted onClick={onExpand} />
      <button className="strip-label" onClick={onExpand} aria-label="Open full-screen scanner">
        <span className={`strip-dot ${paused ? '' : 'live'}`} aria-hidden="true" />
        {label}
      </button>
      <button className="strip-pause" onClick={onTogglePause}>{paused ? 'Resume' : 'Pause'}</button>
      {note && <div className="strip-note" role="status">{note}</div>}
    </div>
  )
}
