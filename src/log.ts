import type { Plan, Size, Tier } from './engine'

// unconfirmed: nobody said whether the suggestion was right (never counted as a match)
// confirmed:   the picker said the suggestion was right
// corrected:   the picker said they used something else (actual)
export type LogStatus = 'unconfirmed' | 'confirmed' | 'corrected'

export interface LogEntry {
  ts: string
  predicted: Tier
  actual: Tier | null   // null while unconfirmed
  status?: LogStatus    // missing on entries from before statuses existed = confirmed
  points: number
  note: string
  scanMs?: number       // camera open -> first result screen; missing when lots were typed/pasted
  fixes?: number        // lots the picker had to edit, confirm, add, delete or resize
  retrip?: boolean      // "Had to go back for different equipment?" (missing = not answered)
  lots: {
    lot: string; auction?: string; qty?: number; size: Size; guessed: boolean; corrected: boolean; title: string
    est?: Size      // size the app estimated (differs from size when the picker corrected it)
    src?: string    // where the estimate came from: keyword, package, assembled, title, spec, vision
    conf?: number   // its confidence
  }[]
}

export const statusOf = (e: LogEntry): LogStatus => e.status ?? 'confirmed'
export const isDecided = (e: LogEntry) => statusOf(e) !== 'unconfirmed' && e.actual !== null

const KEY = 'pick-helper-log-v1'
const SPOT_KEY = 'pick-helper-spotcheck-v1'

export function loadLog(): LogEntry[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] }
}

export function saveLog(entries: LogEntry[]) {
  try { localStorage.setItem(KEY, JSON.stringify(entries)) } catch { /* storage full/blocked */ }
}

// Log a finished pickup. Without a correction it is "unconfirmed", never assumed correct.
export interface PickupTiming { scanMs?: number; fixes?: number }

export function makeLogEntry(p: Plan, overrides: Record<string, Size>, correction: Tier | null = null, note = '', timing: PickupTiming = {}): LogEntry {
  const base: LogEntry = {
    ts: new Date().toISOString(),
    predicted: p.tier,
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
export function answerEntry(e: LogEntry, actual: Tier): LogEntry {
  return { ...e, actual, status: actual === e.predicted ? 'confirmed' : 'corrected' }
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
      e.ts, statusOf(e), e.predicted, e.actual ?? '', decided ? e.predicted === e.actual : '', e.points,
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
