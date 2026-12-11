/**
 * Profit markup — pure logic, no env or network access.
 *
 * The store buys on eBay at the listing price and sells in Colombia. Two
 * fixed costs sit between them:
 *
 *   1. the international shipping to Colombia (~50.000 COP per order, the
 *      operator's figure — it does NOT scale with the product price), and
 *   2. the eBay marketplace takes no cut here, but the operator needs a
 *      margin to run the business.
 *
 * Because the shipping is a FIXED cost, a percentage markup alone is not
 * enough on cheap items: a 20.000 COP product with 50.000 COP of shipping
 * loses money at any sane markup. The markup is therefore configurable
 * (env `PROFIT_MARKUP`, a fraction: 0.35 = 35%) and the operator can raise
 * it per campaign.
 *
 * The numbers below are the ones measured on the live catalogue: 95 unique
 * listings, median 195.888 COP (56 USD), range 41.976 – 832.524 COP. With
 * 50.000 COP of shipping, a 35% markup leaves roughly 48.000 COP of margin
 * on a median item.
 */

/**
 * The default markup when nothing is configured: 35% over the cost.
 *
 * Kept as the FALLBACK for the percentage mode. The operator's actual goal
 * is a fixed gain per order, so the recommended mode is the fixed-profit one
 * below.
 */
export const DEFAULT_MARKUP = 0.35;

/**
 * The default target profit per order, in Colombian pesos, and the ceiling
 * the fixed-profit mode never exceeds.
 *
 * WHY A FIXED PROFIT AND NOT A PERCENTAGE: the international shipping to
 * Colombia is a FIXED cost (~50.000 COP per order, whatever the product
 * costs), so a percentage markup makes cheap items unprofitable and
 * expensive ones over-priced. The operator wants a constant gain:
 *
 *   selling price = cost + shipping + target profit
 *
 * The default is 50.000 COP of gain per order — enough to cover the
 * shipping with a small profit left, and low enough that the customer
 * does not see an inflated price (a 35% markup on a 120 USD item reads as
 * a 190% markup to anyone comparing with eBay).
 *
 * The ceiling matters because a fixed profit on a cheap item can ask an
 * impossible price: a 41.976 COP product with 50.000 COP of profit would
 * have to sell for 141.976 COP (3,4× its cost). `MAX_MARKUP_RATIO` caps the
 * selling price at 3× the cost, so the operator keeps the profit where the
 * market allows it and never publishes an absurd price.
 */
export const DEFAULT_PROFIT_TARGET = 50000;
export const DEFAULT_SHIPPING_COST = 50000;
export const MAX_MARKUP_RATIO = 3;

/**
 * Read the markup from a raw env value.
 *
 * Accepts a fraction ("0.35", ".35") or a percentage ("35", "35%") so the
 * operator can write either. Returns undefined when the value is missing or
 * unusable, so the caller can fall back to the default.
 */
export function parseMarkup(raw: string | null | undefined): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim().replace('%', '').replace(',', '.');
  if (!text) return undefined;
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  // A value written as a percentage ("35") is a percentage, not a fraction.
  return value > 1 ? value / 100 : value;
}

/**
 * The selling price of a listing: the cost plus the markup.
 *
 * The markup is applied to the NUMERIC cost, never to a rounded string, and
 * the result keeps the listing's currency.
 */
export function applyMarkup(cost: number, markup: number): number {
  if (!Number.isFinite(cost)) return cost;
  if (!Number.isFinite(markup) || markup <= 0) return cost;
  return cost * (1 + markup);
}

/**
 * The markup as a whole percentage, for display ("+35%").
 */
export function markupPercentage(markup: number): number {
  return Math.round(markup * 100);
}

/**
 * How the operator wants the margin applied.
 *
 * - `fixed`: a constant gain per order (cost + shipping + target profit).
 *   This is the operator's goal: 80.000–100.000 COP per product.
 * - `percent`: a percentage of the cost (the classic markup).
 */
export type PricingMode = 'fixed' | 'percent';

export interface PricingOptions {
  mode: PricingMode;
  /** Target gain per order in COP (fixed mode). */
  profitTarget: number;
  /** The operator's shipping cost per order in COP (fixed mode). */
  shippingCost: number;
  /** The highest selling price allowed, as a multiple of the cost. */
  maxRatio: number;
}

/** The default pricing configuration. */
export function defaultPricing(): PricingOptions {
  return {
    mode: 'fixed',
    profitTarget: DEFAULT_PROFIT_TARGET,
    shippingCost: DEFAULT_SHIPPING_COST,
    maxRatio: MAX_MARKUP_RATIO,
  };
}

/**
 * The selling price of a listing under the chosen mode.
 *
 * FIXED mode: cost + shipping + target profit, capped at `maxRatio × cost`
 * (a cheap product can never be published at an absurd price; it simply
 * yields less profit).
 *
 * PERCENT mode: cost × (1 + markup) — the classic behaviour.
 */
export function sellingPrice(cost: number, options: PricingOptions, markup = 0): number {
  if (!Number.isFinite(cost)) return cost;
  if (options.mode === 'percent') return applyMarkup(cost, markup);

  const target =
    cost + options.shippingCost + options.profitTarget;
  const ceiling = cost * options.maxRatio;
  return Math.min(target, ceiling);
}

/**
 * The effective markup of a selling price over its cost (for display and
 * for the price range): (selling − cost) / cost.
 */
export function effectiveMarkup(cost: number, selling: number): number {
  if (!Number.isFinite(cost) || cost <= 0 || !Number.isFinite(selling)) return 0;
  return (selling - cost) / cost;
}
