import type { Plan, Size, Tier } from './engine'

export interface LogEntry {
  ts: string
  predicted: Tier
  actual: Tier
  points: number
  note: string
  lots: { lot: string; auction?: string; qty?: number; size: Size; guessed: boolean; corrected: boolean; title: string }[]
}

const KEY = 'pick-helper-log-v1'

export function loadLog(): LogEntry[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] }
}

export function saveLog(entries: LogEntry[]) {
  try { localStorage.setItem(KEY, JSON.stringify(entries)) } catch { /* storage full/blocked */ }
}

// A finished pickup waiting for the picker to say what they actually used.
// It is asked about when the next pickup starts and never logged without an answer.
export type Pending = Omit<LogEntry, 'actual'>

const PENDING_KEY = 'pick-helper-pending-v1'

export function loadPending(): Pending | null {
  try { return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null') } catch { return null }
}

export function savePending(p: Pending | null) {
  try {
    if (p) localStorage.setItem(PENDING_KEY, JSON.stringify(p))
    else localStorage.removeItem(PENDING_KEY)
  } catch { /* storage full/blocked */ }
}

export function resolvePending(p: Pending, actual: Tier, note = ''): LogEntry {
  return { ...p, actual, note: note.trim() }
}

export function makeEntry(p: Plan, actual: Tier, note: string, overrides: Record<string, Size>): LogEntry {
  return resolvePending(makePending(p, overrides), actual, note)
}

export function makePending(p: Plan, overrides: Record<string, Size>): Pending {
  return {
    ts: new Date().toISOString(),
    predicted: p.tier,
    points: p.points,
    note: '',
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
}

const esc = (v: string | number | boolean) => {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// One row per lot so it lines up with data/ground_truth.csv.
export function toCsv(entries: LogEntry[]): string {
  const head = ['order_ts', 'predicted', 'actual', 'match', 'points', 'auction', 'lot', 'qty', 'size', 'guessed', 'corrected', 'title', 'note']
  const rows = entries.flatMap(e =>
    e.lots.map(l => [e.ts, e.predicted, e.actual, e.predicted === e.actual, e.points, l.auction ?? '', l.lot, l.qty ?? 1, l.size, l.guessed, l.corrected, l.title, e.note]),
  )
  return [head, ...rows].map(r => r.map(esc).join(',')).join('\n')
}
