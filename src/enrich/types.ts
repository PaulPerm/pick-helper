// Catalog enrichment types. Catalog data only: lot numbers, titles, descriptions, photos.
// No customer data is ever part of a catalog.
import type { Size } from '../engine.js'

export interface Dims { l: number; w: number; h: number } // inches, l >= w >= h

export type SourceKind =
  | 'package'    // package / shipping dims from the listing
  | 'assembled'  // assembled product dims from the listing (converted to a box)
  | 'title'      // dims found in the title only
  | 'spec'       // spec lookup by model number / UPC (SerpApi, UPCitemdb)
  | 'vision'     // Claude estimate from title, description and photos
  | 'keyword'    // the keyword engine's size-class box (fallback)

export interface SourceEstimate {
  kind: SourceKind
  dims?: Dims
  weightLb?: number
  confidence: number // 0..1
  evidence?: string[]
  flags?: string[]   // e.g. "assembled dims converted"
  isLong?: boolean
  pieces?: number
  shipsAs?: string
}

export interface CatalogLot { lot: string; title: string; description: string; imageUrls: string[] }

export interface EnrichedLot {
  lot: string
  dims?: Dims
  weightLb?: number
  sizeClass: Size
  confidence: number
  sources: SourceEstimate[] // primary first
  flags: string[]           // "conflict", "density", "too-long"
}

export interface Catalog {
  auctionId: string
  fetchedAt: string                       // ISO time
  source: 'csv' | 'hibid'
  lots: CatalogLot[]
  enriched?: Record<string, EnrichedLot>  // by lot string
  enrichedAt?: string
}

export const sortDims = (a: number, b: number, c: number): Dims => {
  const [l, w, h] = [a, b, c].sort((x, y) => y - x)
  return { l, w, h }
}
export const volume = (d: Dims) => d.l * d.w * d.h
