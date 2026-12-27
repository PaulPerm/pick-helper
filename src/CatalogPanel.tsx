// "Today's auctions": download each auction's enriched catalog to the phone (IndexedDB) before
// picking, so scanned lots can be checked and sized offline.
import { useState } from 'react'
import { downloadCatalog, removeCatalog } from './catalog'
import { FUSE } from './enrich/fuse'
import type { Catalog } from './enrich/types'

export default function CatalogPanel({ catalogs, onChange }: {
  catalogs: Record<string, Catalog>
  onChange: (next: Record<string, Catalog>) => void
}) {
  const [id, setId] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const download = async (auctionId: string) => {
    setBusy(true); setMsg('')
    try {
      const c = await downloadCatalog(auctionId)
      onChange({ ...catalogs, [auctionId]: c })
      setId('')
    } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  const remove = async (auctionId: string) => {
    await removeCatalog(auctionId).catch(() => {})
    const next = { ...catalogs }; delete next[auctionId]; onChange(next)
  }

  const list = Object.values(catalogs).sort((a, b) => a.auctionId.localeCompare(b.auctionId))
  return (
    <>
      <div className="group-header">Today’s auctions</div>
      <div className="group">
        {list.map(c => {
          const e = Object.values(c.enriched ?? {})
          const sized = e.filter(x => x.confidence >= FUSE.confidentAt).length
          return (
            <div key={c.auctionId} className="cell">
              <div className="cell-body">
                <div>Auction {c.auctionId}</div>
                <div className="sub">{c.lots.length} lots · {e.length ? `${sized} sized from the catalog` : 'not prepared yet'}</div>
              </div>
              <button className="link small" onClick={() => download(c.auctionId)} disabled={busy}>Update</button>
              <button className="link small destructive" onClick={() => remove(c.auctionId)} aria-label={`Remove auction ${c.auctionId}`}>Remove</button>
            </div>
          )
        })}
        <div className="cell">
          <input
            className="field inline"
            inputMode="numeric"
            placeholder="Auction # (e.g. 1120)"
            aria-label="Auction number"
            value={id}
            onChange={e => setId(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          <button className="link" disabled={busy || id.length < 3} onClick={() => download(id)}>{busy ? 'Downloading…' : 'Download'}</button>
        </div>
      </div>
      <div className="group-footer">
        {msg || 'Scanned lots are checked against these catalogs, and sizes come from the listings. Works offline once downloaded.'}
      </div>
    </>
  )
}
