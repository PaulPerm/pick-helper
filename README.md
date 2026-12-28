# Pick Helper v0.1

Phone web app for warehouse pickers: enter the lots from a pick sheet and it recommends
**By hand / U-boat cart / Pallet + jack / Electric jack**, plus a pick list grouped by zone.

## Run locally

```bash
npm install
npm run dev      # opens on your LAN too (--host), so you can test on your phone
npm test         # scores the engine against data/ground_truth.csv
```

## Deploy (Vercel)

1. Push this folder to a GitHub repo.
2. vercel.com → New Project → import the repo. Framework: **Vite** (auto-detected). Deploy.
3. On your phone, open the URL → Share → **Add to Home Screen**.

No backend and no API keys. Everything runs in the browser, and the log is stored on the phone (localStorage).

## Using it at work

- **Fastest input (iPhone):** tap the text box → **Scan Text** → point at the lot rows. (Android: Google Lens → copy text → paste.)
- Or type lot numbers by hand: `22r`, `1338 tree`, `2900c`. Titles make it much smarter.
- Paste several sheets for the same pickup into the same box.
- Tap a size badge (S/M/L/XL) to correct a wrong guess. `?` means it guessed from the zone.
- After picking, tap what you **actually used**. That logs the order.

## How it decides

| Suffix | Zone | Rule |
|---|---|---|
| `r` `t` `b` | rack | small by default |
| `pp` | pre-pick | small, adds up by count |
| none | inside floor | check title/dims |
| `w` | inside wall | check title/dims |
| `o` / `ow` | outside floor / wall | check title/dims |
| `s` `c` `os` | skid | pallet + jack (electric jack if heavy) |

Each lot gets a size from **keywords** (`src/engine.ts` → `KEYWORDS`) and **dims in the title**
(`32x32`, `9 ft`, `80 in`), whichever is bigger. Points: S=1, M=2, L=8, XL=20.

It recommends a **combo** of equipment, e.g. "Pallet + U-boat" or "2 U-boats":

- heavy skids (≥1500 lb, or tile / flooring / stone / concrete …) go on an electric jack, nothing on top
- skid-size lots go on a pallet, never a U-boat
- everything is packed onto the cheapest combo that fits (U-boat 1, pallet 2, electric jack 3; max 2 U-boats)
- all small and ≤2 pts → by hand

The thresholds are in `RULES` at the top of `src/engine.ts`; equipment sizes and weight limits
are in `src/equipment.ts` (placeholders until measured).

## What to report back

1. **Export CSV** from the Log section. It has one row per lot with predicted vs actual, your size corrections, and notes. Aim for 20+ orders.
2. **Misses**, especially orders where it said U-boat and you needed more, or the reverse.
3. **Wrong-size items**. Every badge you tapped tells me which keyword or dim rule to fix.
4. **Scan quality**: did Scan Text pick up the lot rows cleanly, or did lots get missed/merged? A screenshot of the pasted text helps (crop out customer info).
5. **Any new suffixes** or locations it doesn't know.
6. **Real weights** if a box shows one ("Case Wt: 76.5 lbs") on big items.

The exported CSV only holds lot numbers, titles, sizes and your notes, with no customer info. Keep it that way when sharing.

## Catalog enrichment (optional)

Gives every lot a size from its catalog listing, with a confidence score. Catalog data only, never customer data.

1. In Vercel, connect an Upstash for Redis store (Storage → Marketplace) and set `ADMIN_TOKEN`. See `.env.example` for all variables. Keys live only in Vercel env vars.
2. In the app: **Log > Catalog tools**. Enter the admin token and auction #, then tap **Upload Catalog CSV** (columns: `lot,title,description`).
3. Tap **Prepare Auction** (ideally the night before). It reads sizes and weights from the descriptions (free). If enabled, it also looks up specs by model/UPC (`SPEC_LOOKUP_ENABLED`) and sends one Claude batch for the lots that are still unsure (`VISION_ENABLED`). Tap **Check Status** later to merge the batch.
4. On the floor: **Pickup > Today's auctions > Download**. Scanned lots are then checked against the catalog (near misses fixed, non-lots ignored), and confident sizes are used for the recommendation and the load view.

Nothing calls a paid API per scan. HiBid fetching is off (`api/_lib/hibid.ts`) until there is permission and a real request shape.
