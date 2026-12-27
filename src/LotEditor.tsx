// Big-key numeric keypad + suffix chips + optional title. Used for typing lots,
// adding a missing lot, and editing a lot.
import { useState } from 'react'
import { SUFFIX_CHIPS } from './vocab'

export interface LotDraft { num: string; suffix: string; title: string }

const EMPTY: LotDraft = { num: '', suffix: '', title: '' }
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

export default function LotEditor({ initial, submitLabel, onSubmit, resetOnSubmit = false, showTitle = true }: {
  initial?: LotDraft
  showTitle?: boolean // hide the title field (e.g. when only fixing a lot number)
  submitLabel: string
  onSubmit: (d: LotDraft) => string | null // returns an error message, or null when accepted
  resetOnSubmit?: boolean
}) {
  const [d, setD] = useState<LotDraft>(initial ?? EMPTY)
  const [error, setError] = useState('')
  const chips = SUFFIX_CHIPS.includes(d.suffix) ? SUFFIX_CHIPS : [...SUFFIX_CHIPS, d.suffix]

  const press = (k: string) => {
    setError('')
    setD(v => ({
      ...v,
      num: k === 'del' ? v.num.slice(0, -1) : v.num.length >= 5 ? v.num : (v.num + k).replace(/^0+/, ''),
    }))
  }

  const submit = () => {
    if (!d.num) { setError('Enter a lot number.'); return }
    const err = onSubmit({ ...d, title: d.title.trim() })
    if (err) setError(err)
    else if (resetOnSubmit) setD(EMPTY)
  }

  return (
    <div className="lot-editor">
      <div className="lot-display" aria-live="polite">
        {d.num ? `${d.num}${d.suffix}` : <span className="placeholder">Lot #</span>}
      </div>
      <div className="chips" role="radiogroup" aria-label="Location suffix">
        {chips.map(s => (
          <button
            key={s || 'none'}
            role="radio"
            aria-checked={d.suffix === s}
            className={`chip ${d.suffix === s ? 'on' : ''}`}
            onClick={() => setD(v => ({ ...v, suffix: s }))}
          >
            {s || 'none'}
          </button>
        ))}
      </div>
      {showTitle && <div className="group">
        <input
          className="field"
          value={d.title}
          onChange={e => setD(v => ({ ...v, title: e.target.value }))}
          placeholder="Title (optional)"
          aria-label="Title (optional)"
          enterKeyHint="done"
        />
      </div>}
      {error && <p className="error center">{error}</p>}
      <div className="keypad">
        {DIGITS.map(k => <button key={k} className="key" onClick={() => press(k)}>{k}</button>)}
        <button className="key" onClick={() => press('del')} aria-label="Delete last digit">⌫</button>
        <button className="key" onClick={() => press('0')}>0</button>
        <button className="key submit" onClick={submit}>{submitLabel}</button>
      </div>
    </div>
  )
}
