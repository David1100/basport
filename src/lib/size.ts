/**
 * Shoe-size extraction — pure string/aspect logic with no env or network
 * access, so it is trivially unit-testable.
 *
 * Search summaries (Browse API `item_summary/search`) carry no size aspect,
 * so grid cards derive the size from the listing title with a conservative
 * regex: a number in the 1–22 shoe range must be anchored by a size keyword
 * ("size", "sz", "talla"), a size-system token ("US", "UK", "EU") or a gender
 * word. Bare numbers ("Air Max 90", "$120", "3 stripes") never match.
 *
 * Item detail payloads (GET /buy/browse/v1/item/{id}) expose the documented
 * primary `size` field plus `localizedAspects` ({name, value} pairs). The
 * primary value wins; its system is only attached when a size-system aspect
 * ("US Shoe Size" > "EU Shoe Size" > "UK Shoe Size") quotes the same value —
 * an aspect that names a different scale never relabels the primary number.
 * Without a primary value, the aspects are scanned in that priority order,
 * falling back to an aspect named exactly "Size".
 */

export type SizeSystem = 'US' | 'EU' | 'UK' | '';

export interface SizeView {
  system: SizeSystem;
  value: string;
}

/** Shoe-range number: 1–22 with an optional single decimal digit. */
const NUM = String.raw`(?:1[0-9]|2[0-2]|[1-9])(?:\.\d)?`;
/** Optional separator right after an anchor word. */
const SEP = String.raw`[.:]?`;
/** Whitespace between the anchor and the number. */
const GAP = String.raw`\s*`;
/** The number may be followed by a width letter (9.5W, 10D) or a boundary. */
const TAIL = String.raw`(?:[A-Za-z]|\b)`;

// Order matters: the most specific anchor wins (gender + system > system
// token > size keyword). Named groups keep extraction uniform.
const GENDER_SIZE = new RegExp(
  String.raw`\b(?:women's|men's|womens|mens|women|men)\b${SEP}${GAP}(?:(?<sys>US|UK|EU)\b${SEP}${GAP})?(?<num>${NUM})${TAIL}`,
  'i',
);
const SYSTEM_SIZE = new RegExp(
  String.raw`\b(?<sys>US|UK|EU)\b${SEP}${GAP}(?<num>${NUM})${TAIL}`,
  'i',
);
const KEYWORD_SIZE = new RegExp(
  String.raw`\b(?:size|sz|talla)\b${SEP}${GAP}(?<num>${NUM})${TAIL}`,
  'i',
);

const ANCHORED_PATTERNS = [GENDER_SIZE, SYSTEM_SIZE, KEYWORD_SIZE];
const SYSTEMS: readonly string[] = ['US', 'EU', 'UK'];

/** Collapse "07"/"10.50" noise into canonical number strings ("7"/"10.5"). */
function normalizeNumber(value: string): string {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? String(numeric) : value;
}

/**
 * Derive a shoe size from a listing title. Returns undefined unless a number
 * in the 1–22 range is anchored by a size keyword, system token or gender
 * word — bare numbers are never treated as sizes.
 */
export function extractSizeFromTitle(title: string): SizeView | undefined {
  const text = typeof title === 'string' ? title : '';
  if (!text.trim()) return undefined;
  for (const pattern of ANCHORED_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const rawSystem = (match.groups?.sys ?? '').toUpperCase();
    const system: SizeSystem = SYSTEMS.includes(rawSystem) ? (rawSystem as SizeSystem) : '';
    return { system, value: normalizeNumber(match.groups?.num ?? '') };
  }
  return undefined;
}

/**
 * Derive a shoe size from a full item detail payload: the primary `size`
 * field first, else `localizedAspects` with the US > EU > UK > generic
 * priority. Values are trimmed; empty values are rejected.
 */
export function mapItemSize(detail: unknown): SizeView | undefined {
  const rec =
    typeof detail === 'object' && detail !== null
      ? (detail as Record<string, unknown>)
      : null;
  if (!rec) return undefined;

  let us: string | null = null;
  let eu: string | null = null;
  let uk: string | null = null;
  let generic: string | null = null;

  const aspects = Array.isArray(rec.localizedAspects) ? rec.localizedAspects : [];
  for (const raw of aspects) {
    const aspect =
      typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
    if (!aspect) continue;
    const name = typeof aspect.name === 'string' ? aspect.name.trim().toLowerCase() : '';
    const value = typeof aspect.value === 'string' ? aspect.value.trim() : '';
    if (!name || !value) continue;
    if (name.includes('us shoe size')) {
      us ??= value;
    } else if (name.includes('eu shoe size')) {
      eu ??= value;
    } else if (name.includes('uk shoe size')) {
      uk ??= value;
    } else if (name === 'size') {
      generic ??= value;
    }
  }

  const systemFor = (value: string): SizeSystem =>
    us === value ? 'US' : eu === value ? 'EU' : uk === value ? 'UK' : '';

  const primary = typeof rec.size === 'string' ? rec.size.trim() : '';
  if (primary) return { system: systemFor(primary), value: primary };

  const value = us ?? eu ?? uk ?? generic;
  if (!value) return undefined;
  return { system: systemFor(value), value };
}

/** "US 10.5" or plain "10.5" — the prefix the cards and facts rows print after "Talla". */
export function sizeLabel(size: SizeView): string {
  return size.system ? `${size.system} ${size.value}` : size.value;
}
