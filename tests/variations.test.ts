import { describe, expect, it } from 'vitest';
import { getItem, mapSummary } from '../src/lib/ebay';
import {
  buildVariationMatrix,
  buildVariationSummary,
  fetchVariationMatrix,
  fetchVariations,
} from '../src/lib/variations';

interface FakeRoute {
  match: (url: string) => boolean;
  respond: () => { status: number; body: unknown };
}

function fakeFetch(routes: FakeRoute[]) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const route = routes.find((candidate) => candidate.match(url));
    if (!route) throw new TypeError(`Unexpected request: ${url}`);
    const { status, body } = route.respond();
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fn, calls };
}

/** One variation payload shaped like the live get_items_by_item_group items. */
function variation(opts: {
  id: string;
  size?: string;
  color?: string;
  price?: string;
  /** Absent → no estimatedAvailabilities at all (treated as in stock). */
  availability?: string;
}) {
  const aspects: Array<{ name: string; value: string }> = [];
  if (opts.size) aspects.push({ name: 'US Shoe Size', value: opts.size });
  if (opts.color) aspects.push({ name: 'Color', value: opts.color });
  return {
    itemId: opts.id,
    title: `Shoe ${opts.id}`,
    ...(opts.price ? { price: { value: opts.price, currency: 'USD' } } : {}),
    ...(aspects.length > 0 ? { localizedAspects: aspects } : {}),
    ...(opts.availability === undefined
      ? {}
      : { estimatedAvailabilities: [{ availabilityType: opts.availability }] }),
  };
}

describe('itemGroupId extraction (via mapSummary)', () => {
  it('prefers the literal itemGroupId field over the href query parameter', () => {
    const view = mapSummary({
      itemId: 'v1|1|0',
      title: 'Adidas sneaker',
      itemGroupId: '158370557168',
      itemGroupHref:
        'https://api.ebay.com/buy/browse/v1/item/get_items_by_item_group?item_group_id=999999999999',
    });
    expect(view?.itemGroupId).toBe('158370557168');
  });

  it('regex-extracts the item_group_id query parameter from itemGroupHref', () => {
    const view = mapSummary({
      itemId: 'v1|1|0',
      title: 'Adidas sneaker',
      itemGroupHref:
        'https://api.ebay.com/buy/browse/v1/item/get_items_by_item_group?catalog=shoes&item_group_id=158370557168&limit=5',
    });
    expect(view?.itemGroupId).toBe('158370557168');
  });

  it('never path-splits: an id that only appears as a URL path segment is not a group id', () => {
    const view = mapSummary({
      itemId: 'v1|1|0',
      title: 'Adidas sneaker',
      itemGroupHref: 'https://api.ebay.com/buy/browse/v1/item/158370557168',
    });
    expect(view?.itemGroupId).toBeUndefined();
  });

  it('extracts the group id from the nested primaryItemGroup payload (live detail shape)', () => {
    const view = mapSummary({
      itemId: 'v1|1|0',
      title: 'Adidas sneaker',
      primaryItemGroup: {
        itemGroupId: '158370557168',
        itemGroupType: 'SELLER_DEFINED_VARIATIONS',
        itemGroupHref:
          'https://api.ebay.com/buy/browse/v1/item/get_items_by_item_group?item_group_id=158370557168',
      },
    });
    expect(view?.itemGroupId).toBe('158370557168');
  });

  it('falls back to the nested primaryItemGroup href when the nested field is absent', () => {
    const view = mapSummary({
      itemId: 'v1|1|0',
      title: 'Adidas sneaker',
      primaryItemGroup: {
        itemGroupHref:
          'https://api.ebay.com/buy/browse/v1/item/get_items_by_item_group?item_group_id=158370557168',
      },
    });
    expect(view?.itemGroupId).toBe('158370557168');
  });

  it('returns undefined when there is no group data or the field is not a string', () => {
    expect(mapSummary({ itemId: 'x', title: 't' })?.itemGroupId).toBeUndefined();
    expect(mapSummary({ itemId: 'x', title: 't', itemGroupId: 123 })?.itemGroupId).toBeUndefined();
    expect(
      mapSummary({
        itemId: 'x',
        title: 't',
        itemGroupHref: 'https://www.ebay.com/itm/123',
      })?.itemGroupId,
    ).toBeUndefined();
  });
});

describe('getItem variation threading', () => {
  it('threads the group id and curated aspects onto the detail view', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/buy/browse/v1/item/'),
        respond: () => ({
          status: 200,
          body: {
            itemId: 'v1|1|0',
            title: 'Adidas sneaker',
            itemGroupId: '158370557168',
            localizedAspects: [
              { name: 'Brand', value: 'adidas' },
              { name: 'US Shoe Size', value: '10' }, // size aspect: NOT curated, the size mapping covers it
              { name: 'Color', value: 'Halo Silver / Carbon / Core Black' },
            ],
          },
        }),
      },
    ]);
    const item = await getItem('v1|1|0', {
      clientId: 'group-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(item.itemGroupId).toBe('158370557168');
    expect(item.aspects).toEqual([
      { name: 'Brand', value: 'adidas' },
      { name: 'Color', value: 'Halo Silver / Carbon / Core Black' },
    ]);
  });

  it('carries an empty aspects list when the payload has no localizedAspects', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/buy/browse/v1/item/'),
        respond: () => ({
          status: 200,
          body: { itemId: 'v1|2|0', title: 'Plain camera' },
        }),
      },
    ]);
    const item = await getItem('v1|2|0', {
      clientId: 'group-empty-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(item.aspects).toEqual([]);
  });
});

describe('buildVariationSummary', () => {
  it('dedupes sizes by system+value, sorts them numerically, and unions stock state', () => {
    const summary = buildVariationSummary({
      items: [
        variation({ id: 'a', size: '9.5', color: 'Black', price: '59.99' }),
        variation({ id: 'b', size: '8', color: 'Black', price: '59.99' }),
        variation({
          id: 'c',
          size: '8',
          color: 'White',
          price: '59.99',
          availability: 'OUT_OF_STOCK',
        }),
        variation({ id: 'd', size: '10', color: 'Black', price: '64.99' }),
        variation({
          id: 'e',
          size: '7',
          color: 'Black',
          price: '54.99',
          availability: 'OUT_OF_STOCK',
        }),
      ],
    });
    // Numeric order (string sort would print "10" before "7"); size 8 is in
    // stock because ANY of its variations is, even though one is sold out.
    expect(summary.sizes).toEqual([
      { system: 'US', value: '7', inStock: false },
      { system: 'US', value: '8', inStock: true },
      { system: 'US', value: '9.5', inStock: true },
      { system: 'US', value: '10', inStock: true },
    ]);
  });

  it('dedupes colors by trimmed value and unions stock state', () => {
    const summary = buildVariationSummary({
      items: [
        variation({ id: 'a', size: '8', color: 'Black', price: '59.99' }),
        variation({
          id: 'b',
          size: '8',
          color: '  Black  ',
          price: '59.99',
          availability: 'OUT_OF_STOCK',
        }),
        variation({
          id: 'c',
          size: '8',
          color: 'White',
          price: '59.99',
          availability: 'OUT_OF_STOCK',
        }),
      ],
    });
    expect(summary.colors).toEqual([
      { value: 'Black', inStock: true },
      { value: 'White', inStock: false },
    ]);
  });

  it('bounds the price range over in-stock variations only', () => {
    const summary = buildVariationSummary({
      items: [
        variation({ id: 'a', size: '8', price: '59.99' }),
        variation({ id: 'b', size: '9', price: '129.99', availability: 'OUT_OF_STOCK' }),
        variation({ id: 'c', size: '10', price: '64.5' }),
      ],
    });
    expect(summary.priceMin).toBe(59.99);
    expect(summary.priceMax).toBe(64.5);
  });

  it('reuses the existing size mapping (primary size field, generic Size aspect)', () => {
    const summary = buildVariationSummary({
      items: [
        // Primary size wins; the disagreeing EU aspect never invents a system.
        { itemId: 'a', title: 't', size: '10.5', localizedAspects: [{ name: 'EU Shoe Size', value: '44' }] },
        { itemId: 'b', title: 't', localizedAspects: [{ name: 'Size', value: 'M' }] },
      ],
    });
    expect(summary.sizes).toEqual([
      { system: '', value: '10.5', inStock: true },
      { system: '', value: 'M', inStock: true },
    ]);
  });

  it('treats absent, empty and non-OUT_OF_STOCK availability data as in stock', () => {
    const summary = buildVariationSummary({
      items: [
        { itemId: 'a', title: 't', localizedAspects: [{ name: 'US Shoe Size', value: '8' }] },
        variation({ id: 'b', size: '9', availability: 'LIMITED_STOCK' }),
        {
          itemId: 'c',
          title: 't',
          localizedAspects: [{ name: 'US Shoe Size', value: '10' }],
          estimatedAvailabilities: [],
        },
      ],
    });
    expect(summary.sizes.map((size) => size.inStock)).toEqual([true, true, true]);
  });

  it('returns empty summaries for absent, malformed or aspect-less groups', () => {
    expect(buildVariationSummary(undefined)).toEqual({ sizes: [], colors: [] });
    expect(buildVariationSummary({})).toEqual({ sizes: [], colors: [] });
    expect(buildVariationSummary({ items: 'nope' })).toEqual({ sizes: [], colors: [] });
    expect(buildVariationSummary({ items: [null, 'junk', 42] })).toEqual({ sizes: [], colors: [] });
  });

  it('omits the price bounds when no in-stock variation carries a price', () => {
    const summary = buildVariationSummary({
      items: [variation({ id: 'a', size: '8', availability: 'OUT_OF_STOCK' })],
    });
    expect(summary.sizes).toEqual([{ system: 'US', value: '8', inStock: false }]);
    expect(summary.priceMin).toBeUndefined();
    expect(summary.priceMax).toBeUndefined();
  });
});

describe('fetchVariations', () => {
  const GROUP_BODY = {
    items: [variation({ id: 'a', size: '8', color: 'Black', price: '59.99' })],
  };

  it('requests the group endpoint with the documented query param and Browse headers', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('get_items_by_item_group'),
        respond: () => ({ status: 200, body: GROUP_BODY }),
      },
    ]);
    const summary = await fetchVariations('158370557168', {
      clientId: 'variations-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    const groupCall = calls.find((call) => call.url.includes('get_items_by_item_group'));
    expect(groupCall?.url).toBe(
      'https://api.ebay.com/buy/browse/v1/item/get_items_by_item_group?item_group_id=158370557168',
    );
    expect(groupCall?.init?.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
    });
    expect(summary.sizes).toEqual([{ system: 'US', value: '8', inStock: true }]);
    expect(summary.colors).toEqual([{ value: 'Black', inStock: true }]);
  });

  it('throws before any request when the group id is blank', async () => {
    const { fn, calls } = fakeFetch([]);
    await expect(fetchVariations('   ', { fetchFn: fn })).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(calls).toHaveLength(0);
  });

  it('maps 401, 429, malformed payloads and network failures onto the same taxonomy', async () => {
    const unauthorized = fakeFetch([
      { match: () => true, respond: () => ({ status: 401, body: {} }) },
    ]);
    await expect(
      fetchVariations('1', {
        clientId: 'var-auth',
        clientSecret: 's',
        fetchFn: unauthorized.fn,
        nowFn: () => 1_000,
      }),
    ).rejects.toMatchObject({ code: 'auth' });

    const rateLimited = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 't', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('get_items_by_item_group'),
        respond: () => ({ status: 429, body: {} }),
      },
    ]);
    await expect(
      fetchVariations('1', {
        clientId: 'var-rate',
        clientSecret: 's',
        fetchFn: rateLimited.fn,
        nowFn: () => 1_000,
      }),
    ).rejects.toMatchObject({ code: 'rate_limit' });

    const malformed = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 't', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('get_items_by_item_group'),
        respond: () => ({ status: 200, body: 'not-json' }),
      },
    ]);
    await expect(
      fetchVariations('1', {
        clientId: 'var-api',
        clientSecret: 's',
        fetchFn: malformed.fn,
        nowFn: () => 1_000,
      }),
    ).rejects.toMatchObject({ code: 'api' });

    const failing = (async () => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
    await expect(
      fetchVariations('1', {
        clientId: 'var-net',
        clientSecret: 's',
        fetchFn: failing,
        nowFn: () => 1_000,
      }),
    ).rejects.toMatchObject({ code: 'network' });
  });
});

/* ------------------------------------------------------------------ */
/* The selectable variation matrix (T16)                                */
/* ------------------------------------------------------------------ */

describe('buildVariationMatrix', () => {
  const GROUP = {
    items: [
      {
        itemId: 'v1|g|1',
        title: 'Core Black 9.5',
        price: { value: '24.00', currency: 'USD' },
        marketingPrice: {
          originalPrice: { value: '60.00', currency: 'USD' },
          discountPercentage: '60.0',
          discountAmount: { value: '36.00', currency: 'USD' },
          priceTreatment: 'LIST_PRICE',
        },
        image: { imageUrl: 'https://i.ebayimg.com/black.jpg' },
        additionalImages: [{ imageUrl: 'https://i.ebayimg.com/black-2.jpg' }],
        localizedAspects: [
          { name: 'US Shoe Size', value: '9.5' },
          { name: 'Color', value: 'Core Black / Cloud White / Carbon' },
        ],
        estimatedAvailabilities: [
          { estimatedAvailabilityStatus: 'OUT_OF_STOCK', estimatedAvailableQuantity: 0 },
        ],
      },
      {
        itemId: 'v1|g|2',
        title: 'Core Black 10',
        price: { value: '25.00', currency: 'USD' },
        image: { imageUrl: 'https://i.ebayimg.com/black.jpg' },
        additionalImages: [{ imageUrl: 'https://i.ebayimg.com/black-2.jpg' }],
        localizedAspects: [
          { name: 'US Shoe Size', value: '10' },
          { name: 'Color', value: 'Core Black / Cloud White / Carbon' },
        ],
        estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'IN_STOCK' }],
      },
      {
        itemId: 'v1|g|3',
        title: 'Halo Silver 9.5',
        price: { value: '26.00', currency: 'USD' },
        image: { imageUrl: 'https://i.ebayimg.com/halo.jpg' },
        additionalImages: [],
        localizedAspects: [
          { name: 'US Shoe Size', value: '9.5' },
          { name: 'Color', value: 'Halo Silver / Carbon / Core Black' },
        ],
        estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'IN_STOCK' }],
      },
    ],
  };

  it('lists every distinct size and colorway of the group', () => {
    const matrix = buildVariationMatrix(GROUP);
    expect(matrix.sizes.map((s) => s.value)).toEqual(['9.5', '10']);
    expect(matrix.colorways.map((c) => c.value)).toEqual([
      'Core Black / Cloud White / Carbon',
      'Halo Silver / Carbon / Core Black',
    ]);
  });

  it('keeps the item id, price, discount, image and availability of every combination', () => {
    const matrix = buildVariationMatrix(GROUP);
    const combo = matrix.combinations.find(
      (c) => c.size === '9.5' && c.colorway === 'Core Black / Cloud White / Carbon',
    );
    expect(combo?.itemId).toBe('v1|g|1');
    expect(combo?.price).toEqual({ value: '24.00', currency: 'USD' });
    expect(combo?.originalPrice).toEqual({ value: '60.00', currency: 'USD' });
    expect(combo?.discountPercentage).toBe(60);
    expect(combo?.discountAmount).toEqual({ value: '36.00', currency: 'USD' });
    expect(combo?.imageUrl).toBe('https://i.ebayimg.com/black.jpg');
    expect(combo?.additionalImages).toEqual(['https://i.ebayimg.com/black-2.jpg']);
    expect(combo?.available).toBe(false);
  });

  it('marks a combination available when eBay does not report OUT_OF_STOCK', () => {
    const matrix = buildVariationMatrix(GROUP);
    const combo = matrix.combinations.find(
      (c) => c.size === '10' && c.colorway === 'Core Black / Cloud White / Carbon',
    );
    expect(combo?.available).toBe(true);
    expect(combo?.discountPercentage).toBeUndefined();
  });

  it('reports the combinations that do NOT exist in the group', () => {
    const matrix = buildVariationMatrix(GROUP);
    // The group has: 9.5×Core Black, 10×Core Black, 9.5×Halo Silver.
    // So 10×Halo Silver is the only pair it does NOT have.
    expect(
      matrix.missing.find(
        (c) => c.size === '10' && c.colorway === 'Halo Silver / Carbon / Core Black',
      ),
    ).toBeDefined();
    expect(matrix.missing).toHaveLength(1);
    // The combinations the group DOES have must never be reported missing.
    expect(
      matrix.missing.find(
        (c) => c.size === '9.5' && c.colorway === 'Halo Silver / Carbon / Core Black',
      ),
    ).toBeUndefined();
    expect(
      matrix.missing.find(
        (c) => c.size === '9.5' && c.colorway === 'Core Black / Cloud White / Carbon',
      ),
    ).toBeUndefined();
    // A size the group does not have at all is not a missing combination —
    // it simply is not offered, so it never appears.
    expect(matrix.missing.filter((c) => c.size === '12')).toHaveLength(0);
  });

  it('reads the OUT_OF_STOCK status from estimatedAvailabilityStatus (the live field)', () => {
    const matrix = buildVariationMatrix({
      items: [
        {
          itemId: 'v1|x|1',
          title: 'Sold out',
          price: { value: '10.00', currency: 'USD' },
          localizedAspects: [
            { name: 'US Shoe Size', value: '8' },
            { name: 'Color', value: 'Black' },
          ],
          estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'OUT_OF_STOCK' }],
        },
      ],
    });
    expect(matrix.combinations[0]?.available).toBe(false);
  });

  it('treats a variation without availability data as available', () => {
    const matrix = buildVariationMatrix({
      items: [
        {
          itemId: 'v1|y|1',
          title: 'No availability data',
          price: { value: '10.00', currency: 'USD' },
          localizedAspects: [
            { name: 'US Shoe Size', value: '8' },
            { name: 'Color', value: 'Black' },
          ],
        },
      ],
    });
    expect(matrix.combinations[0]?.available).toBe(true);
  });

  it('collects the gallery images of the group and of every variation', () => {
    const matrix = buildVariationMatrix(GROUP);
    expect(matrix.gallery).toContain('https://i.ebayimg.com/black.jpg');
    expect(matrix.gallery).toContain('https://i.ebayimg.com/black-2.jpg');
    expect(matrix.gallery).toContain('https://i.ebayimg.com/halo.jpg');
    // Deduplicated, order preserved.
    expect(new Set(matrix.gallery).size).toBe(matrix.gallery.length);
  });

  it('returns an empty matrix for an absent or malformed group', () => {
    expect(buildVariationMatrix(undefined)).toEqual({
      sizes: [],
      colorways: [],
      combinations: [],
      missing: [],
      gallery: [],
    });
    expect(buildVariationMatrix({ items: 'nope' }).combinations).toEqual([]);
  });
});

describe('fetchVariationMatrix', () => {
  it('requests the group endpoint once and returns the selectable matrix', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('get_items_by_item_group'),
        respond: () => ({
          status: 200,
          body: {
            items: [
              {
                itemId: 'v1|g|1',
                title: 'Black 9.5',
                price: { value: '24.00', currency: 'USD' },
                localizedAspects: [
                  { name: 'US Shoe Size', value: '9.5' },
                  { name: 'Color', value: 'Core Black / Cloud White / Carbon' },
                ],
              },
            ],
          },
        }),
      },
    ]);
    const matrix = await fetchVariationMatrix('158370557168', {
      clientId: 'matrix-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(matrix.combinations).toHaveLength(1);
    expect(matrix.combinations[0]?.itemId).toBe('v1|g|1');
    expect(matrix.combinations[0]?.sizeLabel).toBe('US 9.5');
    const groupCalls = calls.filter((call) => call.url.includes('get_items_by_item_group'));
    expect(groupCalls).toHaveLength(1);
  });
});
