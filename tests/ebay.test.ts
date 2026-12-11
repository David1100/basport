import { describe, expect, it } from 'vitest';
import {
  ALL_STORE_CATEGORY_ID,
  buildSearchUrl,
  buildTokenRequest,
  EbayError,
  explainEbayError,
  formatPrice,
  getItem,
  getRefinements,
  getSearchPage,
  getSearchPageSorted,
  mapCondition,
  mapItemLocation,
  parseTokenResponse,
  sanitizeImageUrl,
  stripHtml,
  type EbayEnvConfig,
  type FetchFn,
} from '../src/lib/ebay';
import { parseSellerSelection } from '../src/lib/sellers';
import { sortItemsByPrice } from '../src/lib/filters';

describe('sanitizeImageUrl', () => {
  it('repairs a file name glued to a duplicate of itself', () => {
    // The official adidas store publishes listings whose image URL repeats the
    // file name: "…/ID8754_00_plp_standard.jpgID8754_00_plp_standard.jpg".
    expect(
      sanitizeImageUrl(
        'https://assets.adidas.com/images/3129899d6c004987a6c15f49bb86808e_9366/ID8754_00_plp_standard.jpgID8754_00_plp_standard.jpg',
      ),
    ).toBe(
      'https://assets.adidas.com/images/3129899d6c004987a6c15f49bb86808e_9366/ID8754_00_plp_standard.jpg',
    );
  });

  it('leaves a normal URL untouched', () => {
    expect(sanitizeImageUrl('https://i.ebayimg.com/images/g/K9oAAeSw31hrEbqw/s-l1600.jpg')).toBe(
      'https://i.ebayimg.com/images/g/K9oAAeSw31hrEbqw/s-l1600.jpg',
    );
    expect(
      sanitizeImageUrl('https://assets.adidas.com/images/w_840,h_840/ID8760_03_standard.jpg'),
    ).toBe('https://assets.adidas.com/images/w_840,h_840/ID8760_03_standard.jpg');
  });

  it('keeps the query string intact', () => {
    expect(sanitizeImageUrl('https://i.ebayimg.com/images/g/abc/s-l500.jpg?w=500')).toBe(
      'https://i.ebayimg.com/images/g/abc/s-l500.jpg?w=500',
    );
  });

  it('returns null for a missing value', () => {
    expect(sanitizeImageUrl(undefined)).toBeNull();
    expect(sanitizeImageUrl('')).toBeNull();
  });
});

describe('mapItemLocation', () => {
  it('reads the location object eBay actually sends', () => {
    expect(
      mapItemLocation({
        city: 'Spartanburg',
        stateOrProvince: 'South Carolina',
        postalCode: '293**',
        country: 'US',
      }),
    ).toBe('Spartanburg, South Carolina · EE.UU.');
  });

  it('falls back gracefully', () => {
    expect(mapItemLocation({ country: 'US' })).toBe('EE.UU.');
    expect(mapItemLocation(null)).toBeNull();
    expect(mapItemLocation('')).toBeNull();
    expect(mapItemLocation('Madrid, España')).toBe('Madrid, España');
  });
});

const CONFIG: EbayEnvConfig = {
  clientId: 'test-client',
  clientSecret: 'test-secret',
  marketplaceId: 'EBAY_US',
  apiEnv: 'production',
};

const SEARCH_BODY = {
  total: 3,
  itemSummaries: [
    {
      itemId: 'v1|1|0',
      title: 'Full item',
      price: { value: '19.99', currency: 'USD' },
      image: { imageUrl: 'https://i.ebayimg.com/a.jpg' },
      itemWebUrl: 'https://www.ebay.com/itm/1',
      condition: 'NEW',
      itemLocation: 'Austin, TX',
      seller: { username: 'seller-one' },
      shippingOptions: [{ shippingCost: { value: '0.00', currency: 'USD' } }],
      estimatedAvailableQuantity: 2,
    },
    { itemId: 'v1|2|0', title: 'Minimal item' },
    { title: 'No id — dropped' },
  ],
};

const ITEM_BODY = {
  itemId: 'abc/123',
  title: 'Vintage camera',
  description:
    '<p>All-original body.</p><p>Light seals replaced in 2024.</p><script>alert(1)</script>',
  price: { value: '45.00', currency: 'USD' },
  image: { imageUrl: 'https://i.ebayimg.com/big.jpg' },
  itemWebUrl: 'https://www.ebay.com/itm/123',
  condition: 'USED',
  itemLocation: 'Austin, TX',
  seller: { username: 'shutterbug' },
  shippingOptions: [{ shippingCost: { value: '0.00', currency: 'USD' } }],
  estimatedAvailableQuantity: 3,
};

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
  }) as unknown as FetchFn;
  return { fn, calls };
}

describe('buildSearchUrl', () => {
  it('builds the Browse search URL with encoded query, limit and offset', () => {
    expect(
      buildSearchUrl(CONFIG, { q: 'lego star wars', limit: 24, offset: 48 }),
    ).toBe(
      'https://api.ebay.com/buy/browse/v1/item_summary/search?q=lego%20star%20wars&limit=24&offset=48',
    );
  });

  it('defaults limit and offset, and swaps the sandbox base URL', () => {
    expect(buildSearchUrl({ ...CONFIG, apiEnv: 'sandbox' }, { q: 'watch' })).toBe(
      'https://api.sandbox.ebay.com/buy/browse/v1/item_summary/search?q=watch&limit=24&offset=0',
    );
  });

  it('clamps limit and offset into eBay-safe ranges', () => {
    const url = buildSearchUrl(CONFIG, { q: 'x', limit: 1000, offset: -5 });
    expect(url).toContain('limit=200');
    expect(url).toContain('offset=0');
  });
});

describe('buildSearchUrl seller filter', () => {
  it('appends no filter parameter when the seller list is empty', () => {
    const url = buildSearchUrl(CONFIG, { q: 'sneakers', sellers: [] });
    expect(url).toBe(
      'https://api.ebay.com/buy/browse/v1/item_summary/search?q=sneakers&limit=24&offset=0',
    );
    expect(url).not.toContain('filter=');
  });

  it('appends the documented sellers filter with raw braces and pipes', () => {
    expect(
      buildSearchUrl(CONFIG, {
        q: 'sneakers',
        sellers: ['adidas', 'reebok', 'official_shoebacca'],
      }),
    ).toBe(
      'https://api.ebay.com/buy/browse/v1/item_summary/search?q=sneakers&limit=24&offset=0&filter=sellers:{adidas|reebok|official_shoebacca}',
    );
  });

  it('preserves the given seller order and drops empty entries', () => {
    expect(
      buildSearchUrl(CONFIG, { q: 'x', sellers: ['official_shoebacca', '', 'adidas'] }),
    ).toContain('filter=sellers:{official_shoebacca|adidas}');
  });

  it('browses a category without a keyword (the whole store catalogue)', () => {
    const url = buildSearchUrl(CONFIG, {
      categoryIds: [ALL_STORE_CATEGORY_ID, 'junk', ''],
      sellers: ['adidas_official'],
    });
    expect(url).toBe(
      'https://api.ebay.com/buy/browse/v1/item_summary/search?category_ids=11450&limit=24&offset=0&filter=sellers:{adidas_official}',
    );
    expect(url).not.toContain('?q=');
    expect(url).not.toContain('&q=');
  });
});

describe('buildTokenRequest', () => {
  it('posts client_credentials against the OAuth token endpoint with Basic auth', () => {
    const request = buildTokenRequest(CONFIG);
    expect(request.url).toBe('https://api.ebay.com/identity/v1/oauth2/token');
    expect(request.init.method).toBe('POST');
    const headers = new Headers(request.init.headers as HeadersInit);
    expect(headers.get('Content-Type')).toBe('application/x-www-form-urlencoded');
    expect(headers.get('Authorization')).toBe(
      `Basic ${Buffer.from('test-client:test-secret').toString('base64')}`,
    );
    expect(String(request.init.body)).toBe(
      'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope',
    );
  });

  it('points at the sandbox host when configured', () => {
    const request = buildTokenRequest({ ...CONFIG, apiEnv: 'sandbox' });
    expect(request.url).toBe('https://api.sandbox.ebay.com/identity/v1/oauth2/token');
  });
});

describe('parseTokenResponse', () => {
  it('extracts the bearer token and expiry from the eBay payload', () => {
    const now = 1_700_000_000_000;
    expect(parseTokenResponse({ access_token: 'tok', expires_in: 7200 }, now)).toEqual({
      token: 'tok',
      expiresAt: now + 7_200_000,
    });
  });

  it('falls back to a two-hour expiry and rejects empty tokens', () => {
    expect(parseTokenResponse({ access_token: 'tok' }, 5)).toEqual({
      token: 'tok',
      expiresAt: 5 + 7_200_000,
    });
    expect(() => parseTokenResponse({ access_token: '   ' }, 5)).toThrow(EbayError);
  });
});

describe('getSearchPage', () => {
  it('reuses the cached token until expires_in minus the five-minute margin', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok-1', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: SEARCH_BODY }),
      },
    ]);
    const base = {
      q: 'drone',
      limit: 24,
      offset: 0,
      clientId: 'cache-client',
      clientSecret: 's',
      fetchFn: fn,
    };

    await getSearchPage({ ...base, nowFn: () => 1_000 });
    await getSearchPage({ ...base, nowFn: () => 1_000 + 60_000 });
    const tokenCallsWithinValidity = calls.filter((call) => call.url.includes('/identity/'));
    expect(tokenCallsWithinValidity).toHaveLength(1);
    expect(tokenCallsWithinValidity[0]?.init?.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from('cache-client:s').toString('base64')}`,
    });

    // expires_in (7200s) minus the 5-minute margin → refresh after 6900s.
    await getSearchPage({ ...base, nowFn: () => 1_000 + 6_900_001 });
    expect(calls.filter((call) => call.url.includes('/identity/'))).toHaveLength(2);
  });

  it('sends the bearer token and marketplace header on the search request', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: SEARCH_BODY }),
      },
    ]);
    await getSearchPage({
      q: 'drone',
      clientId: 'header-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    const searchCall = calls.find((call) => call.url.includes('/item_summary/search'));
    expect(searchCall?.init?.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
    });
  });

  it('maps summaries defensively: full item, minimal item, and drops items without an id', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: SEARCH_BODY }),
      },
    ]);
    const result = await getSearchPage({
      q: 'drone',
      clientId: 'map-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(result.total).toBe(3);
    expect(result.items).toHaveLength(2);
    const [full, minimal] = result.items;
    expect(full).toEqual({
      id: 'v1|1|0',
      title: 'Full item',
      price: { value: '19.99', currency: 'USD' },
      imageUrl: 'https://i.ebayimg.com/a.jpg',
      itemWebUrl: 'https://www.ebay.com/itm/1',
      condition: 'NEW',
      itemLocation: 'Austin, TX',
      sellerName: 'seller-one',
      brand: '',
      shipping: { value: '0.00', currency: 'USD' },
      quantity: 2,
    });
    expect(minimal).toEqual({
      id: 'v1|2|0',
      title: 'Minimal item',
      price: null,
      imageUrl: null,
      itemWebUrl: null,
      condition: null,
      itemLocation: null,
      sellerName: null,
      brand: '',
      shipping: null,
      quantity: null,
    });
  });

  it('returns an empty page without calling the API when the query is blank', async () => {
    const { fn, calls } = fakeFetch([]);
    const result = await getSearchPage({ q: '   ', fetchFn: fn });
    expect(result).toEqual({ total: 0, items: [] });
    expect(calls).toHaveLength(0);
  });

  it('passes the seller selection through as the documented filter parameter', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: SEARCH_BODY }),
      },
    ]);
    await getSearchPage({
      q: 'sneakers',
      sellers: ['adidas', 'reebok', 'official_shoebacca'],
      clientId: 'seller-filter-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    const searchCall = calls.find((call) => call.url.includes('/item_summary/search'));
    expect(searchCall?.url).toContain('filter=sellers:{adidas|reebok|official_shoebacca}');
  });

  it('sends no seller filter when the selection is empty', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: SEARCH_BODY }),
      },
    ]);
    await getSearchPage({
      q: 'sneakers',
      sellers: [],
      clientId: 'seller-empty-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    const searchCall = calls.find((call) => call.url.includes('/item_summary/search'));
    expect(searchCall?.url).not.toContain('filter=');
  });

  it('raises a typed config error before any request when credentials are missing', async () => {
    const { fn, calls } = fakeFetch([]);
    await expect(getSearchPage({ q: 'drone', fetchFn: fn })).rejects.toMatchObject({
      code: 'config',
    });
    expect(calls).toHaveLength(0);
  });

  it('maps 401 invalid_client, 429, and unexpected payloads onto typed errors', async () => {
    const tokenRejected = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 401, body: {} }),
      },
    ]);
    await expect(
      getSearchPage({ q: 'drone', clientId: 'auth-1', clientSecret: 's', fetchFn: tokenRejected.fn }),
    ).rejects.toMatchObject({ code: 'auth' });

    const searchRejected = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 't', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/'),
        respond: () => ({ status: 401, body: {} }),
      },
    ]);
    await expect(
      getSearchPage({
        q: 'drone',
        clientId: 'auth-2',
        clientSecret: 's',
        fetchFn: searchRejected.fn,
        nowFn: () => 1_000,
      }),
    ).rejects.toMatchObject({ code: 'auth' });

    const rateLimited = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 't', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/'),
        respond: () => ({ status: 429, body: {} }),
      },
    ]);
    await expect(
      getSearchPage({
        q: 'drone',
        clientId: 'auth-3',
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
        match: (url) => url.includes('/item_summary/'),
        respond: () => ({ status: 200, body: 'not-json' }),
      },
    ]);
    await expect(
      getSearchPage({
        q: 'drone',
        clientId: 'auth-4',
        clientSecret: 's',
        fetchFn: malformed.fn,
        nowFn: () => 1_000,
      }),
    ).rejects.toMatchObject({ code: 'api' });
  });

  it('wraps network failures into a typed network error', async () => {
    const failing = (async () => {
      throw new TypeError('network down');
    }) as unknown as FetchFn;
    await expect(
      getSearchPage({ q: 'drone', clientId: 'net-1', clientSecret: 's', fetchFn: failing }),
    ).rejects.toMatchObject({ code: 'network' });
  });
});

describe('getItem', () => {
  it('fetches the item detail, encodes the id, and strips description HTML', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/buy/browse/v1/item/'),
        respond: () => ({ status: 200, body: ITEM_BODY }),
      },
    ]);
    const item = await getItem('abc/123', {
      clientId: 'item-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(calls[calls.length - 1]?.url).toBe(
      'https://api.ebay.com/buy/browse/v1/item/abc%2F123',
    );
    expect(item.title).toBe('Vintage camera');
    expect(item.descriptionText).toBe('All-original body.\nLight seals replaced in 2024.');
    expect(item.price).toEqual({ value: '45.00', currency: 'USD' });
    expect(item.shipping).toEqual({ value: '0.00', currency: 'USD' });
    expect(item.quantity).toBe(3);
  });

  it('maps a 404 onto a not_found error', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/buy/browse/v1/item/'),
        respond: () => ({ status: 404, body: {} }),
      },
    ]);
    await expect(
      getItem('gone', {
        clientId: 'item-404',
        clientSecret: 's',
        fetchFn: fn,
        nowFn: () => 1_000,
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('stripHtml', () => {
  it('strips tags, drops scripts and styles, and decodes entities', () => {
    expect(
      stripHtml(
        '<p>A &lt;b&gt;tag&lt;/b&gt;<br>line&#39;s &#x27;nother</p><style>.x{color:red}</style>',
      ),
    ).toBe("A <b>tag</b>\nline's 'nother");
  });

  it('collapses runs of whitespace but keeps line breaks', () => {
    expect(stripHtml('<div>One</div>   <div>Two</div><div>Three</div>')).toBe(
      'One\nTwo\nThree',
    );
  });
});

describe('formatPrice', () => {
  it('formats a currency value for display and tolerates junk', () => {
    expect(formatPrice({ value: '19.99', currency: 'USD' })).toBe('$19.99');
    expect(formatPrice({ value: '12.00', currency: 'EUR' })).toContain('12.00');
    expect(formatPrice(null)).toBeNull();
    expect(formatPrice({ value: '', currency: 'USD' })).toBeNull();
    expect(formatPrice({ value: 'contact seller', currency: 'USD' })).toBe('USD contact seller');
  });
});

describe('mapCondition', () => {
  it('maps the common English condition strings to Spanish', () => {
    expect(mapCondition('New')).toBe('Nuevo');
    expect(mapCondition('NEW')).toBe('Nuevo');
    expect(mapCondition('Like New')).toBe('Como nuevo');
    expect(mapCondition('Pre-Owned')).toBe('Usado');
    expect(mapCondition('Used')).toBe('Usado');
    expect(mapCondition('New with defects')).toBe('Nuevo con defectos');
    expect(mapCondition('Unspecified')).toBe('Sin especificar');
  });

  it('passes unknown conditions through untouched and nulls empty input', () => {
    expect(mapCondition('Very Good')).toBe('Very Good');
    expect(mapCondition(null)).toBeNull();
    expect(mapCondition('   ')).toBeNull();
  });
});

describe('explainEbayError', () => {
  it('explains typed eBay failures in plain language', () => {
    expect(explainEbayError(new EbayError('auth', 'bad keys')).title).toBe('bad keys');
    expect(explainEbayError(new EbayError('not_found', 'gone')).title).toBe('gone');
    const mystery = explainEbayError(new Error('boom'));
    expect(mystery.title).not.toBe('boom');
  });
});

describe('parseSellerSelection', () => {
  const ALLOWLIST = ['adidas', 'reebok', 'official_shoebacca'];

  it('matches usernames case-insensitively and maps back to canonical values', () => {
    expect(parseSellerSelection('ADIDAS', ALLOWLIST)).toEqual(['adidas']);
    expect(parseSellerSelection('Official_Shoebacca', ALLOWLIST)).toEqual(['official_shoebacca']);
  });

  it('keeps valid selections in input order, dropping unknown and empty entries', () => {
    expect(
      parseSellerSelection('reebok, ADIDAS, nosuchstore, , official_shoebacca', ALLOWLIST),
    ).toEqual(['reebok', 'adidas', 'official_shoebacca']);
  });

  it('dedupes repeated selections case-insensitively', () => {
    expect(parseSellerSelection('adidas, ADIDAS, adidas', ALLOWLIST)).toEqual(['adidas']);
  });

  it('returns the FULL allowlist when the parameter is missing or blank (the store is always scoped)', () => {
    // The storefront is ALWAYS the three stores: a missing `sellers`
    // parameter means the full allowlist, not the whole marketplace.
    expect(parseSellerSelection(null, ALLOWLIST)).toEqual(ALLOWLIST);
    expect(parseSellerSelection(undefined, ALLOWLIST)).toEqual(ALLOWLIST);
    expect(parseSellerSelection('', ALLOWLIST)).toEqual(ALLOWLIST);
    expect(parseSellerSelection('   ', ALLOWLIST)).toEqual(ALLOWLIST);
  });

  it('falls back to the full allowlist when the parameter is present but nothing in it is valid (injection attempt)', () => {
    // Failsafe: a manipulated URL never opens the whole marketplace.
    expect(parseSellerSelection('notaseller', ALLOWLIST)).toEqual(ALLOWLIST);
    expect(parseSellerSelection('adidas">, <script', ALLOWLIST)).toEqual(ALLOWLIST);
  });

  it('keeps the valid subset when only some entries are known', () => {
    expect(parseSellerSelection('adidas,notaseller', ALLOWLIST)).toEqual(['adidas']);
  });

  it('returns an empty selection for an empty allowlist (no restriction configured)', () => {
    expect(parseSellerSelection('adidas', [])).toEqual([]);
    expect(parseSellerSelection(null, [])).toEqual([]);
  });
});

describe('buildSearchUrl filter parameters', () => {
  it('appends the aspect filter percent-encoded', () => {
    expect(
      buildSearchUrl(CONFIG, {
        q: 'sneakers',
        aspectFilter: 'categoryId:15709,US Shoe Size:{9.5}',
      }),
    ).toContain(
      'aspect_filter=categoryId%3A15709%2CUS%20Shoe%20Size%3A%7B9.5%7D',
    );
  });

  it('appends the eBay sort parameter when requested', () => {
    expect(buildSearchUrl(CONFIG, { q: 'sneakers', sort: 'newlyListed' })).toContain(
      'sort=newlyListed',
    );
  });

  it('never sends a price sort to eBay (it is ignored when a filter is present)', () => {
    // eBay silently ignores sort=price_asc|price_desc whenever a filter is
    // present, so the price orders are applied server-side instead.
    const url = buildSearchUrl(CONFIG, {
      q: 'sneakers',
      sellers: ['adidas_official'],
      sort: 'price_asc',
    });
    expect(url).not.toContain('sort=');
  });

  it('sends no aspect filter and no sort when neither is requested', () => {
    const url = buildSearchUrl(CONFIG, { q: 'sneakers' });
    expect(url).not.toContain('aspect_filter=');
    expect(url).not.toContain('sort=');
  });
});

describe('getRefinements', () => {
  const REFINEMENT_BODY = {
    total: 13_186,
    refinement: {
      aspectDistributions: [
        {
          localizedAspectName: 'Brand',
          aspectValueDistributions: [
            { localizedAspectValue: 'adidas', matchCount: 20_528 },
            { localizedAspectValue: 'PUMA', matchCount: 21_902 },
          ],
        },
        {
          localizedAspectName: 'US Shoe Size',
          aspectValueDistributions: [{ localizedAspectValue: '9.5', matchCount: 3_178 }],
        },
      ],
    },
  };

  it('asks for the aspect refinements of the scoped result', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: REFINEMENT_BODY }),
      },
    ]);
    const distributions = await getRefinements({
      q: 'sneakers',
      sellers: ['adidas_official', 'reebok_official'],
      clientId: 'refine-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    const searchCall = calls.find((call) => call.url.includes('/item_summary/search'));
    expect(searchCall?.url).toContain('fieldgroups=ASPECT_REFINEMENTS');
    expect(searchCall?.url).toContain('filter=sellers:{adidas_official|reebok_official}');
    expect(distributions.map((d) => d.name)).toEqual(['Brand', 'US Shoe Size']);
    expect(distributions[0]?.values[0]).toEqual({ value: 'adidas', count: 20_528 });
  });

  it('returns an empty array when the query is blank (no request at all)', async () => {
    const { fn, calls } = fakeFetch([]);
    expect(await getRefinements({ q: '  ', fetchFn: fn })).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('maps a 401 onto a typed auth error', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/'),
        respond: () => ({ status: 401, body: {} }),
      },
    ]);
    await expect(
      getRefinements({
        q: 'sneakers',
        clientId: 'refine-auth',
        clientSecret: 's',
        fetchFn: fn,
        nowFn: () => 1_000,
      }),
    ).rejects.toMatchObject({ code: 'auth' });
  });
});

describe('getSearchPageSorted', () => {
  const PRICED_BODY = {
    total: 13_186,
    itemSummaries: [
      { itemId: 'v1|1|0', title: 'A', price: { value: '30.00', currency: 'USD' } },
      { itemId: 'v1|2|0', title: 'B', price: { value: '10.00', currency: 'USD' } },
      { itemId: 'v1|3|0', title: 'C', price: { value: '20.00', currency: 'USD' } },
    ],
  };

  it('sorts by price ascending on the server and paginates the sorted slice', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: PRICED_BODY }),
      },
    ]);
    const result = await getSearchPageSorted({
      q: 'sneakers',
      sellers: ['adidas_official'],
      sort: 'precio_asc',
      limit: 2,
      offset: 0,
      clientId: 'sort-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(result.items.map((item) => item.id)).toEqual(['v1|2|0', 'v1|3|0']);
    // The window is requested wide, not page-sized.
    const searchCall = calls.find((call) => call.url.includes('/item_summary/search'));
    expect(searchCall?.url).toContain('limit=100');
  });

  it('defaults to ascending price when no sort is requested', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: PRICED_BODY }),
      },
    ]);
    const result = await getSearchPageSorted({
      q: 'sneakers',
      limit: 3,
      offset: 0,
      clientId: 'sort-default-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(result.items.map((item) => item.id)).toEqual(['v1|2|0', 'v1|3|0', 'v1|1|0']);
  });

  it('browses the whole-store category when no keyword is provided', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: PRICED_BODY }),
      },
    ]);
    const result = await getSearchPageSorted({
      categoryIds: [ALL_STORE_CATEGORY_ID],
      sellers: ['adidas_official'],
      limit: 2,
      offset: 0,
      clientId: 'catalog-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(result.items.map((item) => item.id)).toEqual(['v1|2|0', 'v1|3|0']);
    const searchCall = calls.find((call) => call.url.includes('/item_summary/search'));
    expect(searchCall?.url).toContain('category_ids=11450');
    expect(searchCall?.url).not.toContain('?q=');
    expect(searchCall?.url).not.toContain('&q=');
  });

  it('sorts by price descending and paginates the second page of the sorted slice', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: PRICED_BODY }),
      },
    ]);
    const result = await getSearchPageSorted({
      q: 'sneakers',
      sort: 'precio_desc',
      limit: 2,
      offset: 2,
      clientId: 'sort-desc-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    // Descending order is 30 → 20 → 10; the third slot is the 10.00 item.
    expect(result.items.map((item) => item.id)).toEqual(['v1|2|0']);
  });

  it('reports how many items the sort actually ordered', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: PRICED_BODY }),
      },
    ]);
    const result = await getSearchPageSorted({
      q: 'sneakers',
      sort: 'precio_asc',
      clientId: 'sort-window-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(result.total).toBe(13_186);
    // The fake answers with three items; the window reports what was
    // actually ordered, and the cap is flagged because the catalogue is
    // bigger than the window.
    expect(result.sortedWindow).toBe(3);
    expect(result.windowExhausted).toBe(true);
  });

  it('delegates the relevance order to eBay unchanged (no wide window)', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: PRICED_BODY }),
      },
    ]);
    const result = await getSearchPageSorted({
      q: 'sneakers',
      sort: 'relevancia',
      limit: 24,
      clientId: 'sort-rel-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(result.items.map((item) => item.id)).toEqual(['v1|1|0', 'v1|2|0', 'v1|3|0']);
    const searchCall = calls.find((call) => call.url.includes('/item_summary/search'));
    expect(searchCall?.url).toContain('limit=24');
    expect(searchCall?.url).not.toContain('sort=');
    expect(result.sortedWindow).toBeNull();
  });

  it('delegates the "newly listed" order to eBay', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: PRICED_BODY }),
      },
    ]);
    await getSearchPageSorted({
      q: 'sneakers',
      sort: 'nuevos',
      clientId: 'sort-new-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    const searchCall = calls.find((call) => call.url.includes('/item_summary/search'));
    expect(searchCall?.url).toContain('sort=newlyListed');
  });

  it('never sends a price sort upstream', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: PRICED_BODY }),
      },
    ]);
    await getSearchPageSorted({
      q: 'sneakers',
      sellers: ['adidas_official'],
      sort: 'precio_asc',
      clientId: 'sort-nosend-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    const searchCall = calls.find((call) => call.url.includes('/item_summary/search'));
    expect(searchCall?.url).not.toContain('sort=');
  });

  it('returns an empty page without calling the API when the query is blank', async () => {
    const { fn, calls } = fakeFetch([]);
    const result = await getSearchPageSorted({
      q: '   ',
      sort: 'precio_asc',
      fetchFn: fn,
    });
    expect(result.items).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('merges several categories for a price sort: dedupes by id, orders across categories, sums totals minus observed duplicates', async () => {
    const { fn, calls } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('category_ids=111'),
        respond: () => ({
          status: 200,
          body: {
            total: 100,
            itemSummaries: [
              { itemId: 'v1|a1|0', title: 'A1', price: { value: '30.00', currency: 'USD' } },
              { itemId: 'v1|shared|0', title: 'Shared', price: { value: '10.00', currency: 'USD' } },
              { itemId: 'v1|a2|0', title: 'A2', price: { value: '50.00', currency: 'USD' } },
            ],
          },
        }),
      },
      {
        match: (url) => url.includes('category_ids=222'),
        respond: () => ({
          status: 200,
          body: {
            total: 200,
            itemSummaries: [
              { itemId: 'v1|shared|0', title: 'Shared', price: { value: '10.00', currency: 'USD' } },
              { itemId: 'v1|b1|0', title: 'B1', price: { value: '20.00', currency: 'USD' } },
              { itemId: 'v1|b2|0', title: 'B2', price: { value: '40.00', currency: 'USD' } },
            ],
          },
        }),
      },
    ]);
    const result = await getSearchPageSorted({
      categoryIds: ['111', '222'],
      sellers: ['adidas_official'],
      sort: 'precio_asc',
      limit: 3,
      offset: 1,
      clientId: 'sort-multi-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    // Cross-category price order: 10 (shared) → 20 (b1) → 30 (a1) → 40 → 50;
    // offset 1, limit 3 → b1, a1, b2. The shared id appears exactly once.
    expect(result.items.map((item) => item.id)).toEqual(['v1|b1|0', 'v1|a1|0', 'v1|b2|0']);
    // total = 100 + 200 − 1 duplicate observed in the fetched windows.
    expect(result.total).toBe(299);
    expect(result.sortedWindow).toBe(5);
    // Each category was requested separately (the API 400s multi-category).
    const searchCalls = calls.filter((call) => call.url.includes('/item_summary/search'));
    expect(searchCalls).toHaveLength(2);
    expect(searchCalls.every((call) => !call.url.includes('category_ids=111,222'))).toBe(true);
    expect(searchCalls.some((call) => call.url.includes('category_ids=111'))).toBe(true);
    expect(searchCalls.some((call) => call.url.includes('category_ids=222'))).toBe(true);
  });

  it('merges several categories round-robin for the relevance order', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('category_ids=111'),
        respond: () => ({
          status: 200,
          body: {
            total: 10,
            itemSummaries: [
              { itemId: 'v1|a1|0', title: 'A1', price: { value: '1.00', currency: 'USD' } },
              { itemId: 'v1|a2|0', title: 'A2', price: { value: '2.00', currency: 'USD' } },
            ],
          },
        }),
      },
      {
        match: (url) => url.includes('category_ids=222'),
        respond: () => ({
          status: 200,
          body: {
            total: 20,
            itemSummaries: [
              { itemId: 'v1|b1|0', title: 'B1', price: { value: '3.00', currency: 'USD' } },
              { itemId: 'v1|b2|0', title: 'B2', price: { value: '4.00', currency: 'USD' } },
            ],
          },
        }),
      },
    ]);
    const result = await getSearchPageSorted({
      categoryIds: ['111', '222'],
      sort: 'relevancia',
      limit: 3,
      offset: 0,
      clientId: 'sort-multi-rel-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(result.items.map((item) => item.id)).toEqual(['v1|a1|0', 'v1|b1|0', 'v1|a2|0']);
    expect(result.total).toBe(30);
    expect(result.sortedWindow).toBeNull();
  });

  it('merges the refinements of several categories by summing the counts', async () => {
    const bodyFor = (brandCount: number) => ({
      total: 10,
      refinement: {
        aspectDistributions: [
          {
            localizedAspectName: 'Brand',
            aspectValueDistributions: [
              { localizedAspectValue: 'adidas', matchCount: brandCount },
            ],
          },
        ],
      },
    });
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('category_ids=111'),
        respond: () => ({ status: 200, body: bodyFor(10) }),
      },
      {
        match: (url) => url.includes('category_ids=222'),
        respond: () => ({ status: 200, body: bodyFor(7) }),
      },
    ]);
    const distributions = await getRefinements({
      categoryIds: ['111', '222'],
      sellers: ['adidas_official'],
      clientId: 'refine-multi-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(distributions).toEqual([
      { name: 'Brand', values: [{ value: 'adidas', count: 17 }] },
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Discounts (marketingPrice) — the bug the user reported: eBay shows a */
/* discounted price and the storefront only rendered `price`.          */
/* ------------------------------------------------------------------ */

const DISCOUNTED_SEARCH_BODY = {
  total: 1,
  itemSummaries: [
    {
      itemId: 'v1|1|0',
      title: 'Discounted sneaker',
      price: { value: '28.00', currency: 'USD' },
      marketingPrice: {
        originalPrice: { value: '60.00', currency: 'USD' },
        discountPercentage: '53',
        discountAmount: { value: '32.00', currency: 'USD' },
        priceTreatment: 'LIST_PRICE',
      },
    },
  ],
};

describe('mapSummary discount mapping', () => {
  it('maps the marketingPrice into the original price and the discount', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: DISCOUNTED_SEARCH_BODY }),
      },
    ]);
    const result = await getSearchPage({
      q: 'sneakers',
      clientId: 'discount-client',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    const item = result.items[0];
    expect(item?.price).toEqual({ value: '28.00', currency: 'USD' });
    expect(item?.originalPrice).toEqual({ value: '60.00', currency: 'USD' });
    expect(item?.discountPercentage).toBe(53);
    expect(item?.discountAmount).toEqual({ value: '32.00', currency: 'USD' });
  });

  it('leaves the discount fields absent when eBay sends no marketingPrice', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({ status: 200, body: SEARCH_BODY }),
      },
    ]);
    const result = await getSearchPage({
      q: 'sneakers',
      clientId: 'discount-client-2',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(result.items[0]?.originalPrice).toBeUndefined();
    expect(result.items[0]?.discountPercentage).toBeUndefined();
    expect(result.items[0]?.discountAmount).toBeUndefined();
  });

  it('accepts the decimal percentage string the detail payload sends', async () => {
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
            title: 'Discounted sneaker',
            price: { value: '28.00', currency: 'USD' },
            marketingPrice: {
              originalPrice: { value: '60.00', currency: 'USD' },
              discountPercentage: '53.0',
              discountAmount: { value: '32.00', currency: 'USD' },
              priceTreatment: 'LIST_PRICE',
            },
          },
        }),
      },
    ]);
    const item = await getItem('v1|1|0', {
      clientId: 'discount-client-3',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(item.originalPrice).toEqual({ value: '60.00', currency: 'USD' });
    expect(item.discountPercentage).toBe(53);
    expect(item.discountAmount).toEqual({ value: '32.00', currency: 'USD' });
  });

  it('ignores a malformed marketingPrice instead of inventing a discount', async () => {
    const { fn } = fakeFetch([
      {
        match: (url) => url.includes('/identity/'),
        respond: () => ({ status: 200, body: { access_token: 'tok', expires_in: 7200 } }),
      },
      {
        match: (url) => url.includes('/item_summary/search'),
        respond: () => ({
          status: 200,
          body: {
            total: 1,
            itemSummaries: [
              {
                itemId: 'v1|9|0',
                title: 'Broken discount',
                price: { value: '10.00', currency: 'USD' },
                marketingPrice: { discountPercentage: 'not-a-number' },
              },
            ],
          },
        }),
      },
    ]);
    const result = await getSearchPage({
      q: 'sneakers',
      clientId: 'discount-client-4',
      clientSecret: 's',
      fetchFn: fn,
      nowFn: () => 1_000,
    });
    expect(result.items[0]?.originalPrice).toBeUndefined();
    expect(result.items[0]?.discountPercentage).toBeUndefined();
    expect(result.items[0]?.discountAmount).toBeUndefined();
  });
});
