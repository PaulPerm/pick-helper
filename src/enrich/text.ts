// Free, deterministic extraction from a lot's title + description (Home Depot style spec text).
// Pure; used by the server enrichment and by tests.
import { dimsInches } from '../engine.js'
import { flatPack, KNOCKDOWN, knockdownEvidence, knockdownKind } from '../knockdown.js'
import { sortDims, type Dims, type SourceEstimate } from './types.js'

// Confidence by where the dims came from.
export const TEXT_CONFIDENCE = {
  package: 0.95,           // package / shipping / box size
  assembledWithWeight: 0.75,
  assembled: 0.7,          // assembled dims but no weight given
  title: 0.6,              // dims in the title only
}

// Assembled product dims -> boxed dims: ~10% bigger, unless it ships knocked down (shelving,
// RTA furniture: see src/knockdown.ts).
export const BOXING = { pad: 1.1 }

export interface TextExtract {
  model?: string
  upc?: string
  weightLb?: number
  packCount?: number
  estimates: SourceEstimate[] // best first
  best?: { dims?: Dims; weightLb?: number; source: SourceEstimate['kind']; confidence: number }
}

const num = (s: string) => parseFloat(s.replace(/,/g, ''))
const toIn = (v: number, unit: string) => (/mm/i.test(unit) ? v / 25.4 : /cm/i.test(unit) ? v / 2.54 : /f(ee)?t|'/i.test(unit) ? v * 12 : v)
const round = (d: Dims): Dims => ({ l: Math.round(d.l * 10) / 10, w: Math.round(d.w * 10) / 10, h: Math.round(d.h * 10) / 10 })

// Lines about what an item can HOLD ("Maximum Weight Capacity (lb.): 250", "supports up to 290
// lbs") are not its weight.
const CAPACITY = /capacity|load|supports?|rated|holds?|maximum|\bmax\b|up to/i

function weight(raw: string): number | undefined {
  const lines = raw.split('\n').filter(l => !CAPACITY.test(l))
  const own = lines.find(l => /(product|item|unit|shipping|net|gross)\s+weight/i.test(l))
  return (own ? weightIn(own) : undefined) ?? weightIn(lines.join('\n'))
}

function weightIn(text: string): number | undefined {
  const lb = text.match(/(?:product\s+)?weight[^\n:]*?\(?\s*lbs?\.?\s*\)?\s*[:\-]?\s*([\d.,]+)/i)
    ?? text.match(/(?:case|net|gross|shipping|item)?\s*w(?:eigh)?t\.?\s*[:\-]?\s*([\d.,]+)\s*(?:lbs?|pounds)\b/i)
    ?? text.match(/\b([\d.,]+)\s*(?:lbs?|pounds)\b/i)
  if (lb) return num(lb[1])
  const kg = text.match(/weight[^\n]*?\(\s*kgs?\.?\s*\)\s*[:\-]?\s*([\d.,]+)/i) ?? text.match(/\b([\d.,]+)\s*kgs?\b/i)
  return kg ? Math.round(num(kg[1]) * 2.20462 * 10) / 10 : undefined
}

// "Package Dimensions: 30 x 20 x 10 in", "Pack Size (mm) 760 x 500 x 250", "Shipping Size 30"L x 20"W x 10"H"
function packageDims(text: string): Dims | undefined {
  const U = String.raw`(?:"|in\.?|mm|cm)?\s*[lwhd]?` // e.g. 17.5"L
  const re = new RegExp(String.raw`(?:package|pack|packaging|shipping|carton|box)\s*(?:dimensions?|size|dims?)\s*(?:\(\s*(in|inch|inches|mm|cm)\.?\s*\))?\s*[:\-]?\s*([\d.,]+)\s*${U}\s*[x×]\s*([\d.,]+)\s*${U}\s*[x×]\s*([\d.,]+)\s*("|in(?:ches)?|mm|cm)?`, 'i')
  const m = text.match(re)
  if (!m) return undefined
  const unit = m[1] ?? m[5] ?? 'in'
  return round(sortDims(toIn(num(m[2]), unit), toIn(num(m[3]), unit), toIn(num(m[4]), unit)))
}

// "Assembled Width (in.) 32" etc. (also "Product Width").
function assembledDims(text: string): Dims | undefined {
  const side = (name: string) => {
    const m = text.match(new RegExp(`(?:assembled|product)\\s+${name}\\s*\\(\\s*(in|inch|inches|mm|cm|ft)\\.?\\s*\\)\\s*[:\\-]?\\s*([\\d.,]+)`, 'i'))
    return m ? toIn(num(m[2]), m[1]) : undefined
  }
  const w = side('width'), d = side('depth') ?? side('length'), h = side('height')
  if (w === undefined || d === undefined || h === undefined) return undefined
  return sortDims(w, d, h)
}

export function boxFromAssembled(d: Dims, title: string, description = ''): Dims {
  const kd = knockdownKind(title, description)
  const fp = kd && flatPack(kd, [d.l, d.w, d.h])
  if (fp) return round(sortDims(...fp))
  return round(sortDims(d.l * BOXING.pad, d.w * BOXING.pad, d.h * BOXING.pad))
}

// Blinds, shades, curtains and rods: the title gives the WINDOW size, but they ship in a long thin
// box as long as the listed width (first number, "54.5W x 64L" / "36x64").
const LONG_THIN = /blinds?\b|shades?\b|curtains?\b|\brods?\b/i
const LONG_THIN_CROSS = 6
// Title numbers this small are ambiguous ("1x4" LED panel and "9x7" garage door are in FEET), so
// they are not trusted as a size.
const MIN_TITLE_DIM = 12

export function titleDims(title: string, description = ''): { dims: Dims; why: string; flags?: string[] } | null {
  const all = dimsInches(title)
  if (!all.length) return null
  // Shelving / RTA furniture: the title size is assembled; convert to the flat-pack box.
  const kd = knockdownKind(title, description)
  if (kd === 'bulky') return null // grills, gazebos: no reliable box from the assembled size
  if (kd && all.length >= 2) {
    const listed = [...new Set(all)]
    const fp = flatPack(kd, listed)!
    return { dims: round(sortDims(...fp)), why: knockdownEvidence(listed, fp), flags: [KNOCKDOWN.flag] }
  }
  if (LONG_THIN.test(title)) {
    return { dims: round(sortDims(all[0], LONG_THIN_CROSS, LONG_THIN_CROSS)), why: 'window size in title; ships in a long thin box' }
  }
  // "24-36 x 80 in." gives 80 twice (from "36 x 80" and "80 in"); with no "A x B x C" the repeat is an echo.
  const triple = /\d[^x×\d]*[x×]\s*\d[\d.]*[^x×\d]*[x×]\s*\d/i.test(title)
  const d = (all.length >= 3 && !triple ? [...new Set(all)] : all).sort((x, y) => y - x)
  if (d.length < 2 || d[0] < MIN_TITLE_DIM) return null
  const [a, b, c = Math.min(a, b) * 0.5] = d
  return { dims: round(sortDims(a, b, c)), why: d.length >= 3 ? 'dims in title' : 'two dims in title (depth guessed)' }
}

export function extractText(title: string, description = ''): TextExtract {
  const text = `${title}\n${description}`
  const model = text.match(/model\s*(?:#|no\.?|number)?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/.]{2,})/i)?.[1].replace(/[.\-/]+$/, '')
  const upc = text.match(/\b(?:upc|gtin|ean)\s*(?:code)?\s*[:#]?\s*(\d{12,14})\b/i)?.[1]
  const weightLb = weight(description) ?? weight(title)
  const pack = text.match(/\((\d{1,2})\s*-?\s*pack\)/i) ?? text.match(/\b(\d{1,2})\s*-\s*pack\b/i)
    ?? text.match(/pack\s*(?:count|qty|quantity)\s*[:\-]?\s*(\d{1,3})/i) ?? text.match(/\bpack of (\d{1,3})\b/i)
  const packCount = pack ? parseInt(pack[1], 10) : undefined

  const estimates: SourceEstimate[] = []
  const pkg = packageDims(description) ?? packageDims(title)
  if (pkg) estimates.push({ kind: 'package', dims: pkg, weightLb, confidence: TEXT_CONFIDENCE.package, evidence: ['package size in listing'] })
  const asm = assembledDims(description)
  const kd = knockdownKind(title, description)
  if (asm) {
    const flat = !!kd && kd !== 'bulky'
    const a = round(asm)
    const box = boxFromAssembled(asm, title, description)
    estimates.push({
      kind: 'assembled', dims: box, weightLb,
      confidence: flat ? KNOCKDOWN.confidence : weightLb !== undefined ? TEXT_CONFIDENCE.assembledWithWeight : TEXT_CONFIDENCE.assembled,
      evidence: flat ? [knockdownEvidence([a.l, a.w, a.h], [box.l, box.w, box.h])] : [`assembled ${a.l} x ${a.w} x ${a.h} in`, 'boxed = assembled x1.1'],
      ...(flat ? { flags: [KNOCKDOWN.flag] } : {}),
    })
  }
  const title2 = titleDims(title, description)
  if (title2) estimates.push({ kind: 'title', dims: title2.dims, weightLb, confidence: TEXT_CONFIDENCE.title, evidence: [title2.why], ...(title2.flags ? { flags: title2.flags } : {}) })
  estimates.sort((a, b) => b.confidence - a.confidence)
  const top = estimates[0]
  return {
    model, upc, weightLb, packCount, estimates,
    best: top ? { dims: top.dims, weightLb, source: top.kind, confidence: top.confidence } : undefined,
  }
}
