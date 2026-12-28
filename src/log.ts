import { get, set } from 'idb-keyval'
import { comboEqual, comboLabel, singleCombo, type Combo } from './combo'
import type { Plan, Size, Tier } from './engine'

// unconfirmed: nobody said whether the suggestion was right (never counted as a match)
// confirmed:   the picker said the suggestion was right
// corrected:   the picker said they used something else (actual)
export type LogStatus = 'unconfirmed' | 'confirmed' | 'corrected'

export interface LogEntry {
  ts: string
  predicted: Combo      // what the app suggested, e.g. 1 pallet + 1 U-boat
  actual: Combo | null  // what the picker used; null while unconfirmed
  status?: LogStatus    // missing on entries from before statuses existed = confirmed
  points: number
  note: string
  scanMs?: number       // camera open -> first result screen; missing when lots were typed/pasted
  fixes?: number        // lots the picker had to edit, confirm, add, delete or resize
  retrip?: boolean      // "Had to go back for different equipment?" (missing = not answered)
  migratedFrom?: { predicted: string; actual: string | null } // single tiers from before combos (and flat carts)
  lots: {
    lot: string; auction?: string; qty?: number; size: Size; guessed: boolean; corrected: boolean; title: string
    est?: Size      // size the app estimated (differs from size when the picker corrected it)
    src?: string    // where the estimate came from: keyword, package, assembled, title, spec, vision
    conf?: number   // its confidence
  }[]
}

export const statusOf = (e: LogEntry): LogStatus => e.status ?? 'confirmed'
export const isDecided = (e: LogEntry) => statusOf(e) !== 'unconfirmed' && e.actual !== null

// The log lives in IndexedDB. Safari can wipe localStorage after 7 days of not using a site
// unless it was added to the Home Screen; IndexedDB plus a persistent-storage request is safer.
// localStorage is only read to migrate old entries, and used if IndexedDB is blocked.
const LEGACY_KEY = 'pick-helper-log-v1'
const IDB_KEY = 'log:v1'
const EXPORT_KEY = 'log:lastExport'
const SPOT_KEY = 'pick-helper-spotcheck-v1'

let idbOk = true

function readLegacy(): LogEntry[] {
  try { const v = JSON.parse(localStorage.getItem(LEGACY_KEY) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}

// Entries from both stores, once each (keyed by timestamp), oldest first.
export function mergeLog(a: LogEntry[], b: LogEntry[]): LogEntry[] {
  const byTs = new Map<string, LogEntry>()
  for (const e of [...a, ...b]) if (!byTs.has(e.ts)) byTs.set(e.ts, e)
  return [...byTs.values()].sort((x, y) => x.ts.localeCompare(y.ts))
}

// Load the log, moving any old localStorage entries into IndexedDB first.
export async function loadLog(): Promise<LogEntry[]> {
  const legacy = readLegacy()
  try {
    const stored = (await get<LogEntry[]>(IDB_KEY)) ?? []
    const { entries: all, changed } = migrateLog(mergeLog(stored, legacy))
    if (legacy.length || changed) {
      await set(IDB_KEY, all)
      try { localStorage.removeItem(LEGACY_KEY) } catch { /* blocked */ } // only after the write succeeded
    }
    navigator.storage?.persist?.().catch(() => {})
    return all
  } catch {
    idbOk = false // private mode / IndexedDB blocked: stay on localStorage
    return migrateLog(legacy).entries
  }
}

// Old entries stored one equipment tier ('hand' | 'ucart' | 'flat' | 'pallet' | 'heavy'). They
// become combos of one unit; the warehouse has no flat carts, so 'flat' becomes a pallet (a
// pallet + jack). The original values stay in migratedFrom, and flat ones are noted.
type OldEntry = Omit<LogEntry, 'predicted' | 'actual'> & { predicted: Combo | string; actual: Combo | string | null }
export function migrateLog(entries: (LogEntry | OldEntry)[]): { entries: LogEntry[]; changed: boolean } {
  let changed = false
  const out = entries.map(e => {
    if (typeof e.predicted !== 'string' && typeof e.actual !== 'string') return e as LogEntry
    changed = true
    const was = { predicted: String(e.predicted), actual: e.actual === null ? null : String(e.actual) }
    const tier = (t: string): Tier => (t === 'flat' ? 'pallet' : (t as Tier))
    const predicted = singleCombo(tier(was.predicted))
    const actual = was.actual === null ? null : singleCombo(tier(was.actual))
    const decided = (e.status ?? 'confirmed') !== 'unconfirmed' && actual
    const status: LogStatus | undefined = decided ? (comboEqual(actual, predicted) ? 'confirmed' : 'corrected') : e.status
    const flat = was.predicted === 'flat' || was.actual === 'flat'
    const note = flat ? [e.note, `was: suggested ${was.predicted}${was.actual ? `, used ${was.actual}` : ''}`].filter(Boolean).join(' · ') : e.note
    return { ...e, predicted, actual, status, note, migratedFrom: e.migratedFrom ?? was }
  })
  return { entries: out, changed }
}

export async function saveLog(entries: LogEntry[]): Promise<void> {
  if (idbOk) {
    try { await set(IDB_KEY, entries); return } catch { idbOk = false }
  }
  try { localStorage.setItem(LEGACY_KEY, JSON.stringify(entries)) } catch { /* storage full/blocked */ }
}

// ---- export reminder ----

export const EXPORT_EVERY_DAYS = 7

export async function loadLastExport(): Promise<string | null> {
  try { return (await get<string>(EXPORT_KEY)) ?? null } catch { return null }
}
export async function saveLastExport(ts: string): Promise<void> {
  try { await set(EXPORT_KEY, ts) } catch { /* blocked */ }
}

// Days since the log was last exported (or, if never, since the oldest entry), when that is
// over EXPORT_EVERY_DAYS and there are entries the export doesn't have yet. Otherwise null.
export function exportOverdue(entries: LogEntry[], lastExport: string | null, now = Date.now()): number | null {
  const since = lastExport ?? entries[0]?.ts
  if (!since) return null
  if (lastExport && !entries.some(e => e.ts > lastExport)) return null
  const days = Math.floor((now - Date.parse(since)) / 86_400_000)
  return days > EXPORT_EVERY_DAYS ? days : null
}

// Log a finished pickup. Without a correction it is "unconfirmed", never assumed correct.
export interface PickupTiming { scanMs?: number; fixes?: number }

export function makeLogEntry(p: Plan, overrides: Record<string, Size>, correction: Combo | null = null, note = '', timing: PickupTiming = {}): LogEntry {
  const base: LogEntry = {
    ts: new Date().toISOString(),
    predicted: p.combo,
    actual: null,
    status: 'unconfirmed',
    points: p.points,
    note: note.trim(),
    ...(timing.scanMs !== undefined ? { scanMs: Math.round(timing.scanMs) } : {}),
    ...(timing.fixes !== undefined ? { fixes: timing.fixes } : {}),
    lots: p.items.map(i => ({
      lot: i.lot,
      auction: i.auction,
      qty: i.qty,
      size: i.size,
      guessed: !i.confident,
      corrected: !!overrides[i.id],
      title: i.text.slice(0, 80),
      est: i.estimated ?? i.size,
      src: i.source ?? 'keyword',
      conf: i.sourceConfidence,
    })),
  }
  return correction ? answerEntry(base, correction) : base
}

// The picker said what they actually used.
export function answerEntry(e: LogEntry, actual: Combo): LogEntry {
  return { ...e, actual, status: comboEqual(actual, e.predicted) ? 'confirmed' : 'corrected' }
}

// About 1 in 10 unconfirmed pickups get a one-tap "Was X right?" when the next scan starts.
export const SPOT_CHECK_RATE = 0.1
export const shouldSpotCheck = (rand: () => number = Math.random) => rand() < SPOT_CHECK_RATE

export function loadSpotCheck(): string | null {
  try { return localStorage.getItem(SPOT_KEY) } catch { return null }
}

export function saveSpotCheck(ts: string | null) {
  try {
    if (ts) localStorage.setItem(SPOT_KEY, ts)
    else localStorage.removeItem(SPOT_KEY)
  } catch { /* storage full/blocked */ }
}

const esc = (v: string | number | boolean) => {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// One row per lot so it lines up with data/ground_truth.csv.
// `match` is blank for unconfirmed pickups: they are neither right nor wrong.
export function toCsv(entries: LogEntry[]): string {
  const head = ['order_ts', 'status', 'predicted', 'actual', 'match', 'points', 'auction', 'lot', 'qty', 'size', 'est_size', 'size_source', 'size_conf', 'guessed', 'corrected', 'title', 'note', 'scan_ms', 'fixes', 'retrip']
  const rows = entries.flatMap(e => {
    const decided = isDecided(e)
    return e.lots.map(l => [
      e.ts, statusOf(e), comboLabel(e.predicted), e.actual ? comboLabel(e.actual) : '', decided ? comboEqual(e.predicted, e.actual!) : '', e.points,
      l.auction ?? '', l.lot, l.qty ?? 1, l.size, l.est ?? l.size, l.src ?? '', l.conf ?? '', l.guessed, l.corrected, l.title, e.note,
      e.scanMs ?? '', e.fixes ?? '', e.retrip ?? '',
    ])
  })
  return [head, ...rows].map(r => r.map(esc).join(',')).join('\n')
}

// Accuracy per size source, from logged pickups: share of lots, mean confidence, and how often
// the picker corrected the size (a corrected lot = the estimate was wrong).
export interface SourceMetric { src: string; lots: number; share: number; meanConf: number | null; correctionRate: number }

export function sourceMetrics(entries: LogEntry[]): SourceMetric[] {
  const by = new Map<string, { n: number; confSum: number; confN: number; corrected: number }>()
  let total = 0
  for (const e of entries) for (const l of e.lots) {
    const k = l.src ?? 'keyword'
    const m = by.get(k) ?? { n: 0, confSum: 0, confN: 0, corrected: 0 }
    m.n++; total++
    if (typeof l.conf === 'number') { m.confSum += l.conf; m.confN++ }
    if (l.corrected) m.corrected++
    by.set(k, m)
  }
  return [...by.entries()]
    .map(([src, m]) => ({ src, lots: m.n, share: m.n / total, meanConf: m.confN ? m.confSum / m.confN : null, correctionRate: m.corrected / m.n }))
    .sort((a, b) => b.lots - a.lots)
}

// ---- field-trial summary (Stats tab) ----

export interface TrialStats {
  since: string | null       // first logged pickup
  pickups: number
  decided: number            // pickups where the picker said what they used
  correct: number            // ... and it was the suggested equipment
  retripAnswered: number
  retrips: number
  scanned: number            // pickups with a scan time
  medianScanMs: number | null
  fixesLogged: number        // pickups with a fix count
  avgFixes: number | null
  lots: number
  catalogLots: number        // sized from the auction catalog (any source but title keywords)
  keywordLots: number
}

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function trialStats(entries: LogEntry[]): TrialStats {
  const decided = entries.filter(isDecided)
  const answered = entries.filter(e => typeof e.retrip === 'boolean')
  const scans = entries.map(e => e.scanMs).filter((n): n is number => typeof n === 'number')
  const fixes = entries.map(e => e.fixes).filter((n): n is number => typeof n === 'number')
  const lots = entries.flatMap(e => e.lots)
  const keywordLots = lots.filter(l => (l.src ?? 'keyword') === 'keyword').length
  return {
    since: entries.length ? entries.reduce((a, e) => (e.ts < a ? e.ts : a), entries[0].ts) : null,
    pickups: entries.length,
    decided: decided.length,
    correct: decided.filter(e => comboEqual(e.actual!, e.predicted)).length, // the whole combo must match
    retripAnswered: answered.length,
    retrips: answered.filter(e => e.retrip).length,
    scanned: scans.length,
    medianScanMs: median(scans),
    fixesLogged: fixes.length,
    avgFixes: fixes.length ? fixes.reduce((a, b) => a + b, 0) / fixes.length : null,
    lots: lots.length,
    catalogLots: lots.length - keywordLots,
    keywordLots,
  }
}
