# Feature: eBay Marketplace Storefront (Astro SPA)

## Objective
A virtual storefront showing live eBay marketplace products (Browse API), built with Astro, component-oriented, SPA-style navigation via ClientRouter over real routed pages, with eBay credentials held only server-side.

## Problem
User wants a virtual store that pulls products from eBay. Credentials must never be exposed to the browser. Navigation must feel like an SPA but keep real pages (router pages).

## Why
User chose the "marketplace vitrina" variant (Browse API, OAuth client credentials) over seller-listings sync. Production or sandbox is configurable via env.

## Scope (authorized)
- Astro 5 project: static output + @astrojs/node adapter; `prerender = false` on dynamic pages only.
- SPA navigation via `<ClientRouter />` in the shared layout (site-wide client-side navigation).
- Pages: `/` (home: hero + SearchBar + category links), `/search` (on-demand, server-rendered results + pagination links), `/item/[id]` (on-demand detail).
- Server-side data fetching in page frontmatter via `src/lib/ebay.ts` (no /api endpoints needed: Astro pages ARE the server; secrets never client-side).
- Components: Layout(+ClientRouter), Header, SearchBar (plain GET form), ProductCard, ProductGrid, Pagination, StatusMessage, Footer.
- `src/lib/ebay.ts`: injectable deps (fetchFn/nowFn) for tests; OAuth token cache honoring expires_in with early refresh; searchItems(); getItem(); summary→view-model mapping.
- vitest unit tests for the lib (TDD RED→GREEN).
- `.env.example` (EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, EBAY_MARKETPLACE_ID=EBAY_US, EBAY_ENV=production|sandbox); `.env` gitignored; graceful StatusMessage when creds missing.
- README with setup and env table.

## Constraints
- No checkout flow: outbound link to `itemWebUrl` only (eBay compliance).
- Marketplace default EBAY_US, configurable; sandbox via EBAY_ENV.
- English UI copy; Windows + Node 24 + npm 11; git repo initialized on branch `feat/ebay-store`.
- No AI attribution in commits; conventional commits.

## Tasks
- [x] T1 scaffold: package.json, astro.config.mjs (node adapter, output static), tsconfig (strict), .gitignore, .env.example; git init + branch feat/ebay-store; npm install
- [x] T2 lib + tests: src/lib/ebay.ts with vitest tests — write tests first, observe RED, implement GREEN (token cache expiry, request building, search params, summary mapping)
- [x] T3 Layout + design system: src/layouts/Layout.astro with <ClientRouter />, src/styles/global.css tokens, fonts, distinctive aesthetic (frontend-design skill)
- [x] T4 Components: Header, SearchBar, ProductCard, ProductGrid, Pagination, StatusMessage, Footer
- [x] T5 Pages: index.astro (static), search.astro (prerender=false), item/[id].astro (prerender=false)
- [x] T6 README + env docs
- [x] T7 verification: npx vitest run, npm run build, dev smoke (/, /search?q= without creds → graceful error)

## Route / trigger evidence
- Substantial (>2 non-trivial files) → delegated direct: one writer worker (subagent).
- Test-first applies to src/lib/ebay.ts (vitest RED→GREEN); markup pages have no runnable RED → structural checks (build + dev smoke).
- Delivery strategy: single-pr (fresh repo, one feature branch, PR creation remains the user's decision).
- Forecast authored lines: ~600 (above the ~400 heuristic; noted, single-pr chosen — no artificial splitting).

## Progress / verification evidence
- Feature doc created before first source write. Route: delegated direct (writer trigger fired: 2+ non-trivial files).
- T1 scaffold — DONE. git init + `git checkout -b feat/ebay-store` ok (branch created). Files: package.json (name the-daily-lot, scripts dev/build/preview/test), astro.config.mjs (output: 'static' + @astrojs/node standalone), tsconfig.json (extends astro/tsconfigs/strict), vitest.config.ts, .gitignore (.env ignored, .env.example kept), .env.example (EBAY_CLIENT_ID/SECRET empty, EBAY_MARKETPLACE_ID=EBAY_US, EBAY_ENV=production). Evidence: `npm install astro@^5.18.2 @astrojs/node@^9.5.5` → added 395 packages; `npm install -D vitest@^5.1.2` → added 17 packages (vitest 5.1.2, engines allow Node ^24 — running Node v24.2.0, npm 11.3.0); `npx astro --version` → astro v5.18.2. Commit: 9696abb
- T2 lib + tests — DONE, TDD RED→GREEN observed. RED (before implementation existed): `npx vitest run` → `Error: Cannot find module '../src/lib/ebay'`, Test Files 1 failed (1), Tests: no tests, exit 1. GREEN (after implementing src/lib/ebay.ts): `npx vitest run` → Tests 20 passed (20), 1 file passed, exit 0. Tests cover: buildSearchUrl (encoding/defaults/sandbox/clamping), buildTokenRequest (POST + form content type + Basic base64 creds + exact scope body), parseTokenResponse (expires_in → absolute expiry, default 7200, rejects empty token), module-level token cache reuse until expires_in − 5 min (fetch-count assertions with injected nowFn/fetchFn), search request headers (Bearer + X-EBAY-C-MARKETPLACE-ID), defensive summary mapping (full/minimal/dropped id), blank-query no-fetch short-circuit, missing-creds typed config error before any request, 401→auth / 429→rate_limit / malformed→api / network wrap, getItem detail (encoded id URL, description HTML stripped to plain text, 404→not_found), stripHtml, formatPrice, explainEbayError. Commit: 0daab2b
- T3 Layout + design system — DONE. Aesthetic direction committed: "classifieds broadsheet" — warm light paper (#f6f1e6) with fixed CSS grain overlay, ink-dark text (#221c13), ONE saturated vermilion accent (#c73e1d) reserved for prices/CTAs/hover, Fraunces display serif × Archivo grotesque × IBM Plex Mono (tabular numerals for every price), hairline newsprint rules, double-rule masthead/footer. Files: src/styles/global.css (tokens, base reset, mobile-native baseline: tap-highlight transparent, 16px input floor, touch-action/user-select on controls only, hover gated behind (hover:hover) and (pointer:fine), :active press feedback, 44px tap targets, safe-area footer padding, stagger .rise utility, ::view-transition crossfade, prefers-reduced-motion kill switch), src/layouts/Layout.astro (meta, viewport-fit=cover, theme-color, Google Fonts preconnect + swap, <ClientRouter /> in head, skip link, Header/Footer slots), src/env.d.ts (typed EBAY_* import.meta.env keys), public/favicon.svg (custom classified-ad mark). Commit: d1552c0
- T4 components — DONE. All seven under src/components/: Header.astro (broadsheet masthead: kicker date lines, centered Fraunces-black brand with vermilion period, mono nav with aria-current, right kicker hidden ≤640px); SearchBar.astro (plain GET form → /search, size hero|compact, 16px+ input, enterkeyhint=search, autocapitalize off, gated hover on submit); ProductCard.astro (never-nested links: photo <a> + title <a> → /item/<encodeURIComponent(id)>, outbound "View on eBay ↗" target=_blank rel=noopener noreferrer, price in mono tabular-nums accent color, condition/shipping ("Free shipping" when cost 0)/seller·location meta, image lazy w/h attrs, hover lift gated); ProductGrid.astro (auto-fill minmax(13.5rem,1fr) grid, stagger --i capped at 11); Pagination.astro (real links preserving q/limit/offset, Prev/Next with rel prev/next, windowed page numbers with gap ellipsis, 44px targets, disabled states as aria-disabled spans); StatusMessage.astro (double-outline boxed notice, tone error|info, role alert|status, detail + slot); Footer.astro (colophon fine print, eBay non-affiliation + outbound ebay.com link, safe-area bottom padding). Commit: 75add6c
- T5 pages — DONE. index.astro (static/prerendered: hero kicker + Fraunces headline with italic vermilion phrase, centered SearchBar, preset keyword links sneakers/lego/vinyl/watches → /search?q=…, three-column "how it works" strip with hairline dividers; no eBay call on the home page); search.astro (prerender=false: q/limit/offset parsed + clamped from Astro.url.searchParams, limit default 24 max 48, offset clamped 0..10000, server-side getSearchPage in frontmatter, result count + showing range, ProductGrid + Pagination preserving q/limit/offset, StatusMessage for empty query / zero results / past-the-end page / any EbayError via explainEbayError); item/[id].astro (prerender=false: decodeURIComponent(Astro.params.id) with malformed-escape fallback, getItem, big photo + title + mono tabular price + facts dl (condition/seller/location/shipping/available) + plain-text description (white-space: pre-line, never raw HTML) + outbound eBay btn + back-to-search, StatusMessage on failure). Commit: b242165
- T6 README + env docs — DONE. README.md: what it is (SPA feel via ClientRouter over real pages, zero custom client JS), server-side credentials story, stack table, quick start (npm install / copy .env.example .env / npm run dev), eBay developer portal key-set guidance (production keys for production, sandbox keys for sandbox; 401 invalid_client on mismatch), full env table (EBAY_CLIENT_ID/SECRET required, EBAY_MARKETPLACE_ID=EBAY_US default, EBAY_ENV=production default), project structure map, scripts table, verification summary, compliance notes (no checkout — outbound itemWebUrl only; description HTML stripped; non-affiliation footer). Commit: f2acd7e
- T7 verification — DONE, all required commands run in foreground/background as specified. Observed results:
  - `npx vitest run` → ✓ tests/ebay.test.ts (20 tests), Test Files 1 passed (1), Tests 20 passed (20), exit 0.
  - `npm run build` → server entrypoint + client built, adapter @astrojs/node; prerendering: `▶ src/pages/index.astro └─ /index.html` (only static route), server routes left on-demand; client bundle = ClientRouter runtime only (15.37 kB / 5.28 kB gzip) → zero custom client JS confirmed; "Server built in 3.04s / Complete!", exit 0.
  - Dev smoke (`npm run dev` background, Node adapter dev server on :4321, no credentials configured): `GET /` → HTTP 200 (27,377 bytes; masthead + presets + ClientRouter runtime present); `GET /search?q=drone` → HTTP 200 (29,036 bytes) with the graceful StatusMessage error state ("credentials are not configured…" + status--error markup), no stack trace, no astro-dev-overlay; bonus `GET /item/v1%7C123%7C0` → HTTP 200 with the same graceful notice. Server stopped afterwards (port 4321 free).
- Final commit (this doc update): recorded in git log as the T7 docs(odd) commit.

## Next step
None — T1..T7 complete on branch feat/ebay-store. Follow-ups that remain the user's decision: supply real EBAY_* credentials in .env (never committed), create the PR, deploy (e.g. `node dist/server/entry.mjs` behind a process manager).
