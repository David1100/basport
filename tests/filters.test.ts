import { describe, expect, it } from 'vitest';
import {
  aspectFilterParam,
  buildFilterParams,
  genderQuery,
  parseAspectDistributions,
  parseFilters,
  sortItemsByPrice,
  type AspectDistribution,
  type GenderFilter,
  type SortOption,
} from '../src/lib/filters';
import type { SearchItemView } from '../src/lib/ebay';

const SIZES = ['7', '8', '9', '9.5', '10'];
const BRANDS = ['adidas', 'PUMA', 'Reebok'];

function item(id: string, price: string | null): SearchItemView {
  return {
    id,
    title: `Item ${id}`,
    price: price === null ? null : { value: price, currency: 'USD' },
    imageUrl: null,
    itemWebUrl: null,
    condition: null,
    itemLocation: null,
    sellerName: null,
    shipping: null,
    quantity: null,
  };
}

describe('parseFilters', () => {
  it('returns the defaults for an empty URL', () => {
    expect(parseFilters(new URLSearchParams())).toEqual({
      gender: 'todos',
      size: null,
      brand: null,
      sort: 'relevancia',
    });
  });

  it('reads a valid gender, size, brand and sort', () => {
    const params = new URLSearchParams('g=mujer&size=9.5&brand=adidas&sort=price_asc');
    expect(parseFilters(params, { sizes: SIZES, brands: BRANDS })).toEqual({
      gender: 'mujer',
      size: '9.5',
      brand: 'adidas',
      sort: 'precio_asc',
    });
  });

  it('accepts a plain record of URL values', () => {
    expect(parseFilters({ g: 'hombre', sort: 'nuevos' }, { sizes: SIZES, brands: BRANDS })).toEqual({
      gender: 'hombre',
      size: null,
      brand: null,
      sort: 'nuevos',
    });
  });

  it('rejects an unknown gender and falls back to "todos"', () => {
    expect(parseFilters(new URLSearchParams('g=alien')).gender).toBe('todos');
  });

  it('rejects a size that is not in the allowlist', () => {
    expect(parseFilters(new URLSearchParams('size=999'), { sizes: SIZES, brands: BRANDS }).size).toBeNull();
  });

  it('rejects a brand that is not in the allowlist', () => {
    expect(parseFilters(new URLSearchParams('brand=nike'), { sizes: SIZES, brands: BRANDS }).brand).toBeNull();
  });

  it('rejects an unknown sort and falls back to "relevancia"', () => {
    expect(parseFilters(new URLSearchParams('sort=whatever')).sort).toBe('relevancia');
  });

  it('never lets a raw URL value escape the fixed sets', () => {
    const hostile = new URLSearchParams(
      'g=mujer%22%3E%3Cscript&size=%22%3E&brand=%22%3E&sort=%22%3E',
    );
    const parsed = parseFilters(hostile, { sizes: SIZES, brands: BRANDS });
    expect(parsed.gender).toBe('todos');
    expect(parsed.size).toBeNull();
    expect(parsed.brand).toBeNull();
    expect(parsed.sort).toBe('relevancia');
  });

  it('drops a size or brand that is not in an empty allowlist', () => {
    const parsed = parseFilters(new URLSearchParams('size=9&brand=adidas'), {
      sizes: [],
      brands: [],
    });
    expect(parsed.size).toBeNull();
    expect(parsed.brand).toBeNull();
  });
});

describe('genderQuery', () => {
  it('maps each gender to its verified query text', () => {
    expect(genderQuery('sneakers', 'hombre')).toBe('mens sneakers');
    expect(genderQuery('sneakers', 'mujer')).toBe('womens sneakers');
    expect(genderQuery('sneakers', 'nino')).toBe('boys sneakers');
    expect(genderQuery('sneakers', 'nina')).toBe('girls sneakers');
  });

  it('leaves the base query untouched for "todos"', () => {
    expect(genderQuery('sneakers', 'todos')).toBe('sneakers');
  });

  it('does not stack the gender word twice', () => {
    expect(genderQuery('mens sneakers', 'hombre')).toBe('mens sneakers');
    expect(genderQuery('womens sneakers', 'mujer')).toBe('womens sneakers');
    expect(genderQuery('boys sneakers', 'nino')).toBe('boys sneakers');
    expect(genderQuery('girls sneakers', 'nina')).toBe('girls sneakers');
  });

  it('replaces a different gender word instead of appending a second one', () => {
    expect(genderQuery('mens sneakers', 'mujer')).toBe('womens sneakers');
    expect(genderQuery('womens sneakers', 'hombre')).toBe('mens sneakers');
    expect(genderQuery('kids sneakers', 'nino')).toBe('boys sneakers');
  });

  it('keeps the rest of the query untouched', () => {
    expect(genderQuery('adidas running shoes', 'mujer')).toBe('womens adidas running shoes');
  });

  it('handles a blank base query without producing junk', () => {
    expect(genderQuery('   ', 'mujer')).toBe('womens');
  });
});

describe('sortItemsByPrice', () => {
  it('sorts ascending by numeric price', () => {
    const sorted = sortItemsByPrice(
      [item('a', '30.00'), item('b', '10.00'), item('c', '20.00')],
      'asc',
    );
    expect(sorted.map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });

  it('sorts descending by numeric price', () => {
    const sorted = sortItemsByPrice(
      [item('a', '30.00'), item('b', '10.00'), item('c', '20.00')],
      'desc',
    );
    expect(sorted.map((i) => i.id)).toEqual(['a', 'c', 'b']);
  });

  it('sorts numerically, not lexicographically', () => {
    const sorted = sortItemsByPrice([item('a', '9.00'), item('b', '100.00')], 'asc');
    expect(sorted.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('puts the items without a price last, whatever the direction', () => {
    const sorted = sortItemsByPrice(
      [item('none', null), item('a', '30.00'), item('b', '10.00')],
      'asc',
    );
    expect(sorted.map((i) => i.id)).toEqual(['b', 'a', 'none']);
    const desc = sortItemsByPrice(
      [item('none', null), item('a', '30.00'), item('b', '10.00')],
      'desc',
    );
    expect(desc.map((i) => i.id)).toEqual(['a', 'b', 'none']);
  });

  it('is stable for equal prices', () => {
    const sorted = sortItemsByPrice(
      [item('first', '20.00'), item('second', '20.00'), item('third', '20.00')],
      'asc',
    );
    expect(sorted.map((i) => i.id)).toEqual(['first', 'second', 'third']);
  });

  it('does not mutate the input array', () => {
    const input = [item('a', '30.00'), item('b', '10.00')];
    sortItemsByPrice(input, 'asc');
    expect(input.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('ignores a non-numeric price value and keeps it at the end', () => {
    const sorted = sortItemsByPrice([item('junk', 'contact seller'), item('a', '10.00')], 'asc');
    expect(sorted.map((i) => i.id)).toEqual(['a', 'junk']);
  });
});

describe('buildFilterParams', () => {
  it('serializes only the active filters', () => {
    expect(
      buildFilterParams({ gender: 'todos', size: null, brand: null, sort: 'relevancia' }),
    ).toBe('');
  });

  it('serializes every active filter', () => {
    expect(
      buildFilterParams({ gender: 'mujer', size: '9.5', brand: 'adidas', sort: 'precio_asc' }),
    ).toBe('g=mujer&size=9.5&brand=adidas&sort=price_asc');
  });

  it('round-trips through parseFilters', () => {
    const filters = {
      gender: 'nina' as GenderFilter,
      size: '10',
      brand: 'PUMA',
      sort: 'precio_desc' as SortOption,
    };
    const serialized = buildFilterParams(filters);
    expect(serialized).toBe('g=nina&size=10&brand=PUMA&sort=price_desc');
    const parsed = parseFilters(new URLSearchParams(serialized), { sizes: SIZES, brands: BRANDS });
    expect(parsed).toEqual(filters);
  });

  it('serializes the "nuevos" order with the eBay sort token', () => {
    expect(buildFilterParams({ gender: 'todos', size: null, brand: null, sort: 'nuevos' })).toBe(
      'sort=newlyListed',
    );
  });

  it('omits the gender when it is "todos" but keeps the sort', () => {
    expect(
      buildFilterParams({ gender: 'todos', size: null, brand: null, sort: 'nuevos' }),
    ).toBe('sort=newlyListed');
  });
});

describe('aspectFilterParam', () => {
  it('builds the documented aspect filter with the category id and a raw value', () => {
    expect(aspectFilterParam('15709', 'US Shoe Size', '9.5')).toBe(
      'categoryId:15709,US Shoe Size:{9.5}',
    );
  });

  it('returns null when the category id or the value is missing', () => {
    expect(aspectFilterParam('', 'US Shoe Size', '9.5')).toBeNull();
    expect(aspectFilterParam('15709', 'US Shoe Size', '')).toBeNull();
    expect(aspectFilterParam('15709', '', '9.5')).toBeNull();
  });
});

describe('parseAspectDistributions', () => {
  const payload = {
    refinement: {
      aspectDistributions: [
        {
          localizedAspectName: 'Brand',
          aspectValueDistributions: [
            { localizedAspectValue: 'adidas', matchCount: 20528 },
            { localizedAspectValue: 'PUMA', matchCount: 21901 },
          ],
        },
        {
          localizedAspectName: 'US Shoe Size',
          aspectValueDistributions: [
            { localizedAspectValue: '9.5', matchCount: 3178 },
            { localizedAspectValue: '10', matchCount: 3701 },
          ],
        },
      ],
    },
  };

  it('reads the "refinement" container of the 2026 API', () => {
    const dists = parseAspectDistributions(payload);
    expect(dists.map((d) => d.name)).toEqual(['Brand', 'US Shoe Size']);
    expect(dists[0]?.values.map((v) => v.value)).toEqual(['adidas', 'PUMA']);
    expect(dists[0]?.values[0]?.count).toBe(20528);
  });

  it('reads the legacy "aspectRefinements" container too', () => {
    const legacy = {
      aspectRefinements: {
        aspectDistributions: [
          {
            localizedAspectName: 'Brand',
            aspectValueDistributions: [{ localizedAspectValue: 'adidas', matchCount: 10 }],
          },
        ],
      },
    };
    expect(parseAspectDistributions(legacy)).toHaveLength(1);
  });

  it('returns an empty array for a payload without distributions', () => {
    expect(parseAspectDistributions({})).toEqual([]);
    expect(parseAspectDistributions(null)).toEqual([]);
    expect(parseAspectDistributions({ refinement: {} })).toEqual([]);
  });

  it('skips malformed entries and values without a count', () => {
    const messy = {
      refinement: {
        aspectDistributions: [
          { localizedAspectName: 'Brand' },
          {
            localizedAspectName: 'Color',
            aspectValueDistributions: [
              { localizedAspectValue: 'Black' },
              { localizedAspectValue: 'Blue', matchCount: 3 },
            ],
          },
        ],
      },
    };
    const dists = parseAspectDistributions(messy);
    expect(dists).toHaveLength(1);
    expect(dists[0]?.name).toBe('Color');
    expect(dists[0]?.values.map((v) => v.value)).toEqual(['Blue']);
  });

  it('finds a distribution by name, case-insensitively', () => {
    const dists = parseAspectDistributions(payload);
    const brand: AspectDistribution | undefined = dists.find(
      (d) => d.name.toLowerCase() === 'brand',
    );
    expect(brand?.values).toHaveLength(2);
  });
});
