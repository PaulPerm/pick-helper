// Catalog tools (admin): upload an auction's catalog CSV and run "Prepare auction" (text + spec
// lookup + one Claude batch on the server). Needs the shared admin token set in Vercel (ADMIN_TOKEN).
import { useRef, useState, type ChangeEvent } from 'react'
import { checkPrepare, loadToken, prepareAuction, saveToken, uploadCsv } from './catalog'

export default function CatalogAdmin() {
  const [token, setToken] = useState(loadToken)
  const [id, setId] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const run = async (label: string, fn: () => Promise<Record<string, unknown>>) => {
    setBusy(true); setMsg(`${label}…`)
    try {
      const r = await fn()
      setMsg(
        r.lots !== undefined && r.confident !== undefined
          ? `${r.confident} of ${r.lots} lots sized confidently.${r.pending ? ' Claude batch running; check again later.' : ''}`
          : r.lots !== undefined ? `Uploaded ${r.lots} lots.` : r.pending ? 'Claude batch still running.' : 'Done.',
      )
    } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) run('Uploading', () => uploadCsv(id, f, token, (done, of) => { if (of > 1) setMsg(`Uploading part ${done + 1} of ${of}…`) }))
  }

  const ready = id.length >= 3 && token.length > 0 && !busy
  return (
    <>
      <div className="group-header">Catalog tools</div>
      <div className="group">
        <div className="cell">
          <input className="field inline" type="password" placeholder="Admin token" aria-label="Admin token" value={token}
            onChange={e => { setToken(e.target.value); saveToken(e.target.value) }} />
        </div>
        <div className="cell">
          <input className="field inline" inputMode="numeric" placeholder="Auction #" aria-label="Auction number" value={id}
            onChange={e => setId(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        </div>
        <button className="cell tappable" disabled={!ready} onClick={() => fileRef.current?.click()}>
          <span className="cell-body link-text">Upload Catalog CSV</span>
        </button>
        <button className="cell tappable" disabled={!ready} onClick={() => run('Preparing', () => prepareAuction(id, token))}>
          <span className="cell-body link-text">Prepare Auction</span>
        </button>
        <button className="cell tappable" disabled={!ready} onClick={() => run('Checking', () => checkPrepare(id, token))}>
          <span className="cell-body link-text">Check Status</span>
        </button>
      </div>
      <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={onFile} hidden />
      <div className="group-footer">
        {msg || 'CSV columns: lot, title, description (catalog data only). Prepare runs once per auction, ideally the night before.'}
      </div>
    </>
  )
}
