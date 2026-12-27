// One vocabulary for the whole app. Use these labels everywhere; never hard-code tier or size names.
import type { Size, Tier } from './engine'

export const TIERS: Tier[] = ['hand', 'ucart', 'flat', 'pallet']

export const TIER_LABEL: Record<Tier, string> = {
  hand: 'By hand',
  ucart: 'U-cart',
  flat: 'Flat cart',
  pallet: 'Pallet',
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
  M: 'Medium — fits a U-cart',
  L: 'Large — needs a flat cart',
  XL: 'Skid — needs a pallet',
}

// Suffix chips on the manual entry keypad ('' = no suffix, inside floor).
export const SUFFIX_CHIPS = ['', 'r', 't', 'b', 'pp', 'w', 'o', 'ow', 's', 'os']
