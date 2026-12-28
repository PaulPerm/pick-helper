// Small floating zoom buttons for the load views (+, −, fit), iOS style, 44x44 pt hit areas.
export const ZOOM = { min: 1, max: 2.5, step: 1.4, tapSlopPx: 6, doubleTapMs: 300 }

export default function ZoomButtons({ onIn, onOut, onFit, canIn, canOut }: {
  onIn: () => void; onOut: () => void; onFit: () => void; canIn: boolean; canOut: boolean
}) {
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  return (
    <div className="zoom-buttons" onPointerDown={stop} onPointerUp={stop} onClick={stop}>
      <button onClick={onIn} disabled={!canIn} aria-label="Zoom in">
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
      </button>
      <button onClick={onOut} disabled={!canOut} aria-label="Zoom out">
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M4 10h12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
      </button>
      <button onClick={onFit} disabled={!canOut} aria-label="Fit the whole load">
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </div>
  )
}

// Double-tap detection from pointer events (iOS doesn't send dblclick reliably): two taps that
// each moved less than tapSlopPx, within doubleTapMs and close together.
export function doubleTapper(onDouble: () => void) {
  let down: { x: number; y: number } | null = null
  let last: { t: number; x: number; y: number } | null = null
  return {
    onPointerDown: (e: { clientX: number; clientY: number }) => { down = { x: e.clientX, y: e.clientY } },
    onPointerUp: (e: { clientX: number; clientY: number; timeStamp: number }) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) >= ZOOM.tapSlopPx) { down = null; return }
      down = null
      if (last && e.timeStamp - last.t < ZOOM.doubleTapMs && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30) { last = null; onDouble(); return }
      last = { t: e.timeStamp, x: e.clientX, y: e.clientY }
    },
  }
}
