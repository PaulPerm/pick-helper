// Fuse size estimates from several sources into one per lot. Pure.
import type { Size } from '../engine.js'
import { volume, type Dims, type EnrichedLot, type SourceEstimate } from './types.js'

export const FUSE = {
  agreeWithin: 0.35,   // volumes within +/-35% agree
  agreeBonus: 0.1,
  conflictPenalty: 0.2,
  maxConfidence: 0.98,
  density: { min: 1, max: 60 }, // lb per cubic foot
  maxSideIn: 120,
  keywordConfidence: 0.3,
  confidentAt: 0.6,    // at/above this, real dims are used for packing and tiers
}

// Size class from dims + weight, in the engine's terms (S hand, M U-boat, L large, XL skid/pallet).
export function sizeClassOf(d: Dims, weightLb?: number): Size {
  const w = weightLb ?? 0
  // Long thin boxes (blinds, rods, trim) ride a U-cart unless they're very long or heavy.
  if (d.w <= 8 && d.h <= 8 && w <= 50) return d.l > 96 ? 'L' : 'M'
  if ((d.l >= 48 && d.w >= 40) || d.l > 96 || w > 150) return 'XL'
  if (d.l > 36 || d.w > 24 || w > 50) return 'L'
  if (d.l > 18 || d.w > 14 || w > 15) return 'M'
  return 'S'
}

export function fuse(lot: string, estimates: SourceEstimate[], keyword: { dims: Dims; size: Size }): EnrichedLot {
  const withDims = estimates.filter(e => e.dims).sort((a, b) => b.confidence - a.confidence)
  const fallback: SourceEstimate = { kind: 'keyword', dims: keyword.dims, confidence: FUSE.keywordConfidence, evidence: ['size class from title keywords'] }
  const primary = withDims[0] ?? fallback
  const flags: string[] = [...(primary.flags ?? [])]
  let confidence = primary.confidence

  for (const o of withDims.slice(1)) {
    const ratio = Math.abs(volume(o.dims!) - volume(primary.dims!)) / volume(primary.dims!)
    if (ratio <= FUSE.agreeWithin) confidence = Math.min(FUSE.maxConfidence, confidence + FUSE.agreeBonus)
    else { confidence -= FUSE.conflictPenalty; if (!flags.includes('conflict')) flags.push('conflict') }
  }

  const dims = primary.dims!
  const weightLb = primary.weightLb ?? [...estimates].sort((a, b) => b.confidence - a.confidence).find(e => e.weightLb !== undefined)?.weightLb
  if (weightLb !== undefined) {
    const density = weightLb / (volume(dims) / 1728)
    if (density < FUSE.density.min || density > FUSE.density.max) flags.push('density')
  }
  if (dims.l > FUSE.maxSideIn) flags.push('too-long')

  confidence = Math.max(0, Math.min(FUSE.maxConfidence, Math.round(confidence * 100) / 100))
  const sources = withDims.length ? [...withDims, ...estimates.filter(e => !e.dims)] : [fallback, ...estimates]
  return {
    lot,
    dims,
    weightLb,
    sizeClass: withDims.length ? sizeClassOf(dims, weightLb) : keyword.size,
    confidence,
    sources,
    flags,
  }
}
