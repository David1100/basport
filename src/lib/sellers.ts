/**
 * Seller allowlist sanitization — pure string logic with no env or network
 * access, so it is trivially unit-testable.
 *
 * The storefront restricts results to a fixed set of eBay seller stores
 * (the EBAY_SELLERS allowlist). A URL may name a subset via `?sellers=a,b`,
 * but raw URL input is NEVER trusted: this module keeps only values that
 * exist in the allowlist (case-insensitively), maps them back to their
 * canonical spelling, and falls back to the full allowlist whenever the
 * selection is entirely unknown. Values that never passed through
 * here can never reach an eBay request.
 *
 * Semantics of the `sellers` URL parameter:
 * - absent  → NO scope: the whole marketplace is searched (the "Otras
 *   tiendas" entry point). Distinct from "the whole allowlist".
 * - present and valid  → that canonical subset.
 * - present but fully invalid (injection attempt, unknown seller) →
 *   the full allowlist, never raw input and never an error.
 */

/** Parse a comma-separated `sellers` URL value against the allowlist. */
export function parseSellerSelection(
  urlValue: string | null | undefined,
  allowlist: readonly string[],
): string[] {
  const canonical = allowlist.filter((name) => name.trim().length > 0);
  // No restriction configured → no selection; callers search the whole
  // marketplace (exact pre-T8 behavior).
  if (canonical.length === 0) return [];

  const input = typeof urlValue === 'string' ? urlValue.trim() : '';
  // No `sellers` parameter at all → no scope: the caller searches the whole
  // marketplace (this is what the "Otras tiendas" entry point links to).
  if (!input) return [];

  const canonicalByLower = new Map(canonical.map((name) => [name.toLowerCase(), name]));
  const selected: string[] = [];
  const seen = new Set<string>();
  for (const part of input.split(',')) {
    const candidate = part.trim();
    if (!candidate) continue;
    const match = canonicalByLower.get(candidate.toLowerCase());
    if (match && !seen.has(match.toLowerCase())) {
      selected.push(match);
      seen.add(match.toLowerCase());
    }
  }

  // A missing or fully-invalid selection means "the whole configured set";
  // unknown junk (e.g. injection attempts) degrades to the allowlist, never
  // to raw input and never to an error.
  return selected.length > 0 ? selected : [...canonical];
}
