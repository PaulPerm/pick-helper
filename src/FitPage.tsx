// Customer "Will it fit?" page (#/fit): "What are you bringing?" checklist (a vehicle, an
// optional trailer, a roof rack, a helper), the order packed across all of it (src/vehicles.ts
// fitRig), and the rig drawn hitched together in 3D (2D side profile without WebGL).
// The last choice is remembered on this device. Estimates only.
import { lazy, Suspense, useMemo, useState } from 'react'
import Boundary from './Boundary'
import VehicleSide from './VehicleSide'
import { parseLots, type Lot } from './engine'
import type { CatalogIndex } from './enrich/snap'
import type { CatalogDims } from './fit'
import { PAINTS, rigViews, type PaintId } from './vehicleModels'
import {
  customerBoxes, fitRig, RIG_VEHICLES, rigLabel, smallestRig, TRAILERS, VEHICLE_NOTE,
  type Rig, type TrailerId, type Vehicle, type VehicleId,
} from './vehicles'

const Load3D = lazy(() => import('./Load3D'))
const webgl = (() => {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') ?? c.getContext('webgl')) } catch { return false }
})()

// ---- remembered choice ----
const KEY = 'fit-rig:v1'
const DEFAULT: Rig = { vehicle: 'suv', trailer: null }
function loadRig(): Rig {
  try { const r = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return r && RIG_VEHICLES.includes(r.vehicle) ? r : DEFAULT } catch { return DEFAULT }
}
const saveRig = (r: Rig) => { try { localStorage.setItem(KEY, JSON.stringify(r)) } catch { /* private mode */ } }

// ---- icons (28 x 16, stroke only) ----
type IconKind = Vehicle['icon'] | 'none' | 'rack' | 'helper'
const ICON: Record<IconKind, { d: string; wheels: number[] }> = {
  car: { d: 'M2 11h24v2H2zM5 11l3-5h11l4 5', wheels: [8, 20] },
  hatch: { d: 'M2 11h24v2H2zM4 11l3-6h12l5 6', wheels: [8, 20] },
  suv: { d: 'M2 11h24v2H2zM3 11V5h16l5 6', wheels: [8, 20] },
  van: { d: 'M2 11h24v2H2zM2 11V4h18l5 7', wheels: [7, 21] },
  cargovan: { d: 'M2 11h24v2H2zM2 11V4h17l6 5v2', wheels: [7, 21] },
  pickup: { d: 'M2 11h24v2H2zM2 11V8h13M15 11V5h6l4 6', wheels: [7, 21] },
  trailer: { d: 'M2 7h18v5H2zM20 10h6', wheels: [11] },
  enclosed: { d: 'M2 3h17v9H2zM19 9h7', wheels: [11] },
  truck: { d: 'M2 3h17v9H2zM19 6h4l3 5v1h-7z', wheels: [7, 22] },
  none: { d: 'M8 8h12', wheels: [] },
  rack: { d: 'M3 6h22M7 6v4M21 6v4M2 11h24v2H2z', wheels: [8, 20] },
  helper: { d: 'M14 6v5M10 15l4-4 4 4M10 9h8', wheels: [] },
}
export function Icon({ kind }: { kind: IconKind }) {
  const i = ICON[kind]
  return (
    <svg viewBox="0 0 28 16" width="28" height="16" aria-hidden="true" className="vehicle-icon">
      <path d={i.d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      {kind === 'helper' && <circle cx="14" cy="3.5" r="2" fill="currentColor" />}
      {i.wheels.map(x => <circle key={x} cx={x} cy={13.5} r={2} fill="currentColor" />)}
    </svg>
  )
}
const Check = ({ on }: { on: boolean }) => (
  <span className="fit-check" aria-hidden="true">{on && <svg viewBox="0 0 24 24" width="20" height="20"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>
)

const ROWS: { id: VehicleId | 'pickup'; label: string; icon: IconKind }[] = [
  { id: 'sedan', label: 'Sedan', icon: 'car' }, { id: 'hatchback', label: 'Hatchback', icon: 'hatch' },
  { id: 'suv', label: 'SUV', icon: 'suv' }, { id: 'minivan', label: 'Minivan', icon: 'van' },
  { id: 'pickup', label: 'Pickup', icon: 'pickup' }, { id: 'van', label: 'Cargo van', icon: 'cargovan' },
  { id: 'boxtruck16', label: 'Box truck 16 ft', icon: 'truck' },
]
const BEDS: { id: VehicleId; label: string }[] = [{ id: 'pickup55', label: '5.5 ft' }, { id: 'pickup65', label: '6.5 ft' }, { id: 'pickup8', label: '8 ft' }]
const TRAILER_ROWS: (TrailerId | null)[] = [null, 'open58', 'open612', 'enc48', 'enc58', 'enc612']

// Lot numbers typed by the customer ("64pp, 1255"), titled from downloaded catalogs.
function typedLots(text: string, idx?: CatalogIndex): Lot[] {
  const toks = text.split(/[\s,;]+/).map(t => t.trim().toLowerCase()).filter(t => /^\d{1,5}[a-z]{0,2}$/.test(t))
  return parseLots(toks.join('\n')).map(l => {
    const hit = idx?.all.get(l.lot)?.[0]
    if (!hit) return l
    const auction = [...(idx?.byAuction ?? [])].find(([, m]) => m.get(l.lot) === hit)?.[0]
    return { ...l, text: hit.title, auction, id: auction ? `${auction}-${l.lot}` : l.id }
  })
}

export default function FitPage({ lots: given, catalogDims, catalogIndex, onClose }: {
  lots: Lot[]; catalogDims?: CatalogDims; catalogIndex?: CatalogIndex; onClose: () => void
}) {
  const [rig, setRigState] = useState<Rig>(loadRig)
  const setRig = (r: Rig) => { setRigState(r); saveRig(r); setTrip(0); setSelected(null) }
  const [typed, setTyped] = useState('')
  const [trip, setTrip] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const [person, setPerson] = useState(true)
  const [paintId, setPaintId] = useState<PaintId>(() => { try { const p = localStorage.getItem('fit-paint:v1') as PaintId; return p in PAINTS ? p : 'silver' } catch { return 'silver' } })
  const pickPaint = (p: PaintId) => { setPaintId(p); try { localStorage.setItem('fit-paint:v1', p) } catch { /* private mode */ } }

  const lots = useMemo(() => (given.length ? given : typedLots(typed, catalogIndex)), [given, typed, catalogIndex])
  const { boxes, lot } = useMemo(() => customerBoxes(lots, catalogDims), [lots, catalogDims])
  const fit = useMemo(() => fitRig(boxes, rig), [boxes, rig])
  const best = useMemo(() => (boxes.length ? smallestRig(boxes, { helper: rig.helper, roofRack: rig.roofRack }) : null), [boxes, rig.helper, rig.roofRack])
  const views = useMemo(() => rigViews(fit), [fit])
  const lotById = useMemo(() => new Map(lots.map(l => [l.id, l])), [lots])
  const boxById = useMemo(() => new Map(boxes.map(b => [b.id, b])), [boxes])
  const lotOf = (boxId: string) => lotById.get(lot[boxId])
  const unplaced = useMemo(() => fit.problems.map(p => boxById.get(p.id)!).filter(Boolean), [fit, boxById])
  const t = Math.min(trip, views.length - 1)
  const sel = selected ? boxById.get(selected) : undefined
  const pickup = rig.vehicle.startsWith('pickup')

  const viewProps = {
    units: [views[t]], unplaced,
    label: (id: string) => `${lotOf(id)?.lot ?? id}${fit.problems.some(p => p.id === id) ? ' · doesn’t fit' : ''}`,
    selected, onSelect: setSelected, person, paint: PAINTS[paintId],
    height: Math.max(280, Math.round(window.innerHeight * 0.45)),
    description: `${rigLabel(rig)}: ${fit.text}`,
  }
  const flat = <VehicleSide {...viewProps} />

  return (
    <div className="load-full fit-page" role="dialog" aria-modal="true" aria-label="Will it fit?">
      <div className="load-full-head">
        <div className="load-full-title">
          <h2>Will it fit?</h2>
          <button className="close-x" onClick={onClose} aria-label="Close Will it fit">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>
          </button>
        </div>
        <p className="fit-note" role="note">{VEHICLE_NOTE}</p>
      </div>

      {!given.length && (
        <>
          <div className="group-header">Your lots</div>
          <div className="group">
            <textarea className="fit-lots" rows={2} value={typed} onChange={e => setTyped(e.target.value)} placeholder="Lot numbers, e.g. 64pp, 1255, 1530os" aria-label="Your lot numbers" />
          </div>
        </>
      )}
      {given.length > 0 && <div className="group-footer fit-count">{lots.length} lots from this pickup</div>}

      <div className="group-header">What are you bringing?</div>
      <div className="group" role="radiogroup" aria-label="Vehicle">
        {ROWS.map(r => {
          const on = r.id === 'pickup' ? pickup : rig.vehicle === r.id
          return (
            <div key={r.id}>
              <button className="cell tappable fit-row" role="radio" aria-checked={on}
                onClick={() => setRig({ ...rig, vehicle: r.id === 'pickup' ? (pickup ? rig.vehicle : 'pickup65') : r.id })}>
                <Icon kind={r.icon} /><span className="cell-body">{r.label}</span><Check on={on} />
              </button>
              {r.id === 'pickup' && pickup && (
                <div className="cell fit-sub">
                  <div className="seg" role="radiogroup" aria-label="Bed length">
                    {BEDS.map(b => <button key={b.id} role="radio" aria-checked={rig.vehicle === b.id} className={rig.vehicle === b.id ? 'on' : ''} onClick={() => setRig({ ...rig, vehicle: b.id })}>{b.label}</button>)}
                  </div>
                  <label className="fit-toggle"><input type="checkbox" checked={!!rig.bedCover} onChange={e => setRig({ ...rig, bedCover: e.target.checked })} /> Bed cover / cap</label>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="group-header">Trailer (optional)</div>
      <div className="group" role="radiogroup" aria-label="Trailer">
        {TRAILER_ROWS.map(id => (
          <button key={id ?? 'none'} className="cell tappable fit-row" role="radio" aria-checked={(rig.trailer ?? null) === id} onClick={() => setRig({ ...rig, trailer: id })}>
            <Icon kind={id ? TRAILERS[id].icon : 'none'} /><span className="cell-body">{id ? TRAILERS[id].label.replace(' trailer', '') : 'None'}</span><Check on={(rig.trailer ?? null) === id} />
          </button>
        ))}
      </div>

      <div className="group-header">Extras (optional)</div>
      <div className="group">
        <button className="cell tappable fit-row" role="checkbox" aria-checked={!!rig.roofRack} onClick={() => setRig({ ...rig, roofRack: !rig.roofRack })}>
          <Icon kind="rack" /><span className="cell-body">Roof rack<span className="sub">Long, light items only (max 80 lb)</span></span><Check on={!!rig.roofRack} />
        </button>
        <button className="cell tappable fit-row" role="checkbox" aria-checked={!!rig.helper} onClick={() => setRig({ ...rig, helper: !rig.helper })}>
          <Icon kind="helper" /><span className="cell-body">I’ll bring a helper<span className="sub">Needed for items over 50 lb</span></span><Check on={!!rig.helper} />
        </button>
      </div>

      <div className="load-body">
        {boxes.length === 0 ? <p className="fit-rec">Enter your lot numbers to check.</p> : (
          <>
            <div className={`fit-verdict ${fit.verdict}`}><b>{rigLabel(rig)}</b>: {fit.verdict === 'wont' ? 'These items won’t fit:' : fit.text}</div>
            {fit.problems.length > 0 && (
              <ul className="fit-problems">
                {fit.problems.map(p => (
                  <li key={p.id}><button className="link" onClick={() => setSelected(p.id)}>Lot {lotOf(p.id)?.lot ?? p.id}</button>{lotOf(p.id)?.text ? ` ${lotOf(p.id)!.text.slice(0, 50).trim()}` : ''}: {p.why}</li>
                ))}
                {fit.trips.length > 0 && <li className="secondary">The rest fits in {fit.trips.length === 1 ? 'one trip' : `${fit.trips.length} trips`}.</li>}
              </ul>
            )}
            {fit.notes.map(n => <p key={n} className="fit-flag">⚠ {n}</p>)}
            <p className="fit-rec">
              {best
                ? <>Smallest combo for one trip: <b>{rigLabel(best)}</b>{rigLabel(best) !== rigLabel(rig) && <> <button className="link" onClick={() => setRig({ ...best, bedCover: false })}>Show it</button></>}</>
                : <>No combo here takes everything in one trip.</>}
            </p>
            {views.length > 1 && (
              <div className="chips" role="radiogroup" aria-label="Trip">
                {views.map((_, i) => <button key={i} role="radio" aria-checked={i === t} className={`chip ${i === t ? 'on' : ''}`} onClick={() => { setTrip(i); setSelected(null) }}>Trip {i + 1}</button>)}
              </div>
            )}
            <div className="chips paint-chips" role="radiogroup" aria-label="Paint">
              {(Object.keys(PAINTS) as PaintId[]).map(p => (
                <button key={p} role="radio" aria-checked={p === paintId} className={`chip ${p === paintId ? 'on' : ''}`} onClick={() => pickPaint(p)}>
                  <span className="swatch" style={{ background: PAINTS[p] }} />{p === 'grey' ? 'Dark grey' : p[0].toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
            {webgl ? <Boundary fallback={flat}><Suspense fallback={flat}><Load3D {...viewProps} /></Suspense></Boundary> : flat}
            <p className="load-caption" aria-live="polite">
              {sel
                ? <><b>Lot {lotOf(selected!)?.lot ?? selected}</b> · {lotOf(selected!)?.text || '(no title)'}<span className="secondary"><br />
                  Box about {Math.round(sel.l)} x {Math.round(sel.w)} x {Math.round(sel.h)} in{sel.catalog ? ' (from the listing)' : ' (estimated)'}
                  {sel.upright ? ' · stays upright' : ''}{sel.note ? ` · ${sel.note}` : ''}{fit.problems.find(p => p.id === selected) ? ` · ${fit.problems.find(p => p.id === selected)!.why}` : ''}</span></>
                : <>{unplaced.length ? 'Red boxes don’t fit. ' : ''}Tap a box to see its lot.</>}
            </p>
            <p className="load-caption secondary split-row">
              <span>Drag to rotate, pinch to zoom, double-tap to reset. Vehicle sizes are approx.; payload is not checked.</span>
              <button className="link small" onClick={() => setPerson(x => !x)}>{person ? 'Hide person' : 'Show person'}</button>
            </p>
          </>
        )}
      </div>
    </div>
  )
}

