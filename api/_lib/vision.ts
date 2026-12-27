// Phase 4: Claude estimate of a lot's shipping footprint, for lots still without confident dims.
// Server-side only (env ANTHROPIC_API_KEY). Runs as a Message Batch for the whole auction (50%
// cheaper); results are cached per lot. Text-only lots use Haiku; lots that need photos use Sonnet.
import Anthropic from '@anthropic-ai/sdk'
import { sortDims, type CatalogLot, type SourceEstimate } from '../../src/enrich/types.js'

export const TEXT_MODEL = 'claude-haiku-5-5'
export const PHOTO_MODEL = 'claude-sonnet-5-5'
const PHOTO_PX = 512
const MAX_PHOTOS = 2

const dims = { type: 'object', additionalProperties: false, required: ['l', 'w', 'h'], properties: { l: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } } }
export const VISION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ships_as', 'pieces', 'box_in', 'range_in', 'weight_lb', 'is_long', 'stackable', 'fragile', 'confidence', 'evidence'],
  properties: {
    ships_as: { type: 'string', enum: ['boxed', 'opened_box', 'loose', 'flatpack', 'multi_piece', 'unknown'] },
    pieces: { type: 'integer' },
    box_in: dims,
    range_in: { type: 'object', additionalProperties: false, required: ['min', 'max'], properties: { min: dims, max: dims } },
    weight_lb: { anyOf: [{ type: 'number' }, { type: 'null' }] },
    is_long: { type: 'boolean' },
    stackable: { type: 'boolean' },
    fragile: { type: 'boolean' },
    confidence: { type: 'number' },
    evidence: { type: 'array', items: { type: 'string' } },
  },
} as const

interface VisionOut {
  ships_as: string; pieces: number; box_in: { l: number; w: number; h: number }
  range_in: { min: { l: number; w: number; h: number }; max: { l: number; w: number; h: number } }
  weight_lb: number | null; is_long: boolean; stackable: boolean; fragile: boolean; confidence: number; evidence: string[]
}

// Few-shot examples: titles from data/ground_truth.csv. Box sizes/weights are typical retail
// packaging, given as worked examples of the reasoning; adjust if you know better numbers.
const SYSTEM = `You estimate how big an auction lot is as it sits in a warehouse, waiting to be picked up.

Measure the SHIPPING footprint, not the product's catalog size:
- If it is still boxed, give the box. If the box was opened or the item is loose, give the item as it sits (loose items are often bigger than the box).
- Flat-pack furniture and kits ship thin.
- Use what you know about the brand and model to recall real packaging sizes.
- Give a best estimate (box_in) and a plausible range (range_in). Inches and pounds.
- is_long: anything over about 60 in on one side that needs to lie flat.
- Set confidence low (under 0.5) when the title is vague or the photos are unclear; only above 0.8 when you know the product's packaging.
- evidence: short reasons, e.g. "known model: GE GCST11N1WSS box ~23x18x14".

Examples:
1. "GE 1.1 Cu. Ft. Countertop Microwave Oven" -> ships_as boxed, pieces 1, box_in {l:23,w:18,h:14}, weight_lb 31, is_long false, stackable true, fragile true, confidence 0.85.
2. "9 ft Pre-Lit LED Noble Fir Christmas Tree" -> ships_as boxed, pieces 1, box_in {l:54,w:20,h:20}, weight_lb 55, is_long false, stackable true, fragile false, confidence 0.7 (folded artificial tree, box about half the tree height).
3. "1500 Series Pocket Door Frame 24-36 x 80 in." -> ships_as flatpack, pieces 1, box_in {l:84,w:8,h:4}, weight_lb 25, is_long true, stackable true, fragile false, confidence 0.65 (frame kit ships as long thin bundle).`

async function photo(url: string): Promise<Anthropic.ImageBlockParam | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const sharp = (await import('sharp')).default
    const jpg = await sharp(Buffer.from(await res.arrayBuffer()))
      .resize(PHOTO_PX, PHOTO_PX, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpg.toString('base64') } }
  } catch { return null }
}

// custom_id must be unique per batch and short: the lot string.
export async function batchRequest(lot: CatalogLot, needPhotos: boolean): Promise<Anthropic.Messages.BatchCreateParams.Request> {
  const images = needPhotos
    ? (await Promise.all(lot.imageUrls.slice(0, MAX_PHOTOS).map(photo))).filter((x): x is Anthropic.ImageBlockParam => !!x)
    : []
  const text = `Lot ${lot.lot}\nTitle: ${lot.title}\nDescription: ${lot.description.slice(0, 4000) || '(none)'}`
  return {
    custom_id: lot.lot,
    params: {
      model: images.length ? PHOTO_MODEL : TEXT_MODEL,
      max_tokens: 2000,
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: [...images, { type: 'text', text }] }],
      output_config: { format: { type: 'json_schema', schema: VISION_SCHEMA } },
    },
  }
}

export async function submitBatch(requests: Anthropic.Messages.BatchCreateParams.Request[]): Promise<string> {
  const client = new Anthropic()
  const batch = await client.messages.batches.create({ requests })
  return batch.id
}

const toEstimate = (o: VisionOut): SourceEstimate => ({
  kind: 'vision',
  dims: sortDims(o.box_in.l, o.box_in.w, o.box_in.h),
  weightLb: o.weight_lb ?? undefined,
  confidence: Math.max(0, Math.min(1, o.confidence)),
  evidence: o.evidence.slice(0, 4),
  isLong: o.is_long,
  pieces: o.pieces,
  shipsAs: o.ships_as,
})

// Returns null while the batch is still running; otherwise the estimates by lot.
export async function collectBatch(batchId: string): Promise<Record<string, SourceEstimate> | null> {
  const client = new Anthropic()
  const batch = await client.messages.batches.retrieve(batchId)
  if (batch.processing_status !== 'ended') return null
  const out: Record<string, SourceEstimate> = {}
  for await (const r of await client.messages.batches.results(batchId)) {
    if (r.result.type !== 'succeeded') continue // errored/expired lots fall back to other sources
    const msg = r.result.message
    if (msg.stop_reason === 'refusal') continue
    const textBlock = msg.content.find((b): b is Anthropic.TextBlock => b.type === 'text')
    if (!textBlock) continue
    try { out[r.custom_id] = toEstimate(JSON.parse(textBlock.text) as VisionOut) } catch { /* malformed: skip */ }
  }
  return out
}
