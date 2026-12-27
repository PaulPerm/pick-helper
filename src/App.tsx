import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import { parseLots, plan, TIER_LABEL, ZONE_LABEL, type Size, type Tier } from './engine'
import { loadLog, makeEntry, saveLog, toCsv, type LogEntry } from './log'
import { readSheet } from './ocr'

const TIERS: Tier[] = ['hand', 'ucart', 'flat', 'pallet']
const SIZES: Size[] = ['S', 'M', 'L', 'XL']
const TIER_ICON: Record<Tier, string> = { hand: '✋', ucart: '🛒', flat: '🛻', pallet: '🟫' }

export default function App() {
  const [input, setInput] = useState('')
  const [overrides, setOverrides] = useState<Record<string, Size>>({})
  const [note, setNote] = useState('')
  const [log, setLog] = useState<LogEntry[]>(loadLog)
  const [saved, setSaved] = useState<Tier | null>(null)
  const [showLog, setShowLog] = useState(false)
  const [scanPct, setScanPct] = useState<number | null>(null)
  const [scanError, setScanError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const onPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // drop the photo reference; nothing is kept
    if (!file) return
    setScanError('')
    setScanPct(0)
    try {
      const text = (await readSheet(file, setScanPct)).trim()
      if (!text) setScanError('No text found. Try again with more light, closer to the sheet.')
      else { setInput(prev => (prev.trim() ? `${prev.trimEnd()}\n${text}` : text)); setSaved(null) }
    } catch {
      setScanError('Could not read the photo. Check your connection the first time (OCR downloads once), then try again.')
    } finally {
      setScanPct(null)
    }
  }

  const lots = useMemo(() => parseLots(input), [input])
  const p = useMemo(() => plan(lots, overrides), [lots, overrides])

  const cycleSize = (lot: string, current: Size) => {
    const next = SIZES[(SIZES.indexOf(current) + 1) % SIZES.length]
    setOverrides(o => ({ ...o, [lot]: next }))
  }

  const record = (actual: Tier) => {
    const next = [...log, makeEntry(p, actual, note, overrides)]
    setLog(next); saveLog(next); setSaved(actual)
  }

  const reset = () => { setInput(''); setOverrides({}); setNote(''); setSaved(null) }

  const exportCsv = async () => {
    const csv = toCsv(log)
    const name = `pick-log-${new Date().toISOString().slice(0, 10)}.csv`
    const file = new File([csv], name, { type: 'text/csv' })
    // Phone share sheet if available, else download.
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return } catch { /* cancelled */ }
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file); a.download = name; a.click()
  }

  const matches = log.filter(e => e.predicted === e.actual).length

  return (
    <main>
      <header>
        <h1>Pick Helper</h1>
        <span className="muted">v0.1</span>
      </header>

      <section>
        <button className="scan wide" onClick={() => fileRef.current?.click()} disabled={scanPct !== null}>
          {scanPct === null ? '📷 Scan sheet' : `Reading sheet… ${scanPct}%`}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={onPhoto}
          hidden
        />
        {scanError && <p className="error small">{scanError}</p>}
        <label htmlFor="sheet">Lots (scan, paste, or type)</label>
        <textarea
          id="sheet"
          value={input}
          onChange={e => { setInput(e.target.value); setSaved(null) }}
          placeholder={'22r Chrome shelving\n1076 GE microwave\n1338 9 ft tree\n\nTip: tap here → "Scan Text" (iPhone) to scan the sheet'}
          rows={7}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <div className="row">
          <span className="muted">{lots.length} lot{lots.length === 1 ? '' : 's'} found</span>
          {input && <button className="ghost" onClick={reset}>Clear</button>}
        </div>
      </section>

      {lots.length > 0 && (
        <>
          <section className={`result tier-${p.tier}`}>
            <div className="tier">
              <span className="icon">{TIER_ICON[p.tier]}</span>
              <div>
                <div className="tier-name">
                  {TIER_LABEL[p.tier]}{p.pallets > 1 ? ` ×~${p.pallets}` : ''}
                </div>
                <div className="muted">load {p.points} pts</div>
              </div>
            </div>
            <ul className="reasons">{p.reasons.map(r => <li key={r}>{r}</li>)}</ul>
          </section>

          <section>
            <h2>Pick list</h2>
            <p className="muted small">Tap a size badge to correct it.</p>
            {p.byZone.map(([zone, items]) => (
              <div key={zone} className="zone">
                <h3>{ZONE_LABEL[zone]}</h3>
                {items.map(i => (
                  <div key={i.lot} className="item">
                    <button
                      className={`badge size-${i.size} ${overrides[i.lot] ? 'edited' : ''}`}
                      onClick={() => cycleSize(i.lot, i.size)}
                      aria-label={`size ${i.size}, tap to change`}
                    >
                      {i.size}{i.confident ? '' : '?'}
                    </button>
                    <div className="item-body">
                      <div><b>{i.lot}</b> {i.text.slice(0, 60) || <span className="muted">(no title)</span>}</div>
                      <div className="muted small">{i.reason}</div>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </section>

          <section>
            <h2>What did you actually use?</h2>
            <input
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="Note (optional): e.g. tree box was 80 lb"
            />
            <div className="tier-buttons">
              {TIERS.map(t => (
                <button
                  key={t}
                  className={saved === t ? 'picked' : ''}
                  onClick={() => record(t)}
                  disabled={saved !== null}
                >
                  {TIER_ICON[t]} {TIER_LABEL[t]}
                </button>
              ))}
            </div>
            {saved && (
              <div className="row">
                <span className="ok">Saved {saved === p.tier ? '✓ match' : '✗ miss'}</span>
                <button onClick={reset}>Next order</button>
              </div>
            )}
          </section>
        </>
      )}

      <section>
        <button className="ghost wide" onClick={() => setShowLog(s => !s)}>
          Log: {log.length} order{log.length === 1 ? '' : 's'}
          {log.length ? ` · ${matches}/${log.length} matched` : ''} {showLog ? '▲' : '▼'}
        </button>
        {showLog && (
          <div className="log">
            {log.slice().reverse().slice(0, 20).map(e => (
              <div key={e.ts} className="log-row">
                <span>{e.predicted === e.actual ? '✓' : '✗'}</span>
                <span>{e.lots.map(l => l.lot).join(' ')}</span>
                <span className="muted">{e.predicted}→{e.actual}</span>
              </div>
            ))}
            <div className="row">
              <button onClick={exportCsv} disabled={!log.length}>Export CSV</button>
              <button
                className="ghost danger"
                disabled={!log.length}
                onClick={() => { if (confirm('Delete all logged orders?')) { setLog([]); saveLog([]) } }}
              >
                Clear log
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  )
}
