# The Daily Lot — eBay Marketplace Storefront

A virtual storefront that prints live listings from the eBay Browse API as a
"classifieds broadsheet": warm paper, ink text, one vermilion accent, serif
display type and tabular numerals for every price. Built with Astro 5 as a
real multi-page site that *navigates* like an SPA.

## How it works

- **SPA feel, real pages.** `<ClientRouter />` (from `astro:transitions`) sits
  in the shared layout `<head>`, so every route change is client-side — while
  still being ordinary routed pages. There is **zero custom client-side
  JavaScript**: the search bar is a plain `GET` form and pagination is real
  links.
- **Credentials never reach the browser.** `/search` and `/item/[id]` are
  marked `export const prerender = false`, so their frontmatter runs on the
  Node server per request. `src/lib/ebay.ts` (the only place that talks to
  eBay) is server-side only.
- **Failures are notices, not crashes.** Every eBay failure (missing
  credentials, 401 invalid client, 429 rate limit, 404 listing, network)
  becomes a boxed `StatusMessage` on the page.
- **Optional seller scope.** Set `EBAY_SELLERS=adidas,reebok,official_shoebacca`
  and every search is scoped to those eBay stores via the Browse API
  `filter=sellers:{a|b}` parameter; a `?sellers=` URL value is sanitized
  against that allowlist (case-insensitive, canonical values only), and a
  missing or unknown value falls back to the full configured list.

## Stack

| Piece        | Choice                                                       |
| ------------ | ------------------------------------------------------------ |
| Framework    [Astro ^5](https://astro.build) + TypeScript strict (`astro/tsconfigs/strict`) |
| Rendering    `output: 'static'` + `@astrojs/node` (standalone); `prerender = false` only on `/search` and `/item/[id]` |
| Tests        [Vitest](https://vitest.dev) — TDD RED→GREEN for `src/lib/ebay.ts` |
| Fonts        Google Fonts: Fraunces (display), Archivo (body), IBM Plex Mono (prices/labels) |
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

`.env` is gitignored. Non-`PUBLIC_` names are deliberate: `PUBLIC_` variables
are inlined into client JS, these must never be.

## Project structure

```
src/
  layouts/Layout.astro        meta + fonts + <ClientRouter /> + Header/Footer
  components/                 Header, SearchBar, ProductCard, ProductGrid,
                              Pagination, StatusMessage, Footer
  pages/index.astro           static: hero + search + preset classifieds
  pages/search.astro          on-demand: results + pagination (prerender=false)
  pages/item/[id].astro       on-demand: listing detail (prerender=false)
  lib/ebay.ts                 OAuth token cache, search/item fetch, mapping
  styles/global.css           design tokens + base + motion
tests/ebay.test.ts            vitest suite for src/lib/ebay.ts
```

## Scripts

| Command           | What it does                          |
| ----------------- | ------------------------------------- |
| `npm run dev`     | Dev server on `http://localhost:4321` |
| `npm run build`   | Static build + Node server output in `dist/` |
| `npm run preview` | Preview the built site                |
| `npm run test`    | `vitest run` (32 unit tests for the eBay lib + seller allowlist) |

## Verification performed

- `npx vitest run` → 32 passed (32).
- `npm run build` → completes with the Node adapter; `/` prerendered,
  `/search` + `/item/[id]` left on-demand.
- Dev smoke without credentials → `/` and `/search?q=drone` both return HTTP
  200 with the graceful StatusMessage state (no stack trace).

## Compliance notes

- No checkout flow exists: buying happens only through outbound links to
  `itemWebUrl` (`target="_blank" rel="noopener noreferrer"`).
- eBay description HTML is never raw-embedded — it is stripped to plain text
  server-side (`stripHtml`).
- The footer states the site is not affiliated with or endorsed by eBay.
