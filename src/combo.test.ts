import { describe, expect, it } from 'vitest'
import { parseLots, plan } from './engine'
import { combo, comboCost, comboEqual, comboLabel, HAND, singleCombo } from './combo'

const label = (text: string) => comboLabel(plan(parseLots(text)).combo)

describe('mixed equipment', () => {
  it('labels combos', () => {
    expect(comboLabel(combo({ pallet: 1, ucart: 1 }))).toBe('Pallet + U-boat')
    expect(comboLabel(combo({ ucart: 2 }))).toBe('2 U-boats')
    expect(comboLabel(combo({ pallet: 2, ucart: 1 }))).toBe('2 pallets + U-boat')
    expect(comboLabel(combo({ heavy: 1, ucart: 1 }))).toBe('Electric jack + U-boat')
    expect(comboLabel(HAND)).toBe('By hand')
    expect(comboCost(combo({ pallet: 1, ucart: 1, heavy: 1 }))).toBe(6)
    expect(comboEqual(singleCombo('pallet'), combo({ pallet: 1 }))).toBe(true)
  })

  it('one skid + 3 small tools: pallet only when they fit on top of the skid', () => {
    const p = plan(parseLots('1782s Skid Lot of Assorted Hardware\n1t Clip Light\n170t DEWALT Circular Saw\n77r Cordless Hammer Drill'))
    expect(comboLabel(p.combo)).toBe('Pallet')
    expect(p.candidates.map(c => comboLabel(c.combo))).toContain('Pallet + U-boat')
  })

  it('3 small boxes: U-boat only, no pallet', () => {
    expect(label('1t Clip Light\n170t DEWALT Circular Saw\n64pp Eclipse Blackout Eyeshade')).toBe('U-boat')
  })

  it('a tile skid + small items: electric jack + U-boat (nothing is stacked on a heavy skid)', () => {
    const p = plan(parseLots('1782s Skid Lot of Porcelain Floor Tile\n1t Clip Light\n170t DEWALT Circular Saw\n64pp Eclipse Blackout Eyeshade'))
    expect(comboLabel(p.combo)).toBe('Electric jack + U-boat')
    expect(p.tier).toBe('heavy')
    expect(p.units.map(u => [u.equip, u.boxes.map(b => b.id).sort()])).toEqual([
      ['heavy', ['1782s']],
      ['ucart', ['170t', '1t', '64pp']],
    ])
  })

  it('more than one U-boat of small stuff becomes 2 U-boats, never 3', () => {
    const many = Array.from({ length: 30 }, (_, i) => `${100 + i}r Cordless Hammer Drill`).join('\n')
    const p = plan(parseLots(many))
    expect(p.combo.ucart).toBeLessThanOrEqual(2)
    expect(p.load?.unplaced).toEqual([])
  })

  it('every box of the plan is on exactly one unit', () => {
    const p = plan(parseLots('1782s Skid Lot of Porcelain Floor Tile\n85r Chrome 3-Tier Steel Garage Wire Shelving Unit\n1076 GE Microwave\n1t Clip Light'))
    const ids = p.units.flatMap(u => u.boxes.map(b => b.id))
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.sort()).toEqual(p.boxes.map(b => b.id).sort())
  })
})
