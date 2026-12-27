// Catalog CSV import: "lot,title,description" (header row required; extra columns ignored).
// A drop-in replacement for an official catalog export from the auction software.
import type { CatalogLot } from './types.js'

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cur = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') q = false
      else cur += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { row.push(cur); cur = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cur); cur = ''
      if (row.some(c => c.trim())) rows.push(row)
      row = []
    } else cur += ch
  }
  row.push(cur)
  if (row.some(c => c.trim())) rows.push(row)
  return rows
}

export function catalogFromCsv(text: string): CatalogLot[] {
  const [head, ...body] = parseCsv(text.replace(/^﻿/, ''))
  if (!head) return []
  const col = (re: RegExp) => head.findIndex(h => re.test(h.trim()))
  const iLot = col(/^lot\s*(#|no\.?|number)?$/i), iTitle = col(/^title|name$/i), iDesc = col(/^desc/i), iImg = col(/^image|photo/i)
  if (iLot < 0 || iTitle < 0) throw new Error('CSV needs "lot" and "title" columns')
  return body
    .map(r => ({
      lot: (r[iLot] ?? '').trim().toLowerCase(),
      title: (r[iTitle] ?? '').trim(),
      description: iDesc >= 0 ? (r[iDesc] ?? '').trim() : '',
      imageUrls: iImg >= 0 ? (r[iImg] ?? '').split(/[\s|;]+/).filter(u => /^https:\/\//.test(u)) : [],
    }))
    .filter(l => /^\d{1,5}[a-z]{0,2}$/.test(l.lot) && l.title)
}
