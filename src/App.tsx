import { lazy, Suspense, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import { parseLots, plan, SUFFIX_ZONE, ZONE_LABEL, ZONE_ORDER, type CatalogSize, type Lot, type Size, type SizedLot } from './engine'
import {
  answerEntry, exportOverdue, isDecided, loadLastExport, loadLog, loadSpotCheck, makeLogEntry, mergeLog, saveLastExport,
  saveLog, saveSpotCheck, sourceMetrics, trialStats,
  shouldSpotCheck, statusOf, toCsv, type LogEntry,
} from './log'
import { checkLots, type LotCheck } from './ocrcheck'
import { SIZES, SIZE_LABEL } from './vocab'
import { useLiveScan, type Capture } from './useLiveScan'
import { detailsText, type ScanDetails } from './scan/pipeline'
import Scanner from './Scanner'
import ScanStrip from './ScanStrip'
import LotEditor, { type LotDraft } from './LotEditor'
import Boundary from './Boundary'
import LoadIso from './LoadIso'
import ComboPicker from './ComboPicker'
import FitPage from './FitPage'
import type { CatalogDims } from './fit'
import { comboEqual, comboLabel, type Combo, type ComboUnit } from './combo'
import CatalogPanel from './CatalogPanel'
import CatalogAdmin from './CatalogAdmin'
import { enrichedFor, loadCatalogs } from './catalog'
import { indexCatalogs, snapToCatalog } from './enrich/snap'
import { FUSE } from './enrich/fuse'
import type { Catalog } from './enrich/types'
import { EQUIPMENT, type EquipId } from './equipment'

// three.js is large: only load it when someone opens "Show load".
const Load3D = lazy(() => import('./Load3D'))

// Phones without WebGL get the 2D isometric view (also shown while three.js loads).
const webgl = (() => {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') ?? c.getContext('webgl')) } catch { return false }
})()

type Tab = 'scan' | 'stats' | 'log'
type Screen = 'idle' | 'entry' | 'result'
type Modal =
  | { kind: 'edit'; id: string }
  | { kind: 'add' }
  | { kind: 'check'; id: string }
  | { kind: 'wrong' }
  | { kind: 'details' }

// Plain names for where a size estimate came from.
const SOURCE_LABEL: Record<string, string> = {
  keyword: 'Title keywords', package: 'Package size in listing', assembled: 'Assembled size in listing',
  title: 'Size in title', spec: 'Spec lookup', vision: 'Photo/description estimate',
}

const UNIT_NAME: Record<EquipId, string> = { ucart: 'U-boat', pallet: 'pallet', heavy: 'electric jack' }
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

const PULL_TO_NEW = 110 // px of pull-down on the result screen that starts a new pickup

const isToday = (ts: string) => new Date(ts).toDateString() === new Date().toDateString()
const lotList = (e: { lots: { lot: string }[] }) => e.lots.map(l => l.lot).join(', ')
const time = (ts: string) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const day = (ts: string) => new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : /x$/.test(word) ? 'es' : 's'}`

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

const guessDraft = (guess: string, title: string): LotDraft => {
  const m = guess.match(/^(\d+)([a-z]*)$/)!
  return { num: m[1], suffix: m[2], title }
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
const ChartIcon = () => (
  <svg viewBox="0 0 28 24" width="26" height="26" aria-hidden="true">
    {[[5, 13], [12, 7], [19, 10]].map(([x, y]) => (
      <rect key={x} x={x} y={y} width="4.5" height={20 - y} rx="1" fill="none" stroke="currentColor" strokeWidth="1.8" />
    ))}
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
  const [screen, setScreen] = useState<Screen>('idle')
  const [scanning, setScanning] = useState(() => location.hash !== '#/fit') // the app opens straight into the live scanner (not on the customer page)
  // Scanned/pasted pages, re-parsed together so auction headers carry across pages.
  const [pages, setPages] = useState<string[]>([])
  // The working list: parsed lots plus typed lots and edits. Deleted/edited parsed ids are
  // remembered so a re-parse never brings them back.
  const [lots, setLots] = useState<Lot[]>([])
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [lotPage, setLotPage] = useState<Record<string, number>>({})
  const [checks, setChecks] = useState<Record<string, LotCheck>>({})
  const [overrides, setOverrides] = useState<Record<string, Size>>({})
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [correction, setCorrection] = useState<Combo | null>(null)
  // The log loads from IndexedDB; it is saved on every change, but only after the load finished,
  // so an early write can never replace the stored entries.
  const [log, setLog] = useState<LogEntry[]>([])
  const [logLoaded, setLogLoaded] = useState(false)
  const [lastExport, setLastExport] = useState<string | null>(null)
  useEffect(() => {
    loadLog().then(stored => { setLog(prev => mergeLog(stored, prev)); setLogLoaded(true) })
    loadLastExport().then(setLastExport)
  }, [])
  useEffect(() => { if (logLoaded) saveLog(log) }, [log, logLoaded])
  // Downloaded auction catalogs (IndexedDB), used to check scanned lots and size them.
  const [catalogs, setCatalogs] = useState<Record<string, Catalog>>({})
  useEffect(() => { loadCatalogs().then(setCatalogs) }, [])
  const catalogIndex = useMemo(() => indexCatalogs(Object.values(catalogs)), [catalogs])
  const [spot, setSpot] = useState<string | null>(loadSpotCheck)
  // After every logged pickup: one tap for "Had to go back for different equipment?"
  const [retripFor, setRetripFor] = useState<string | null>(null)
  const [spotStep, setSpotStep] = useState<'ask' | 'other'>('ask')
  const [modal, setModal] = useState<Modal | null>(null)
  const [scanMsg, setScanMsg] = useState('')
  const [note, setNote] = useState('')
  const [stripPaused, setStripPaused] = useState(false)
  const [retake, setRetake] = useState<number | null>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [paste, setPaste] = useState('')
  const [pull, setPull] = useState(0)
  const pullStart = useRef<number | null>(null)
  const noteTimer = useRef<ReturnType<typeof setTimeout>>()
  const lastSnap = useRef<ReturnType<typeof snapToCatalog> | null>(null)
  // Catalog-mode scan results: lot id -> what was read ("851"), rows not read per page, and
  // the lot-column reads for Scan details (lot numbers only, no customer data).
  const [corrected, setCorrected] = useState<Record<string, string>>({})
  const [missing, setMissing] = useState<Record<number, number>>({})
  const [scanDetails, setScanDetails] = useState<{ page: number; d: ScanDetails }[]>([])
  const notRead = Object.values(missing).reduce((a, b) => a + b, 0)

  // Field-trial timing: when the camera opened for this pickup, how long until the first result,
  // and which lots the picker had to fix (edit, confirm a Check, add, delete, resize).
  const scanStart = useRef<number | null>(null)
  const scanMs = useRef<number | undefined>(undefined)
  const [fixed, setFixed] = useState<Set<string>>(new Set())
  const markFixed = (id: string, renamedTo?: string) => setFixed(prev => {
    const next = new Set(prev)
    if (renamedTo && renamedTo !== id) { next.delete(id); next.add(renamedTo) } else next.add(id)
    return next
  })

  const [showLoad, setShowLoad] = useState(false) // the full-screen load view
  // Customer "Will it fit?" lives at #/fit (a link a customer can open on their own phone).
  const [route, setRoute] = useState(() => location.hash)
  useEffect(() => { const on = () => setRoute(location.hash); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on) }, [])
  const showFit = route === '#/fit'
  const setShowFit = (on: boolean) => {
    if (on) { location.hash = '#/fit'; setScanning(false) }
    else if (location.hash === '#/fit') { history.replaceState(null, '', location.pathname + location.search); setRoute('') }
  }
  const [pullDown, setPullDown] = useState(0)     // swipe-down-to-close offset
  const sheetStart = useRef<number | null>(null)
  const [viewPick, setViewPick] = useState<number | null>(null) // candidate combo previewed in the load view
  const [pickedUnit, setPickedUnit] = useState<number | null>(null)
  const [picked3d, setPicked3d] = useState<string | null>(null)
  const [showPerson, setShowPerson] = useState(true)

  // Confident catalog sizes replace keyword guesses in the recommendation.
  const catalogSizes = useMemo(() => {
    const out: Record<string, CatalogSize> = {}
    for (const l of lots) {
      const e = enrichedFor(l, catalogs)
      if (e && e.sources[0]?.kind !== 'keyword') out[l.id] = { size: e.sizeClass, confidence: e.confidence, source: e.sources[0].kind, dims: e.dims, weightLb: e.weightLb }
    }
    return out
  }, [lots, catalogs])
  const p = useMemo(() => plan(lots, overrides, catalogSizes), [lots, overrides, catalogSizes])
  // Catalog box sizes for the customer vehicle check (confident ones only, as in the packer).
  const catalogDims = useMemo<CatalogDims>(() => l => {
    const e = enrichedFor(l, catalogs) // also for lots a customer typed on #/fit
    return e?.dims && e.sources[0]?.kind !== 'keyword' ? { dims: e.dims, weightLb: e.weightLb, confidence: e.confidence } : undefined
  }, [catalogs])
  const hasLots = lots.length > 0

  // The order packed on equipment (src/pack.ts). The plan already packed it on the recommended
  // equipment; the picker in "Show load" previews it on another option. The 3D view only loads
  // when "Show load" is open.
  // Units: "the pallet" / "pallet 2" / "the U-boat"; the lots with a box on a unit.
  const unitName = (units: ComboUnit[], i: number) => {
    const same = units.filter(u => u.equip === units[i].equip)
    return same.length > 1 ? `${UNIT_NAME[units[i].equip]} ${same.indexOf(units[i]) + 1}` : `the ${UNIT_NAME[units[i].equip]}`
  }
  const lotsOnUnit = (u: ComboUnit) => [...new Set(u.boxes.map(b => p.lotOf[b.id]))]
  // The pick list grouped by unit ("On the pallet", "On the U-boat"), each sorted by zone.
  const unitGroups = useMemo(() => {
    if (!p.units.length) return null
    const byId = new Map(p.items.map(i => [i.id, i]))
    const zoneOrder = (a: SizedLot, b: SizedLot) => ZONE_ORDER.indexOf(a.zone) - ZONE_ORDER.indexOf(b.zone)
    const seen = new Set<string>()
    const groups = p.units.map((u, i) => {
      const ids = lotsOnUnit(u).filter(id => !seen.has(id))
      ids.forEach(id => seen.add(id))
      return { key: `u${i}`, title: `On ${unitName(p.units, i)}`, items: ids.map(id => byId.get(id)!).filter(Boolean).sort(zoneOrder) }
    }).filter(g => g.items.length)
    const rest = p.items.filter(i => !seen.has(i.id))
    if (rest.length) groups.push({ key: 'rest', title: 'Won’t fit', items: rest.sort(zoneOrder) })
    return groups
  }, [p])

  // Combos to preview: the recommendation first, then the other combos the search tried.
  const options = useMemo(() => p.candidates.slice(0, 6), [p.candidates])
  const view = viewPick !== null ? options[viewPick] : options[0]
  const load = useMemo(() => {
    if (!hasLots || !view) return null
    const lotById = Object.fromEntries(lots.map(l => [l.id, l]))
    // With a catalog loaded, sizes below the confidence bar are drawn dashed.
    const lowConf = new Set(Object.keys(catalogs).length ? p.boxes.filter(b => (b.confidence ?? 0) < FUSE.confidentAt).map(b => b.id) : [])
    const boxById = new Map(p.boxes.map(b => [b.id, b]))
    const units = view.units.map(u => ({ equip: EQUIPMENT[u.equip], boxes: u.boxes }))
    const weightLb = Math.round(view.units.flatMap(u => u.boxes).reduce((a, b) => a + (boxById.get(b.id)?.weightLb ?? 0), 0))
    const longOver = Math.max(0, ...view.units.flatMap(u => u.boxes.filter(b => b.long && b.overhang > EQUIPMENT[u.equip].longFlag).map(b => b.overhang)))
    return { view, units, lot: p.lotOf, lotById, boxById, capped: p.capped, lowConf, weightLb, longOver, unplaced: p.boxes.filter(b => view.unplaced.includes(b.id)) }
  }, [view, p, lots, hasLots, catalogs])
  const pickedBundle = picked3d && load ? load.boxById.get(picked3d)?.bundle : undefined
  const pickedLot = picked3d && load && !pickedBundle ? load.lotById[load.lot[picked3d]] : undefined
  const onResult = !scanning && tab === 'scan' && screen === 'result' && hasLots
  const spotEntry = spot ? log.find(e => e.ts === spot && statusOf(e) === 'unconfirmed') : undefined
  const retripEntry = retripFor ? log.find(e => e.ts === retripFor) : undefined
  const spotShowing = scanning && !!spotEntry && !retripEntry

  const go = (s: Screen) => { setScreen(s); window.scrollTo(0, 0) }

  // The scan clock runs from the camera opening (or reopening after the phone was locked or
  // the app hidden, which turns the camera off) to the first result screen of the pickup.
  useEffect(() => {
    if (hasLots) return
    scanStart.current = scanning && !document.hidden ? performance.now() : null
    const onVis = () => { if (scanning) scanStart.current = document.hidden ? null : performance.now() }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [scanning, hasLots])

  const showNote = (text: string) => {
    setNote(text)
    clearTimeout(noteTimer.current)
    noteTimer.current = setTimeout(() => setNote(''), 2500)
  }

  // ---- pages and lots ----

  // Add (or, for a retake, replace) a page. Returns how many new lots it added.
  const addPage = (text: string, lines: Capture['lines'], target?: number, c?: Capture): number => {
    const next = [...pages]
    const idx = target ?? next.length
    next[idx] = text
    // Every scanned lot must exist in the downloaded catalogs (when any are loaded): near
    // misses snap to the right lot, numbers that match nothing are dropped.
    const snap = snapToCatalog(parseLots(next.filter(Boolean).join('\n')), catalogIndex)
    const parsed = snap.kept
    lastSnap.current = snap
    const fresh = parsed.filter(l => !lots.some(x => x.id === l.id) && !dismissed.has(l.id))
    if (!fresh.length && target === undefined) return 0 // same page still in view: ignore
    setPages(next)
    setLots([...lots, ...fresh])
    setLotPage(m => ({ ...m, ...Object.fromEntries(fresh.map(l => [l.id, idx])) }))
    setChecks(ch => ({ ...ch, ...checkLots([...lots, ...fresh], lines, fresh.map(l => l.id)) }))
    // Catalog mode: which lots were corrected, how many rows weren't read, what the scan saw.
    if (c?.corrections) setCorrected(m => ({ ...m, ...c.corrections }))
    if (c?.missing !== undefined) setMissing(m => ({ ...m, [idx]: c.missing! }))
    if (c?.details) setScanDetails(d => [...d.filter(x => x.page !== idx), { page: idx, d: c.details! }].slice(-20))
    return fresh.length
  }

  const snapNote = (c?: Capture) => {
    if (c?.details) { // catalog mode: snapping happened in the scan
      const fixedN = Object.keys(c.corrections ?? {}).length
      return (fixedN ? ` · corrected ${fixedN}` : '') + (c.missing ? ` · ${plural(c.missing, 'lot')} not read` : '')
    }
    const s = lastSnap.current
    if (!s || (!s.snapped.length && !s.dropped.length)) return ''
    return (s.snapped.length ? ` · fixed ${s.snapped.length}` : '') + (s.dropped.length ? ` · ignored ${s.dropped.length} not in catalog` : '')
  }

  const onCapture = (c: Capture) => {
    if (scanning) {
      if (!c.lots.length) { setScanMsg('No lots found. Move closer, add light, hold the sheet flat.'); return }
      const added = addPage(c.text, c.lines, retake ?? undefined, c)
      if (scanMs.current === undefined && scanStart.current !== null && added) scanMs.current = performance.now() - scanStart.current
      setRetake(null); setScanMsg('')
      setScanning(false); setTab('scan'); go('result')
      showNote((added ? `+${plural(added, 'lot')}` : 'No new lots on that page') + snapNote(c))
    } else {
      const added = addPage(c.text, c.lines, undefined, c)
      if (added) showNote(`+${plural(added, 'lot')}` + snapNote(c))
    }
  }

  const lastAuction = [...lots].reverse().find(l => l.auction)?.auction
  const scanCatalog = useMemo(() => (catalogIndex.all.size ? { index: catalogIndex, hint: lastAuction } : null), [catalogIndex, lastAuction])
  const scan = useLiveScan({
    camera: scanning || onResult,
    reading: (scanning && !spotShowing && !retripEntry) || (onResult && !stripPaused && !modal),
    // With a catalog downloaded only lot numbers are read; the auction carries over from the
    // previous page until the next header line.
    catalog: scanCatalog,
    onCapture,
  })

  const addLot = (d: LotDraft): string | null => {
    let l = draftToLot(d)
    // A typed lot with no title takes its title (and auction) from a downloaded catalog.
    if (!l.text.trim()) {
      const hits = catalogIndex.all.get(l.lot) ?? []
      const auction = hits.length ? [...catalogIndex.byAuction].find(([, m]) => m.get(l.lot) === hits[0])?.[0] : undefined
      if (hits[0]) l = { ...l, text: hits[0].title, auction, id: auction ? `${auction}-${l.lot}` : l.id }
    }
    if (lots.some(x => x.id === l.id)) return `Lot ${l.lot} is already on the list.`
    setLots(prev => [...prev, l])
    if (pages.some(Boolean)) markFixed(l.id) // added to a scanned list = the scan missed it
    // one "not read" row is now typed in
    setMissing(m => { const k = Object.keys(m).find(p => m[+p] > 0); return k === undefined ? m : { ...m, [k]: m[+k] - 1 } })
    return null
  }

  const editLot = (id: string, d: LotDraft): string | null => {
    const old = lots.find(l => l.id === id)
    if (!old) return null
    const l = draftToLot(d, old)
    if (l.id !== id && lots.some(x => x.id === l.id)) return `Lot ${l.lot} is already on the list.`
    setLots(prev => prev.map(x => (x.id === id ? l : x)))
    setChecks(c => { const { [id]: _, ...rest } = c; return rest })
    markFixed(id, l.id)
    if (l.id !== id) {
      setDismissed(prev => new Set(prev).add(id))
      setLotPage(m => ({ ...m, [l.id]: m[id] }))
    }
    return null
  }

  const deleteLot = (id: string) => {
    markFixed(id)
    setLots(prev => prev.filter(x => x.id !== id))
    setDismissed(prev => new Set(prev).add(id))
    setChecks(c => { const { [id]: _, ...rest } = c; return rest })
  }

  // Drop a page's lots and rescan it; the next full-screen capture replaces that page.
  const retakePage = (k: number) => {
    const gone = new Set(lots.filter(l => lotPage[l.id] === k).map(l => l.id))
    setLots(prev => prev.filter(l => !gone.has(l.id)))
    setChecks(c => Object.fromEntries(Object.entries(c).filter(([id]) => !gone.has(id))))
    setPages(prev => prev.map((t, i) => (i === k ? '' : t)))
    setMissing(m => ({ ...m, [k]: 0 }))
    setRetake(k)
    setModal(null)
    scan.resetPage()
    setScanning(true)
  }

  const clearPickup = () => {
    setPages([]); setLots([]); setDismissed(new Set()); setLotPage({}); setChecks({})
    setOverrides({}); setPicked(new Set()); setCorrection(null); setRetake(null)
    setPaste(''); setPasteOpen(false); setNote(''); setScanMsg(''); setShowLoad(false); setShowFit(false); setPicked3d(null); setViewPick(null); setPickedUnit(null)
    setFixed(new Set()); scanMs.current = undefined
    setCorrected({}); setMissing({}); setScanDetails([])
  }

  const cycleSize = (id: string, current: Size) => {
    const next = SIZES[(SIZES.indexOf(current) + 1) % SIZES.length]
    setOverrides(o => ({ ...o, [id]: next }))
    markFixed(id)
  }

  const togglePicked = (id: string) => setPicked(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  // ---- pickups and feedback ----

  // Log the current pickup (unconfirmed unless "Wrong?" was used) and go back to the scanner.
  const newPickup = () => {
    if (hasLots) {
      const e = makeLogEntry(p, overrides, correction, '', { scanMs: scanMs.current, fixes: fixed.size })
      const next = [...log, e]
      setLog(next)
      setRetripFor(e.ts)
      if (!correction && shouldSpotCheck()) { setSpot(e.ts); saveSpotCheck(e.ts); setSpotStep('ask') }
    }
    clearPickup()
    scan.resetPage()
    setModal(null)
    setTab('scan'); go('idle')
    setScanning(true)
  }

  const answerSpot = (actual: Combo | null) => {
    if (spotEntry && actual) {
      const next = log.map(e => (e.ts === spotEntry.ts ? answerEntry(e, actual) : e))
      setLog(next)
    }
    setSpot(null); saveSpotCheck(null); setSpotStep('ask')
  }

  const answerRetrip = (v: boolean) => {
    if (retripEntry) {
      const next = log.map(e => (e.ts === retripEntry.ts ? { ...e, retrip: v } : e))
      setLog(next)
    }
    setRetripFor(null)
  }

  const closeScanner = () => {
    setScanning(false); setScanMsg(''); setRetake(null)
    go(hasLots ? 'result' : 'idle')
  }

  const typeInstead = () => { setScanning(false); setScanMsg(''); setTab('scan'); go('entry') }

  const exportCsv = async () => {
    const csv = toCsv(log)
    const name = `pick-log-${new Date().toISOString().slice(0, 10)}.csv`
    const file = new File([csv], name, { type: 'text/csv' })
    // Phone share sheet if available, else download.
    const done = () => { const ts = new Date().toISOString(); setLastExport(ts); saveLastExport(ts) }
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); done(); return } catch { /* cancelled */ }
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file); a.download = name; a.click()
    done()
  }
  const overdueDays = exportOverdue(log, lastExport)
  const exportReminder = overdueDays !== null && (
    <div className="group spaced">
      <button className="cell tappable" onClick={exportCsv}>
        <div className="cell-body">
          <div className="link-text">Export CSV</div>
          <div className="sub">{lastExport ? `Last export ${overdueDays} days ago.` : `Never exported; first pickup ${overdueDays} days ago.`} Save a copy off this phone.</div>
        </div>
        <span className="detail"><Chevron /></span>
      </button>
    </div>
  )

  // Pull down from the top of the result screen to start a new pickup.
  const onTouchStart = (e: TouchEvent) => { pullStart.current = window.scrollY <= 0 ? e.touches[0].clientY : null }
  const onTouchMove = (e: TouchEvent) => {
    if (pullStart.current === null) return
    const dy = e.touches[0].clientY - pullStart.current
    setPull(dy > 0 ? Math.min(dy, 160) : 0)
  }
  const onTouchEnd = () => {
    if (pull >= PULL_TO_NEW) newPickup()
    setPull(0); pullStart.current = null
  }

  const today = log.filter(e => isToday(e.ts)).reverse()
  const metrics = useMemo(() => sourceMetrics(log), [log])
  const decided = log.filter(isDecided)
  const misses = decided.filter(e => !comboEqual(e.actual!, e.predicted)).reverse()
  const unconfirmed = log.length - decided.length
  const matchPct = decided.length ? Math.round(((decided.length - misses.length) / decided.length) * 100) : 0

  const statusLine = (e: LogEntry) => {
    const s = statusOf(e)
    return s === 'unconfirmed' ? `Suggested ${comboLabel(e.predicted)} · not confirmed`
      : s === 'confirmed' ? 'Matched'
      : `Suggested ${comboLabel(e.predicted)}`
  }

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

  const idle = (
    <>
      <h1 className="large-title">Pickup</h1>
      <div className="group scan-card">
        <div className="scan-icon"><CameraIcon size={40} /></div>
        <p className="scan-hint">Point the camera at the pick sheet. It reads the lots by itself; the photo stays on this phone.</p>
        <button className="btn primary" onClick={() => setScanning(true)}>Scan Pick Sheet</button>
      </div>
      <button className="link entry-link small-link" onClick={typeInstead}>Can’t scan?</button>
      {exportReminder}

      <CatalogPanel catalogs={catalogs} onChange={setCatalogs} />

      <div className="group-header">Today</div>
      <div className="group">
        {today.length === 0 ? (
          <div className="cell secondary">No pickups yet today.</div>
        ) : today.map(e => (
          <div key={e.ts} className="cell">
            <div className="cell-body">
              <div className="truncate">{lotList(e)}</div>
              <div className="sub">{time(e.ts)} · {statusLine(e)}</div>
            </div>
            <span className="detail">{e.actual ? comboLabel(e.actual) : `${comboLabel(e.predicted)}?`}</span>
          </div>
        ))}
      </div>
    </>
  )

  const entry = (
    <>
      <nav className="nav">
        <button className="link back" onClick={() => setScanning(true)}><Chevron left /> Scan</button>
      </nav>
      <h1 className="large-title compact">Type Lots</h1>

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
            <button className="btn secondary" disabled={!paste.trim()} onClick={() => { addPage(paste.trim(), []); setPaste('') }}>
              Add Pasted Lots
            </button>
          </div>
        </>
      )}
    </>
  )

  const result = (
    <div onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
      {pull > 20 && (
        <div className="pull-hint" style={{ height: pull / 2 }}>
          {pull >= PULL_TO_NEW ? 'Release for new pickup' : 'Pull down for new pickup'}
        </div>
      )}

      <ScanStrip
        scan={scan}
        paused={stripPaused}
        note={note}
        onTogglePause={() => setStripPaused(v => !v)}
        onExpand={() => { scan.resetPage(); setScanning(true) }}
      />

      <div className="hero">
        <div className="hero-label">Bring</div>
        <div className="hero-tier">{comboLabel(p.combo)}</div>
        <div className="hero-reason">{p.reasons[0]}</div>
        {correction && <div className="hero-reason">You used: {comboLabel(correction)}</div>}
      </div>

      <div className="group">
        <button className="cell tappable" onClick={() => setShowFit(true)} aria-haspopup="dialog">
          <span className="cell-body">Will it fit in a car? <span className="secondary">(customer)</span></span>
          <span className="detail"><Chevron /></span>
        </button>
      </div>

      {p.tier !== 'hand' && (
        <div className="group load-group">
          <button className="cell tappable" onClick={() => setShowLoad(true)} aria-haspopup="dialog">
            <span className="cell-body">Show load</span>
            <span className="detail"><Chevron /></span>
          </button>
          {showLoad && load && (
            <div className="load-full" role="dialog" aria-modal="true" aria-label="Load view"
              style={pullDown ? { transform: `translateY(${pullDown}px)` } : undefined}>
              <div className="load-full-head"
                onTouchStart={e => { sheetStart.current = e.touches[0].clientY }}
                onTouchMove={e => { if (sheetStart.current !== null) setPullDown(Math.max(0, e.touches[0].clientY - sheetStart.current)) }}
                onTouchEnd={() => { if (pullDown > 100) setShowLoad(false); setPullDown(0); sheetStart.current = null }}>
                <div className="sheet-grabber" />
                <div className="load-full-title">
                  <h2>{comboLabel(load.view.combo)}</h2>
                  <button className="close-x" onClick={() => setShowLoad(false)} aria-label="Close load view">
                    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>
                  </button>
                </div>
              </div>
            <div className="load-body">
              <div className="chips" role="radiogroup" aria-label="Preview on">
                {options.map((o, i) => (
                  <button key={comboLabel(o.combo)} role="radio" aria-checked={view === o} className={`chip ${view === o ? 'on' : ''} ${o.fits ? '' : 'bad'}`}
                    onClick={() => { setViewPick(i === 0 ? null : i); setPicked3d(null); setPickedUnit(null) }}>
                    {comboLabel(o.combo)}{i === 0 ? ' ✓' : ''}
                  </button>
                ))}
              </div>
              {!load.view.fits && (
                <p className="load-overflow" role="alert">
                  Doesn’t fit {comboLabel(load.view.combo)}: {plural(load.view.unplaced.length, 'box')} left over (red)
                </p>
              )}
              {(() => {
                const viewProps = {
                  units: load.units,
                  unplaced: load.unplaced,
                  label: (id: string) => {
                    const bundle = load.boxById.get(id)?.bundle
                    return bundle ? `${bundle.count}x ${bundle.name}` : load.lotById[load.lot[id]]?.lot ?? id
                  },
                  selected: picked3d,
                  lowConf: load.lowConf,
                  onSelect: setPicked3d,
                  selectedUnit: pickedUnit,
                  onSelectUnit: setPickedUnit,
                  person: showPerson,
                  height: Math.max(300, Math.round(window.innerHeight * 0.55)),
                  description: `${comboLabel(load.view.combo)} with ${plural(p.boxes.length, 'box')}${load.unplaced.length ? `, ${load.unplaced.length} won't fit` : ''}`,
                }
                const flat = <LoadIso {...viewProps} />
                return webgl ? (
                  <Boundary fallback={flat}>
                    <Suspense fallback={flat}><Load3D {...viewProps} /></Suspense>
                  </Boundary>
                ) : flat
              })()}
              <p className="load-caption" aria-live="polite">
                {pickedBundle
                  ? <><b>{pickedBundle.count}x {pickedBundle.name}</b>, stacked as one bundle · lots {pickedBundle.lots.map(id => load.lotById[id]?.lot ?? id).join(', ')}</>
                  : pickedLot
                  ? <><b>Lot {pickedLot.lot}</b> · {pickedLot.text || '(no title)'}{(() => {
                      const e = enrichedFor(pickedLot, catalogs)
                      const note = picked3d ? load.boxById.get(picked3d)?.note : undefined
                      if (!e) return note ? <span className="secondary"><br />Box: {note}</span> : null
                      const top = e.sources[0]
                      return <span className="secondary"><br />Size from {SOURCE_LABEL[top.kind] ?? top.kind} ({Math.round(e.confidence * 100)}%)
                        {top.evidence?.length ? ` · ${top.evidence.slice(0, 2).join('; ')}` : ''}
                        {e.sources.length > 1 ? ` · also: ${e.sources.slice(1).map(x => SOURCE_LABEL[x.kind] ?? x.kind).join(', ')}` : ''}
                        {e.flags.length ? ` · ⚠ ${e.flags.join(', ')}` : ''}</span>
                    })()}</>
                  : pickedUnit !== null && load.view.units[pickedUnit]
                  ? <><b>{cap(unitName(load.view.units, pickedUnit))}</b>: {lotsOnUnit(load.view.units[pickedUnit]).map(id => load.lotById[id]?.lot ?? id).join(', ')}</>
                  : <>{comboLabel(load.view.combo)}, side by side. About {load.weightLb} lb.{' '}
                    {load.unplaced.length ? `${plural(load.unplaced.length, 'box')} won’t fit (red).` : `All ${plural(p.boxes.length, 'box')} fit.`} Tap a cart or pallet to see its lots.</>}
              </p>
              {load.longOver > 0 && <p className="load-caption amber">⚠ Long items overhang {Math.round(load.longOver)} in.</p>}
              {load.capped && <p className="load-caption secondary">Only the first {p.boxes.length} boxes are drawn.</p>}
              <p className="load-caption secondary split-row">
                <span>Sizes are estimated from the listings. Drag to rotate, pinch to zoom, two fingers to move, double-tap to reset; tap a box to see its lot.</span>
                <button className="link small" onClick={() => setShowPerson(v => !v)}>{showPerson ? 'Hide person' : 'Show person'}</button>
              </p>
            </div>
            </div>
          )}
        </div>
      )}

      {(unitGroups ?? p.byZone.map(([zone, items]) => ({ key: zone, title: ZONE_LABEL[zone], items }))).map(({ key, title, items }) => (
        <div key={key}>
          <div className="group-header">{title}</div>
          <div className="group">
            {items.map(i => {
              const done = picked.has(i.id)
              const check = checks[i.id]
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
                    <div className="sub truncate">{unitGroups ? `${ZONE_LABEL[i.zone]} · ` : ''}{SIZE_LABEL[i.size]} · {i.reason}</div>
                    {corrected[i.id] && <div className="sub corrected">corrected from {corrected[i.id]}</div>}
                  </div>
                  {check && (
                    <button className="check-tag" onClick={() => setModal({ kind: 'check', id: i.id })} aria-label={`Check lot ${i.lot}: the scan wasn’t sure`}>
                      Check
                    </button>
                  )}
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
        {notRead > 0 && (
          <button className="cell tappable not-read" onClick={() => setModal({ kind: 'add' })}>
            <span className="cell-body">{plural(notRead, 'lot')} not read: tap to type {notRead > 1 ? 'them' : 'it'}</span>
          </button>
        )}
        <button className="cell tappable" onClick={() => setModal({ kind: 'add' })}>
          <span className="cell-body link-text">Add Missing Lot</span>
        </button>
      </div>
      <div className="group-footer">
        {picked.size} of {p.items.length} picked (optional). Point the camera strip at the next page to add it.
        {scanDetails.length > 0 && <> <button className="link small" onClick={() => setModal({ kind: 'details' })}>Scan details</button></>}
      </div>

      <div className="bottom-bar">
        <button className="btn secondary" onClick={() => setModal({ kind: 'wrong' })}>
          {correction ? `Used ${comboLabel(correction)}` : 'Wrong?'}
        </button>
        <button className="btn primary" onClick={newPickup}>New Pickup</button>
      </div>
    </div>
  )

  const ts = useMemo(() => trialStats(log), [log])
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '—')
  const tiles: { label: string; value: string; sub: string }[] = [
    { label: 'Pickups logged', value: String(ts.pickups), sub: ts.since ? `since ${day(ts.since)}` : 'none yet' },
    { label: 'Equipment correct', value: pct(ts.correct, ts.decided), sub: `${ts.correct} of ${ts.decided} confirmed` },
    { label: 'Re-trips', value: String(ts.retrips), sub: `of ${ts.retripAnswered} answered` },
    { label: 'Median scan', value: ts.medianScanMs === null ? '—' : `${(ts.medianScanMs / 1000).toFixed(1)} s`, sub: `${plural(ts.scanned, 'scan')}` },
    { label: 'Fixes per pickup', value: ts.avgFixes === null ? '—' : ts.avgFixes.toFixed(1), sub: `average of ${plural(ts.fixesLogged, 'pickup')}` },
    { label: 'Sized from catalog', value: pct(ts.catalogLots, ts.lots), sub: `keywords ${pct(ts.keywordLots, ts.lots)} · ${plural(ts.lots, 'lot')}` },
  ]
  const statsScreen = (
    <>
      <h1 className="large-title">Trial Stats</h1>
      <div className="trial-grid">
        {tiles.map(t => (
          <div key={t.label} className="trial-tile">
            <div className="trial-label">{t.label}</div>
            <div className="trial-value">{t.value}</div>
            <div className="trial-sub">{t.sub}</div>
          </div>
        ))}
      </div>
      <div className="group-footer">
        Equipment correct counts only pickups you confirmed (Wrong? or the spot check). Scan time runs from the camera
        opening to the first result. As of {day(new Date().toISOString())}, {time(new Date().toISOString())}.
      </div>
    </>
  )

  const logScreen = (
    <>
      <h1 className="large-title">Log</h1>
      {exportReminder}

      <div className="group">
        <div className="cell stat">
          <div className="stat-value">{decided.length ? `${matchPct}%` : '—'}</div>
          <div className="sub">
            {decided.length ? `Matched ${decided.length - misses.length} of ${decided.length} confirmed` : 'No confirmed pickups yet'}
            {unconfirmed ? ` · ${unconfirmed} not confirmed` : ''}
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
                Suggested {comboLabel(e.predicted)} · Used {e.actual ? comboLabel(e.actual) : '?'}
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

      <div className="group-header">Size sources</div>
      <div className="group">
        {metrics.length === 0 ? <div className="cell secondary">No logged lots yet.</div> : metrics.map(m => (
          <div key={m.src} className="cell">
            <div className="cell-body">
              <div>{SOURCE_LABEL[m.src] ?? m.src}</div>
              <div className="sub">
                {Math.round(m.share * 100)}% of lots · {m.meanConf === null ? 'no confidence' : `avg confidence ${Math.round(m.meanConf * 100)}%`}
              </div>
            </div>
            <span className="detail">{Math.round(m.correctionRate * 100)}% corrected</span>
          </div>
        ))}
      </div>
      <div className="group-footer">Corrected = you changed the size of a lot. Lower is better.</div>

      <CatalogAdmin />

      <div className="group spaced">
        <button
          className="cell tappable center destructive"
          disabled={!log.length}
          onClick={() => { if (confirm('Delete all logged orders?')) { setLog([]) } }}
        >
          Clear Log
        </button>
      </div>
    </>
  )

  // ---------- sheets ----------

  const editing = modal?.kind === 'edit' ? lots.find(l => l.id === modal.id) : undefined
  const checking = modal?.kind === 'check' ? lots.find(l => l.id === modal.id) : undefined
  const checkInfo = checking ? checks[checking.id] : undefined

  const modalView = modal && (
    <div className="modal" onClick={e => { if (e.target === e.currentTarget) setModal(null) }}>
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

        {modal.kind === 'details' && (() => {
          const text = scanDetails.slice().sort((a, b) => a.page - b.page).map(x => detailsText(x.d, x.page + 1)).join('\n\n')
          return (
            <>
              <div className="sheet-head">
                <h2 className="sheet-title">Scan Details</h2>
                <button className="link" onClick={() => setModal(null)}>Done</button>
              </div>
              <p className="secondary small-print">What the camera read in the Lot # column, what each reading snapped to, and what was dropped. Lot numbers only: no names or addresses.</p>
              <pre className="scan-details">{text}</pre>
              <button className="btn secondary" onClick={() => { navigator.clipboard?.writeText(text).then(() => showNote('Copied'), () => showNote('Copy failed: select the text instead')) }}>Copy</button>
            </>
          )
        })()}

        {modal.kind === 'add' && (
          <>
            <div className="sheet-head">
              <h2 className="sheet-title">Add Missing Lot</h2>
              <button className="link" onClick={() => setModal(null)}>Cancel</button>
            </div>
            <LotEditor submitLabel="Add" onSubmit={d => { const err = addLot(d); if (!err) setModal(null); return err }} />
          </>
        )}

        {modal.kind === 'check' && checking && checkInfo && (
          <>
            <div className="sheet-head">
              <h2 className="sheet-title">Check lot {checking.lot}</h2>
              <button className="link" onClick={() => setModal(null)}>Cancel</button>
            </div>
            <p className="sheet-body secondary">The scan wasn’t sure. Tap the right one, or type it.</p>
            <div className="sheet-row">
              {checkInfo.guesses.map((g, i) => (
                <button
                  key={g}
                  className={`btn candidate ${i === 0 ? 'primary' : 'secondary'}`}
                  onClick={() => { const err = editLot(checking.id, guessDraft(g, checking.text)); if (!err) setModal(null) }}
                >
                  {g}
                </button>
              ))}
            </div>
            <div className="group-header flush">Type it</div>
            <LotEditor
              key={checking.id}
              initial={guessDraft(checkInfo.guesses[0] ?? checking.lot, checking.text)}
              submitLabel="Done"
              showTitle={false}
              onSubmit={d => { const err = editLot(checking.id, d); if (!err) setModal(null); return err }}
            />
            {lotPage[checking.id] !== undefined && (
              <button className="link sheet-rescan" onClick={() => retakePage(lotPage[checking.id])}>Retake This Page</button>
            )}
          </>
        )}

        {modal.kind === 'wrong' && (
          <ComboPicker initial={correction ?? p.combo} suggested={p.combo} onCancel={() => setModal(null)}
            onDone={c => { setCorrection(comboEqual(c, p.combo) ? null : c); setModal(null) }} />
        )}
      </div>
    </div>
  )

  const spotSheet = spotShowing && spotEntry && (
    <div className="modal">
      <div className="sheet" role="dialog" aria-modal="true">
        <div className="sheet-grabber" />
        {spotStep === 'ask' ? (
          <>
            <h2 className="sheet-title">Was {comboLabel(spotEntry.predicted)} right?</h2>
            <p className="sheet-body secondary">Last pickup: {lotList(spotEntry)}</p>
            <div className="sheet-row">
              <button className="btn secondary" onClick={() => setSpotStep('other')}>No</button>
              <button className="btn primary" onClick={() => answerSpot(spotEntry.predicted)}>Yes</button>
            </div>
            <button className="link sheet-rescan" onClick={() => answerSpot(null)}>Skip</button>
          </>
        ) : (
          <ComboPicker initial={spotEntry.predicted} suggested={spotEntry.predicted} onCancel={() => setSpotStep('ask')} onDone={c => answerSpot(c)} />
        )}
      </div>
    </div>
  )

  const retripSheet = retripEntry && (
    <div className="modal">
      <div className="sheet" role="dialog" aria-modal="true">
        <div className="sheet-grabber" />
        <h2 className="sheet-title">Had to go back for different equipment?</h2>
        <p className="sheet-body secondary">Last pickup: {lotList(retripEntry)}</p>
        <div className="sheet-row">
          <button className="btn secondary" onClick={() => answerRetrip(true)}>Yes</button>
          <button className="btn primary" onClick={() => answerRetrip(false)}>No</button>
        </div>
      </div>
    </div>
  )

  return (
    <>
      {scanning && (
        <Scanner scan={scan} message={scanMsg} onClose={closeScanner} onType={typeInstead}>
          {retripSheet || spotSheet}
        </Scanner>
      )}
      {!scanning && retripSheet}
      {modalView}
      {showFit && <FitPage lots={lots} catalogDims={catalogDims} catalogIndex={catalogIndex} onClose={() => setShowFit(false)} />}
      <main className={onResult ? 'with-bar' : ''}>
        {tab === 'log' ? logScreen
          : tab === 'stats' ? statsScreen
          : screen === 'result' && hasLots ? result
          : screen === 'entry' ? entry
          : idle}
      </main>

      <nav className="tab-bar" aria-label="Tabs">
        <button className={tab === 'scan' ? 'active' : ''} onClick={() => { setTab('scan'); window.scrollTo(0, 0) }} aria-current={tab === 'scan' ? 'page' : undefined}>
          <CameraIcon />
          <span>Scan</span>
        </button>
        <button className={tab === 'stats' ? 'active' : ''} onClick={() => { setTab('stats'); window.scrollTo(0, 0) }} aria-current={tab === 'stats' ? 'page' : undefined}>
          <ChartIcon />
          <span>Stats</span>
        </button>
        <button className={tab === 'log' ? 'active' : ''} onClick={() => { setTab('log'); window.scrollTo(0, 0) }} aria-current={tab === 'log' ? 'page' : undefined}>
          <ListIcon />
          <span>Log</span>
        </button>
      </nav>
    </>
  )
}
