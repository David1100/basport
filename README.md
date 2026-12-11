# Basport — eBay Marketplace Storefront

**Basport** ("Buenos Aires Sport") is a virtual storefront over the eBay
Browse API with a monochrome sport-retail design (a genre inspired by
adidas.com — no marks or stripes of its own): white canvas, near-black ink,
square edges everywhere, uppercase Archivo type for headlines, nav, buttons
and kickers, borderless product cards on a light-gray image canvas. Color is
rationed to the blue logo, the interactive blues (#194DA7 for links/focus
fills that carry white text, #2A9CD9 for borders/hover accents), the
WhatsApp green CTA and the error red. Every price is shown in Colombian pesos, converted
from the listings' USD with the day's exchange rate (resolved server-side and printed
discreetly on every page). Built with Astro 5 as a real multi-page site that *navigates*
like an SPA.

## How it works

- **SPA feel, real pages.** `<ClientRouter />` (from `astro:transitions`) sits
  in the shared layout `<head>`, so every route change is client-side — while
  still being ordinary routed pages. There is **zero custom client-side
  JavaScript**: the search bar is a plain `GET` form and pagination is real
  links. The shadcn/ui primitives (alerts, badges, search input/button,
  pagination, WhatsApp CTAs) are React components rendered **server-side**
  into the `.astro` templates — no `client:` hydration directive exists, so
  they ship as static, accessible markup with no React chunk in the client
  bundle.
- **Credentials never reach the browser.** `/`, `/search` and `/item/[id]` are
  marked `export const prerender = false`, so their frontmatter runs on the
  Node server per request. `src/lib/ebay.ts` (the only place that talks to
  eBay) is server-side only. The build therefore prerenders **zero** routes —
  every page is rendered on demand by the Node adapter.
- **The home page IS the catalog.** `/` is not a marketing portada: it
  renders a live first page of the default query (24 listings) on every
  request, with the result-count line, the seller-scoped "Tiendas" chips and
  a "Ver todo el catálogo" link into `/search?q=…` that keeps the seller
  selection threaded. The default query comes from `EBAY_DEFAULT_QUERY`
  (fallback `sneakers`); the value is read from the server environment at
  request time, so a deployed Node server can change it without a rebuild.
  Any eBay failure degrades into a notice, never a crash.
- **The catalog head is the hero.** A large uppercase Archivo Black headline
  ("Los tenis originales de las **tiendas oficiales**" — one phrase accented
  in the deep brand blue `#194DA7`, the blue that keeps AA contrast on
  white), an uppercase eyebrow line, the compact search bar, generous
  vertical padding and a soft blue wash on white. Square edges, no shadows:
  the impact comes from the type scale and the space, in the monochrome
  sport-retail genre.
- **Stores are named, not machine ids.** The "Tiendas" chips and the search
  kicker show the READABLE store names (`Adidas`, `Reebok`, `Shoebacca`)
  produced by `src/lib/stores.ts`, which maps the known storefronts and
  prettifies any future seller (a trailing `official` token is dropped, the
  rest is Title Cased). Display names are UI-ONLY: the seller filter sent
  upstream to eBay is ALWAYS the canonical username, which also rides along
  on each chip as its `title` attribute for traceability.
- **"Otras tiendas" opens the whole marketplace.** The last chip in the
  "Tiendas" strip is visually distinct (outlined, dashed border) and links to
  `/search?q=…` with NO `sellers` parameter — it is not part of the
  allowlist and is never sent upstream as a seller filter.
- **Failures are notices, not crashes.** Every eBay failure (missing
  credentials, 401 invalid client, 429 rate limit, 404 listing, network)
  becomes a boxed `StatusMessage` on the page.
- **Spanish-first UI (es-CO).** All customer-facing copy is neutral
  professional Spanish (`<html lang="es-CO">`); product titles and
  descriptions stay exactly as the sellers listed them, and eBay/provider
  error strings are kept verbatim in English inside a Spanish wrapper.
- **Shoe sizes ("tallas") are first-class.** Search summaries carry no size
  aspect, so grid cards derive the size from the listing title with a
  conservative anchored regex (`src/lib/size.ts`: keyword `size|sz|talla`,
  `US/UK/EU` token or gender word required — bare numbers like "Air Max 90"
  or "$120" never match). The item detail page prefers the Browse API primary
  `size` field and `localizedAspects` (US > EU > UK > generic priority), with
  the title extractor as last resort. English condition strings ("New",
  "Pre-Owned", …) are mapped to Spanish for display.
- **The full variation matrix on detail pages.** Shoe listings are usually one
  listing with many sizes/colors. When an item belongs to a variation group,
  the detail page makes one extra server-side call to
  `get_items_by_item_group` (`src/lib/variations.ts` — same cached OAuth
  token and scope, no extra credentials) and prints every size and color the
  seller defined as display-only chips: available, dimmed + struck through
  when sold out, and the current variation highlighted. A
  "Precios según talla y color" range line appears when the options differ in
  price, and curated characteristics (Brand, Color, Style, Material, Gender,
  Department, Size Type, Width) join the facts list with Spanish labels —
  aspect values stay exactly as sellers wrote them. If the group call fails
  for any reason, the page silently falls back to the plain single-item view.
- **WhatsApp orders.** When `WHATSAPP_NUMBER` is set (digits + country code,
  separators allowed — they are stripped), a "Pedir por WhatsApp" button
  appears on the detail page and a compact order link on every card. The
  link is a `wa.me` deep link with a pre-filled es-CO order message (product
  title, talla, color, precio) built by `src/lib/whatsapp.ts`. The price in
  that message is the price **as displayed** (pesos), so the customer quotes
  the figure they just read. With the variable unset the buttons render
  nothing — never a dead link. `wa.me` is the store's **only** authorized
  external navigation; eBay outbound links stay at absolute zero.
- **Prices are in Colombian pesos.** The listings are priced in USD and the
  store sells in Colombia, so every price the site shows is converted to
  pesos with the day's exchange rate: the card price and its struck
  pre-discount price, the detail price block (price, original price,
  discount badge), the variation price range and the WhatsApp order
  message. `src/lib/currency.ts` does the work in two layers — pure
  formatters (`formatCop`, `formatUsd`, `formatRate`, `formatRateDate`,
  `formatCopRange`, `formatPriceForDisplay`) that take the rate as an
  argument, and a server-side loader (`getRate`) that fetches the free,
  key-less daily rate from `open.er-api.com` and caches it in memory for
  an hour. **The rate is display-only**: the price ORDER is always computed
  on the raw numeric USD value (never on the rounded COP string), so
  "ordenar por precio" stays truthful.
- **The rate is always visible.** The footer of every page (and the area
  under the price on the detail page) prints "Tasa del día: 1 USD = 3.509
  COP · actualizada el 9 de diciembre de 2026". It is plain text — the
  rate service is not part of the store's navigation, and the service is
  called **server-side only**: the browser never requests it and no URL to
  it appears in the HTML.
- **A dead rate service never breaks the store.** The loader degrades in
  this order: the `EXCHANGE_RATE` override → a live fetch (cached ~1h) →
  the last cached rate → the USD path. With no rate at all the pages still
  answer 200 with the real USD prices and the honest note "Precios en USD
  — tasa no disponible". No rate is ever invented, and a failed attempt is
  remembered for a minute so a page that resolves the rate twice does not
  pay the network timeout twice.
- **Nothing else navigates off-site.** Photo, title and product links stay on
  the local `/item/…` pages; there are no outbound eBay links and no
  `target="_blank"` anywhere — the footer's non-affiliation disclaimer is
  text-only. (Google Fonts `<link>`s are resources, not navigation.) The
  masthead's Instagram and TikTok glyphs are deliberate placeholders with
  `href="#"` — they are internal fragment links, not external navigation,
  and carry `aria-label`s so screen readers announce them.
- **The masthead carries the brand.** The logo image scales with the
  viewport (`height: clamp(44px, 6vw, 68px)`, `width: auto` — never cropped
  or stretched), the announcement bar and the masthead replace the old hero
  statement, and the social glyphs are inline monochrome SVGs (26px inside
  44px tap targets, `currentColor`, accent-blue on hover).
- **Optional seller scope.** Set `EBAY_SELLERS=adidas,reebok,official_shoebacca`
  and every search is scoped to those eBay stores via the Browse API
  `filter=sellers:{a|b}` parameter; a `?sellers=` URL value is sanitized
  against that allowlist (case-insensitive, canonical values only), and a
  missing or unknown value falls back to the full configured list.

## Stack

| Piece        | Choice                                                       |
| ------------ | ------------------------------------------------------------ |
| Framework    [Astro ^5](https://astro.build) + TypeScript strict (`astro/tsconfigs/strict`) |
| Rendering    `output: 'static'` + `@astrojs/node` (standalone); `prerender = false` on `/`, `/search` and `/item/[id]` (every route is on-demand) |
| UI components [shadcn/ui](https://ui.shadcn.com) (base-nova: button, badge, alert, pagination, input, separator) — React components rendered server-side into the `.astro` templates via `@astrojs/react`, **zero hydration** (no `client:` directives anywhere) |
| Styling      [Tailwind CSS v4](https://tailwindcss.com) via `@tailwindcss/vite` for the shadcn primitives + the hand-rolled token system in `src/styles/global.css` (Basport palette mapped onto the shadcn theme variables) |
| Tests        [Vitest](https://vitest.dev) — TDD RED→GREEN for `src/lib/ebay.ts`, `src/lib/size.ts`, `src/lib/variations.ts`, `src/lib/whatsapp.ts`, `src/lib/currency.ts` |
| Fonts        Google Fonts: Archivo Black (display) + Archivo (body, buttons, labels, prices) |
| Client JS    None beyond Astro's ClientRouter runtime                      |

## Quick start

```powershell
npm install
copy .env.example .env   # then fill in your keys (see table below)
npm run dev              # http://localhost:4321
```

Get application credentials from the [eBay developer portal](https://developer.ebay.com).
The key set must match `EBAY_ENV`: **production keys for `production`**,
**sandbox keys for `sandbox`** (mismatched pairs fail with a 401
`invalid_client`, which the UI explains).

Without credentials the site still runs: the front page renders and searches
degrade into a "credentials are not configured" notice.

## Environment variables

| Variable              | Required | Default     | Purpose                                                        |
| --------------------- | -------- | ----------- | -------------------------------------------------------------- |
| `EBAY_CLIENT_ID`      | yes      | —           | eBay application key (server-side only)                        |
| `EBAY_CLIENT_SECRET`  | yes      | —           | eBay application secret (server-side only)                     |
| `EBAY_MARKETPLACE_ID` | no       | `EBAY_US`   | Browse API marketplace, sent as `X-EBAY-C-MARKETPLACE-ID`      |
| `EBAY_ENV`            | no       | `production`| `production` → `https://api.ebay.com`, `sandbox` → `https://api.sandbox.ebay.com` |
| `EBAY_SELLERS`        | no       | *(empty)*   | Comma-separated seller usernames; when set, searches are scoped to those stores via `filter=sellers:{a\|b\|c}` |
| `EBAY_DEFAULT_QUERY`  | no       | `sneakers`  | Query the home catalog renders by default (first 24 listings). Read from the server environment at request time; empty/unset falls back to `sneakers` |
| `WHATSAPP_NUMBER`     | no       | *(empty)*   | Store's WhatsApp number with country code (digits + any separators; stripped to digits server-side). Unset → all order buttons hidden |
| `EXCHANGE_RATE`       | no       | *(empty)*   | Manual COP-per-USD rate (e.g. `3509.311257`). **Wins over the live fetch** — the escape hatch when the rate service is unreachable. Non-positive/unparseable values are ignored |
| `EXCHANGE_RATE_COP`   | no       | `on`        | The peso display switch. Set to `0`/`false`/`no`/`off` to keep the prices in USD even though a rate is available (the note then says "tasa del día no aplicada") |
| `EXCHANGE_RATE_URL`   | no       | `open.er-api.com` | The rate service the server calls. Override it to point at a mirror or a self-hosted service |

`.env` is gitignored. Non-`PUBLIC_` names are deliberate: `PUBLIC_` variables
are inlined into client JS, these must never be — the exchange rate and its
service URL are read on the server only, and the browser never contacts them.

## Project structure

```
src/
  layouts/Layout.astro        meta + fonts + <ClientRouter /> + Header/Footer
  components/                 Header, SearchBar, ProductCard, ProductGrid,
                              Pagination, StatusMessage, Footer, VariationOptions,
                              WhatsAppButton (shadcn-backed)
  components/ui/              shadcn/ui primitives (button, badge, alert,
                              pagination, input, separator) — server-rendered
  pages/index.astro           on-demand: the live home catalog (prerender=false)
  pages/search.astro          on-demand: results + pagination (prerender=false)
  pages/item/[id].astro       on-demand: listing detail + variation matrix
  lib/ebay.ts                 OAuth token cache, search/item fetch, mapping
  lib/currency.ts             COP formatters + the server-side rate loader/cache
  lib/size.ts                 shoe-size extraction (title regex + item aspects)
  lib/stores.ts               readable store names for eBay seller usernames
  lib/variations.ts           item-group fetch + size/color/price aggregation
  lib/whatsapp.ts             wa.me order-link builder + env number reader
  lib/utils.ts                shadcn cn() class helper (clsx + tailwind-merge)
  styles/global.css           design tokens + shadcn theme mapping + base + motion
tests/ebay.test.ts            vitest suite for src/lib/ebay.ts (+ sellers allowlist)
tests/currency.test.ts        vitest suite for the currency module (formatters,
                              rate loader, cache, override and fallback)
tests/size.test.ts            vitest suite for the size extraction module
tests/stores.test.ts          vitest suite for the readable store-name mapper
tests/variations.test.ts      vitest suite for the variations module
tests/whatsapp.test.ts        vitest suite for the WhatsApp order-link builder
```

## Scripts

| Command           | What it does                          |
| ----------------- | ------------------------------------- |
| `npm run shop`    | **Recommended launcher**: frees port 4321 (kills stale listeners), starts the dev server on `http://localhost:4321` and prints a banner |
| `npm run dev`     | Dev server on `http://localhost:4321` (plain `astro dev`) |
| `npm run build`   | Static build + Node server output in `dist/` |
| `npm run preview` | Serves the production build (`node dist/server/entry.mjs`) — the Node adapter needs its own server, `astro preview` does not work with it |
| `npm run start`   | Alias of `preview` (same production server) |
| `npm run test`    | `vitest run` (205 unit tests: eBay lib, seller allowlist, size extraction, store names, variations, filters, WhatsApp links, currency formatters + rate loader, image/location mapping) |

> **Windows tip:** if the site stops answering on 4321, a stale server is still
> holding the port. `npm run shop` frees it automatically.

## Verification performed

- `npx vitest run` → 205 passed (205).
- `npm run build` → completes with the Node adapter; **zero** routes are
  prerendered (`/` , `/search` and `/item/[id]` are all on-demand) and the
  client bundle stays ClientRouter-only (15.37 kB / 5.28 kB gzip).
- Dev smoke (live credentials) → `/`, `/search?q=sneakers` and `/item/…`
  pages return HTTP 200 with the Spanish UI, the home page rendering a live
  24-listing catalog (48 `/item/` links), the variation matrix ("Tallas
  disponibles" / "Colores disponibles" chips) on group listings, the two
  social placeholders (`href="#"`, no external URL) in the masthead and
  zero outbound `href="https://…"` navigation (fonts are link resources
  only).
- Hero/chips smoke → the home page serves the uppercase Archivo Black
  headline with the blue accent phrase, the four store chips labelled
  `Adidas`, `Reebok`, `Shoebacca` and `Otras tiendas`, the first three
  keeping their canonical `sellers=adidas_official|reebok_official|
  official_shoebacca` filter keys and the last one linking to `/search?q=…`
  with no `sellers` parameter at all; the raw dev log shows 0 `moduleType`
  and 0 `Internal server error` entries.
- **Pesos smoke** → with the live rate (1 USD = 3.509 COP) the first home
  card shows **$421.117 COP** for a listing eBay prices at **120 USD**
  (120 × 3509.311257 = 421.117,35 → $421.117) and its struck original
  price **$526.397 COP** for **150 USD** (150 × 3509.311257 = 526.396,69 →
  $526.397); the item detail shows **$140.372 COP** (40 USD),
  **$210.559 COP** original (60 USD) and the variation range
  **$133.354 – $168.447** (38–48 USD). Every conversion is exact to the
  peso. `sort=price_asc` still orders by the real USD value (14.87, 14.95,
  19.95, 19.95, 19.95), the rate note ("Tasa del día: 1 USD = 3.509 COP ·
  actualizada el 9 de diciembre de 2026") shows on every page, and the
  pages carry 0 external anchors and 0 `target="_blank"`.
- **Resilience smoke** → with the rate service unreachable the pages still
  answer **200** with the real USD prices ($120.00 / $150.00 on the home
  cards, `$40.00` / `$60.00` and the range `USD 38 - 48` on the item) plus
  the note "Precios en USD — tasa no disponible"; the raw dev log shows 0
  `moduleType`, 0 `Internal server error` and 0 `[50x]`. With
  `EXCHANGE_RATE=3509` the override wins over the live rate (the same
  listing renders **$421.080** = 120 × 3509 instead of $421.117).

## Compliance notes

- Nothing on the storefront navigates the customer to eBay: there are no
  outbound product links, no `target="_blank"`, and the footer's eBay
  non-affiliation disclaimer is plain text, no `<a>`. The single authorized
  external channel is the `wa.me` order link (no `target="_blank"` either).
- eBay description HTML is never raw-embedded — it is stripped to plain text
  server-side (`stripHtml`).
- The UI is Spanish (es-CO); listing titles and descriptions are shown as the
  sellers wrote them.
- The exchange-rate service is called **server-side only**: the rate is
  resolved in the page frontmatter and baked into the rendered HTML, the
  browser never requests it, and no URL to it appears in the markup. The rate
  note is plain text — it links nowhere.
#   b a s p o r t  
 