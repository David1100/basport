/**
 * Storefront filters — pure string/array logic with no env or network
 * access, so it is trivially unit-testable.
 *
 * The panel on /search is built from FIVE independent controls (tipo,
 * marca, talla, género, orden). Every value that arrives from the URL is treated
 * as hostile input: it is validated against a fixed set (gender, sort) or
 * against the ALLOWLISTS the caller passes in (the size and brand values
 * eBay itself reported in its refinement distributions for the current
 * scope). Only a validated value is ever forwarded to an eBay request, so
 * a manipulated URL can never reach the upstream API.
 *
 * The three upstream mechanisms (all live-verified against the Browse API):
 *
 * - MARCA → `aspect_filter=categoryId:<id>,Brand:{<exact value>}`. The
 *   aspect filter is CASE-SENSITIVE: `Brand:{ADIDAS}` is silently ignored
 *   and returns the unfiltered total, so the brand values MUST come from
 *   eBay's own refinement distribution (exact casing) and never from a
 *   raw URL string.
 * - TALLA → `aspect_filter=categoryId:<id>,US Shoe Size:{<value>}`. The
 *   category id is REQUIRED: without it eBay ignores the whole filter and
 *   returns the unfiltered total.
 * - GÉNERO → the QUERY TEXT. The `Department` aspect of the shoes
 *   category only carries `Men` and `Not Specified`; `Department:{Women}`
 *   (and Boys/Girls) do not exist there and silently return the FULL
 *   unfiltered total — a filter that looks applied but is not. The
 *   verified narrowing is the query text instead: `mens …` → 6,065,
 *   `womens …` → 4,148, `boys …` → 1,134, `girls …` → 1,077.
 * - ORDEN → `newlyListed` is delegated to eBay; the price orders are
 *   applied SERVER-SIDE (eBay ignores `sort=price_asc|price_desc` when a
 *   filter is present), see `sortItemsByPrice`.
 * - TIPO → the eBay CATEGORY. The Browse API accepts ONLY ONE category per
 *   request (every multi-category `category_ids=a,b` returns HTTP 400,
 *   live-verified), so a type that spans several categories is fetched
 *   category by category and merged server-side (see `categoryIdsForType`
 *   and `getSearchPageSorted` in ebay.ts). `todos` means no type cut: the
 *   whole-store root category 11450, exactly as before this filter.
 */

/** The four gender options of the panel. */
export type GenderFilter = 'hombre' | 'mujer' | 'nino' | 'nina' | 'todos';

/** The four order options of the panel. */
export type SortOption = 'relevancia' | 'precio_asc' | 'precio_desc' | 'nuevos';

/** The product-type options of the panel (calzado / ropa / accesorios). */
export type TypeFilter = 'todos' | 'calzado' | 'ropa' | 'accesorios';

export interface FilterSelection {
  gender: GenderFilter;
  size: string | null;
  brand: string | null;
  sort: SortOption;
  type: TypeFilter;
}

export interface FilterAllowlists {
  /** US Shoe Size values the current scope actually has. */
  sizes?: readonly string[];
  /** Brand values the current scope actually has (exact casing). */
  brands?: readonly string[];
}

/** One refinement value: the label eBay sent plus how many items carry it. */
export interface AspectValue {
  value: string;
  count: number;
}

/** One refinement distribution (an aspect name and its values). */
export interface AspectDistribution {
  name: string;
  values: AspectValue[];
}

const GENDERS: readonly GenderFilter[] = ['hombre', 'mujer', 'nino', 'nina', 'todos'];

const TYPES: readonly TypeFilter[] = ['todos', 'calzado', 'ropa', 'accesorios'];

/**
 * The URL tokens of the sort control → the canonical option.
 *
 * The URL keeps the English tokens (`price_asc`, `price_desc`,
 * `newlyListed`) because they are the ones the storefront already speaks
 * (`sort=newlyListed`), while the code speaks Spanish.
 */
const SORT_TOKENS: Record<string, SortOption> = {
  relevancia: 'relevancia',
  price_asc: 'precio_asc',
  precio_asc: 'precio_asc',
  price_desc: 'precio_desc',
  precio_desc: 'precio_desc',
  newlylisted: 'nuevos',
  nuevos: 'nuevos',
};

/**
 * Default selection: no gender, no size, no brand — and PRICE ASCENDING.
 *
 * The operator asked for the catalogue to always be ordered from the
 * cheapest to the most expensive, so "menor a mayor" is the default view
 * and the URL does not need a `sort` parameter for it. "Relevancia" stays
 * available as an explicit choice.
 */
export function defaultFilters(): FilterSelection {
  return { gender: 'todos', size: null, brand: null, sort: 'precio_asc', type: 'todos' };
}

/** Read one key out of either URLSearchParams or a plain record. */
function readParam(
  source: URLSearchParams | Record<string, string | undefined>,
  key: string,
): string | null {
  if (typeof URLSearchParams !== 'undefined' && source instanceof URLSearchParams) {
    return source.get(key);
  }
  const value = (source as Record<string, string | undefined>)[key];
  return typeof value === 'string' ? value : null;
}

function asTrimmed(value: string | null): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Match a raw URL value against an allowlist, case-insensitively. */
function matchAllowlist(raw: string, allowlist: readonly string[] | undefined): string | null {
  if (!allowlist || allowlist.length === 0) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hit = allowlist.find((candidate) => candidate.toLowerCase() === trimmed.toLowerCase());
  return hit ?? null;
}

/**
 * Parse and validate the filter selection carried by the URL.
 *
 * Unknown values never survive: the gender and the sort come from fixed
 * sets, and the size and the brand must exist in the allowlists the caller
 * passes in (the values eBay itself reported for the current scope). The
 * canonical spelling of the allowlist entry is returned, so the value that
 * reaches eBay is always one eBay itself produced.
 */
export function parseFilters(
  source: URLSearchParams | Record<string, string | undefined>,
  allowlists: FilterAllowlists = {},
): FilterSelection {
  const rawGender = asTrimmed(readParam(source, 'g'));
  const gender = (GENDERS as string[]).includes(rawGender)
    ? (rawGender as GenderFilter)
    : 'todos';

  const rawSort = asTrimmed(readParam(source, 'sort'));
  // No `sort` parameter → the operator's default: cheapest first.
  const sort = rawSort
    ? (SORT_TOKENS[rawSort.toLowerCase()] ?? 'precio_asc')
    : 'precio_asc';

  const rawSize = asTrimmed(readParam(source, 'size'));
  const size = rawSize ? matchAllowlist(rawSize, allowlists.sizes) : null;

  const rawBrand = asTrimmed(readParam(source, 'brand'));
  const brand = rawBrand ? matchAllowlist(rawBrand, allowlists.brands) : null;

  const rawType = asTrimmed(readParam(source, 'tipo')).toLowerCase();
  const type = (TYPES as string[]).includes(rawType) ? (rawType as TypeFilter) : 'todos';

  return { gender, size, brand, sort, type };
}

/**
 * The query text each gender maps to (live-verified against the scoped
 * catalogue: `mens sneakers` → 6,065 · `womens sneakers` → 4,148 ·
 * `boys sneakers` → 1,134 · `girls sneakers` → 1,077).
 *
 * The word REPLACES any gender word already in the query instead of
 * stacking a second one, so switching the gender never produces
 * "mens womens sneakers".
 */
const GENDER_WORDS: Record<Exclude<GenderFilter, 'todos'>, string> = {
  hombre: 'mens',
  mujer: 'womens',
  nino: 'boys',
  nina: 'girls',
};

/** Any gender word this module knows how to replace. */
const GENDER_WORD_PATTERN = /\b(mens?|womens?|boys?|girls?|kids?|unisex)\b/gi;

export function genderQuery(baseQuery: string, gender: GenderFilter): string {
  const base = typeof baseQuery === 'string' ? baseQuery.trim() : '';
  if (gender === 'todos') return base;

  const word = GENDER_WORDS[gender];
  // Strip a gender word the base query already carries, then prepend ours.
  const stripped = base.replace(GENDER_WORD_PATTERN, ' ').replace(/\s+/g, ' ').trim();
  return stripped ? `${word} ${stripped}` : word;
}

/**
 * The eBay category ids each product type spans, narrowed by gender.
 *
 * LIVE-VERIFIED against the Browse API with the three-store seller filter
 * on (totals in parentheses): CALZADO — Men's Shoes 93427 (7,986), Women's
 * Shoes 3034 (7,682), Boys' Shoes 57929, Girls' Shoes 57974, Unisex Kids'
 * Shoes 155202 (2,267), Baby Shoes 147285 (921); ROPA — Men's Clothing 1059
 * (288), Women's Clothing 15724 (203), Unisex Kids' Clothing 155198 (29),
 * Girls' Clothing 11462 (59); ACCESORIOS — Men's Accessories 4250 (137),
 * Women's Accessories 4251 (47), Hats 45230 (29), Bags 52357 (14), Socks
 * 11511 + 175697 (39 + 7), Gloves 2994 + 57277 (4 + 12). `Athletic Shoes`
 * 95672 (4,133) is deliberately NOT part of the calzado union: it overlaps
 * the gender roots and would double-count its listings.
 *
 * A specific gender narrows to that audience's category; `todos` unions the
 * audience roots. `todos` TYPE returns [] — the sentinel for "use the
 * whole-store root category 11450" (see ebay.ts ALL_STORE_CATEGORY_ID).
 *
 * These ids are a FIXED mapping: no URL string ever becomes a category id.
 * Every call returns a fresh, deduped array.
 */
const TYPE_CATEGORY_IDS: Record<Exclude<TypeFilter, 'todos'>, Record<GenderFilter, string[]>> = {
  calzado: {
    hombre: ['93427'],
    mujer: ['3034'],
    nino: ['57929', '155202'],
    nina: ['57974', '155202'],
    todos: ['93427', '3034', '57929', '57974', '155202', '147285'],
  },
  ropa: {
    hombre: ['1059'],
    mujer: ['15724'],
    nino: ['155198'],
    nina: ['11462', '155198'],
    todos: ['1059', '15724', '155198', '11462'],
  },
  accesorios: {
    hombre: ['4250'],
    mujer: ['4251'],
    nino: ['45230', '52357', '11511', '175697', '2994', '57277'],
    nina: ['45230', '52357', '11511', '175697', '2994', '57277'],
    todos: ['4250', '4251', '45230', '52357', '11511', '175697', '2994', '57277'],
  },
};

export function categoryIdsForType(type: TypeFilter, gender: GenderFilter): string[] {
  if (!type || type === 'todos') return [];
  const byGender = TYPE_CATEGORY_IDS[type];
  if (!byGender) return [];
  const ids = byGender[gender] ?? byGender.todos;
  return [...new Set(ids)];
}

/**
 * Sort items by their numeric price. Items without a usable numeric price
 * always trail the priced ones (they cannot be ordered), and the sort is
 * stable, so equal prices keep the order eBay returned them in.
 *
 * The ORDER is always computed on the raw numeric USD value — NEVER on the
 * rounded COP string the storefront displays. The peso figure is a display
 * projection of this number, so ordering by it would tie items whose real
 * prices differ and would make the order the customer sees untruthful.
 */
export function sortItemsByPrice<T extends { price?: { value?: string | null } | null }>(
  items: readonly T[],
  direction: 'asc' | 'desc',
): T[] {
  const numeric = (item: T): number | null => {
    const raw = item.price?.value;
    if (typeof raw !== 'string') return null;
    const value = Number(raw.trim());
    return Number.isFinite(value) ? value : null;
  };

  return items
    .map((item, index) => ({ item, index, value: numeric(item) }))
    .sort((a, b) => {
      // Unpriced items trail both directions.
      if (a.value === null && b.value === null) return a.index - b.index;
      if (a.value === null) return 1;
      if (b.value === null) return -1;
      if (a.value === b.value) return a.index - b.index;
      return direction === 'asc' ? a.value - b.value : b.value - a.value;
    })
    .map((entry) => entry.item);
}

/**
 * Serialize a selection back into the query string the links and the
 * pagination use. Only the ACTIVE filters are emitted, so the default
 * selection produces an empty string.
 */
export function buildFilterParams(filters: FilterSelection): string {
  const params = new URLSearchParams();
  if (filters.gender && filters.gender !== 'todos') params.set('g', filters.gender);
  if (filters.size) params.set('size', filters.size);
  if (filters.brand) params.set('brand', filters.brand);
  if (filters.sort && filters.sort !== 'precio_asc') params.set('sort', sortToken(filters.sort));
  if (filters.type && filters.type !== 'todos') params.set('tipo', filters.type);
  return params.toString();
}

/** The URL token of a sort option (`precio_asc` → `price_asc`). */
export function sortToken(sort: SortOption): string {
  switch (sort) {
    case 'precio_asc':
      return 'price_asc';
    case 'precio_desc':
      return 'price_desc';
    case 'nuevos':
      return 'newlyListed';
    default:
      return 'relevancia';
  }
}

/**
 * Build the `aspect_filter` value of the Browse API:
 * `categoryId:<id>,<Aspect Name>:{<value>}`. The category id is not
 * optional — without it eBay ignores the filter and returns the
 * unfiltered total.
 */
export function aspectFilterParam(
  categoryId: string,
  aspectName: string,
  value: string,
): string | null {
  const category = typeof categoryId === 'string' ? categoryId.trim() : '';
  const name = typeof aspectName === 'string' ? aspectName.trim() : '';
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!category || !name || !raw) return null;
  return `categoryId:${category},${name}:{${raw}}`;
}

/* ------------------------------------------------------------------ */
/* Refinement distributions                                            */
/* ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Read the aspect distributions out of a Browse search payload.
 *
 * The 2026 API renamed the container: the distributions live under
 * `refinement.aspectDistributions` (the older payloads called it
 * `aspectRefinements`). Both are read, so the panel keeps working if
 * eBay ever serves the old shape again.
 */
export function parseAspectDistributions(payload: unknown): AspectDistribution[] {
  const root = asRecord(payload);
  if (!root) return [];

  const container =
    asRecord(root.refinement) ?? asRecord(root.aspectRefinements) ?? null;
  if (!container) return [];

  const raw = Array.isArray(container.aspectDistributions)
    ? container.aspectDistributions
    : [];
  const distributions: AspectDistribution[] = [];
  for (const entry of raw) {
    const dist = asRecord(entry);
    if (!dist) continue;
    const name = asString(dist.localizedAspectName);
    if (!name) continue;
    const rawValues = Array.isArray(dist.aspectValueDistributions)
      ? dist.aspectValueDistributions
      : [];
    const values: AspectValue[] = [];
    for (const rawValue of rawValues) {
      const value = asRecord(rawValue);
      if (!value) continue;
      const label = asString(value.localizedAspectValue);
      const count = value.matchCount;
      if (!label) continue;
      if (typeof count !== 'number' || !Number.isFinite(count)) continue;
      values.push({ value: label, count });
    }
    // A distribution without a single usable value carries no filter
    // option — it is dropped instead of showing an empty group.
    if (values.length === 0) continue;
    distributions.push({ name, values });
  }
  return distributions;
}

/** Find one distribution by name, case-insensitively. */
export function findDistribution(
  distributions: readonly AspectDistribution[],
  name: string,
): AspectDistribution | undefined {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return undefined;
  return distributions.find((dist) => dist.name.trim().toLowerCase() === wanted);
}

/**
 * The refinement values of one distribution, ordered by match count
 * (descending) — the panel shows the strongest matches first. The order is
 * stable for equal counts, so the panel never reorders itself between two
 * identical requests.
 */
export function distributionValues(
  distribution: AspectDistribution | undefined,
): AspectValue[] {
  if (!distribution) return [];
  return distribution.values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => (b.value.count - a.value.count) || (a.index - b.index))
    .map((entry) => entry.value);
}

/**
 * Merge the refinement distributions of several category requests into one.
 *
 * The Browse API accepts only ONE category per request, so a product type
 * spanning several categories is fetched once per category and its
 * distributions merged here: union by aspect name (case-insensitive, the
 * first-seen casing wins), and per value the match counts are SUMMED (also
 * case-insensitive, first-seen casing/order kept). The inputs are never
 * mutated — the result is built from fresh objects.
 */
export function mergeDistributions(lists: AspectDistribution[][]): AspectDistribution[] {
  const merged: AspectDistribution[] = [];
  const byName = new Map<string, AspectDistribution>();
  const valueIndex = new Map<string, Map<string, AspectValue>>();

  for (const list of lists ?? []) {
    for (const dist of list ?? []) {
      if (!dist || typeof dist.name !== 'string' || !dist.name.trim()) continue;
      const nameKey = dist.name.trim().toLowerCase();
      let target = byName.get(nameKey);
      if (!target) {
        target = { name: dist.name, values: [] };
        byName.set(nameKey, target);
        valueIndex.set(nameKey, new Map());
        merged.push(target);
      }
      const valuesByKey = valueIndex.get(nameKey)!;
      for (const entry of dist.values ?? []) {
        if (!entry || typeof entry.value !== 'string' || !entry.value.trim()) continue;
        const valueKey = entry.value.trim().toLowerCase();
        const existing = valuesByKey.get(valueKey);
        if (existing) {
          existing.count += entry.count;
        } else {
          const copy = { value: entry.value, count: entry.count };
          valuesByKey.set(valueKey, copy);
          target.values.push(copy);
        }
      }
    }
  }
  return merged;
}
