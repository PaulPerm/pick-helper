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

export function makeEntry(p: Plan, actual: Tier, note: string, overrides: Record<string, Size>): LogEntry {
  return {
    ts: new Date().toISOString(),
    predicted: p.tier,
    actual,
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
