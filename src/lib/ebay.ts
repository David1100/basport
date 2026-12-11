/**
 * eBay Browse API client — server-side only.
 *
 * Credentials are read from the server environment (import.meta.env in Astro
 * frontmatter / server modules, with process.env as a runtime fallback). This
 * module is never imported by client-side code: the only JavaScript that ships
 * to the browser is Astro's ClientRouter runtime.
 *
 * Design notes:
 * - fetchFn/nowFn are injectable so tests can fake time and transport.
 * - The OAuth application token is cached at module level and reused until
 *   expires_in minus a five-minute safety margin.
 * - Every eBay response field is treated as potentially absent; summaries are
 *   mapped into strict view models with defensive fallbacks.
 */

import { extractSizeFromTitle, mapItemSize, type SizeView } from './size';
import { brandFromTitle } from './stores';
import {
  mergeDistributions,
  parseAspectDistributions,
  sortItemsByPrice,
  type AspectDistribution,
  type SortOption,
} from './filters';

const OAUTH_SCOPE = 'https://api.ebay.com/oauth/api_scope';
const TOKEN_PATH = '/identity/v1/oauth2/token';
const SEARCH_PATH = '/buy/browse/v1/item_summary/search';
const ITEM_PATH = '/buy/browse/v1/item';

const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const DEFAULT_TOKEN_TTL_SECONDS = 7200;
const DEFAULT_SEARCH_LIMIT = 24;
const SEARCH_LIMIT_MAX = 200;
const SEARCH_OFFSET_MAX = 10_000;

export type FetchFn = typeof fetch;
export type NowFn = () => number;

export type EbayErrorCode =
  | 'config'
  | 'auth'
  | 'rate_limit'
  | 'not_found'
  | 'api'
  | 'network';

/** Typed error surfaced to pages; pages catch it into a StatusMessage. */
export class EbayError extends Error {
  readonly code: EbayErrorCode;
  readonly status?: number;

  constructor(code: EbayErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'EbayError';
    this.code = code;
    this.status = status;
  }
}

export interface EbayEnvConfig {
  clientId: string;
  clientSecret: string;
  marketplaceId: string;
  apiEnv: 'production' | 'sandbox';
}

export interface EbayOptions extends Partial<EbayEnvConfig> {
  fetchFn?: FetchFn;
  nowFn?: NowFn;
}

/**
 * The root "Clothing, Shoes & Accessories" category. Browsing it WITHOUT a
 * keyword returns everything the scoped stores sell (19,592 listings in the
 * live probe) — shoes, apparel and accessories — instead of only what a
 * keyword like "sneakers" matches. Live-verified against the Browse API.
 */
export const ALL_STORE_CATEGORY_ID = '11450';

export interface SearchOptions extends EbayOptions {
  /** Keyword. Empty/absent is allowed ONLY together with `categoryIds`. */
  q?: string;
  /**
   * Category ids to browse instead of (or together with) a keyword. A
   * category-only request is how the whole store catalogue is listed.
   */
  categoryIds?: string[];
  limit?: number;
  offset?: number;
  /**
   * Seller usernames to scope the search to, passed through verbatim by the
   * caller. Pages must only ever pass canonical allowlist values (see
   * src/lib/sellers.ts). Empty/absent → no seller filter at all.
   */
  sellers?: string[];
  /**
   * A ready-made `aspect_filter` value, e.g.
   * `categoryId:15709,US Shoe Size:{9.5}`. The category id is REQUIRED:
   * without it eBay ignores the whole filter and silently returns the
   * unfiltered total. The aspect filter is CASE-SENSITIVE, so the values
   * must come from eBay's own refinement distribution.
   */
  aspectFilter?: string;
  /**
   * The eBay-side sort. Only `newlyListed` is ever sent upstream: eBay
   * IGNORES `price_asc`/`price_desc` whenever a `filter` is present, so the
   * price orders are applied server-side instead (see getSearchPageSorted).
   */
  sort?: 'newlyListed';
}

export interface PriceView {
  value: string;
  currency: string;
}

/**
 * The discount eBay reports in `marketingPrice`.
 *
 * The live payload carries it on the search summary, on the item detail AND
 * on every variation of a group:
 * `{ originalPrice: {value,currency}, discountPercentage: "53.0",
 *    discountAmount: {value,currency}, priceTreatment: "LIST_PRICE" }`.
 *
 * The storefront used to read only `price`, so a discounted listing looked
 * like a full-price one — the bug the customer reported.
 */
export interface DiscountView {
  /** The list price the item had before the discount. */
  originalPrice: PriceView;
  /** The discount, as a whole number: "53.0" → 53. */
  discountPercentage: number;
  /** How much the discount takes off, in the listing's currency. */
  discountAmount: PriceView;
}

export interface SearchItemView {
  id: string;
  title: string;
  price: PriceView | null;
  imageUrl: string | null;
  itemWebUrl: string | null;
  condition: string | null;
  itemLocation: string | null;
  sellerName: string | null;
  /** The product brand derived from the title ("adidas", "PUMA"…). '' when unknown. */
  brand: string;
  shipping: PriceView | null;
  quantity: number | null;
  /**
   * Shoe size for display: derived from the listing title on search
   * summaries (no size aspect exists there) and from the documented size
   * aspects on the item detail payload. Absent when nothing is found.
   */
  size?: SizeView;
  /**
   * Item-group id for variation listings: the literal `itemGroupId` field
   * when the payload carries one, else the `item_group_id` query parameter
   * inside `itemGroupHref` (never path-split). The detail page uses it to
   * load the full size/color matrix of the group.
   */
  itemGroupId?: string;
  /** The pre-discount price. Absent when the listing has no discount. */
  originalPrice?: PriceView;
  /** The discount percentage, as a whole number. Absent without a discount. */
  discountPercentage?: number;
  /** The amount the discount takes off. Absent without a discount. */
  discountAmount?: PriceView;
  /**
   * The gallery of the listing: the item's own additional images. The
   * detail page adds the group's images to it.
   */
  additionalImages?: string[];
}

export interface SearchResult {
  total: number;
  items: SearchItemView[];
  /**
   * How many items the server-side price sort actually ordered. Null when
   * the order was delegated to eBay (relevance / newly listed) and no wide
   * window was fetched. The page uses it to be honest about the cap: the
   * price order covers this many results, not the whole catalogue.
   */
  sortedWindow?: number | null;
  /**
   * True when the requested page lies beyond the sorted window, so the
   * page can say the order is capped instead of pretending to cover the
   * whole catalogue.
   */
  windowExhausted?: boolean;
}

export interface AspectView {
  /** Aspect name exactly as eBay sent it (seller language, untranslated). */
  name: string;
  /** Aspect value as the seller listed it — seller data, never translated. */
  value: string;
}

export interface ItemDetailView extends SearchItemView {
  /** Description with all HTML stripped — never render raw eBay HTML. */
  descriptionText: string | null;
  /**
   * Curated characteristics from the item's localizedAspects (Brand, Color,
   * Style, Material, Gender, Department, Size Type, Width) for the facts
   * list. Size aspects are excluded on purpose — the dedicated size
   * mapping already covers them and would duplicate the Talla fact.
   */
  aspects: AspectView[];
}

export interface TokenRequest {
  url: string;
  init: RequestInit;
}

export interface CachedToken {
  token: string;
  /** Absolute epoch ms at which the token expires (now + expires_in * 1000). */
  expiresAt: number;
}

export interface StatusNotice {
  title: string;
  detail: string;
}

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */

/** Browse API host per environment. */
export function apiBaseFor(apiEnv: EbayEnvConfig['apiEnv']): string {
  return apiEnv === 'sandbox' ? 'https://api.sandbox.ebay.com' : 'https://api.ebay.com';
}

function envValue(key: string): string | undefined {
  // import.meta.env is typed/known at build time in Astro; the cast keeps this
  // module usable from plain Node (vitest) where env keys are simply absent.
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const fromMeta = metaEnv?.[key];
  if (typeof fromMeta === 'string' && fromMeta.trim().length > 0) return fromMeta;
  const fromProcess =
    typeof process !== 'undefined' ? process.env?.[key] : undefined;
  if (typeof fromProcess === 'string' && fromProcess.trim().length > 0) return fromProcess;
  return undefined;
}

/**
 * Merge explicit overrides over server env. Missing or empty credentials
 * throw a typed config error that pages catch into a StatusMessage.
 */
export function resolveConfig(options: EbayOptions = {}): EbayEnvConfig {
  const clientId = options.clientId ?? envValue('EBAY_CLIENT_ID');
  const clientSecret = options.clientSecret ?? envValue('EBAY_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    throw new EbayError(
      'config',
      'eBay credentials are not configured. Set EBAY_CLIENT_ID and EBAY_CLIENT_SECRET (see .env.example).',
    );
  }
  const apiEnv =
    (options.apiEnv ?? envValue('EBAY_ENV') ?? 'production') === 'sandbox'
      ? 'sandbox'
      : 'production';
  const marketplaceId =
    options.marketplaceId ?? envValue('EBAY_MARKETPLACE_ID') ?? 'EBAY_US';
  return { clientId, clientSecret, marketplaceId, apiEnv };
}

/**
 * Parse EBAY_SELLERS (comma-separated seller usernames) into the store
 * allowlist: trimmed, empty entries dropped, given order preserved.
 * Absent or empty → [] meaning "no restriction": search the whole
 * marketplace exactly as before this option existed.
 */
export function allowedSellers(): string[] {
  const raw = envValue('EBAY_SELLERS');
  if (!raw) return [];
  return raw
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

/* ------------------------------------------------------------------ */
/* Low-level request/response builders (exposed for tests)             */
/* ------------------------------------------------------------------ */

function toBase64(value: string): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(value, 'utf8').toString('base64');
  return btoa(value);
}

export function buildTokenRequest(config: EbayEnvConfig): TokenRequest {
  return {
    url: `${apiBaseFor(config.apiEnv)}${TOKEN_PATH}`,
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${toBase64(`${config.clientId}:${config.clientSecret}`)}`,
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: OAUTH_SCOPE,
      }).toString(),
    },
  };
}

export function parseTokenResponse(payload: unknown, now: number): CachedToken {
  const accessToken =
    typeof payload === 'object' && payload !== null
      ? (payload as Record<string, unknown>).access_token
      : undefined;
  const token = typeof accessToken === 'string' ? accessToken : '';
  if (!token.trim()) {
    throw new EbayError('api', 'eBay returned a token response without an access token.');
  }
  const rawExpiresIn =
    typeof payload === 'object' && payload !== null
      ? (payload as Record<string, unknown>).expires_in
      : undefined;
  const expiresIn =
    typeof rawExpiresIn === 'number' && Number.isFinite(rawExpiresIn) && rawExpiresIn > 0
      ? rawExpiresIn
      : DEFAULT_TOKEN_TTL_SECONDS;
  return { token, expiresAt: now + expiresIn * 1000 };
}

function clampInt(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** Category ids are numeric strings; anything else is dropped. */
export function normalizeCategoryIds(categoryIds: readonly string[] | undefined): string[] {
  return (categoryIds ?? [])
    .map((id) => id.trim())
    .filter((id) => /^\d+$/.test(id));
}

export function buildSearchUrl(
  config: EbayEnvConfig,
  query: {
    q?: string;
    categoryIds?: string[];
    limit?: number;
    offset?: number;
    sellers?: string[];
    aspectFilter?: string;
    sort?: 'newlyListed';
  },
): string {
  const limit = clampInt(query.limit, 1, SEARCH_LIMIT_MAX, DEFAULT_SEARCH_LIMIT);
  const offset = clampInt(query.offset, 0, SEARCH_OFFSET_MAX, 0);
  const params: string[] = [];
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  if (q) params.push(`q=${encodeURIComponent(q)}`);
  const categoryIds = normalizeCategoryIds(query.categoryIds);
  if (categoryIds.length > 0) params.push(`category_ids=${categoryIds.join(',')}`);
  params.push(`limit=${limit}`, `offset=${offset}`);
  let url = `${apiBaseFor(config.apiEnv)}${SEARCH_PATH}?${params.join('&')}`;
  // Documented Browse API seller filter, kept raw on purpose: eBay's examples
  // show `filter=sellers:{a|b}` with braces/pipe unescaped in the query
  // component, and the WHATWG URL query percent-encode set leaves them alone.
  // Callers only ever pass canonical allowlist usernames here.
  const sellers = (query.sellers ?? []).filter((name) => name.trim().length > 0);
  if (sellers.length > 0) url += `&filter=sellers:{${sellers.join('|')}}`;
  // The aspect filter carries the category id and the aspect value; the
  // braces and the colon stay raw for the same reason as the seller filter.
  const aspectFilter = typeof query.aspectFilter === 'string' ? query.aspectFilter.trim() : '';
  if (aspectFilter) url += `&aspect_filter=${encodeURIComponent(aspectFilter)}`;
  // Only `newlyListed` is ever sent: eBay ignores the price sorts when a
  // filter is present, so the price orders are applied server-side.
  if (query.sort === 'newlyListed') url += '&sort=newlyListed';
  return url;
}

/* ------------------------------------------------------------------ */
/* Transport with typed failures                                       */
/* ------------------------------------------------------------------ */

export interface Deps {
  fetchFn: FetchFn;
  now: () => number;
}

export function deps(options: EbayOptions): Deps {
  return {
    fetchFn: options.fetchFn ?? globalThis.fetch,
    now: options.nowFn ?? Date.now,
  };
}

export async function fetchJson(
  url: string,
  init: RequestInit,
  d: Deps,
  describeFailure: (status: number) => EbayError,
): Promise<unknown> {
  let response: Response;
  try {
    response = await d.fetchFn(url, init);
  } catch (err) {
    if (err instanceof EbayError) throw err;
    throw new EbayError(
      'network',
      'Could not reach eBay. Check the server connection and try again.',
    );
  }
  if (!response.ok) throw describeFailure(response.status);
  try {
    return await response.json();
  } catch {
    throw new EbayError(
      'api',
      `eBay returned invalid JSON (HTTP ${response.status}).`,
      response.status,
    );
  }
}

function tokenFailure(status: number): EbayError {
  if (status === 401) {
    return new EbayError(
      'auth',
      'eBay rejected the credentials (HTTP 401 invalid_client). Production keys cannot call the sandbox API and vice versa — check EBAY_CLIENT_ID, EBAY_CLIENT_SECRET and EBAY_ENV.',
      401,
    );
  }
  if (status === 429) {
    return new EbayError(
      'rate_limit',
      'eBay is rate limiting the token endpoint (HTTP 429). Wait a moment and try again.',
      429,
    );
  }
  return new EbayError('api', `The eBay token request failed (HTTP ${status}).`, status);
}

function searchFailure(status: number): EbayError {
  if (status === 401) {
    return new EbayError(
      'auth',
      'eBay rejected the search request (HTTP 401). The access token was not accepted — try again in a moment.',
      401,
    );
  }
  if (status === 429) {
    return new EbayError(
      'rate_limit',
      'eBay is rate limiting search requests (HTTP 429). Wait a moment and try again.',
      429,
    );
  }
  return new EbayError('api', `The eBay search request failed (HTTP ${status}).`, status);
}

function itemFailure(status: number): EbayError {
  if (status === 404) {
    return new EbayError('not_found', 'This listing is no longer available on eBay.', 404);
  }
  if (status === 401) {
    return new EbayError(
      'auth',
      'eBay rejected the item request (HTTP 401). The access token was not accepted — try again in a moment.',
      401,
    );
  }
  if (status === 429) {
    return new EbayError(
      'rate_limit',
      'eBay is rate limiting item requests (HTTP 429). Wait a moment and try again.',
      429,
    );
  }
  return new EbayError('api', `The eBay item request failed (HTTP ${status}).`, status);
}

/* ------------------------------------------------------------------ */
/* OAuth application token (module-level cache)                        */
/* ------------------------------------------------------------------ */

const tokenCache = new Map<string, CachedToken>();

function cacheKeyFor(config: EbayEnvConfig): string {
  return `${config.apiEnv}:${config.clientId}`;
}

export async function getToken(config: EbayEnvConfig, d: Deps): Promise<string> {
  const cacheKey = cacheKeyFor(config);
  const now = d.now();
  const cached = tokenCache.get(cacheKey);
  // Reuse the token until expires_in minus the five-minute safety margin.
  if (cached && now < cached.expiresAt - TOKEN_REFRESH_MARGIN_MS) return cached.token;
  const request = buildTokenRequest(config);
  const payload = await fetchJson(request.url, request.init, d, tokenFailure);
  const entry = parseTokenResponse(payload, now);
  tokenCache.set(cacheKey, entry);
  return entry.token;
}

export function invalidateToken(config: EbayEnvConfig): void {
  tokenCache.delete(cacheKeyFor(config));
}

/* ------------------------------------------------------------------ */
/* Defensive response mapping                                          */
/* ------------------------------------------------------------------ */

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

export function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function asPrice(value: unknown): PriceView | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const priceValue = asString(rec.value);
  const currency = asString(rec.currency);
  if (!priceValue && !currency) return null;
  return { value: priceValue ?? '', currency: currency ?? '' };
}

function asShipping(value: unknown): PriceView | null {
  if (!Array.isArray(value)) return null;
  const first = asRecord(value[0]);
  return first ? asPrice(first.shippingCost) : null;
}

function asQuantity(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * The `marketingPrice` block of a listing, or null when the listing has no
 * discount. Every field is treated as potentially absent: a marketingPrice
 * without a usable original price or percentage is NOT a discount, so the
 * storefront renders the plain price instead of inventing one.
 */
export function mapMarketingPrice(value: unknown): DiscountView | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const originalPrice = asPrice(rec.originalPrice);
  if (!originalPrice) return null;
  const rawPercentage = rec.discountPercentage;
  const percentage =
    typeof rawPercentage === 'number'
      ? rawPercentage
      : typeof rawPercentage === 'string' && rawPercentage.trim().length > 0
        ? Number(rawPercentage.trim())
        : NaN;
  if (!Number.isFinite(percentage) || percentage <= 0) return null;
  const discountAmount = asPrice(rec.discountAmount);
  if (!discountAmount) return null;
  return { originalPrice, discountPercentage: Math.round(percentage), discountAmount };
}

/**
 * Repair a malformed image URL.
 *
 * Some sellers (notably the official adidas store) publish listings whose
 * `image.imageUrl` repeats the file name at the end of the path, e.g.
 *   …/ID8754_00_plp_standard.jpgID8754_00_plp_standard.jpg
 * That URL 404s, so the product shows up without a photo. When the trailing
 * segment repeats the previous file name, the first one is the real file.
 */
export function sanitizeImageUrl(value: unknown): string | null {
  const url = asString(value);
  if (!url) return null;

  // The repeated file name may be glued to another name ("a.jpgID8754_x.jpg"),
  // so compare against the LAST path segment instead of the whole URL.
  const withoutQuery = url.split(/[?#]/)[0] ?? url;
  const segments = withoutQuery.split('/');
  const file = segments[segments.length - 1] ?? '';
  const extension = file.match(/\.(jpe?g|png|webp|gif|avif)$/i)?.[1];
  if (!extension) return url;

  // Strip the extension and look for a duplicated chunk inside the stem.
  const stem = file.slice(0, -extension.length);
  const inner = stem.match(/^(.*?\.(?:jpe?g|png|webp|gif|avif))(.*)$/i);
  if (inner) {
    const first = inner[1];
    const second = inner[2];
    // "a.jpg" + "a." → the tail repeats the head (the extension was already
    // stripped from the stem, so the tail carries it without the dot).
    if (second.length > 0 && `${second}${extension}` === first) {
      segments[segments.length - 1] = first;
      return segments.join('/');
    }
    // The stem itself may repeat without an inner extension:
    // "ID8754_00_plp_standardID8754_00_plp_standard".
    const half = Math.floor(stem.length / 2);
    if (stem.length % 2 === 0 && stem.slice(0, half) === stem.slice(half)) {
      segments[segments.length - 1] = `${stem.slice(0, half)}${extension}`;
      return segments.join('/');
    }
    return url;
  }
  return url;
}

/**
 * The listing's origin as a readable line, e.g. "Spartanburg, South Carolina
 * (EE.UU.)". eBay sends an OBJECT ({city, stateOrProvince, country}), not a
 * string — reading it as a string yields nothing, which is why the detail
 * page used to show "No indicada" for every product.
 */
export function mapItemLocation(value: unknown): string | null {
  if (typeof value === 'string') {
    const text = value.trim();
    return text ? text : null;
  }
  const rec = asRecord(value);
  if (!rec) return null;

  const city = asString(rec.city);
  const region = asString(rec.stateOrProvince);
  const country = asString(rec.country);
  const place = [city, region].filter((part) => part && part.length > 0).join(', ');
  const countryText = country === 'US' ? 'EE.UU.' : country;
  const label = [place, countryText].filter((part) => part && part.length > 0).join(' · ');
  return label.length > 0 ? label : null;
}

/** The image URLs of an `additionalImages` array, in order, deduplicated. */
export function mapAdditionalImages(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const urls: string[] = [];
  for (const entry of value) {
    const url = sanitizeImageUrl(asRecord(entry)?.imageUrl);
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

/**
 * The item_group_id lives in the QUERY string of itemGroupHref (e.g.
 * "…/get_items_by_item_group?item_group_id=158370557168"), never as a path
 * segment — so only the query-parameter form is ever accepted here.
 */
const ITEM_GROUP_ID_PATTERN = /item_group_id=([^&]+)/;

/**
 * Variation group id for an item payload. The live detail payload nests the
 * group under `primaryItemGroup` ({itemGroupId, itemGroupType,
 * itemGroupHref, …}); some payloads carry the fields flat on the item
 * itself. Preference: the literal `itemGroupId` field (nested first, flat
 * fallback), else the `item_group_id` QUERY parameter inside `itemGroupHref`
 * — an id appearing only as a URL path segment or a non-string field never
 * counts.
 */
export function extractItemGroupId(item: unknown): string | undefined {
  const rec = asRecord(item);
  if (!rec) return undefined;
  const group = asRecord(rec.primaryItemGroup) ?? rec;
  const literal = asString(group.itemGroupId);
  if (literal) return literal.trim();
  const href = asString(group.itemGroupHref);
  if (!href) return undefined;
  return ITEM_GROUP_ID_PATTERN.exec(href)?.[1]?.trim() || undefined;
}

/**
 * Curated characteristics for the detail facts list: the display-worthy
 * aspects (Brand, Color, Style, Material, Gender, Department, Size Type,
 * Width), first occurrence of each, names and values left untouched — the
 * page maps the names to Spanish and renders unmapped ones raw. Size
 * aspects are excluded: the dedicated size mapping already covers them.
 */
const CURATED_ASPECT_NAMES: readonly string[] = [
  'brand',
  'color',
  'style',
  'material',
  'gender',
  'department',
  'size type',
  'width',
];

export function mapCuratedAspects(item: unknown): AspectView[] {
  const rec = asRecord(item);
  const raw = rec && Array.isArray(rec.localizedAspects) ? rec.localizedAspects : [];
  const seen = new Set<string>();
  const aspects: AspectView[] = [];
  for (const entry of raw) {
    const aspect = asRecord(entry);
    if (!aspect) continue;
    const name = typeof aspect.name === 'string' ? aspect.name.trim() : '';
    const value = typeof aspect.value === 'string' ? aspect.value.trim() : '';
    const key = name.toLowerCase();
    if (!key || !value || seen.has(key) || !CURATED_ASPECT_NAMES.includes(key)) continue;
    seen.add(key);
    aspects.push({ name, value });
  }
  return aspects;
}

/** Map one eBay itemSummary onto the view model; null when it has no id. */
export function mapSummary(summary: unknown): SearchItemView | null {
  const rec = asRecord(summary);
  if (!rec) return null;
  const id = asString(rec.itemId);
  if (!id) return null;
  const title = asString(rec.title) ?? 'Untitled listing';
  const discount = mapMarketingPrice(rec.marketingPrice);
  const additionalImages = mapAdditionalImages(rec.additionalImages);
  return {
    id,
    title,
    price: asPrice(rec.price),
    imageUrl: sanitizeImageUrl(asRecord(rec.image)?.imageUrl),
    itemWebUrl: asString(rec.itemWebUrl),
    condition: asString(rec.condition),
    itemLocation: mapItemLocation(rec.itemLocation),
    sellerName: asString(asRecord(rec.seller)?.username),
    brand: brandFromTitle(title),
    shipping: asShipping(rec.shippingOptions),
    quantity: asQuantity(rec.estimatedAvailableQuantity),
    size: extractSizeFromTitle(title),
    itemGroupId: extractItemGroupId(rec),
    ...(discount
      ? {
          originalPrice: discount.originalPrice,
          discountPercentage: discount.discountPercentage,
          discountAmount: discount.discountAmount,
        }
      : {}),
    ...(additionalImages.length > 0 ? { additionalImages } : {}),
  };
}

export const searchHeaders = (config: EbayEnvConfig, token: string): HeadersInit => ({
  Authorization: `Bearer ${token}`,
  'X-EBAY-C-MARKETPLACE-ID': config.marketplaceId,
});

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/** One page of Browse search results, server-side. */
export async function getSearchPage(options: SearchOptions): Promise<SearchResult> {
  const q = typeof options.q === 'string' ? options.q.trim() : '';
  const categoryIds = normalizeCategoryIds(options.categoryIds);
  if (!q && categoryIds.length === 0) return { total: 0, items: [] };

  const config = resolveConfig(options);
  const d = deps(options);
  const token = await getToken(config, d);

  const limit = clampInt(options.limit, 1, SEARCH_LIMIT_MAX, DEFAULT_SEARCH_LIMIT);
  const offset = clampInt(options.offset, 0, SEARCH_OFFSET_MAX, 0);
  const url = buildSearchUrl(config, {
    q,
    categoryIds,
    limit,
    offset,
    sellers: options.sellers,
    aspectFilter: options.aspectFilter,
    sort: options.sort,
  });

  const payload = await requestSearch(url, config, d);
  return mapSearchPayload(payload);
}

/** Issue the search request and turn an auth failure into a token reset. */
async function requestSearch(
  url: string,
  config: EbayEnvConfig,
  d: Deps,
): Promise<unknown> {
  let payload: unknown;
  try {
    payload = await fetchJson(
      url,
      { headers: searchHeaders(config, await getToken(config, d)) },
      d,
      searchFailure,
    );
  } catch (err) {
    // A rejected token is cached poison — drop it so the next attempt refreshes.
    if (err instanceof EbayError && err.code === 'auth') invalidateToken(config);
    throw err;
  }
  return payload;
}

/** Map a Browse search payload onto the view model. */
function mapSearchPayload(payload: unknown): SearchResult {
  const rec = asRecord(payload);
  if (!rec) throw new EbayError('api', 'eBay search returned an unexpected payload.');
  const total =
    typeof rec.total === 'number' && Number.isFinite(rec.total) ? rec.total : 0;
  const summaries = Array.isArray(rec.itemSummaries) ? rec.itemSummaries : [];
  const items = summaries
    .map(mapSummary)
    .filter((item): item is SearchItemView => item !== null);
  return { total, items };
}

/**
 * The aspect refinement distributions of a scoped search — the values eBay
 * itself reports for the current scope (brands, US shoe sizes, colors…).
 *
 * IMPORTANT: the Browse API answers a request that carries
 * `fieldgroups=ASPECT_REFINEMENTS` with the refinement container INSTEAD
 * of the item summaries, so this needs its own request. The refinements
 * must also be fetched WITHOUT an aspect filter: with one, eBay reports a
 * degenerate distribution (the filtered size shows a match count of zero).
 */
export async function getRefinements(
  options: SearchOptions,
): Promise<AspectDistribution[]> {
  const q = typeof options.q === 'string' ? options.q.trim() : '';
  const categoryIds = normalizeCategoryIds(options.categoryIds);
  if (!q && categoryIds.length === 0) return [];

  const config = resolveConfig(options);
  const d = deps(options);

  // The API accepts only ONE category per request (multi-category → HTTP
  // 400, live-verified), so several categories are fetched one by one and
  // their distributions merged (counts summed) into the panel's single
  // truthful view of the selection.
  if (categoryIds.length > 1) {
    const lists: AspectDistribution[][] = [];
    for (const categoryId of categoryIds) {
      const url = buildSearchUrl(config, {
        q,
        categoryIds: [categoryId],
        limit: 1,
        offset: 0,
        sellers: options.sellers,
      });
      const payload = await requestSearch(`${url}&fieldgroups=ASPECT_REFINEMENTS`, config, d);
      lists.push(parseAspectDistributions(payload));
    }
    return mergeDistributions(lists);
  }

  const url = buildSearchUrl(config, {
    q,
    categoryIds,
    limit: 1,
    offset: 0,
    sellers: options.sellers,
  });
  const urlWithGroups = `${url}&fieldgroups=ASPECT_REFINEMENTS`;

  const payload = await requestSearch(urlWithGroups, config, d);
  return parseAspectDistributions(payload);
}

/**
 * How many items the server-side price sort covers. eBay caps a single
 * page at 200 items and the sort has to fetch a WIDE window to have
 * something to order, so the window is a deliberate trade-off: the price
 * order is exact for the first N results, not for the whole catalogue.
 */
export const PRICE_SORT_WINDOW = 100;

/** Dedupe items by id, keeping the first occurrence; counts the drops. */
function dedupeById(items: SearchItemView[]): { items: SearchItemView[]; duplicates: number } {
  const seen = new Set<string>();
  const deduped: SearchItemView[] = [];
  let duplicates = 0;
  for (const item of items) {
    if (seen.has(item.id)) {
      duplicates += 1;
      continue;
    }
    seen.add(item.id);
    deduped.push(item);
  }
  return { items: deduped, duplicates };
}

/**
 * A relevance / newly-listed page spanning several categories.
 *
 * eBay only accepts ONE category per request, and there is no global
 * relevance order across categories to delegate to — so each category is
 * fetched (the first `offset + limit` of its own order) and the lists are
 * merged ROUND-ROBIN (first of each, second of each, …), deduped by id
 * keeping the first occurrence, before slicing the requested page. That
 * merge order is an honest approximation, stated here and in the README:
 * it does not fabricate a cross-category relevance ranking eBay never gave.
 *
 * Total: the sum of the category totals minus the duplicates observed in
 * the fetched windows (duplicates beyond those windows are unobservable).
 */
async function getMultiCategoryPage(
  options: SearchOptions & { sort?: SortOption },
  categoryIds: string[],
  sort: SortOption,
): Promise<SearchResult> {
  const limit = clampInt(options.limit, 1, SEARCH_LIMIT_MAX, DEFAULT_SEARCH_LIMIT);
  const offset = clampInt(options.offset, 0, SEARCH_OFFSET_MAX, 0);
  const windowSize = Math.min(offset + limit, SEARCH_LIMIT_MAX);

  const pages: SearchResult[] = [];
  for (const categoryId of categoryIds) {
    pages.push(
      await getSearchPage({
        ...options,
        categoryIds: [categoryId],
        limit: windowSize,
        offset: 0,
        sort: sort === 'nuevos' ? 'newlyListed' : undefined,
      }),
    );
  }

  const seen = new Set<string>();
  const merged: SearchItemView[] = [];
  let duplicates = 0;
  const depth = Math.max(0, ...pages.map((page) => page.items.length));
  for (let index = 0; index < depth; index += 1) {
    for (const page of pages) {
      const item = page.items[index];
      if (!item) continue;
      if (seen.has(item.id)) {
        duplicates += 1;
        continue;
      }
      seen.add(item.id);
      merged.push(item);
    }
  }

  const total = Math.max(
    0,
    pages.reduce((sum, page) => sum + page.total, 0) - duplicates,
  );
  return {
    total,
    items: merged.slice(offset, offset + limit),
    sortedWindow: null,
    windowExhausted: false,
  };
}

/**
 * A page of results with the requested order applied.
 *
 * - `relevancia` and `nuevos` are delegated to eBay unchanged.
 * - `precio_asc` / `precio_desc` are applied SERVER-SIDE: eBay IGNORES
 *   `sort=price_asc|price_desc` whenever a `filter` is present (the seller
 *   filter is ALWAYS present), so the price order is computed here over a
 *   wide window and the requested page is the matching slice of the sorted
 *   array. The result reports how many items the order actually covered
 *   (`sortedWindow`) and whether the requested page fell outside it
 *   (`windowExhausted`), so the page can be honest about the cap.
 */
export async function getSearchPageSorted(
  options: SearchOptions & { sort?: SortOption },
): Promise<SearchResult> {
  const sort = options.sort ?? 'precio_asc';
  const q = typeof options.q === 'string' ? options.q.trim() : '';
  const categoryIds = normalizeCategoryIds(options.categoryIds);
  if (!q && categoryIds.length === 0) return { total: 0, items: [] };

  if (sort !== 'precio_asc' && sort !== 'precio_desc') {
    // Relevance and "newly listed" are eBay's own orders.
    if (categoryIds.length > 1) {
      return getMultiCategoryPage(options, categoryIds, sort);
    }
    const result = await getSearchPage({
      ...options,
      sort: sort === 'nuevos' ? 'newlyListed' : undefined,
    });
    return { ...result, sortedWindow: null, windowExhausted: false };
  }

  const config = resolveConfig(options);
  const d = deps(options);
  const token = await getToken(config, d);

  // Fetch a wide window, then order it here.
  const limit = clampInt(options.limit, 1, SEARCH_LIMIT_MAX, DEFAULT_SEARCH_LIMIT);
  const offset = clampInt(options.offset, 0, SEARCH_OFFSET_MAX, 0);
  const windowSize = Math.min(PRICE_SORT_WINDOW, SEARCH_LIMIT_MAX);

  // Several categories (a product type): the API 400s a multi-category
  // request, so fetch each category's wide window separately (same
  // q/sellers/aspectFilter) and merge. The single-category path below is
  // untouched.
  if (categoryIds.length > 1) {
    const pages: SearchResult[] = [];
    for (const categoryId of categoryIds) {
      const url = buildSearchUrl(config, {
        q,
        categoryIds: [categoryId],
        limit: windowSize,
        offset: 0,
        sellers: options.sellers,
        aspectFilter: options.aspectFilter,
      });
      pages.push(mapSearchPayload(await requestSearch(url, config, d)));
    }
    const { items, duplicates } = dedupeById(pages.flatMap((page) => page.items));
    // Honest total: the sum of the category totals minus the duplicates
    // actually observed in the fetched windows. Duplicates that only exist
    // beyond the fetched windows cannot be observed, so the total remains
    // an approximation — stated here rather than hidden.
    const total = Math.max(
      0,
      pages.reduce((sum, page) => sum + page.total, 0) - duplicates,
    );
    const sorted = sortItemsByPrice(items, sort === 'precio_asc' ? 'asc' : 'desc');
    const windowExhausted = offset + limit > sorted.length && total > sorted.length;
    return {
      total,
      items: sorted.slice(offset, offset + limit),
      sortedWindow: sorted.length,
      windowExhausted,
    };
  }

  const url = buildSearchUrl(config, {
    q,
    categoryIds,
    limit: windowSize,
    offset: 0,
    sellers: options.sellers,
    aspectFilter: options.aspectFilter,
  });

  const payload = await requestSearch(url, config, d);
  const { total, items } = mapSearchPayload(payload);

  const sorted = sortItemsByPrice(items, sort === 'precio_asc' ? 'asc' : 'desc');
  const page = sorted.slice(offset, offset + limit);
  const windowExhausted = offset + limit > sorted.length && total > sorted.length;
  return {
    total,
    items: page,
    sortedWindow: sorted.length,
    windowExhausted,
  };
}

/** One item detail record, server-side. */
export async function getItem(id: string, options: EbayOptions = {}): Promise<ItemDetailView> {
  const normalizedId = typeof id === 'string' ? id.trim() : '';
  if (!normalizedId) {
    throw new EbayError('not_found', 'This listing could not be found.');
  }

  const config = resolveConfig(options);
  const d = deps(options);
  const token = await getToken(config, d);
  const url = `${apiBaseFor(config.apiEnv)}${ITEM_PATH}/${encodeURIComponent(normalizedId)}`;

  let payload: unknown;
  try {
    payload = await fetchJson(
      url,
      { headers: searchHeaders(config, token) },
      d,
      itemFailure,
    );
  } catch (err) {
    if (err instanceof EbayError && err.code === 'auth') invalidateToken(config);
    throw err;
  }

  const rec = asRecord(payload);
  if (!rec) throw new EbayError('api', 'eBay returned an unexpected payload for this item.');
  const mapped = mapSummary(rec);
  if (!mapped) throw new EbayError('api', 'eBay returned an item without an id.');
  const description = asString(rec.description);
  return {
    ...mapped,
    descriptionText: description ? stripHtml(description) : null,
    // Detail pages prefer the documented size aspects (primary `size` field
    // + localizedAspects); the title-derived size — the same conservative
    // extractor the grid uses — is the last resort when aspects are absent.
    size: mapItemSize(rec) ?? extractSizeFromTitle(mapped.title),
    // Curated display characteristics for the facts list; always an array.
    aspects: mapCuratedAspects(rec),
  };
}

/* ------------------------------------------------------------------ */
/* Plain-text helpers                                                  */
/* ------------------------------------------------------------------ */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  rsquo: '\u2019',
  lsquo: '\u2018',
  rdquo: '\u201D',
  ldquo: '\u201C',
  deg: '\u00B0',
  euro: '\u20AC',
  pound: '\u00A3',
  yen: '\u00A5',
  copy: '\u00A9',
  reg: '\u00AE',
  trade: '\u2122',
  middot: '\u00B7',
  bull: '\u2022',
  laquo: '\u00AB',
  raquo: '\u00BB',
};

function safeFromCodePoint(codePoint: number): string {
  if (!Number.isFinite(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return '';
  return String.fromCodePoint(codePoint);
}

/** Strip eBay description HTML down to readable plain text. Never raw-embed. */
export function stripHtml(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|section|table|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      safeFromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => safeFromCodePoint(Number(dec)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp|mdash|ndash|hellip|rsquo|lsquo|rdquo|ldquo|deg|euro|pound|yen|copy|reg|trade|middot|bull|laquo|raquo);/g, (_, name: string) => NAMED_ENTITIES[name] ?? ' ')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ------------------------------------------------------------------ */
/* Display + error helpers used by pages                               */
/* ------------------------------------------------------------------ */

/**
 * The numeric amount of a price view, or null when it carries no usable
 * number.
 *
 * The storefront DISPLAYS the prices in Colombian pesos (see
 * src/lib/currency.ts), but every computation — the server-side price
 * order, the variation price range — runs on this raw USD value. The
 * rounded COP string is NEVER used to compare or to sort anything.
 */
export function priceAmount(price: PriceView | null | undefined): number | null {
  const value = (price?.value ?? '').trim();
  if (!value) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

/**
 * Format a price for display (en-US, currency style) or null when absent.
 *
 * This is the USD path, kept for the places that still need it (the
 * fallback when no exchange rate is available). The COP path lives in
 * src/lib/currency.ts.
 */
export function formatPrice(price: PriceView | null | undefined): string | null {
  const value = (price?.value ?? '').trim();
  if (!value) return null;
  const currency = (price?.currency ?? '').trim();
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return currency ? `${currency} ${value}` : value;
  }
  if (/^[A-Za-z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: currency.toUpperCase(),
      }).format(numeric);
    } catch {
      // Unknown-but-well-formed currency → fall through to the raw form.
    }
  }
  return currency ? `${currency} ${value}` : value;
}

/**
 * Browse API condition strings arrive in English ("New", "Pre-Owned", …).
 * Map the common shoe-store ones onto neutral Spanish for display; anything
 * unknown passes through untouched so no data is invented.
 */
const CONDITION_ES: Record<string, string> = {
  'new': 'Nuevo',
  'like new': 'Como nuevo',
  'new with defects': 'Nuevo con defectos',
  'new with box': 'Nuevo con caja',
  'new without box': 'Nuevo sin caja',
  'new other': 'Nuevo (otro estado)',
  'pre-owned': 'Usado',
  'used': 'Usado',
  'for parts or not working': 'Para repuestos o no funciona',
  'refurbished': 'Reacondicionado',
  'unspecified': 'Sin especificar',
};

/** Spanish condition label, or null when the input is absent/blank. */
export function mapCondition(condition: string | null | undefined): string | null {
  const key = (condition ?? '').trim().toLowerCase();
  if (!key) return null;
  return CONDITION_ES[key] ?? (condition as string).trim();
}

const ERROR_HINTS: Record<EbayErrorCode, string> = {
  config: 'Credentials are read from the server environment (see .env.example).',
  auth: 'Double-check EBAY_CLIENT_ID and EBAY_CLIENT_SECRET, and that EBAY_ENV matches the key set you generated (production vs sandbox).',
  rate_limit: 'eBay throttles busy clients. Wait a moment and try again.',
  not_found: 'The listing may have ended or been removed from the marketplace.',
  api: 'eBay answered with an unexpected response. Try again in a moment.',
  network: 'The server could not reach eBay. Check the connection and try again.',
};

/** Turn any thrown value into a user-facing notice without leaking internals. */
export function explainEbayError(err: unknown): StatusNotice {
  if (err instanceof EbayError) {
    return { title: err.message, detail: ERROR_HINTS[err.code] };
  }
  return { title: 'Something went wrong talking to eBay.', detail: ERROR_HINTS.api };
}
