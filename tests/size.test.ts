import { describe, expect, it } from 'vitest';
import { extractSizeFromTitle, mapItemSize, sizeLabel } from '../src/lib/size';

describe('extractSizeFromTitle', () => {
  it('extracts a decimal size anchored by the keyword "size"', () => {
    expect(extractSizeFromTitle('Adidas Mens Ultraboost Size 10.5 Shoes')).toEqual({
      system: '',
      value: '10.5',
    });
  });

  it('extracts "US 9" after a gender word with the US system', () => {
    expect(extractSizeFromTitle("Nike Air Max 90 Men's US 9")).toEqual({
      system: 'US',
      value: '9',
    });
  });

  it('extracts "Size 12 Womens" as a generic size', () => {
    expect(extractSizeFromTitle('Size 12 Womens')).toEqual({ system: '', value: '12' });
  });

  it('accepts sz and talla keywords and a bare gender-anchored number', () => {
    expect(extractSizeFromTitle('Nike Dunk SZ 9.5')).toEqual({ system: '', value: '9.5' });
    expect(extractSizeFromTitle('Talla 9 zapatillas')).toEqual({ system: '', value: '9' });
    expect(extractSizeFromTitle('Womens 11 running shoes')).toEqual({ system: '', value: '11' });
  });

  it('sets the system from a system token immediately before the number', () => {
    expect(extractSizeFromTitle('Reebok Classic Leather US 10')).toEqual({
      system: 'US',
      value: '10',
    });
    expect(extractSizeFromTitle('Dr Martens UK 7 boot')).toEqual({ system: 'UK', value: '7' });
  });

  it('rejects bare numbers with no size context', () => {
    expect(extractSizeFromTitle('Adidas 3 stripes tee')).toBeUndefined();
    expect(extractSizeFromTitle('Air Max 90 sneakers')).toBeUndefined();
    expect(extractSizeFromTitle('Sale $120 running shoes')).toBeUndefined();
    expect(extractSizeFromTitle('Ultra Boost 4.0 shoes')).toBeUndefined();
  });

  it('returns undefined when the title carries no size at all', () => {
    expect(extractSizeFromTitle('Vintage camera with strap')).toBeUndefined();
  });
});

describe('mapItemSize', () => {
  it('prefers the primary size field with no system when aspects are absent', () => {
    expect(mapItemSize({ size: '10.5' })).toEqual({ system: '', value: '10.5' });
  });

  it('adopts the system from a localized aspect that agrees on the value', () => {
    expect(
      mapItemSize({ size: '10.5', localizedAspects: [{ name: 'US Shoe Size', value: '10.5' }] }),
    ).toEqual({ system: 'US', value: '10.5' });
  });

  it('keeps the primary size value even when the aspect disagrees (no invented system)', () => {
    expect(
      mapItemSize({ size: '10.5', localizedAspects: [{ name: 'US Shoe Size', value: '10' }] }),
    ).toEqual({ system: '', value: '10.5' });
  });

  it('scans localized aspects with the US > EU > UK > generic priority', () => {
    expect(
      mapItemSize({
        localizedAspects: [
          { name: 'EU Shoe Size', value: '42' },
          { name: 'US Shoe Size', value: '10.5' },
        ],
      }),
    ).toEqual({ system: 'US', value: '10.5' });
    expect(mapItemSize({ localizedAspects: [{ name: 'UK Shoe Size', value: '9' }] })).toEqual({
      system: 'UK',
      value: '9',
    });
    expect(mapItemSize({ localizedAspects: [{ name: 'Size', value: '9' }] })).toEqual({
      system: '',
      value: '9',
    });
  });

  it('matches aspect names case-insensitively and trims values', () => {
    expect(mapItemSize({ localizedAspects: [{ name: 'us shoe size', value: ' 10 ' }] })).toEqual({
      system: 'US',
      value: '10',
    });
  });

  it('requires an exact generic "Size" name and rejects empty values', () => {
    expect(
      mapItemSize({ localizedAspects: [{ name: 'Size Type', value: 'Regular' }] }),
    ).toBeUndefined();
    expect(mapItemSize({ localizedAspects: [{ name: 'US Shoe Size', value: '   ' }] })).toBeUndefined();
  });

  it('returns undefined when no size data exists', () => {
    expect(mapItemSize({})).toBeUndefined();
    expect(mapItemSize(null)).toBeUndefined();
    expect(mapItemSize({ localizedAspects: [{ name: 'Color', value: 'Red' }] })).toBeUndefined();
  });
});

describe('sizeLabel', () => {
  it('prefixes the system only when present', () => {
    expect(sizeLabel({ system: 'US', value: '10.5' })).toBe('US 10.5');
    expect(sizeLabel({ system: '', value: '9' })).toBe('9');
  });
});
