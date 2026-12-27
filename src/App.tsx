import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import { parseLots, plan, TIER_LABEL, ZONE_LABEL, type Size, type Tier } from './engine'
import { loadLog, makeEntry, saveLog, toCsv, type LogEntry } from './log'
import { readSheet } from './ocr'

const TIERS: Tier[] = ['hand', 'ucart', 'flat', 'pallet']
const SIZES: Size[] = ['S', 'M', 'L', 'XL']
type Tab = 'scan' | 'log'
type Screen = 'pickup' | 'result' | 'bring'

const isToday = (ts: string) => new Date(ts).toDateString() === new Date().toDateString()
const lotList = (e: LogEntry) => e.lots.map(l => l.lot).join(', ')
const time = (ts: string) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const day = (ts: string) => new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' })

// ---------- icons (SF Symbols-style, stroke uses currentColor) ----------

const CheckIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
const Chevron = ({ left = false }: { left?: boolean }) => (
  <svg viewBox="0 0 12 20" width="10" height="17" aria-hidden="true" style={left ? { transform: 'scaleX(-1)' } : undefined}>
    <path d="M2 2l8 8-8 8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
const CameraIcon = ({ size = 26 }: { size?: number }) => (
  <svg viewBox="0 0 28 24" width={size} height={size} aria-hidden="true">
    <path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h3l2-3h7l2 3h3A2.5 2.5 0 0 1 25 8.5v10a2.5 2.5 0 0 1-2.5 2.5h-17A2.5 2.5 0 0 1 3 18.5z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    <circle cx="14" cy="13.5" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
  </svg>
)
const ListIcon = () => (
  <svg viewBox="0 0 28 24" width="26" height="26" aria-hidden="true">
    {[6, 12, 18].map(y => (
      <g key={y}>
        <circle cx="5" cy={y} r="1.6" fill="currentColor" />
        <path d={`M10 ${y}h14`} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </g>
    ))}
  </svg>
)

// ---------- app ----------

export default function App() {
  const [tab, setTab] = useState<Tab>('scan')
  const [screen, setScreen] = useState<Screen>('pickup')
  const [input, setInput] = useState('')
  const [showEntry, setShowEntry] = useState(false)
  const [overrides, setOverrides] = useState<Record<string, Size>>({})
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bring, setBring] = useState<Tier>('hand')
  const [note, setNote] = useState('')
  const [log, setLog] = useState<LogEntry[]>(loadLog)
  const [scanPct, setScanPct] = useState<number | null>(null)
  const [scanError, setScanError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const lots = useMemo(() => parseLots(input), [input])
  const p = useMemo(() => plan(lots, overrides), [lots, overrides])

  const go = (s: Screen) => { setScreen(s); window.scrollTo(0, 0) }

  const onPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // drop the photo reference; nothing is kept
    if (!file) return
    setScanError('')
    setScanPct(0)
    try {
      const text = (await readSheet(file, setScanPct)).trim()
      if (!text) setScanError('No text found. Try again with more light, closer to the sheet.')
      else { setInput(prev => (prev.trim() ? `${prev.trimEnd()}\n${text}` : text)); setShowEntry(true) }
    } catch {
      setScanError('Could not read the photo. Check your connection the first time (OCR downloads once), then try again.')
    } finally {
      setScanPct(null)
    }
  }

  const cycleSize = (lot: string, current: Size) => {
    const next = SIZES[(SIZES.indexOf(current) + 1) % SIZES.length]
    setOverrides(o => ({ ...o, [lot]: next }))
  }

  const togglePicked = (lot: string) => setPicked(prev => {
    const next = new Set(prev)
    if (next.has(lot)) next.delete(lot)
    else next.add(lot)
    return next
  })

  const reset = () => {
    setInput(''); setOverrides({}); setNote(''); setPicked(new Set()); setShowEntry(false); setScanError('')
  }

  const save = () => {
    const next = [...log, makeEntry(p, bring, note, overrides)]
    setLog(next); saveLog(next)
    reset(); go('pickup')
  }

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

  const today = log.filter(e => isToday(e.ts)).reverse()
  const misses = log.filter(e => e.predicted !== e.actual).reverse()
  const matchPct = log.length ? Math.round(((log.length - misses.length) / log.length) * 100) : 0
  const hasLots = lots.length > 0
  const scanning = scanPct !== null

  // ---------- screens ----------

  const pickup = (
    <>
      <h1 className="large-title">Pickup</h1>

      <div className="group scan-card">
        <div className="scan-icon"><CameraIcon size={40} /></div>
        <p className="scan-hint">Photograph the pick sheet. The photo stays on this phone.</p>
        <button
          className={hasLots ? 'btn secondary' : 'btn primary'}
          onClick={() => fileRef.current?.click()}
          disabled={scanning}
        >
          {scanning ? `Reading sheet… ${scanPct}%` : hasLots ? 'Scan Another Page' : 'Scan Pick Sheet'}
        </button>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={onPhoto} hidden />
        {scanError && <p className="error">{scanError}</p>}
      </div>

      {!showEntry && !hasLots ? (
        <button className="link entry-link" onClick={() => setShowEntry(true)}>Enter Lot Numbers</button>
      ) : (
        <>
          <div className="group-header">Lot Numbers</div>
          <div className="group">
            <textarea
              className="lots"
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder={'22r Chrome shelving\n1076 GE microwave\n1338 9 ft tree'}
              rows={6}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              autoFocus={!input}
            />
          </div>
          <div className="group-footer split">
            <span>{lots.length} lot{lots.length === 1 ? '' : 's'} found</span>
            {input && <button className="link small" onClick={reset}>Clear</button>}
          </div>
          <div className="actions">
            <button className="btn primary" disabled={!hasLots} onClick={() => go('result')}>
              Show Equipment
            </button>
          </div>
        </>
      )}

      <div className="group-header">Today</div>
      <div className="group">
        {today.length === 0 ? (
          <div className="cell secondary">No pickups logged yet today.</div>
        ) : today.map(e => (
          <div key={e.ts} className="cell">
            <div className="cell-body">
              <div className="truncate">{lotList(e)}</div>
              <div className="sub">{time(e.ts)} · {e.predicted === e.actual ? 'Matched' : `Suggested ${TIER_LABEL[e.predicted]}`}</div>
            </div>
            <span className="detail">{TIER_LABEL[e.actual]}</span>
          </div>
        ))}
      </div>
    </>
  )

  const result = (
    <>
      <nav className="nav">
        <button className="link back" onClick={() => go('pickup')}><Chevron left /> Pickup</button>
      </nav>

      <div className="hero">
        <div className="hero-label">Bring</div>
        <div className="hero-tier">{TIER_LABEL[p.tier]}{p.pallets > 1 ? ` ×${p.pallets}` : ''}</div>
        <div className="hero-reason">{p.reasons[0]}</div>
      </div>

      {p.byZone.map(([zone, items]) => (
        <div key={zone}>
          <div className="group-header">{ZONE_LABEL[zone]}</div>
          <div className="group">
            {items.map(i => {
              const done = picked.has(i.lot)
              return (
                <div key={i.lot} className={`cell lead ${done ? 'done' : ''}`}>
                  <button
                    className={`check-circle ${done ? 'on' : ''}`}
                    onClick={() => togglePicked(i.lot)}
                    aria-label={done ? `Unmark ${i.lot}` : `Mark ${i.lot} picked`}
                    aria-pressed={done}
                  >
                    {done && <CheckIcon />}
                  </button>
                  <div className="cell-body">
                    <div className="truncate"><b>{i.lot}</b> {i.text || <span className="secondary">(no title)</span>}</div>
                    <div className="sub truncate">{i.reason}</div>
                  </div>
                  <button
                    className="size"
                    onClick={() => cycleSize(i.lot, i.size)}
                    aria-label={`Size ${i.size}${i.confident ? '' : ', guessed'}. Tap to change.`}
                  >
                    {i.size}{i.confident ? '' : '?'}
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      ))}
      <div className="group-footer">
        {picked.size} of {p.items.length} picked. Tap a size to correct it; “?” means it was guessed.
      </div>

      <div className="actions">
        <button className="btn primary" onClick={() => { setBring(p.tier); go('bring') }}>Done Picking</button>
      </div>
    </>
  )

  const bringScreen = (
    <>
      <nav className="nav">
        <button className="link back" onClick={() => go('result')}><Chevron left /> Pick List</button>
      </nav>
      <h1 className="large-title compact">What did you bring?</h1>

      <div className="group">
        {TIERS.map(t => (
          <button key={t} className="cell tappable" onClick={() => setBring(t)} aria-pressed={bring === t}>
            <span className="cell-body">{TIER_LABEL[t]}</span>
            {t === p.tier && <span className="detail">Suggested</span>}
            <span className="checkmark">{bring === t && <CheckIcon />}</span>
          </button>
        ))}
      </div>

      <div className="group-header">Note</div>
      <div className="group">
        <input
          className="field"
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder="Optional, e.g. tree box was 80 lb"
        />
      </div>

      <div className="actions">
        <button className="btn primary" onClick={save}>Save</button>
      </div>
    </>
  )

  const logScreen = (
    <>
      <h1 className="large-title">Log</h1>

      <div className="group">
        <div className="cell stat">
          <div className="stat-value">{log.length ? `${matchPct}%` : '—'}</div>
          <div className="sub">
            {log.length ? `Matched ${log.length - misses.length} of ${log.length} orders` : 'No orders logged yet'}
          </div>
        </div>
      </div>

      <div className="group-header">Misses</div>
      <div className="group">
        {misses.length === 0 ? (
          <div className="cell secondary">No misses.</div>
        ) : misses.map(e => (
          <div key={e.ts} className="cell">
            <div className="cell-body">
              <div className="truncate">{lotList(e)}</div>
              <div className="sub">
                Suggested {TIER_LABEL[e.predicted]} · Brought {TIER_LABEL[e.actual]}
                {e.note ? ` · ${e.note}` : ''}
              </div>
            </div>
            <span className="detail">{day(e.ts)}</span>
          </div>
        ))}
      </div>

      <div className="group spaced">
        <button className="cell tappable" onClick={exportCsv} disabled={!log.length}>
          <span className="cell-body link-text">Export CSV</span>
          <span className="detail"><Chevron /></span>
        </button>
      </div>
      <div className="group-footer">One row per lot. No customer info is included.</div>

      <div className="group spaced">
        <button
          className="cell tappable center destructive"
          disabled={!log.length}
          onClick={() => { if (confirm('Delete all logged orders?')) { setLog([]); saveLog([]) } }}
        >
          Clear Log
        </button>
      </div>
    </>
  )

  return (
    <>
      <main>
        {tab === 'log' ? logScreen : screen === 'result' && hasLots ? result : screen === 'bring' && hasLots ? bringScreen : pickup}
      </main>

      <nav className="tab-bar" aria-label="Tabs">
        <button className={tab === 'scan' ? 'active' : ''} onClick={() => { setTab('scan'); window.scrollTo(0, 0) }} aria-current={tab === 'scan' ? 'page' : undefined}>
          <CameraIcon />
          <span>Scan</span>
        </button>
        <button className={tab === 'log' ? 'active' : ''} onClick={() => { setTab('log'); window.scrollTo(0, 0) }} aria-current={tab === 'log' ? 'page' : undefined}>
          <ListIcon />
          <span>Log</span>
        </button>
      </nav>
    </>
  )
}
