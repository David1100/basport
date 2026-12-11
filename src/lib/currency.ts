/**
 * Currency — Colombian pesos for a storefront whose listings are priced in
 * USD.
 *
 * TWO LAYERS, ON PURPOSE:
 *
 * 1. PURE formatters (`formatCop`, `formatUsd`, `formatRate`,
 *    `formatRateDate`, `formatCopRange`) — no env, no network, no clock.
 *    They take the rate as an argument, so every price the UI renders is a
 *    pure function of (amount, rate) and is trivially testable.
 *
 * 2. THE RATE LOADER (`getRate`) — SERVER-SIDE ONLY. It reads the optional
 *    `EXCHANGE_RATE` override from the server environment, otherwise fetches
 *    the free open.er-api.com daily rate, and caches the result in memory
 *    for an hour. It NEVER runs in the browser: the rate service is called
 *    from the page frontmatter (server-side), and the value is baked into
 *    the rendered HTML. `EXCHANGE_RATE` is a non-PUBLIC_ variable on
 *    purpose — a PUBLIC_ one would be inlined into client JS.
 *
 * RESILIENCE: a failing, slow or malformed rate service NEVER breaks a
 * page. The loader degrades in this order:
 *   override → live → cache → fallback (rate 0 → the UI shows USD + a note).
 * Nothing is ever invented: a page without a rate shows the real USD
 * prices and says so.
 *
 * The rate is used for DISPLAY only. Sorting and filtering always run on
 * the real numeric USD value (see src/lib/filters.ts) — never on the
 * rounded COP string — so the order the customer sees stays truthful.
 */
import {
  applyMarkup,
  DEFAULT_MARKUP,
  defaultPricing,
  parseMarkup,
  sellingPrice,
  type PricingMode,
  type PricingOptions,
} from './markup';

export type FetchFn = typeof fetch;
export type NowFn = () => number;

/** Where the rate the page renders came from. */
export type RateSource = 'live' | 'cache' | 'override' | 'fallback';

export interface RateInfo {
  /** Colombian pesos per 1 USD. 0 means "no rate available". */
  rate: number;
  /** The provider's last-update timestamp, when it reported one. */
  updatedAt: string | null;
  source: RateSource;
}

export interface RateOptions {
  /** Injectable transport (tests fake it; production uses global fetch). */
  fetchFn?: FetchFn;
  /** Injectable clock (tests fake time; production uses Date.now). */
  nowFn?: NowFn;
  /**
   * A manual COP-per-USD rate. It WINS over the live fetch (the operator's
   * escape hatch when the rate service is unreachable). Non-positive or
   * non-finite values are ignored.
   */
  overrideRate?: number;
  /**
   * The rate service to call. Defaults to the free daily endpoint; the
   * operator can point the store elsewhere with `EXCHANGE_RATE_URL`.
   */
  endpoint?: string;
}

/** The free, key-less daily rate service (live-verified by the parent). */
export const RATE_ENDPOINT = 'https://open.er-api.com/v6/latest/USD';

/** How long a fetched rate stays fresh in the in-memory cache. */
export const RATE_TTL_MS = 60 * 60 * 1000;

/** The rate request must never hold a page hostage for long. */
export const RATE_TIMEOUT_MS = 8_000;

/** What the UI prints when there is no price at all. */
export const PRICE_PLACEHOLDER = 'Precio a consultar';

/* ------------------------------------------------------------------ */
/* Pure formatters                                                     */
/* ------------------------------------------------------------------ */

/**
 * The es-CO currency formatter. `Intl` separates the symbol from the
 * digits with a NON-BREAKING SPACE (U+00A0) in this locale — "$ 148.515".
 * The store's monochrome type stack wants the tight "$148.515" the
 * Colombian shopper expects, so the separator is squeezed out and the
 * result is normalized to a plain space elsewhere.
 */
const copFormatter = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});

/** "$ 148.515" → "$148.515" (the nbsp between symbol and digits is removed). */
function tightenCurrency(formatted: string): string {
  return formatted.replace(/[\u00a0]/g, '');
}

const usdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
});

const rateFormatter = new Intl.NumberFormat('es-CO', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const MONTHS_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** A usable amount: a finite, non-negative number. */
function usableAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** A usable rate: a finite, strictly positive number. */
function usableRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * A USD amount as Colombian pesos, es-CO style: "$148.515" (no cents — COP
 * has none in practice).
 *
 * Returns the neutral placeholder when the amount or the rate is unusable:
 * a price is NEVER invented and never printed as "$NaN".
 */
export function formatCop(amountUsd: number, rate: number): string {
  if (!usableAmount(amountUsd) || !usableRate(rate)) return PRICE_PLACEHOLDER;
  const amountCop = amountUsd * rate;
  if (!Number.isFinite(amountCop)) return PRICE_PLACEHOLDER;
  return tightenCurrency(copFormatter.format(Math.round(amountCop)));
}

/**
 * A USD amount in the USD style ("$42.32") — the fallback path when no rate
 * is available.
 */
export function formatUsd(amount: number): string {
  if (!usableAmount(amount)) return PRICE_PLACEHOLDER;
  return usdFormatter.format(amount);
}

/**
 * The rate as a short es-CO number: "3.509" (thousands separator, up to
 * three decimals). An empty string when the rate is unusable — the caller
 * then omits the rate from the note instead of printing "0".
 */
export function formatRate(rate: number): string {
  if (!usableRate(rate)) return '';
  return rateFormatter.format(rate);
}

/**
 * The provider's date as a short es-CO date: "9 de diciembre de 2026".
 * Accepts the RFC-1123 form the provider sends ("Wed, 09 Dec 2026 00:02:32
 * +0000") and ISO 8601. An empty string when the date is absent or
 * unparseable.
 */
export function formatRateDate(isoLike: string): string {
  const raw = (isoLike ?? '').trim();
  if (!raw) return '';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return '';
  const day = parsed.getUTCDate();
  const month = MONTHS_ES[parsed.getUTCMonth()];
  const year = parsed.getUTCFullYear();
  if (!month) return '';
  return `${day} de ${month} de ${year}`;
}

/**
 * A COP price range: "$73.696 – $98.261". A single value prints as one
 * price. Null when a bound is missing or the rate is unusable.
 *
 * The markup applies to both bounds, so the range shows the selling prices.
 */
export function formatCopRange(
  minUsd: number | null,
  maxUsd: number | null,
  rate: number,
  markup = 0,
  pricing?: PricingOptions,
): string | null {
  if (minUsd === null || maxUsd === null) return null;
  if (!usableRate(rate)) return null;

  const sell = (usd: number): number => {
    if (pricing && pricing.mode === 'fixed') {
      return sellingPrice(usd * rate, pricing, markup) / rate;
    }
    return pricing
      ? sellingPrice(usd, pricing, markup)
      : applyMarkup(usd, markup);
  };

  const low = formatCop(sell(minUsd), rate);
  const high = formatCop(sell(maxUsd), rate);
  if (low === PRICE_PLACEHOLDER || high === PRICE_PLACEHOLDER) return null;
  if (minUsd === maxUsd) return low;
  return `${low} – ${high}`;
}

/* ------------------------------------------------------------------ */
/* The one price formatter the UI uses                                 */
/* ------------------------------------------------------------------ */

/** The shape of a listing price, structurally (no import cycle). */
export interface PriceLike {
  value?: string | null;
  currency?: string | null;
}

/**
 * The price of a listing, in the currency the store displays.
 *
 * With a rate: Colombian pesos ("$148.514"). Without one: the real USD
 * price ("$42.32" — the en-US USD style) so the customer still sees the
 * real figure instead of an empty price.
 *
 * The conversion always happens on the NUMERIC USD value, never on a
 * rounded string, so the displayed pesos are exact to the peso.
 *
 * `markup` is the operator's profit margin (see src/lib/markup.ts): the
 * selling price is the cost plus that margin, so the customer pays for the
 * international shipping and the business. A markup of 0 leaves the price
 * untouched.
 */
export function formatPriceForDisplay(
  price: PriceLike | null | undefined,
  rate: number,
  markup = 0,
  pricing?: PricingOptions,
): string {
  const raw = (price?.value ?? '').trim();
  if (!raw) return PRICE_PLACEHOLDER;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return PRICE_PLACEHOLDER;

  // The fixed-gain mode works in COP (cost + shipping + target profit), so
  // the USD cost is converted FIRST and the result converted back for the
  // display. Without a rate there is no way to price a fixed gain, so the
  // percentage markup applies.
  if (pricing && pricing.mode === 'fixed' && usableRate(rate)) {
    const costCop = numeric * rate;
    const sellingCop = sellingPrice(costCop, pricing, markup);
    return formatCop(sellingCop / rate, rate);
  }

  const selling = pricing
    ? sellingPrice(numeric, pricing, markup)
    : applyMarkup(numeric, markup);
  if (usableRate(rate)) {
    const cop = formatCop(selling, rate);
    return cop === PRICE_PLACEHOLDER ? formatUsd(selling) : cop;
  }
  return formatUsd(selling);
}

/* ------------------------------------------------------------------ */
/* Provider payload                                                    */
/* ------------------------------------------------------------------ */

/**
 * Read the COP rate out of the provider payload, or null when the payload
 * is malformed / has no usable COP rate. The provider answers
 * `{ result: "success", base_code: "USD", time_last_update_utc, rates: { COP, … } }`.
 */
export function parseRatePayload(payload: unknown): { rate: number; updatedAt: string | null } | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const rec = payload as Record<string, unknown>;
  const rates = rec.rates;
  if (typeof rates !== 'object' || rates === null) return null;
  const raw = (rates as Record<string, unknown>).COP;
  const rate = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  if (!usableRate(rate)) return null;
  const updatedAt =
    typeof rec.time_last_update_utc === 'string' && rec.time_last_update_utc.trim().length > 0
      ? rec.time_last_update_utc.trim()
      : null;
  return { rate, updatedAt };
}

/* ------------------------------------------------------------------ */
/* Server environment                                                  */
/* ------------------------------------------------------------------ */

/**
 * A server-env value. `import.meta.env` carries the build/dev value and
 * `process.env` the runtime one (the same dual read src/lib/ebay.ts uses),
 * so a deployed Node server can change the rate without a rebuild. The
 * cast keeps the module usable from plain Node (vitest), where the env
 * keys are simply absent.
 */
function envValue(key: string): string | undefined {
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const fromMeta = metaEnv?.[key];
  if (typeof fromMeta === 'string' && fromMeta.trim().length > 0) return fromMeta.trim();
  const fromProcess = typeof process !== 'undefined' ? process.env?.[key] : undefined;
  if (typeof fromProcess === 'string' && fromProcess.trim().length > 0) return fromProcess.trim();
  return undefined;
}

/**
 * The manual rate from `EXCHANGE_RATE` (COP per USD), or undefined when it
 * is unset or unusable. SERVER-SIDE ONLY — the name is deliberately not
 * prefixed with PUBLIC_, so Astro never inlines it into client JS.
 */
export function envOverrideRate(raw?: string): number | undefined {
  const value = raw ?? envValue('EXCHANGE_RATE');
  if (value === undefined) return undefined;
  const numeric = Number(value);
  return usableRate(numeric) ? numeric : undefined;
}

/**
 * `EXCHANGE_RATE_COP` — the display switch. When it is explicitly set to a
 * falsy value ("0", "false", "no", "off") the store keeps the USD prices
 * even though a rate is available. Unset → COP display (the default the
 * user asked for).
 */
export function envCopEnabled(raw?: string): boolean {
  const value = raw ?? envValue('EXCHANGE_RATE_COP');
  if (value === undefined) return true;
  const normalized = value.trim().toLowerCase();
  if (normalized === '') return true;
  return !['0', 'false', 'no', 'off'].includes(normalized);
}

/**
 * The profit markup from `PROFIT_MARKUP` (server-side, never PUBLIC_).
 * Unset or unusable → the default markup. See src/lib/markup.ts.
 */
export function envMarkup(raw?: string): number {
  const value = raw ?? envValue('PROFIT_MARKUP');
  return parseMarkup(value) ?? DEFAULT_MARKUP;
}

/**
 * The pricing configuration from the environment:
 *
 *   PRICING_MODE=fixed|percent  (default: fixed — the operator's goal is a
 *                                 constant gain per order)
 *   PROFIT_TARGET=80000         (the gain per order, in COP)
 *   SHIPPING_COST=50000         (the operator's shipping cost per order)
 *   MAX_PRICE_RATIO=3           (the selling price never exceeds 3× the cost)
 */
export function envPricing(): PricingOptions {
  const modeRaw = (envValue('PRICING_MODE') ?? '').trim().toLowerCase();
  const mode: PricingMode = modeRaw === 'percent' ? 'percent' : 'fixed';

  const profitRaw = Number.parseFloat((envValue('PROFIT_TARGET') ?? '').trim());
  const shippingRaw = Number.parseFloat((envValue('SHIPPING_COST') ?? '').trim());
  const ratioRaw = Number.parseFloat((envValue('MAX_PRICE_RATIO') ?? '').trim());

  const defaults = defaultPricing();
  return {
    mode,
    profitTarget:
      Number.isFinite(profitRaw) && profitRaw > 0 ? profitRaw : defaults.profitTarget,
    shippingCost:
      Number.isFinite(shippingRaw) && shippingRaw >= 0 ? shippingRaw : defaults.shippingCost,
    maxRatio:
      Number.isFinite(ratioRaw) && ratioRaw >= 1 ? ratioRaw : defaults.maxRatio,
  };
}

/**
 * `EXCHANGE_RATE_URL` — the rate service the server calls. It exists so
 * the operator can point the store at a mirror or a self-hosted service
 * without a code change (and it is what makes the "rate service down"
 * path testable in a live run). SERVER-SIDE ONLY, like the rate itself:
 * the browser never sees it.
 */
export function envRateEndpoint(raw?: string): string {
  const value = raw ?? envValue('EXCHANGE_RATE_URL');
  return value && value.trim().length > 0 ? value.trim() : RATE_ENDPOINT;
}

/* ------------------------------------------------------------------ */
/* The rate loader (server-side)                                       */
/* ------------------------------------------------------------------ */

interface CachedRate {
  rate: number;
  updatedAt: string | null;
  expiresAt: number;
}

let rateCache: CachedRate | null = null;

/**
 * When the last live attempt FAILED, do not try again before this moment.
 *
 * Without it, a page that resolves the rate twice (the frontmatter for the
 * prices + the footer for the note) would pay the network timeout TWICE
 * when the service is down. The backoff is short (a minute) so a
 * recovered service is picked up quickly.
 */
let failureBackoffUntil = 0;

/** How long a failed live attempt is remembered before a new one is made. */
export const RATE_FAILURE_BACKOFF_MS = 60 * 1000;

/** Drop the in-memory cache (used by the tests and by nothing else). */
export function resetRateCache(): void {
  rateCache = null;
  failureBackoffUntil = 0;
}

/**
 * Fetch the live rate with a timeout. Any failure — network, non-200,
 * malformed body — throws, and the caller falls through to the cache and
 * then to the fallback. It never rejects the page.
 */
async function fetchLiveRate(
  fetchFn: FetchFn,
  now: () => number,
  endpoint: string,
): Promise<CachedRate> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RATE_TIMEOUT_MS);
  try {
    const response = await fetchFn(endpoint, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`The rate service answered with HTTP ${response.status}.`);
    }
    const payload = await response.json();
    const parsed = parseRatePayload(payload);
    if (!parsed) throw new Error('The rate service returned an unexpected payload.');
    return {
      rate: parsed.rate,
      updatedAt: parsed.updatedAt,
      expiresAt: now() + RATE_TTL_MS,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The COP-per-USD rate for this request.
 *
 * Order of precedence:
 *   1. the `EXCHANGE_RATE` override  → source 'override'
 *   2. a live fetch (cached ~1h)     → source 'live'
 *   3. the last cached rate          → source 'cache'
 *   4. nothing                       → source 'fallback' (rate 0 → USD + note)
 */
export async function getRate(options: RateOptions = {}): Promise<RateInfo> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const now = options.nowFn ?? Date.now;

  const override =
    options.overrideRate !== undefined && usableRate(options.overrideRate)
      ? options.overrideRate
      : envOverrideRate();
  if (override !== undefined) {
    return { rate: override, updatedAt: null, source: 'override' };
  }

  // A fresh cache entry answers without touching the network.
  if (rateCache && now() < rateCache.expiresAt) {
    return { rate: rateCache.rate, updatedAt: rateCache.updatedAt, source: 'cache' };
  }

  // The last live attempt failed and the backoff has not expired: answer
  // from the cache (or the fallback) instead of paying the timeout again.
  if (now() < failureBackoffUntil) {
    if (rateCache) {
      return { rate: rateCache.rate, updatedAt: rateCache.updatedAt, source: 'cache' };
    }
    return { rate: 0, updatedAt: null, source: 'fallback' };
  }

  try {
    const live = await fetchLiveRate(fetchFn, now, options.endpoint ?? envRateEndpoint());
    rateCache = live;
    failureBackoffUntil = 0;
    return { rate: live.rate, updatedAt: live.updatedAt, source: 'live' };
  } catch {
    // The service is down or answered nonsense: fall back to the last
    // known rate, and to the USD path when there is none.
    failureBackoffUntil = now() + RATE_FAILURE_BACKOFF_MS;
    if (rateCache) {
      return { rate: rateCache.rate, updatedAt: rateCache.updatedAt, source: 'cache' };
    }
    return { rate: 0, updatedAt: null, source: 'fallback' };
  }
}

/* ------------------------------------------------------------------ */
/* The rate note                                                       */
/* ------------------------------------------------------------------ */

/**
 * The discreet rate note printed under the prices and in the footer.
 *
 * With a rate: "Tasa del día: 1 USD = 3.509 COP · actualizada el 9 de
 * diciembre de 2026".
 * Without one: "Precios en USD — tasa no disponible".
 *
 * Plain text, never a link: the rate service is not part of the store's
 * navigation.
 *
 * `displayRate` is the rate the page actually PRINTS prices with. It can
 * differ from `info.rate` when the operator switched the COP display off
 * (`EXCHANGE_RATE_COP=0`): the store then keeps the USD prices and says
 * so, without pretending the rate is missing.
 */
export function rateNote(info: RateInfo, displayRate?: number): string {
  const shown = displayRate === undefined ? info.rate : displayRate;
  if (!usableRate(shown)) {
    // The rate may exist but be switched off: say which it is.
    if (usableRate(info.rate)) return 'Precios en USD — tasa del día no aplicada';
    return 'Precios en USD — tasa no disponible';
  }
  const rate = formatRate(shown);
  const date = formatRateDate(info.updatedAt ?? '');
  const head = `Tasa del día: 1 USD = ${rate} COP`;
  return date ? `${head} · actualizada el ${date}` : head;
}
