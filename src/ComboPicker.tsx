// "What did you use?" for a pickup: By hand, or any mix of U-boats (0-2), pallets (0-3) and the
// electric jack. Used by "Wrong?" on the result screen and by the spot check.
import { useState } from 'react'
import { combo, comboEqual, comboLabel, comboUnits, HAND, type Combo } from './combo'

const LIMITS = { ucart: 2, pallet: 3, heavy: 1 } as const

export default function ComboPicker({ initial, suggested, onDone, onCancel }: {
  initial: Combo
  suggested: Combo
  onDone: (c: Combo) => void
  onCancel: () => void
}) {
  const [c, setC] = useState<Combo>(initial)
  const step = (k: 'ucart' | 'pallet', d: number) =>
    setC(x => combo({ ucart: x.ucart, pallet: x.pallet, heavy: x.heavy, [k]: Math.max(0, Math.min(LIMITS[k], x[k] + d)) }))
  const empty = !c.hand && comboUnits(c) === 0
  return (
    <>
      <h2 className="sheet-title">What did you use?</h2>
      <p className="sheet-body secondary">Suggested: {comboLabel(suggested)}</p>
      <div className="group">
        <button className="cell tappable" role="checkbox" aria-checked={c.hand} onClick={() => setC(c.hand ? combo({}) : HAND)}>
          <span className="cell-body">By hand</span>
          <span className={`toggle ${c.hand ? 'on' : ''}`} aria-hidden="true" />
        </button>
        {(['ucart', 'pallet'] as const).map(k => (
          <div key={k} className="cell">
            <span className="cell-body">{k === 'ucart' ? 'U-boat' : 'Pallet'}</span>
            <div className="stepper" role="group" aria-label={k === 'ucart' ? 'U-boats' : 'Pallets'}>
              <button onClick={() => step(k, -1)} disabled={c[k] === 0} aria-label="Fewer">−</button>
              <span aria-live="polite">{c[k]}</span>
              <button onClick={() => step(k, 1)} disabled={c[k] === LIMITS[k]} aria-label="More">+</button>
            </div>
          </div>
        ))}
        <button className="cell tappable" role="checkbox" aria-checked={c.heavy > 0}
          onClick={() => setC(x => combo({ ucart: x.ucart, pallet: x.pallet, heavy: x.heavy ? 0 : 1 }))}>
          <span className="cell-body">Electric jack</span>
          <span className={`toggle ${c.heavy ? 'on' : ''}`} aria-hidden="true" />
        </button>
      </div>
      <div className="sheet-row">
        <button className="btn secondary" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={empty} onClick={() => onDone(c)}>
          {empty ? 'Pick something' : comboEqual(c, suggested) ? 'Same as suggested' : `Used ${comboLabel(c)}`}
        </button>
      </div>
    </>
  )
}
