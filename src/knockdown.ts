// Knock-down products: shelving, racks and ready-to-assemble furniture list their ASSEMBLED size
// ("HDX 6-Tier Chrome Wire Shelving (48x72x18)") but ship flat in a much smaller box (about
// 49 x 19 x 6). Shared by the size engine (engine.ts), the box estimate (fit.ts) and the catalog
// enrichment (enrich/text.ts). Pure, no imports. Inches.

export const KNOCKDOWN = {
  // Products that ship knocked down. Word boundaries keep "adjustable", "desktop", "grille",
  // "frontier" from matching.
  match: /\b(shelving|shelf units?|storage racks?|wire racks?|tiers?|bookcases?|bookshel(f|ves)|desks?|tables?|bed frames?|headboards?|rta|ready[- ]to[- ]assemble|patio (sets?|chairs?|tables?)|gazebos?|pergolas?|grills?|workbench(es)?|tv stands?|entertainment cent(er|re)s?|dressers?|wardrobes?)\b/i,
  // ... or the description says it needs assembling. (Not plain "assembled": Home Depot spec
  // sheets list "Assembled Width" for microwaves and fridges too.)
  assemblyText: /assembly required|requires assembly|easy[- ]to[- ]assemble|ready[- ]to[- ]assemble|some assembly/i,
  rta: /\brta\b|ready[- ]to[- ]assemble/i,
  // Ship assembled: never converted (unless marked RTA).
  shipsAssembled: /vanit(y|ies)|\b(wall|base|kitchen) cabinets?\b|appliance|refrigerator|fridge|freezer|washer|dryer|dishwasher|microwave|\brange\b|oven|\bdoors?\b|windows?|\bsinks?\b|\btubs?\b|bathtub|shower|water heater/i,
  shelving: /shelving|shelf units?|storage racks?|wire racks?|\btiers?\b|\bracks?\b/i,
  bulky: /\b(grills?|gazebos?|pergolas?)\b/i, // keep a generic large box unless package dims are listed
  confidence: 0.6,
  flag: 'assembled dims converted',
}

export type KnockdownKind = 'shelving' | 'furniture' | 'bulky'

export function knockdownKind(title: string, description = ''): KnockdownKind | null {
  const text = `${title}\n${description}`
  const listed = KNOCKDOWN.match.test(title) || KNOCKDOWN.assemblyText.test(description)
  if (!listed) return null
  if (KNOCKDOWN.shipsAssembled.test(title) && !KNOCKDOWN.rta.test(text)) return null
  if (KNOCKDOWN.bulky.test(title)) return 'bulky'
  if (KNOCKDOWN.shelving.test(title) && !KNOCKDOWN.rta.test(text)) return 'shelving'
  return 'furniture'
}

const r1 = (n: number) => Math.round(n * 10) / 10

// The flat-pack box for assembled dims [a, b, c] (any order), or null for 'bulky' (grills,
// gazebos: keep a generic large box).
//   shelving / racks: [mid + 1, small + 1, 6]          48x72x18 -> 49 x 19 x 6
//   furniture:        [big + 2, mid + 2, max(4, small x 0.3)]
export function flatPack(kind: KnockdownKind, dims: number[]): [number, number, number] | null {
  if (kind === 'bulky' || dims.length < 2) return null
  const [big, mid, small = Math.min(mid, 12)] = [...dims].sort((x, y) => y - x)
  if (kind === 'shelving') return [r1(mid + 1), r1(small + 1), 6]
  return [r1(big + 2), r1(mid + 2), r1(Math.max(4, small * 0.3))]
}

export const knockdownEvidence = (assembled: number[], box: number[]) =>
  `listed ${assembled.map(r1).join('x')} assembled → ~${box.map(n => Math.round(n)).join('x')} boxed`
