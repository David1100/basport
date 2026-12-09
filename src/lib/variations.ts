/**
 * Product variations — the full size/color matrix behind a variation
 * listing.
 *
 * Variation listings form an item group: GET
 * /buy/browse/v1/item/get_items_by_item_group?item_group_id=<id> returns
 * every variation as a complete item payload (price, localizedAspects,
 * estimatedAvailabilities). The request reuses the exact token/request
 * machinery of src/lib/ebay.ts — same OAuth token cache, same scope, same
 * error taxonomy; the token cache stays single-sourced there and no extra
 * OAuth scope is needed.
 *
 * buildVariationSummary is a pure aggregator: sizes dedupe by system+value
 * and sort numerically inside each system; colors dedupe by trimmed value;
 * an option counts as in stock when ANY variation of it is in stock; the
 * price range bounds only in-stock variation prices. Every eBay field is
 * treated as potentially absent.
 */

import {
  apiBaseFor,
  asRecord,
  asString,
  deps,
  EbayError,
  fetchJson,
  getToken,
  invalidateToken,
  mapAdditionalImages,
  mapMarketingPrice,
  resolveConfig,
  sanitizeImageUrl,
  searchHeaders,
  type EbayOptions,
  type PriceView,
} from './ebay';
import { mapItemSize, sizeLabel, type SizeSystem, type SizeView } from './size';

const ITEM_GROUP_PATH = '/buy/browse/v1/item/get_items_by_item_group';
const OUT_OF_STOCK = 'OUT_OF_STOCK';

/** One size option across the whole group. */
export interface VariationSize {
  system: SizeSystem;
  value: string;
  inStock: boolean;
}

/** One color option across the whole group. */
export interface VariationColor {
  value: string;
  inStock: boolean;
}

export interface VariationSummary {
  sizes: VariationSize[];
  colors: VariationColor[];
  /** Lowest in-stock variation price, when any in-stock price exists. */
  priceMin?: number;
  /** Highest in-stock variation price, when any in-stock price exists. */
  priceMax?: number;
}

/**
 * One selectable combination of the group: a size × a colorway.
 *
 * The color is ONE compound string per variation ("Core Black / Cloud
 * White / Carbon") — it is a COLORWAY name, not a list of separate colors,
 * so it is never split.
 */
export interface VariationCombination {
  /** The eBay item id of this exact combination. */
  itemId: string;
  /** The US shoe size (the raw aspect value). */
  size: string;
  /** The display label of the size, e.g. "US 9.5". */
  sizeLabel: string;
  /** The compound colorway name, exactly as the seller listed it. */
  colorway: string;
  /** The discounted selling price. */
  price: PriceView | null;
  /** The pre-discount price, when the variation carries a discount. */
  originalPrice?: PriceView;
  /** The discount percentage, as a whole number. */
  discountPercentage?: number;
  /** The amount the discount takes off. */
  discountAmount?: PriceView;
  /** The variation's own photo. */
  imageUrl: string | null;
  /** The variation's own extra photos. */
  additionalImages: string[];
  /**
   * Available = the variation EXISTS in the group. Only an explicit
   * OUT_OF_STOCK marks it unavailable.
   */
  available: boolean;
}

/** One combination the group does NOT have: rendered dimmed, not linked. */
export interface MissingCombination {
  size: string;
  sizeLabel: string;
  colorway: string;
}

export interface VariationMatrix {
  /** Every distinct size of the group, numerically sorted. */
  sizes: Array<{ value: string; label: string }>;
  /** Every distinct colorway of the group. */
  colorways: Array<{ value: string }>;
  /** The combinations the group actually has. */
  combinations: VariationCombination[];
  /** The size × colorway pairs the group does NOT have. */
  missing: MissingCombination[];
  /** Every photo of the group: the group images plus the variations' ones. */
  gallery: string[];
}

/**
 * A variation is out of stock only when eBay explicitly reports the
 * OUT_OF_STOCK availability status; anything else — another status, an
 * empty list, or the field being absent — counts as in stock.
 *
 * The live payload carries the status in `estimatedAvailabilityStatus`
 * ("IN_STOCK" / "OUT_OF_STOCK"); the older `availabilityType` field is
 * accepted too, because some payloads still use it.
 */
function variationInStock(variation: Record<string, unknown>): boolean {
  const availabilities = Array.isArray(variation.estimatedAvailabilities)
    ? variation.estimatedAvailabilities
    : [];
  return !availabilities.some((entry) => {
    const availability = asRecord(entry);
    if (!availability) return false;
    return (
      availability.estimatedAvailabilityStatus === OUT_OF_STOCK ||
      availability.availabilityType === OUT_OF_STOCK
    );
  });
}

/** The aspect named exactly "Color" (case-insensitive), trimmed; null when absent. */
function variationColor(variation: Record<string, unknown>): string | null {
  const aspects = Array.isArray(variation.localizedAspects)
    ? variation.localizedAspects
    : [];
  for (const entry of aspects) {
    const aspect = asRecord(entry);
    if (!aspect) continue;
    const name = typeof aspect.name === 'string' ? aspect.name.trim().toLowerCase() : '';
    if (name !== 'color') continue;
    const value = typeof aspect.value === 'string' ? aspect.value.trim() : '';
    if (value) return value;
  }
  return null;
}

/** Numeric variation price, or null when the value is absent or not a number. */
function variationPrice(variation: Record<string, unknown>): number | null {
  const price = asRecord(variation.price);
  const value = price ? asString(price.value) : null;
  if (!value) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

const SYSTEM_ORDER: readonly SizeSystem[] = ['US', 'EU', 'UK', ''];

/** Numeric sort inside each system (US > EU > UK > generic); junk trails. */
function sortSizes(sizes: VariationSize[]): VariationSize[] {
  const groups = new Map<SizeSystem, VariationSize[]>();
  for (const size of sizes) {
    const group = groups.get(size.system) ?? [];
    group.push(size);
    groups.set(size.system, group);
  }
  const sorted: VariationSize[] = [];
  for (const system of SYSTEM_ORDER) {
    const group = groups.get(system);
    if (!group) continue;
    const numeric: Array<{ size: VariationSize; order: number }> = [];
    const rest: VariationSize[] = [];
    for (const size of group) {
      const numericValue = Number.parseFloat(size.value);
      if (Number.isFinite(numericValue)) numeric.push({ size, order: numericValue });
      else rest.push(size);
    }
    numeric.sort((a, b) => a.order - b.order);
    sorted.push(...numeric.map((entry) => entry.size), ...rest);
  }
  return sorted;
}

/** Aggregate a get_items_by_item_group payload into the display summary. */
export function buildVariationSummary(groupResponse: unknown): VariationSummary {
  const group = asRecord(groupResponse);
  const items = group && Array.isArray(group.items) ? group.items : [];

  const sizeByKey = new Map<string, { size: SizeView; inStock: boolean }>();
  const colorByValue = new Map<string, { value: string; inStock: boolean }>();
  let priceMin: number | undefined;
  let priceMax: number | undefined;

  for (const entry of items) {
    const variation = asRecord(entry);
    if (!variation) continue;
    const inStock = variationInStock(variation);

    // The EXISTING size mapping, applied per variation: primary `size` field
    // first, else localizedAspects (US > EU > UK > generic priority).
    const size = mapItemSize(variation);
    if (size) {
      const key = `${size.system}|${size.value}`;
      const seen = sizeByKey.get(key);
      if (seen) seen.inStock = seen.inStock || inStock;
      else sizeByKey.set(key, { size, inStock });
    }

    const color = variationColor(variation);
    if (color) {
      const seen = colorByValue.get(color);
      if (seen) seen.inStock = seen.inStock || inStock;
      else colorByValue.set(color, { value: color, inStock });
    }

    if (inStock) {
      const price = variationPrice(variation);
      if (price !== null) {
        priceMin = priceMin === undefined ? price : Math.min(priceMin, price);
        priceMax = priceMax === undefined ? price : Math.max(priceMax, price);
      }
    }
  }

  const sizes = sortSizes(
    [...sizeByKey.values()].map((entry) => ({ ...entry.size, inStock: entry.inStock })),
  );
  const colors = [...colorByValue.values()];
  const summary: VariationSummary = { sizes, colors };
  if (priceMin !== undefined) summary.priceMin = priceMin;
  if (priceMax !== undefined) summary.priceMax = priceMax;
  return summary;
}

/**
 * Build the SELECTABLE matrix of a group: every size × colorway combination
 * the seller defined, with the item id of each one, plus the combinations
 * the group does NOT have (rendered dimmed instead of linked).
 *
 * Pure: the caller passes the raw `get_items_by_item_group` payload.
 */
export function buildVariationMatrix(groupResponse: unknown): VariationMatrix {
  const group = asRecord(groupResponse);
  const items = group && Array.isArray(group.items) ? group.items : [];

  const combinations: VariationCombination[] = [];
  const sizeLabels = new Map<string, string>();
  const sizeValues = new Map<string, number>();
  const colorways: string[] = [];
  const gallery: string[] = [];

  const pushImage = (url: string | null): void => {
    if (url && !gallery.includes(url)) gallery.push(url);
  };

  for (const entry of items) {
    const variation = asRecord(entry);
    if (!variation) continue;
    const itemId = asString(variation.itemId);
    if (!itemId) continue;

    const size = mapItemSize(variation);
    const colorway = variationColor(variation);
    const sizeValue = size?.value ?? '';
    const label = size ? sizeLabel(size) : '';

    if (sizeValue) {
      sizeLabels.set(sizeValue, label);
      const numeric = Number.parseFloat(sizeValue);
      sizeValues.set(
        sizeValue,
        Number.isFinite(numeric) ? numeric : Number.MAX_SAFE_INTEGER,
      );
    }
    if (colorway && !colorways.includes(colorway)) colorways.push(colorway);

    const discount = mapMarketingPrice(variation.marketingPrice);
    const additionalImages = mapAdditionalImages(variation.additionalImages);
    const imageUrl = sanitizeImageUrl(asRecord(variation.image)?.imageUrl);
    pushImage(imageUrl);
    for (const image of additionalImages) pushImage(image);

    if (!sizeValue && !colorway) continue;

    combinations.push({
      itemId,
      size: sizeValue,
      sizeLabel: label,
      colorway: colorway ?? '',
      price: (() => {
        const price = asRecord(variation.price);
        const value = price ? asString(price.value) : null;
        const currency = price ? asString(price.currency) : null;
        if (!value && !currency) return null;
        return { value: value ?? '', currency: currency ?? '' };
      })(),
      ...(discount
        ? {
            originalPrice: discount.originalPrice,
            discountPercentage: discount.discountPercentage,
            discountAmount: discount.discountAmount,
          }
        : {}),
      imageUrl,
      additionalImages,
      available: variationInStock(variation),
    });
  }

  // The sizes, numerically sorted the way a shopper reads them.
  const sizes = [...sizeLabels.keys()]
    .sort((a, b) => {
      const left = sizeValues.get(a) ?? Number.MAX_SAFE_INTEGER;
      const right = sizeValues.get(b) ?? Number.MAX_SAFE_INTEGER;
      if (left !== right) return left - right;
      return a.localeCompare(b, 'es-CO', { numeric: true });
    })
    .map((value) => ({ value, label: sizeLabels.get(value) ?? value }));

  // The combinations the group does NOT have: every size × every colorway
  // minus the ones it has. A size the group has no colorway for is not a
  // missing combination — it simply is not offered.
  const present = new Set(combinations.map((c) => `${c.size}|${c.colorway}`));
  const missing: MissingCombination[] = [];
  for (const size of sizes) {
    for (const colorway of colorways) {
      if (present.has(`${size.value}|${colorway}`)) continue;
      missing.push({ size: size.value, sizeLabel: size.label, colorway });
    }
  }

  return { sizes, colorways: colorways.map((value) => ({ value })), combinations, missing, gallery };
}

function variationsFailure(status: number): EbayError {
  if (status === 401) {
    return new EbayError(
      'auth',
      'eBay rejected the variations request (HTTP 401). The access token was not accepted — try again in a moment.',
      401,
    );
  }
  if (status === 429) {
    return new EbayError(
      'rate_limit',
      'eBay is rate limiting variation requests (HTTP 429). Wait a moment and try again.',
      429,
    );
  }
  return new EbayError('api', `The eBay variations request failed (HTTP ${status}).`, status);
}

/**
 * The RAW `get_items_by_item_group` payload of a listing group.
 *
 * The request reuses the exact token/request machinery of src/lib/ebay.ts —
 * same OAuth token cache, same scope, same error taxonomy; the token cache
 * stays single-sourced there and no extra OAuth scope is needed.
 *
 * Exposed so the detail page can derive BOTH the summary (sizes, colors,
 * price range) and the selectable matrix (the item id of every size ×
 * colorway) from a SINGLE upstream request.
 */
export async function fetchVariationGroup(
  groupId: string,
  options: EbayOptions = {},
): Promise<unknown> {
  const normalizedId = typeof groupId === 'string' ? groupId.trim() : '';
  if (!normalizedId) {
    throw new EbayError('not_found', 'This listing has no variation group to load.');
  }

  const config = resolveConfig(options);
  const d = deps(options);
  const token = await getToken(config, d);
  const url = `${apiBaseFor(config.apiEnv)}${ITEM_GROUP_PATH}?item_group_id=${encodeURIComponent(normalizedId)}`;

  let payload: unknown;
  try {
    payload = await fetchJson(
      url,
      { headers: searchHeaders(config, token) },
      d,
      variationsFailure,
    );
  } catch (err) {
    // A rejected token is cached poison — drop it so the next attempt refreshes.
    if (err instanceof EbayError && err.code === 'auth') invalidateToken(config);
    throw err;
  }

  // Same payload-shape guard as getSearchPage: a 200 whose body is not an
  // object is an api error, not an empty summary.
  if (!asRecord(payload)) {
    throw new EbayError('api', 'eBay returned an unexpected payload for this item group.');
  }
  return payload;
}

/**
 * Every variation of a listing group, aggregated for display. Uses the same
 * OAuth token cache and request machinery as search/item (single-sourced in
 * src/lib/ebay.ts) — the current token scope is verified sufficient.
 */
export async function fetchVariations(
  groupId: string,
  options: EbayOptions = {},
): Promise<VariationSummary> {
  const payload = await fetchVariationGroup(groupId, options);
  return buildVariationSummary(payload);
}

/**
 * Every variation of a listing group, as the SELECTABLE matrix (the item id
 * of every size × colorway combination, the ones the group does not have,
 * and the gallery). Same request as fetchVariations, different projection.
 */
export async function fetchVariationMatrix(
  groupId: string,
  options: EbayOptions = {},
): Promise<VariationMatrix> {
  const payload = await fetchVariationGroup(groupId, options);
  return buildVariationMatrix(payload);
}
