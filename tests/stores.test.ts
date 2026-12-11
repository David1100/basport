import { describe, expect, it } from 'vitest';
import { brandFromTitle, storeDisplayName, storeDisplayNames } from '../src/lib/stores';

describe('brandFromTitle', () => {
  it('reads the brand the sellers lead the title with', () => {
    expect(brandFromTitle('adidas men ADIZERO EVO SL EXO Shoes')).toBe('adidas');
    expect(brandFromTitle('adidas men Purechill')).toBe('adidas');
    expect(brandFromTitle('PUMA Suede Classic XL')).toBe('puma');
    expect(brandFromTitle('Reebok Club C 85')).toBe('reebok');
  });

  it('ignores a brand that only appears mid-title', () => {
    expect(brandFromTitle('Zapatillas复古 adidas usado')).toBe('');
  });

  it('returns an empty string when there is no brand', () => {
    expect(brandFromTitle('Sneakers usados talla 42')).toBe('');
    expect(brandFromTitle('')).toBe('');
    expect(brandFromTitle(null)).toBe('');
    expect(brandFromTitle(undefined)).toBe('');
  });
});

describe('storeDisplayName', () => {
  it('maps the known official storefronts to their brand names', () => {
    expect(storeDisplayName('adidas_official')).toBe('Adidas');
    expect(storeDisplayName('reebok_official')).toBe('Reebok');
    expect(storeDisplayName('official_shoebacca')).toBe('Shoebacca');
  });

  it('prettifies unknown usernames by dropping a trailing "official" token', () => {
    expect(storeDisplayName('new_seller_official')).toBe('New Seller');
  });

  it('prettifies unknown usernames that use dashes', () => {
    expect(storeDisplayName('some-store')).toBe('Some Store');
  });

  it('prettifies unknown usernames that carry no suffix', () => {
    expect(storeDisplayName('vintage_threads')).toBe('Vintage Threads');
  });

  it('collapses separators and spaces in the prettified output', () => {
    expect(storeDisplayName('sport__gear')).toBe('Sport Gear');
    expect(storeDisplayName('  spaced   out  ')).toBe('Spaced Out');
  });

  it('keeps a leading "official" token — only a TRAILING one is a suffix', () => {
    expect(storeDisplayName('official__sport__gear')).toBe('Official Sport Gear');
  });

  it('returns an empty string for empty or whitespace input', () => {
    expect(storeDisplayName('')).toBe('');
    expect(storeDisplayName('   ')).toBe('');
  });
});

describe('storeDisplayNames', () => {
  it('maps a list of usernames preserving the given order', () => {
    expect(storeDisplayNames(['official_shoebacca', 'adidas_official', 'reebok_official'])).toEqual([
      'Shoebacca',
      'Adidas',
      'Reebok',
    ]);
  });

  it('maps the allowlist order used by the storefront', () => {
    expect(storeDisplayNames(['adidas_official', 'reebok_official', 'official_shoebacca'])).toEqual([
      'Adidas',
      'Reebok',
      'Shoebacca',
    ]);
  });

  it('returns an empty list for an empty list', () => {
    expect(storeDisplayNames([])).toEqual([]);
  });
});
