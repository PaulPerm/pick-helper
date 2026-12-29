// One vocabulary for the whole app. Use these labels everywhere; never hard-code tier or size names.
import type { Size, Tier } from './engine'

export const TIERS: Tier[] = ['hand', 'ucart', 'pallet', 'heavy']

export const TIER_LABEL: Record<Tier, string> = {
  hand: 'By hand',
  ucart: 'U-boat cart',
  pallet: 'Pallet + jack',
  heavy: 'Electric jack',
}

// Short names for the equipment picker in the load view.
export const TIER_SHORT: Record<Tier, string> = {
  hand: 'Hand',
  ucart: 'U-boat',
  pallet: 'Pallet jack',
  heavy: 'Electric jack',
}

export const SIZES: Size[] = ['S', 'M', 'L', 'XL']

// Sizes are shown as words; the letter is only used as a compact badge.
export const SIZE_LABEL: Record<Size, string> = {
  S: 'Small',
  M: 'Medium',
  L: 'Large',
  XL: 'Skid',
}

export const SIZE_DESC: Record<Size, string> = {
  S: 'Small — carry by hand',
  M: 'Medium — fits a U-boat cart',
  L: 'Large — may need a pallet',
  XL: 'Skid — needs a pallet jack',
}

// Suffix chips on the manual entry keypad ('' = no suffix, inside floor).
export const SUFFIX_CHIPS = ['', 'r', 't', 'b', 'pp', 'w', 'o', 'ow', 's', 'os', 'ss', 'l', 'pl'] // ss / l / pl: zone unknown for now
