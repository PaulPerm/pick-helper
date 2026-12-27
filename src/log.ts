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
  lots: { lot: string; auction?: string; qty?: number; size: Size; guessed: boolean; corrected: boolean; title: string }[]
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
export function makeLogEntry(p: Plan, overrides: Record<string, Size>, correction: Tier | null = null, note = ''): LogEntry {
  const base: LogEntry = {
    ts: new Date().toISOString(),
    predicted: p.tier,
    actual: null,
    status: 'unconfirmed',
    points: p.points,
    note: note.trim(),
    lots: p.items.map(i => ({
      lot: i.lot,
      auction: i.auction,
      qty: i.qty,
      size: i.size,
      guessed: !i.confident,
      corrected: !!overrides[i.id],
      title: i.text.slice(0, 80),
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
  const head = ['order_ts', 'status', 'predicted', 'actual', 'match', 'points', 'auction', 'lot', 'qty', 'size', 'guessed', 'corrected', 'title', 'note']
  const rows = entries.flatMap(e => {
    const decided = isDecided(e)
    return e.lots.map(l => [
      e.ts, statusOf(e), e.predicted, e.actual ?? '', decided ? e.predicted === e.actual : '', e.points,
      l.auction ?? '', l.lot, l.qty ?? 1, l.size, l.guessed, l.corrected, l.title, e.note,
    ])
  })
  return [head, ...rows].map(r => r.map(esc).join(',')).join('\n')
}
