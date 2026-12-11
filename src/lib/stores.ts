/**
 * Store display names — pure string logic, no env or network access, so it is
 * trivially unit-testable.
 *
 * eBay seller usernames are machine identifiers ("adidas_official",
 * "official_shoebacca"). Showing them raw in the storefront is unreadable, so
 * the UI renders a readable brand name instead.
 *
 * IMPORTANT: display names are UI-ONLY. The seller filter sent upstream to
 * eBay is ALWAYS the canonical username; the canonical value also stays on
 * the chip as a `title` attribute so the mapping stays traceable.
 */

/**
 * Explicit display names for the storefronts that ship with the project.
 * Keys are the canonical eBay usernames (exact, lowercase).
 */
const STORE_NAMES: Record<string, string> = {
  adidas_official: 'Adidas',
  reebok_official: 'Reebok',
  official_shoebacca: 'Shoebacca',
};

/**
 * Turn an eBay username into a human-readable store name.
 *
 * Explicit map first (exact match), then a prettify fallback so a seller
 * added to the allowlist later still reads well: split on `_`/`-`, drop a
 * trailing "official" token, Title Case the rest and collapse the spaces.
 */
export function storeDisplayName(username: string): string {
  const raw = typeof username === 'string' ? username.trim() : '';
  if (!raw) return '';

  const explicit = STORE_NAMES[raw.toLowerCase()];
  if (explicit) return explicit;

  const tokens = raw
    .split(/[_\-\s]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  // Drop a trailing "official" marker — it is a suffix, not part of the brand.
  if (tokens.length > 1 && tokens[tokens.length - 1].toLowerCase() === 'official') {
    tokens.pop();
  }

  if (tokens.length === 0) return '';

  return tokens
    .map((token) => token.charAt(0).toUpperCase() + token.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Map a list of canonical usernames to readable names, preserving the order
 * of the input (the allowlist order is the storefront order).
 */
export function storeDisplayNames(usernames: string[]): string[] {
  return usernames.map((username) => storeDisplayName(username));
}

/**
 * The product BRAND (adidas, PUMA, Reebok…) — not the seller.
 *
 * The search summary carries no aspect data (no `localizedAspects` on the
 * item summary at all), so the brand is derived from the listing title: the
 * sellers of these stores always lead with the brand ("adidas men ADIZERO
 * EVO SL EXO Shoes", "PUMA …"). Requesting the brand per item would mean
 * one extra request per product on every page — too slow and it risks
 * eBay's rate limit.
 */
const BRAND_NAMES: string[] = [
  'adidas',
  'reebok',
  'puma',
  'nike',
  'new balance',
  'asics',
  'converse',
  'vans',
  'fila',
  'skechers',
  'under armour',
  'diadora',
  'lotto',
  'umbro',
  'salomon',
  'hoka',
  'crocs',
];

/**
 * The brand of a listing, derived from its title. Returns '' when the
 * title does not start with a known brand.
 */
export function brandFromTitle(title: string | null | undefined): string {
  const raw = typeof title === 'string' ? title.trim().toLowerCase() : '';
  if (!raw) return '';

  // The brand leads the title; compare the first words so "adidas men …"
  // matches "adidas" but a mid-title "nike" does not.
  for (const brand of BRAND_NAMES) {
    if (raw === brand) return brand;
    if (raw.startsWith(`${brand} `)) return brand;
  }
  return '';
}
