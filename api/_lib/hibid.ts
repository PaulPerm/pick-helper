// HiBid catalog fetch - NOT ENABLED.
//
// HiBid's lotSearch GraphQL API is undocumented, and HiBid's terms of use may not allow
// automated access without permission. Until Rockey's / HiBid's OK is in hand AND a real request
// shape has been copied from the browser's network tab, catalogs come from the CSV upload
// (POST /api/catalog), which is the supported path.
//
// When enabled, the fetcher must: page through the auction's lots at most 1 request/second,
// send User-Agent "SeeMyPallets (personal project)", and return [{lot, title, description, imageUrls}].
import type { CatalogLot } from '../../src/enrich/types.js'

export const HIBID_USER_AGENT = 'SeeMyPallets (personal project)'
export const HIBID_MIN_INTERVAL_MS = 1000

export async function fetchHibidCatalog(_auctionId: string): Promise<CatalogLot[]> {
  throw new Error('HiBid fetch is not enabled. Upload the catalog CSV instead (lot,title,description).')
}
