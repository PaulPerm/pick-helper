import { useMemo, useState } from 'react'
import { parseLots, plan, SUFFIX_ZONE, ZONE_LABEL, type Lot, type Size, type Tier } from './engine'
import {
  loadLog, saveLog, toCsv, loadPending, savePending, makePending, resolvePending,
  type LogEntry, type Pending,
} from './log'
import { TIERS, TIER_LABEL, SIZES, SIZE_LABEL } from './vocab'
import Scanner from './Scanner'
import LotEditor, { type LotDraft } from './LotEditor'

type Tab = 'scan' | 'log'
type Screen = 'pickup' | 'entry' | 'result'
type Modal =
  | { kind: 'edit'; id: string }
  | { kind: 'add' }
  | { kind: 'followup'; step: 'ask' | 'other'; then: () => void }

const isToday = (ts: string) => new Date(ts).toDateString() === new Date().toDateString()
const lotList = (e: { lots: { lot: string }[] }) => e.lots.map(l => l.lot).join(', ')
const time = (ts: string) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const day = (ts: string) => new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

// Build a lot from the keypad. When editing, keep the original's auction and qty.
function draftToLot(d: LotDraft, base?: Lot): Lot {
  const num = parseInt(d.num, 10)
  const lot = `${num}${d.suffix}`
  const auction = base?.auction
  const count = d.title.match(/^\(\s*(\d{1,2})\s*\)/)
  return {
    id: auction ? `${auction}-${lot}` : lot,
    lot,
    num,
    suffix: d.suffix,
    zone: SUFFIX_ZONE[d.suffix] ?? 'floor',
    text: d.title,
    auction,
    qty: base ? base.qty : count ? Math.max(1, parseInt(count[1], 10)) : 1,
  }
}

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
  // Scanned/pasted text from all pages, re-parsed together so auction headers carry across pages.
  const [raw, setRaw] = useState('')
  // The working list: parsed lots plus typed lots and edits. Deleted/edited parsed ids are
  // remembered so a re-parse never brings them back.
  const [lots, setLots] = useState<Lot[]>([])
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [overrides, setOverrides] = useState<Record<string, Size>>({})
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [log, setLog] = useState<LogEntry[]>(loadLog)
  const [pending, setPending] = useState<Pending | null>(loadPending)
  const [scanning, setScanning] = useState(false)
  const [modal, setModal] = useState<Modal | null>(null)
  const [otherTier, setOtherTier] = useState<Tier | null>(null)
  const [otherNote, setOtherNote] = useState('')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [paste, setPaste] = useState('')

  const p = useMemo(() => plan(lots, overrides), [lots, overrides])
  const hasLots = lots.length > 0

  const go = (s: Screen) => { setScreen(s); window.scrollTo(0, 0) }

  // ---- lot list ----

  const addText = (text: string) => {
    const t = text.trim()
    if (!t) return
    const all = raw ? `${raw}\n${t}` : t
    const parsed = parseLots(all)
    setRaw(all)
    setLots(prev => [...prev, ...parsed.filter(l => !prev.some(x => x.id === l.id) && !dismissed.has(l.id))])
  }

  const addLot = (d: LotDraft): string | null => {
    const l = draftToLot(d)
    if (lots.some(x => x.id === l.id)) return `Lot ${l.lot} is already on the list.`
    setLots(prev => [...prev, l])
    return null
  }

  const editLot = (id: string, d: LotDraft): string | null => {
    const old = lots.find(l => l.id === id)
    if (!old) return null
    const l = draftToLot(d, old)
    if (l.id !== id && lots.some(x => x.id === l.id)) return `Lot ${l.lot} is already on the list.`
    setLots(prev => prev.map(x => (x.id === id ? l : x)))
    if (l.id !== id) setDismissed(prev => new Set(prev).add(id))
    return null
  }

  const deleteLot = (id: string) => {
    setLots(prev => prev.filter(x => x.id !== id))
    setDismissed(prev => new Set(prev).add(id))
  }

  const clearPickup = () => {
    setRaw(''); setLots([]); setDismissed(new Set()); setOverrides({}); setPicked(new Set())
    setPaste(''); setPasteOpen(false)
  }

  const cycleSize = (id: string, current: Size) => {
    const next = SIZES[(SIZES.indexOf(current) + 1) % SIZES.length]
    setOverrides(o => ({ ...o, [id]: next }))
  }

  const togglePicked = (id: string) => setPicked(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  // ---- pickups and the "what did you use?" follow-up ----

  const donePicking = () => {
    const pd = makePending(p, overrides)
    setPending(pd); savePending(pd)
    clearPickup(); go('pickup')
  }

  // Starting a new pickup first asks about the last one (if unanswered), then continues.
  const startPickup = (then: () => void) => {
    if (pending && !hasLots) {
      setOtherTier(null); setOtherNote('')
      setModal({ kind: 'followup', step: 'ask', then })
    } else then()
  }

  const answer = (actual: Tier | null, note = '') => {
    if (pending && actual) {
      const next = [...log, resolvePending(pending, actual, note)]
      setLog(next); saveLog(next)
    }
    setPending(null); savePending(null)
    const then = modal?.kind === 'followup' ? modal.then : null
    setModal(null)
    then?.()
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

  // ---------- pieces ----------

  const lotRows = (onEdit: (id: string) => void) => (
    <div className="group">
      {lots.map(l => (
        <div key={l.id} className="cell">
          <div className="cell-body">
            <div className="truncate"><b>{l.lot}</b>{l.qty > 1 ? ` ×${l.qty}` : ''} <span className="secondary">{l.text || '(no title)'}</span></div>
          </div>
          <button className="link row-action" onClick={() => onEdit(l.id)} aria-label={`Edit lot ${l.lot}`}>Edit</button>
        </div>
      ))}
    </div>
  )

  // ---------- screens ----------

  const pickup = (
    <>
      <h1 className="large-title">Pickup</h1>

      <div className="group scan-card">
        <div className="scan-icon"><CameraIcon size={40} /></div>
        <p className="scan-hint">Photograph the pick sheet. The photo stays on this phone.</p>
        <button className={hasLots ? 'btn secondary' : 'btn primary'} onClick={() => startPickup(() => setScanning(true))}>
          {hasLots ? 'Scan Another Page' : 'Scan Pick Sheet'}
        </button>
      </div>
      <button className="link entry-link" onClick={() => startPickup(() => go('entry'))}>
        {hasLots ? 'Type More Lots' : 'Enter Lot Numbers'}
      </button>

      {hasLots && (
        <>
          <div className="group-header">{plural(lots.length, 'Lot')}</div>
          {lotRows(id => setModal({ kind: 'edit', id }))}
          <div className="group-footer split">
            <span>Check the list against the sheet.</span>
            <button className="link small" onClick={clearPickup}>Clear</button>
          </div>
          <div className="actions">
            <button className="btn primary" onClick={() => go('result')}>Show Equipment</button>
          </div>
        </>
      )}

      <div className="group-header">Today</div>
      <div className="group">
        {pending && (
          <div className="cell">
            <div className="cell-body">
              <div className="truncate">{lotList(pending)}</div>
              <div className="sub">{time(pending.ts)} · We’ll ask what you used when you start the next pickup</div>
            </div>
            <span className="detail">{TIER_LABEL[pending.predicted]}?</span>
          </div>
        )}
        {today.length === 0 && !pending ? (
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

  const entry = (
    <>
      <nav className="nav">
        <button className="link back" onClick={() => go('pickup')}><Chevron left /> Pickup</button>
      </nav>
      <h1 className="large-title compact">Enter Lots</h1>

      {hasLots && (
        <>
          <div className="group-header">{plural(lots.length, 'Lot')}</div>
          <div className="entry-list">{lotRows(id => setModal({ kind: 'edit', id }))}</div>
        </>
      )}

      <div className="entry-editor">
        <LotEditor submitLabel="Add" onSubmit={addLot} resetOnSubmit />
      </div>

      <div className="actions">
        <button className="btn secondary" disabled={!hasLots} onClick={() => go('result')}>
          Show Equipment{hasLots ? ` (${lots.length})` : ''}
        </button>
      </div>

      {!pasteOpen ? (
        <button className="link entry-link" onClick={() => setPasteOpen(true)}>Paste Text Instead</button>
      ) : (
        <>
          <div className="group-header">Paste Text</div>
          <div className="group">
            <textarea
              className="lots"
              value={paste}
              onChange={e => setPaste(e.target.value)}
              placeholder={'22r Chrome shelving\n1076 GE microwave'}
              rows={5}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Paste lot lines"
            />
          </div>
          <div className="actions">
            <button className="btn secondary" disabled={!paste.trim()} onClick={() => { addText(paste); setPaste('') }}>Add Pasted Lots</button>
          </div>
        </>
      )}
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
              const done = picked.has(i.id)
              return (
                <div key={i.id} className={`cell lead ${done ? 'done' : ''}`}>
                  <button
                    className={`check-circle ${done ? 'on' : ''}`}
                    onClick={() => togglePicked(i.id)}
                    aria-label={done ? `Unmark ${i.lot}` : `Mark ${i.lot} picked`}
                    aria-pressed={done}
                  >
                    {done && <CheckIcon />}
                  </button>
                  <div className="cell-body">
                    <div className="truncate"><b>{i.lot}</b>{i.qty > 1 ? ` ×${i.qty}` : ''} {i.text || <span className="secondary">(no title)</span>}</div>
                    <div className="sub truncate">{SIZE_LABEL[i.size]} · {i.reason}</div>
                  </div>
                  <button
                    className="size"
                    onClick={() => cycleSize(i.id, i.size)}
                    aria-label={`Size ${SIZE_LABEL[i.size]}${i.confident ? '' : ', guessed'}. Tap to change.`}
                  >
                    {i.size}{i.confident ? '' : '?'}
                  </button>
                  <button className="link row-action" onClick={() => setModal({ kind: 'edit', id: i.id })} aria-label={`Edit lot ${i.lot}`}>
                    Edit
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      ))}

      <div className="group spaced">
        <button className="cell tappable" onClick={() => setModal({ kind: 'add' })}>
          <span className="cell-body link-text">Add Missing Lot</span>
        </button>
      </div>
      <div className="group-footer">
        {picked.size} of {p.items.length} picked. Tap a size to correct it; “?” means it was guessed.
      </div>

      <div className="actions">
        <button className="btn primary" onClick={donePicking}>Done Picking</button>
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
                Suggested {TIER_LABEL[e.predicted]} · Used {TIER_LABEL[e.actual]}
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

  // ---------- modals ----------

  const editing = modal?.kind === 'edit' ? lots.find(l => l.id === modal.id) : undefined

  const modalView = modal && (
    <div className="modal" onClick={e => { if (e.target === e.currentTarget && modal.kind !== 'followup') setModal(null) }}>
      <div className="sheet" role="dialog" aria-modal="true">
        <div className="sheet-grabber" />

        {modal.kind === 'edit' && editing && (
          <>
            <div className="sheet-head">
              <h2 className="sheet-title">Edit Lot {editing.lot}</h2>
              <button className="link" onClick={() => setModal(null)}>Cancel</button>
            </div>
            <LotEditor
              key={editing.id}
              initial={{ num: String(editing.num), suffix: editing.suffix, title: editing.text }}
              submitLabel="Save"
              onSubmit={d => { const err = editLot(editing.id, d); if (!err) setModal(null); return err }}
            />
            <button className="link destructive sheet-rescan" onClick={() => { deleteLot(editing.id); setModal(null) }}>
              Delete Lot
            </button>
          </>
        )}

        {modal.kind === 'add' && (
          <>
            <div className="sheet-head">
              <h2 className="sheet-title">Add Missing Lot</h2>
              <button className="link" onClick={() => setModal(null)}>Cancel</button>
            </div>
            <LotEditor submitLabel="Add" onSubmit={d => { const err = addLot(d); if (!err) setModal(null); return err }} />
          </>
        )}

        {modal.kind === 'followup' && pending && modal.step === 'ask' && (
          <>
            <h2 className="sheet-title">Last pickup: {plural(pending.lots.length, 'lot')}</h2>
            <p className="sheet-body">Did you use {TIER_LABEL[pending.predicted]}?</p>
            <button className="btn primary" onClick={() => answer(pending.predicted)}>Yes</button>
            <button className="btn secondary" onClick={() => setModal({ ...modal, step: 'other' })}>Used Something Else</button>
            <button className="link sheet-rescan" onClick={() => answer(null)}>Skip</button>
          </>
        )}

        {modal.kind === 'followup' && pending && modal.step === 'other' && (
          <>
            <h2 className="sheet-title">What did you use?</h2>
            <div className="group">
              {TIERS.map(t => (
                <button key={t} className="cell tappable" onClick={() => setOtherTier(t)} role="radio" aria-checked={otherTier === t}>
                  <span className="cell-body">{TIER_LABEL[t]}</span>
                  {t === pending.predicted && <span className="detail">Suggested</span>}
                  <span className="checkmark">{otherTier === t && <CheckIcon />}</span>
                </button>
              ))}
            </div>
            <div className="group">
              <input
                className="field"
                value={otherNote}
                onChange={e => setOtherNote(e.target.value)}
                placeholder="Note (optional), e.g. tree box was 80 lb"
                aria-label="Note (optional)"
              />
            </div>
            <button className="btn primary" disabled={!otherTier} onClick={() => answer(otherTier, otherNote)}>Save</button>
            <button className="link sheet-rescan" onClick={() => setModal({ ...modal, step: 'ask' })}>Back</button>
          </>
        )}
      </div>
    </div>
  )

  return (
    <>
      {scanning && <Scanner onAdd={addText} onClose={() => setScanning(false)} />}
      {modalView}
      <main>
        {tab === 'log' ? logScreen
          : screen === 'result' && hasLots ? result
          : screen === 'entry' ? entry
          : pickup}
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
