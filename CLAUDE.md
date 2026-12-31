# SeeMyPallets (pick-helper)

Phone web app for picking orders at the Rockey Auctions warehouse. The picker scans a printed
pick sheet; the app reads the lot numbers and titles, sizes each lot, and recommends what to
bring: **By hand / U-boat cart / Pallet + jack / Electric jack**, with a pick list in walking order and a 3D
preview of how the load stacks on a pallet.

Vite + React 18 + TypeScript, Vitest. Deployed on Vercel from `main`. OCR runs on the phone
(tesseract.js); the only server code is the optional catalog API in `api/`.

## Rules (always)

- **Privacy: never store, log, upload or commit customer names, emails, phones or addresses.
  The GitHub repo is public**, so anything committed (fixtures, test data, screenshots, logs,
  CSV exports) is visible to anyone. Pick sheets contain buyer details; only lot numbers, titles, qty and auction header lines are
  kept (`src/columns.ts` drops everything else above the header row). Photos are never stored or
  uploaded. Catalog data (lot, title, description, image URL) is the only thing sent to the server.
- API keys live only in Vercel env vars, never in client code or git (`.env*` is ignored).
- Never call HiBid or any paid API per scan. Paid stages run only from the admin "Prepare
  auction" action, behind flags, and every result is cached.
- `npm test` at 100% (including the known-orders score) and `npm run build` passing before any commit.
- Small changes. Once tests and build pass, commit and push to `main`.

## Commands

```
npm install
npm run dev      # vite --host, open on a phone on the same Wi-Fi
npm test         # vitest run; prints "Score: N/N" for known orders in data/ground_truth.csv
npm run build    # tsc (app) + tsc -p tsconfig.api.json (server) + vite build
```

Check the "Test Files" count as well as the test count: a test file that fails to parse can be
skipped silently. Edit regexes with the Edit tool, not sed/heredocs (backslashes get eaten).

## Suffix legend

A lot number is digits plus an optional suffix (`1607w`). The suffix is where it lives
(`SUFFIX_ZONE` in `src/engine.ts`); the pick list is ordered by `ZONE_ORDER`.

| Suffix | Zone | Notes |
|---|---|---|
| `r`, `t`, `b` | Rack (inside) | `t`/`b` on TOOL & BATTERY sheets, `r` on HOME IMPROVEMENT |
| `pp` | Pre-pick | |
| none | Floor (inside) | |
| `w` | Wall (inside) | |
| `s` | Skid (inside) | Confirmed skid lot: always XL, the catalog never shrinks it |
| `c` | Skid (inside) | Unconfirmed: sized normally, marked as a guess |
| `o` | Outside floor | |
| `ow` | Outside wall | |
| `os` | Outside skid | Confirmed skid lot: always XL |
| `ss`, `l`, `pl` | Unknown spot | Seen on 1124 (`l` lots look like Lewisburg skids); meaning not confirmed yet |

OCR often reads a trailing suffix as a digit (`225r`→`2251`, `777o`→`7770`); see
`suggestLotCandidates`, and the 0→o / 5→s fix in `parseLots`, which needs evidence.

## Sizes and tier rules

Each lot gets a size S / M / L / XL (`sizeLot`): first matching `KEYWORDS` rule (with `not`
exclusions), bumped up by dimensions in the title (`dimsInches`), else a default for its zone
(marked not confident). Points per item: **S 1, M 2, L 8, XL 20**, times qty.

`plan()` returns a **combo** (mixed equipment per pickup, `src/combo.ts`): e.g. "Pallet + U-boat",
"2 U-boats", "Electric jack + U-boat". `plan().tier` is the biggest piece in it (used by the
known-orders score).

1. No items, or all S and total ≤ 2 pts (no skids) → By hand
2. Heavy skid lots (≥ 1500 lb, or tile / flooring / laminate / vinyl plank / stone / pavers /
   concrete / mortar / grout / underlayment) ride electric jacks, and nothing is stacked on them.
   An order ≥ 2000 lb with no heavy skid uses electric jacks for its pallets.
3. XL and skid lots must ride a pallet (or electric jack), never a U-boat.
4. `searchCombos` packs the rest onto candidate combos (U-boats only, max 2; pallets only;
   pallets + 1–2 U-boats) and keeps the cheapest that fits: cost per unit `COMBO.cost`
   (hand 0, U-boat 1, pallet 2, electric jack 3); ties → fewer units, then fewer U-boats.
   Each combo is packed two ways (small / light / long items to the U-boat first, or pallets
   first with the overflow to the U-boat) and the better split is kept.
5. When lots sized only by title keywords total > 11 pts or include an L, "U-boats only" is not
   allowed (the keyword guesses are too rough to trust the packer alone).

The result screen shows the combo as the headline and the lots grouped by unit ("On pallet 1",
"On the U-boat"), each group in zone order. The load view draws every unit side by side and its
chips preview the other combos tried (red when they don't fit). The log stores combos
(predicted and actual); old single-tier entries are migrated, and Trial Stats counts a match
only when the whole combo matches.

Weights: catalog weight, else a weight in the title, else a guess per size (`RULES.weightLb`); a
skid of heavy material with no weight counts as 1500 lb. Equipment sizes and limits (U-boat deck
48×18 at 8 in, handle at one end, 6 in side overhang, 12 in past the open end, long items up to
24 in (flagged past 12), 48 in stack, 1200 lb; pallet 48×40 on a
manual jack, 60 in, 2500 lb; electric jack 4500 lb) are in `src/equipment.ts`, all marked
`TODO MEASURE`. The plan packs the order on the chosen equipment (`plan().load`); the pallet
count comes from the packer.

Pallet count falls back to ceil(points / 40) when an order is too big to pack in full. A confident catalog size (≥ 0.6) replaces the keyword size,
except for `s`/`os` lots. A size the picker sets by hand beats both.

## Data flow

```
camera ─► scan ─► parse ─► catalog snap ─► size ─► pack ─► result screen
```

1. **Scan**: `src/useLiveScan.ts` (shared camera and tesseract workers), `src/Scanner.tsx`,
   `src/ScanStrip.tsx`, `src/ocr.ts`. Two modes:
   - **Catalog mode** (any catalog downloaded; `src/scan/pipeline.ts`): titles come from the
     catalog, never from OCR. `locate` finds the columns, auction header lines and Hammer Price
     rows (main worker, frame ≤ 1000 px). Then only the Lot # column is read (crop, ≥ 2x,
     whitelist `0123456789prtbwsocaplPRTBWSOCAPL`, PSM 6, PSM 11 if rows are missing), and every
     lot line is re-read on its own (PSM 7, 3x and 2x). `snapToken` snaps each reading to the
     catalog of the sheet's auction (header line, else carried over from the previous page);
     `vote` keeps the lot most readings agree on and never guesses a tie (1255r vs 1256r) or an
     ambiguous number (64 with 64pp and 64r both in the catalog). Rows seen (Hammer Price lines,
     else the Qty column) minus lots kept = "N lots not read: tap to type it". Qty is read per
     row from its cell (corrected for a tilted sheet). Capture: same lot set 2 passes in a row
     with nothing missing, or 4 passes. The result screen shows "corrected from 851" and a Scan
     details sheet (lot column as read, what snapped to what, what was dropped; copyable).
   - **No catalog**: the whole frame is read. Auto-capture (`src/capture.ts`) fires when the
     same lot set is read twice with conf ≥ 60 and `frameReady` holds (every Hammer Price row
     has its lot, 600 ms settle). A second worker re-reads lot numbers as a single line (`refine`).
2. **Parse**: `src/columns.ts` uses tesseract word boxes to find the Lot# / Title / Qty
   columns (strict lot tokens, stops at footer totals, per-lot price lines skipped), then
   `pageText` → `parseLots` in `src/engine.ts` (auction headers, qty, junk lines, suffix fixes).
   `src/ocrcheck.ts` flags low-confidence lots for a "Check" tag.
3. **Catalog snap**: `src/enrich/snap.ts` `snapToCatalog` corrects misread lot numbers to the
   nearest catalog lot whose title matches, and ignores lots that aren't in the catalog. Catalogs live in
   IndexedDB on the phone (`src/catalog.ts`), downloaded once per auction, so it works offline.
4. **Size**: `sizeLot` + `plan` (above), with catalog sizes from `enrichedFor`.
5. **Pack**: `src/pack.ts` `packLoad` packs the chosen equipment's deck in layers (per-side
   overhang, max stack, weight limit, 70% of a box's base supported by the boxes below or by the
   deck itself). Boxes try all 6 orientations, flattest first; standing one on its side or end is
   allowed if its height ≤ 1.5 × its smallest footprint side, or against the U-boat handle.
   Upright items (fridge, washer, water heater, paint, "this side up") are never tipped and may
   pass the stack limit on the deck. Long items lie lengthwise: centered on a pallet, against the
   handle on a U-boat (overhanging the open end only).
   Box guesses in `estimateBox`: long-handled tools (shovel, rake, broom…) are thin (length × head
   × 3–4 in) and count as S (1 point); identical tools from consecutive pp lots stack into one
   bundle ("5x Husky shovel"); stair treads 48×12×3 each; high bays 24×16×8. Box sizes come from
   `src/fit.ts` `boxesFor` (catalog dims when confident, else estimated from the title).
   `src/Load3D.tsx` renders it on the equipment (lazy three.js; low-confidence boxes dashed);
   `src/LoadIso.tsx` draws the same scene as a 2D isometric SVG while three.js loads or when the
   phone has no WebGL. Shared layout: `src/loadLayout.ts`. A segmented control previews the order
   on another piece of equipment, with a red "Doesn't fit" when it overflows.

`src/App.tsx` wires the tabs (Scan, Stats, Log). `src/log.ts` records each pickup: suggested vs
actual equipment, lots with size source, `scanMs` (camera open → first result; restarted when the
app returns to the foreground), `fixes` (lots edited / confirmed / added / deleted / resized) and
`retrip` (the Yes/No asked after every New Pickup). The log lives in IndexedDB (`log:v1`; old
localStorage entries are migrated on load) because Safari can wipe localStorage after 7 days.
Pickup and Log show an Export CSV reminder when the last export is over 7 days old. The Stats tab
(`trialStats`) summarises the field trial.

### Customer "Will it fit?" (vehicles)

`#/fit` (`src/FitPage.tsx`, also from the result screen with that pickup's lots; a customer can
type lot numbers, titled from downloaded catalogs): "What are you bringing?" checklist, remembered
in localStorage (`fit-rig:v1`): one vehicle (sedan, hatchback, SUV, minivan, pickup 5.5 / 6.5 / 8
ft with a bed cover toggle, cargo van, 16 ft box truck), an optional trailer (open utility 5x8 /
6x12, enclosed cargo 4x8 / 5x8 / 6x12), roof rack, "I'll bring a helper". All sizes approx., in
`src/vehicles.ts`.

`fitRig` packs the ITEMS (one box per item, no pallets) across the rig, trip by trip, reusing
`src/pack.ts` (each carrier is a packer deck): small items in the vehicle first, big / long /
heavy ones (> 40 in, > 4 ft³, > 50 lb, skids) in the trailer first, long light items (≥ 48 in,
thin, ≤ 80 lb) on the roof rack last. Rules: every box must pass through the opening (enclosed
trailers: rear door 46x46 / 56x56 / 68x66); skid lots (`s`, `os`) are a 48x40x40 loaded pallet
for pickups, open trailers and the truck only ("forklift loads it"); upright items never tip; thin
long items may stick out past a dropped tailgate (24 in) or a folded front seat (12 in); a bed
cover limits the bed to 20 in and removes the tailgate length and forklift loading; items over
50 lb need a helper. Verdict: "Fits in one trip" / "Fits in N trips" / "These items won't fit: …";
`smallestRig` suggests the smallest combo for one trip. Payload is not checked. (`fitVehicle` /
`willItFit` are the older single-vehicle checks, kept for tests.)

Models (`src/vehicleModels.ts`, pure part lists, tested without three.js): real class proportions
from `CLASS` (overall length / width / height, wheelbase, tire size, ground clearance, cargo floor
height; e.g. midsize sedan 192 x 73 x 57, full-size crew-cab pickup 232-244 x 80 x 77, high-roof van
237 x 80 x 100, box truck 290 x 96 x 132), generic, no brand shapes. Side profiles are Catmull-Rom
splines through ~16-20 control points (bumper, hood, cowl, A-pillar, roof, C/D-pillar, decklid /
liftgate), clipped at the belt line: the lower body is a bevelled extrusion with wheel arches and
flares, the greenhouse leans in 5 in (tumblehome), glass has a black frame (thin strips: an inset
"hole" breaks on the acute pillar corners). Lathe tires, 5-6 spoke alloy rims with brake discs and
calipers, door seams and handles, B-pillars, mirrors, slim LED lights, plain dark grille, plate
recesses, black cladding on SUVs / pickups. Pickups: separate cab (crew or regular) and double-wall
bed with rail caps and tailgate. `overallDims` (no mirrors / open gates) is tested within 1 in of the
table, and every cargo box still equals `src/vehicles.ts`. Cars face +x so long items reach between
the seats; enclosed bodies (cars, van, box truck, enclosed trailers) are 25% see-through with the
liftgate / trunk / rear doors / ramp door open. `rigScene` hitches a trailer behind the vehicle (ball
18-20 in, coupler with a small gap; mirrored for cars) and puts the rack on the roof; `rigViews` moves
each trip's boxes into that frame. `src/VehicleMesh.tsx` merges the parts into one mesh per material:
clear-coated metallic paint (MeshPhysicalMaterial; silver / white / dark grey, picked on the page),
dark glass, matte tires and trim, emissive lights; reflections from a local `<Environment>` of
`<Lightformer>`s (no HDRI download, so it works offline), ACES tone mapping, a contact shadow; the
environment and shadow render once. `src/VehicleSide.tsx` is the 2D side-profile fallback. No glTF
model files are used.
The note "Estimate only.
Measure your vehicle; box sizes come from listings and may differ." is always shown.

### Catalog enrichment (server, optional)

Admin uploads a catalog CSV (lot, title, description, image) under Log → Catalog tools, then
taps "Prepare auction":

- `api/catalog.ts`: GET is public (the phone downloads a catalog); POST uploads a CSV (admin).
- `api/health.ts`: GET reports Redis ok, whether `ADMIN_TOKEN` is set (yes/no, never the value)
  and which catalogs are stored. Public.
- `api/enrich.ts`: POST prepares an auction; GET collects a pending batch. It runs these stages:
  - free text extraction (`src/enrich/text.ts`: package dims .95, assembled + weight .75,
    assembled .7, title .6)
  - spec lookup by model/UPC (`api/_lib/spec.ts`, SerpApi, `SPEC_LOOKUP_ENABLED`)
  - Claude Message Batches estimate (`api/_lib/vision.ts`, `VISION_ENABLED`)
  - `src/enrich/fuse.ts`, which combines the results into one size with a confidence score
- Storage: Upstash Redis REST (`api/_lib/kv.ts`, either `KV_*` or `UPSTASH_REDIS_REST_*` vars).
  Catalogs are stored in 500-lot chunks (`api/_lib/store.ts`) so no Redis value or request gets
  big; Catalog tools parses the CSV in the browser and uploads it in 500-lot JSON parts (Vercel
  limits a request body to ~4.5 MB). The phone download carries only the first 200 characters of
  each description.
- `scripts/pull-hibid.mjs <hibidAuctionId> <auctionNumber>`: one-time pull of a public HiBid
  catalog (lot number, title, description only; 1 request/s) into
  `data/catalogs/catalog-<n>.csv` for Catalog tools. `data/catalogs/` is git-ignored.
- Admin auth: `x-admin-token` header must equal `ADMIN_TOKEN`.
- Server-reachable imports use explicit `.js` extensions (ESM on Vercel). `tsconfig.api.json`
  uses NodeNext resolution, so `npm run build` fails on a missing extension.

All env vars are listed in `.env.example`.

## Test data

- `data/ground_truth.csv`: known orders (order id, auction, lot, title, model, equipment), no
  customer data. Drives the score in `src/engine.test.ts`.
- `data/sample-catalog-1120.csv`: 55-lot stand-in catalog built from ground truth (titles and
  model numbers only, no real descriptions).
- Keep any real pick-sheet PDF out of git; commit only cropped table images with buyer info removed.
- `src/fixtures/scan/`: synthetic pick-sheet pages (placeholder buyer "Pat Example"), made by
  `scripts/make-scan-fixtures.mjs` (`1120`: 4 pages, the big test order; `trial`: 5 pages, 27 real
  1123/1124 lots incl. look-alikes 64pp/64r and 1255/1255r, titles from `data/catalogs/`).
  `npm run test:ocr` runs real tesseract on them (slow, not part of `npm test`): `trial.ocr.test.ts`
  checks catalog mode reads every lot with zero fake lots, on clean and on soft/tilted/JPEG
  "phone" frames, against the full catalogs when `data/catalogs/` has them.

## Known untested / not done

- **Catalog server has never run on real Vercel.** Upload, prepare, download and health are covered
  only by `api/api.test.ts` with a fake KV store (SCAN on real Upstash is untested).
- **Trial logging is untested on a real iPhone:** scan timing, the IndexedDB migration from an
  existing localStorage log, and the persistent-storage request (checked only in headless Chrome).
- **Paid stages have never been run:** spec lookup (SerpApi) and the Claude batch with photos
  (`sharp` resize).
- **Catalog-mode scanning has only run on synthetic sheets** (Node and headless Chrome via
  photo upload), never on a real pick sheet or the live camera on an iPhone. Real sheet layout,
  fonts and the header rule may differ. On the soft/tilted fixture frames 2 Qty cells still
  misread (11 vs 1). Speed items not done yet: self-hosted tesseract core, tessdata_fast,
  blurry-frame skipping.
- **HiBid fetch is a stub** (`api/_lib/hibid.ts` throws). It stays off until there is permission and a real request shape.
- **Real catalog descriptions** have not been tested; the sample catalog has titles and model numbers only.
- **Equipment sizes and limits** in `src/equipment.ts` are placeholders (`TODO MEASURE`), as are
  the weight guesses in `RULES.weightLb`.
- **Vehicle and trailer sizes** in `src/vehicles.ts` are rough planning numbers (hatchback, box-truck
  and van openings are guesses); "Will it fit?" was checked only in headless Chrome, not on an
  iPhone (smoothness with the physical glass / contact shadow is unmeasured).
- **Load view models** (U-boat, manual and electric jack in `src/Load3D.tsx`, 2D fallback in
  `src/LoadIso.tsx`) were checked only in headless Chrome, not on a phone.
- **Multi-page PDF scan bug repro** is blocked until there's a PDF; auto-capture on a real
  multi-page sheet hasn't been verified.
- **Not started:**
  - hardening Phases 2–4
  - OCR accuracy Phases 2–4
  - scan-first Phase B (result screen)
