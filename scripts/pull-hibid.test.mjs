// Offline tests for the HiBid pull script's cleaning and CSV output (no network).
import { describe, expect, it } from 'vitest'
import { catalogFromCsv } from '../src/enrich/csv'
import { extractText } from '../src/enrich/text'
import { cleanDescription, isAnnouncement, stripHtml, toCsv, toRow } from './pull-hibid.mjs'

const HTML = `<p>Site: NORRY</p><p><b>Brand:</b> GE</p><p>Model: JES1145SHSS</p><p>Retail: $129.00</p>
<p>This microwave has a sleek look. Package Dimensions: 22.6 x 18.3 x 14.2 in. It weighs 28.6 lbs and holds 1.1 cu. ft of food.
Comes in a box. Great for dorms.</p><ul><li>Includes 2 pieces</li><li>Color: Stainless &amp; black</li></ul>
<p>DISCLAIMER: All items sold as is. Weight 999 lb is not real.</p>`

describe('pull-hibid cleaning', () => {
  it('strips HTML, keeps Brand/Model/Retail and size facts, cuts the disclaimer, drops Site', () => {
    const d = cleanDescription(HTML)
    expect(d.split('\n')).toEqual([
      'Brand: GE',
      'Model: JES1145SHSS',
      'Retail: $129.00',
      'Package Dimensions: 22.6 x 18.3 x 14.2 in.',
      'It weighs 28.6 lbs and holds 1.1 cu. ft of food.',
      'Includes 2 pieces',
    ])
    expect(d).not.toMatch(/Site|DISCLAIMER|999|dorms/)
  })

  it('caps the description at 800 characters', () => {
    const long = `<p>Brand: X</p>${'<p>Assembled width 20 in. </p>'.repeat(100)}`
    expect(cleanDescription(long).length).toBeLessThanOrEqual(800)
  })

  it('decodes entities and line-breaking tags', () => {
    expect(stripHtml('A&amp;B<br>C&#39;s &quot;x&quot;')).toBe('A&B\nC\'s "x"')
  })

  it('leaves out announcement lots', () => {
    expect(isAnnouncement({ lotNumber: '1a', lead: 'WELCOME TO OUR AUCTION' })).toBe(true)
    expect(isAnnouncement({ lotNumber: '2', lead: 'DO NOT BID - pickup info' })).toBe(true)
    expect(isAnnouncement({ lotNumber: '64PP', lead: 'Eclipse Blackout Eyeshade' })).toBe(false)
    expect(isAnnouncement({ lotNumber: '1427', lead: 'Welcome Bow 24 in. x 36 in. Layering Mat' })).toBe(false) // a real item
    expect(isAnnouncement({ lotNumber: '999a', lead: 'P OR PP' })).toBe(true)
  })

  it('writes a CSV the app reads back, quotes and newlines intact, with sizes the enrichment can use', () => {
    const rows = [toRow({ lotNumber: '1076', lead: '  GE 1.1 Cu. Ft.  "Countertop", Microwave ', description: HTML }),
      toRow({ lotNumber: '64PP', lead: 'Eclipse Blackout Eyeshade', description: '' })]
    const back = catalogFromCsv(toCsv(rows))
    expect(back.map(l => [l.lot, l.title])).toEqual([['1076', 'GE 1.1 Cu. Ft. "Countertop", Microwave'], ['64pp', 'Eclipse Blackout Eyeshade']])
    expect(back[0].description).toBe(rows[0].description)
    expect(extractText(back[0].title, back[0].description).best).toMatchObject({ source: 'package', confidence: 0.95 })
  })
})
