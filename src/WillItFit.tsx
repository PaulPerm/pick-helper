// Customer "Will it fit?": the order loaded into different vehicles (src/vehicles.ts), drawn with
// the same 3D / 2D load views as the picker's equipment. One unit per trip. Estimates only.
import { lazy, Suspense, useMemo, useState } from 'react'
import Boundary from './Boundary'
import VehicleSide from './VehicleSide'
import type { Lot } from './engine'
import type { CatalogDims } from './fit'
import { vehicleView } from './vehicleModels'
import { customerBoxes, VEHICLE_NOTE, VEHICLES, willItFit, type Vehicle, type VehicleId } from './vehicles'

const Load3D = lazy(() => import('./Load3D'))
const webgl = (() => {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') ?? c.getContext('webgl')) } catch { return false }
})()

// Simple side-view icons (28 x 16), stroke only.
const ICON: Record<Vehicle['icon'], { d: string; wheels: number[] }> = {
  car: { d: 'M2 11h24v2H2zM5 11l3-5h11l4 5', wheels: [8, 20] },
  hatch: { d: 'M2 11h24v2H2zM4 11l3-6h12l5 6', wheels: [8, 20] },
  suv: { d: 'M2 11h24v2H2zM3 11V5h16l5 6', wheels: [8, 20] },
  van: { d: 'M2 11h24v2H2zM2 11V4h18l5 7', wheels: [7, 21] },
  pickup: { d: 'M2 11h24v2H2zM2 11V8h13M15 11V5h6l4 6', wheels: [7, 21] },
  trailer: { d: 'M2 6h18v6H2zM20 10h6', wheels: [11] },
  truck: { d: 'M2 3h17v9H2zM19 6h4l3 5v1h-7z', wheels: [7, 22] },
  cargovan: { d: 'M2 11h24v2H2zM2 11V4h17l6 5v2', wheels: [7, 21] },
  enclosed: { d: 'M2 3h17v9H2zM19 9h7', wheels: [11] },
}
function VehicleIcon({ kind }: { kind: Vehicle['icon'] }) {
  const i = ICON[kind]
  return (
    <svg viewBox="0 0 28 16" width="28" height="16" aria-hidden="true" className="vehicle-icon">
      <path d={i.d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      {i.wheels.map(x => <circle key={x} cx={x} cy={13.5} r={2} fill="currentColor" />)}
    </svg>
  )
}

export default function WillItFit({ lots, catalogDims, onClose }: { lots: Lot[]; catalogDims?: CatalogDims; onClose: () => void }) {
  const { boxes, lot } = useMemo(() => customerBoxes(lots, catalogDims), [lots, catalogDims])
  const result = useMemo(() => willItFit(boxes), [boxes])
  const [pick, setPick] = useState<VehicleId>(result.recommended?.vehicle.id ?? VEHICLES[VEHICLES.length - 1].id)
  const [selected, setSelected] = useState<string | null>(null)
  const [person, setPerson] = useState(true)
  const fit = result.fits.find(f => f.vehicle.id === pick)!
  const v = fit.vehicle
  const lotById = useMemo(() => new Map(lots.map(l => [l.id, l])), [lots])
  const boxById = useMemo(() => new Map(boxes.map(b => [b.id, b])), [boxes])
  const lotOf = (boxId: string) => lotById.get(lot[boxId])

  const units = useMemo(() => Array.from({ length: Math.max(1, fit.trips) }, (_, i) => ({
    // a pickup's tailgate is drawn down when long items use it
    equip: vehicleView(v, { tailgateDown: fit.pack.maxLongOverhang > 0 }), boxes: fit.pack.boxes.filter(b => b.unit === i),
  })), [fit, v])
  const unplaced = useMemo(() => fit.problems.map(p => boxById.get(p.id)!).filter(Boolean), [fit, boxById])
  const rec = result.recommended
  const sel = selected ? boxById.get(selected) : undefined
  const selLot = selected ? lotOf(selected) : undefined
  const selProblem = selected ? fit.problems.find(p => p.id === selected) : undefined

  const viewProps = {
    units, unplaced,
    label: (id: string) => `${lotOf(id)?.lot ?? id}${fit.problems.some(p => p.id === id) ? ' · doesn’t fit' : ''}`,
    selected, onSelect: setSelected,
    person,
    height: Math.max(280, Math.round(window.innerHeight * 0.45)),
    description: `${v.label}: ${fit.text}`,
  }
  const flat = <VehicleSide {...viewProps} />

  return (
    <div className="load-full" role="dialog" aria-modal="true" aria-label="Will it fit?">
      <div className="load-full-head">
        <div className="sheet-grabber" />
        <div className="load-full-title">
          <h2>Will it fit?</h2>
          <button className="close-x" onClick={onClose} aria-label="Close Will it fit">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>
          </button>
        </div>
        <p className="fit-note" role="note">{VEHICLE_NOTE}</p>
      </div>
      <div className="load-body">
        <p className="fit-rec">
          {rec
            ? rec.trips <= 1
              ? <>Smallest vehicle for one trip: <b>{rec.vehicle.label}</b></>
              : <>No vehicle here takes it in one trip. Fewest trips: <b>{rec.vehicle.label}, {rec.trips} trips</b></>
            : <>Some items don’t fit any of these vehicles (see below).</>}
        </p>
        <div className="chips vehicle-chips" role="radiogroup" aria-label="Vehicle">
          {result.fits.map(f => (
            <button key={f.vehicle.id} role="radio" aria-checked={f.vehicle.id === pick}
              className={`chip vehicle-chip ${f.vehicle.id === pick ? 'on' : ''} ${f.verdict === 'wont' ? 'bad' : f.verdict === 'trips' ? 'warn' : ''}`}
              onClick={() => { setPick(f.vehicle.id); setSelected(null) }}>
              <VehicleIcon kind={f.vehicle.icon} />
              <span>{f.vehicle.short}</span>
              <span className="chip-sub">{f.verdict === 'fits' ? '1 trip' : f.verdict === 'trips' ? `${f.trips} trips` : 'won’t fit'}</span>
            </button>
          ))}
        </div>
        <div className={`fit-verdict ${fit.verdict}`}>
          <b>{v.label}</b> (approx. {v.l} x {v.w}{v.openTop ? ' in, open top' : ` x ${v.h} in`}{v.opening ? `, opening ${v.opening.w} x ${v.opening.h}` : ''}): {fit.text}
        </div>
        {fit.problems.length > 0 && (
          <ul className="fit-problems">
            {fit.problems.map(p => (
              <li key={p.id}><button className="link" onClick={() => setSelected(p.id)}>Lot {lotOf(p.id)?.lot ?? p.id}</button> {(lotOf(p.id)?.text ?? '').slice(0, 50).trim()}: {p.why}</li>
            ))}
          </ul>
        )}
        {fit.notes.map(n => <p key={n} className="fit-flag">⚠ {n}</p>)}
        {webgl ? <Boundary fallback={flat}><Suspense fallback={flat}><Load3D {...viewProps} /></Suspense></Boundary> : flat}
        <p className="load-caption" aria-live="polite">
          {sel
            ? <><b>Lot {selLot?.lot ?? selected}</b> · {selLot?.text || '(no title)'}<span className="secondary"><br />
              Box about {Math.round(sel.l)} x {Math.round(sel.w)} x {Math.round(sel.h)} in{sel.catalog ? ' (from the listing)' : ' (estimated)'}
              {sel.upright ? ' · stays upright' : ''}{sel.note ? ` · ${sel.note}` : ''}{selProblem ? ` · ${selProblem.why}` : ''}</span></>
            : <>{fit.trips > 1 ? `${fit.trips} trips, side by side. ` : ''}{unplaced.length ? 'Red boxes don’t fit this vehicle. ' : ''}Tap a box to see its lot.</>}
        </p>
        <p className="load-caption secondary split-row">
          <span>Drag to rotate, pinch to zoom, double-tap to reset. Weight / payload is not checked.</span>
          <button className="link small" onClick={() => setPerson(x => !x)}>{person ? 'Hide person' : 'Show person'}</button>
        </p>
      </div>
    </div>
  )
}
