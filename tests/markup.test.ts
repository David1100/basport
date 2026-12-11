import { describe, expect, it } from 'vitest';
import {
  applyMarkup,
  DEFAULT_MARKUP,
  defaultPricing,
  effectiveMarkup,
  markupPercentage,
  parseMarkup,
  sellingPrice,
} from '../src/lib/markup';

describe('parseMarkup', () => {
  it('reads a fraction', () => {
    expect(parseMarkup('0.35')).toBe(0.35);
    expect(parseMarkup('.35')).toBe(0.35);
  });

  it('reads a percentage and converts it to a fraction', () => {
    expect(parseMarkup('35')).toBe(0.35);
    expect(parseMarkup('35%')).toBe(0.35);
    expect(parseMarkup('35,5')).toBe(0.355);
  });

  it('ignores unusable values so the caller can use the default', () => {
    expect(parseMarkup('')).toBeUndefined();
    expect(parseMarkup('   ')).toBeUndefined();
    expect(parseMarkup('abc')).toBeUndefined();
    expect(parseMarkup('0')).toBeUndefined();
    expect(parseMarkup('-0.2')).toBeUndefined();
    expect(parseMarkup(undefined)).toBeUndefined();
    expect(parseMarkup(null)).toBeUndefined();
  });
});

describe('applyMarkup', () => {
  it('adds the margin to the cost', () => {
    expect(applyMarkup(56, 0.35)).toBeCloseTo(75.6, 5);
    expect(applyMarkup(100, 0.5)).toBe(150);
  });

  it('leaves the cost untouched without a markup', () => {
    expect(applyMarkup(56, 0)).toBe(56);
    expect(applyMarkup(56, NaN)).toBe(56);
    expect(applyMarkup(56, -1)).toBe(56);
  });

  it('never invents a price for a broken cost', () => {
    expect(applyMarkup(NaN, 0.35)).toBeNaN();
  });
});

describe('markupPercentage', () => {
  it('renders the margin as a whole percentage', () => {
    expect(markupPercentage(0.35)).toBe(35);
    expect(markupPercentage(DEFAULT_MARKUP)).toBe(35);
  });
});

describe('sellingPrice (fixed gain mode)', () => {
  const options = defaultPricing();

  it('adds the shipping and the target profit to the cost', () => {
    // The cost, the shipping and the profit are all in COP: the selling
    // price is cost + shipping + target profit.
    const selling = sellingPrice(195888, {
      ...options,
      profitTarget: 50000,
      shippingCost: 50000,
      maxRatio: 3,
    });
    expect(selling).toBe(295888);
  });

  it('defaults to a 50.000 COP gain', () => {
    expect(defaultPricing().profitTarget).toBe(50000);
  });

  it('never publishes a price above the ceiling (3× the cost)', () => {
    // A cheap product would ask an absurd price for a fixed gain, so the
    // selling price is capped and the profit is simply smaller.
    const selling = sellingPrice(20000, {
      ...options,
      profitTarget: 80000,
      shippingCost: 50000,
      maxRatio: 3,
    });
    expect(selling).toBe(60000);
  });

  it('keeps the target profit on a normal product', () => {
    const selling = sellingPrice(200000, {
      ...options,
      profitTarget: 90000,
      shippingCost: 50000,
      maxRatio: 3,
    });
    expect(selling).toBe(340000);
  });

  it('falls back to the percentage mode when asked', () => {
    const selling = sellingPrice(100, { ...options, mode: 'percent' }, 0.35);
    expect(selling).toBeCloseTo(135, 5);
  });
});

describe('effectiveMarkup', () => {
  it('reports the margin of a selling price over its cost', () => {
    expect(effectiveMarkup(200000, 340000)).toBeCloseTo(0.7, 5);
    expect(effectiveMarkup(20000, 60000)).toBeCloseTo(2, 5);
    expect(effectiveMarkup(0, 100)).toBe(0);
  });
});
