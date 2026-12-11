import { describe, expect, it, vi } from 'vitest';
import {
  envCopEnabled,
  envOverrideRate,
  envRateEndpoint,
  formatCop,
  formatCopRange,
  formatPriceForDisplay,
  formatRate,
  formatRateDate,
  formatUsd,
  getRate,
  parseRatePayload,
  RATE_ENDPOINT,
  rateNote,
  resetRateCache,
  type RateInfo,
} from '../src/lib/currency';

/* ------------------------------------------------------------------ */
/* formatCop                                                           */
/* ------------------------------------------------------------------ */

describe('formatCop', () => {
  it('formats a USD amount as Colombian pesos with the es-CO grouping', () => {
    // 42.32 USD × 3509.311257 = 148.514,05… → "$148.514"
    const formatted = formatCop(42.32, 3509.311257);
    expect(formatted).toBe('$148.514');
  });

  it('drops the cents (COP has no cents in practice)', () => {
    expect(formatCop(1, 3509.311257)).toBe('$3.509');
    expect(formatCop(0.5, 3509.311257)).toBe('$1.755');
  });

  it('uses the es-CO thousands separator, not the US one', () => {
    const formatted = formatCop(1000, 3509.311257);
    expect(formatted).toContain('.');
    expect(formatted).not.toContain(',');
  });

  it('rounds to whole pesos', () => {
    // 1.0001 × 3509.311257 = 3509,66… → "$3.510"
    expect(formatCop(1.0001, 3509.311257)).toBe('$3.510');
    expect(formatCop(0.0001, 3509.311257)).toBe('$0');
  });

  it('returns a neutral placeholder for a non-finite or negative amount', () => {
    expect(formatCop(Number.NaN, 3509)).toBe('Precio a consultar');
    expect(formatCop(Number.POSITIVE_INFINITY, 3509)).toBe('Precio a consultar');
    expect(formatCop(-1, 3509)).toBe('Precio a consultar');
  });

  it('returns a neutral placeholder for a non-positive or non-finite rate', () => {
    expect(formatCop(10, 0)).toBe('Precio a consultar');
    expect(formatCop(10, -3509)).toBe('Precio a consultar');
    expect(formatCop(10, Number.NaN)).toBe('Precio a consultar');
  });

  it('treats a null/undefined amount as absent', () => {
    expect(formatCop(null as unknown as number, 3509)).toBe('Precio a consultar');
    expect(formatCop(undefined as unknown as number, 3509)).toBe('Precio a consultar');
  });
});

/* ------------------------------------------------------------------ */
/* formatUsd (the fallback path)                                       */
/* ------------------------------------------------------------------ */

describe('formatUsd', () => {
  it('formats a USD amount with the US currency style', () => {
    expect(formatUsd(42.32)).toBe('$42.32');
  });

  it('keeps two decimals for USD', () => {
    expect(formatUsd(20)).toBe('$20.00');
  });

  it('returns a neutral placeholder for a non-finite or negative amount', () => {
    expect(formatUsd(Number.NaN)).toBe('Precio a consultar');
    expect(formatUsd(-1)).toBe('Precio a consultar');
  });
});

/* ------------------------------------------------------------------ */
/* formatRate / formatRateDate                                         */
/* ------------------------------------------------------------------ */

describe('formatRate', () => {
  it('formats the rate with the es-CO grouping and no decimals beyond three', () => {
    expect(formatRate(3509.311257)).toBe('3.509');
  });

  it('rounds the rate to whole pesos (COP has no cents)', () => {
    expect(formatRate(1.5)).toBe('2');
    expect(formatRate(3509.4)).toBe('3.509');
    expect(formatRate(3509.6)).toBe('3.510');
  });

  it('returns an empty string for a non-finite or non-positive rate', () => {
    expect(formatRate(Number.NaN)).toBe('');
    expect(formatRate(0)).toBe('');
    expect(formatRate(-1)).toBe('');
  });
});

describe('formatRateDate', () => {
  it('formats the provider date as a short es-CO date', () => {
    expect(formatRateDate('Wed, 09 Dec 2026 00:02:32 +0000')).toBe('9 de diciembre de 2026');
  });

  it('accepts an ISO 8601 timestamp too', () => {
    expect(formatRateDate('2026-12-09T00:02:32Z')).toBe('9 de diciembre de 2026');
  });

  it('returns an empty string for an absent or unparseable date', () => {
    expect(formatRateDate('')).toBe('');
    expect(formatRateDate('no es una fecha')).toBe('');
  });
});

/* ------------------------------------------------------------------ */
/* formatCopRange                                                      */
/* ------------------------------------------------------------------ */

describe('formatCopRange', () => {
  it('formats a COP price range with an en dash', () => {
    expect(formatCopRange(21, 28, 3509.311257)).toBe('$73.696 – $98.261');
  });

  it('formats a single value as a plain price', () => {
    expect(formatCopRange(24, 24, 3509.311257)).toBe('$84.223');
  });

  it('returns null when a bound is missing', () => {
    expect(formatCopRange(null, 28, 3509)).toBeNull();
    expect(formatCopRange(21, null, 3509)).toBeNull();
  });

  it('applies the markup to both ends of the range', () => {
    // 21 USD × 1.35 = 28.35 → $99.489 · 28 USD × 1.35 = 37.8 → $132.652
    expect(formatCopRange(21, 28, 3509.311257, 0.35)).toBe('$99.489 – $132.652');
  });

  it('returns null when the rate is unusable', () => {
    expect(formatCopRange(21, 28, 0)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* formatPriceForDisplay — the one price formatter the UI uses        */
/* ------------------------------------------------------------------ */

describe('formatPriceForDisplay', () => {
  it('shows Colombian pesos when a rate is available', () => {
    expect(formatPriceForDisplay({ value: '42.32', currency: 'USD' }, 3509.311257)).toBe(
      '$148.514',
    );
  });

  it('falls back to the real USD price when there is no rate', () => {
    expect(formatPriceForDisplay({ value: '42.32', currency: 'USD' }, 0)).toBe('$42.32');
  });

  it('shows the placeholder when the listing has no price', () => {
    expect(formatPriceForDisplay(null, 3509)).toBe('Precio a consultar');
    expect(formatPriceForDisplay({ value: '' }, 3509)).toBe('Precio a consultar');
    expect(formatPriceForDisplay({ value: 'no es un número' }, 3509)).toBe('Precio a consultar');
  });

  it('adds the profit markup to the selling price', () => {
    // 42.32 USD × 1.35 = 57.132 USD → 57.132 × 3509.311257 = $200.494
    expect(formatPriceForDisplay({ value: '42.32', currency: 'USD' }, 3509.311257, 0.35)).toBe(
      '$200.494',
    );
    // Without a markup the price is exactly the cost.
    expect(formatPriceForDisplay({ value: '42.32', currency: 'USD' }, 3509.311257, 0)).toBe(
      '$148.514',
    );
  });

  it('applies the markup to the USD fallback too', () => {
    expect(formatPriceForDisplay({ value: '42.32', currency: 'USD' }, 0, 0.35)).toBe('$57.13');
  });
});

/* ------------------------------------------------------------------ */
/* rateNote                                                            */
/* ------------------------------------------------------------------ */

describe('rateNote', () => {
  it('prints the rate and its date', () => {
    expect(
      rateNote({
        rate: 3509.311257,
        updatedAt: 'Wed, 09 Dec 2026 00:02:32 +0000',
        source: 'live',
      }),
    ).toBe('Tasa del día: 1 USD = 3.509 COP · actualizada el 9 de diciembre de 2026');
  });

  it('prints the rate alone when the provider reported no date', () => {
    expect(rateNote({ rate: 3509, updatedAt: null, source: 'override' })).toBe(
      'Tasa del día: 1 USD = 3.509 COP',
    );
  });

  it('says the prices are in USD when no rate is available', () => {
    expect(rateNote({ rate: 0, updatedAt: null, source: 'fallback' })).toBe(
      'Precios en USD — tasa no disponible',
    );
  });

  it('says the rate was not applied when the COP display is switched off', () => {
    expect(
      rateNote({ rate: 3509.311257, updatedAt: null, source: 'live' }, 0),
    ).toBe('Precios en USD — tasa del día no aplicada');
  });

  it('never contains a URL (the note is plain text, never a link)', () => {
    const note = rateNote({
      rate: 3509.311257,
      updatedAt: 'Wed, 09 Dec 2026 00:02:32 +0000',
      source: 'live',
    });
    expect(note).not.toContain('http');
    expect(note).not.toContain('://');
  });
});

/* ------------------------------------------------------------------ */
/* parseRatePayload — the provider payload guard                       */
/* ------------------------------------------------------------------ */

describe('parseRatePayload', () => {
  it('reads the COP rate and the update date from the live payload', () => {
    const payload = {
      result: 'success',
      base_code: 'USD',
      time_last_update_utc: 'Wed, 09 Dec 2026 00:02:32 +0000',
      rates: { COP: 3509.311257, EUR: 0.920685, USD: 1 },
    };
    expect(parseRatePayload(payload)).toEqual({
      rate: 3509.311257,
      updatedAt: 'Wed, 09 Dec 2026 00:02:32 +0000',
    });
  });

  it('rejects a payload without a usable COP rate', () => {
    expect(parseRatePayload(null)).toBeNull();
    expect(parseRatePayload({ result: 'error' })).toBeNull();
    expect(parseRatePayload({ rates: {} })).toBeNull();
    expect(parseRatePayload({ rates: { COP: 0 } })).toBeNull();
    expect(parseRatePayload({ rates: { COP: 'muchos' } })).toBeNull();
  });

  it('tolerates a missing update date', () => {
    expect(parseRatePayload({ rates: { COP: 3509 } })).toEqual({
      rate: 3509,
      updatedAt: null,
    });
  });
});

/* ------------------------------------------------------------------ */
/* getRate — override, live, cache and fallback                        */
/* ------------------------------------------------------------------ */

const RATE_URL = 'https://open.er-api.com/v6/latest/USD';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('getRate', () => {
  it('uses the EXCHANGE_RATE override and never touches the network', async () => {
    resetRateCache();
    const fetchFn = vi.fn();
    const result = await getRate({ fetchFn: fetchFn as never, overrideRate: 3509 });
    expect(result).toEqual({ rate: 3509, updatedAt: null, source: 'override' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('ignores a non-positive override and falls through to the live fetch', async () => {
    resetRateCache();
    const fetchFn = vi.fn(async () =>
      jsonResponse({ result: 'success', rates: { COP: 3509.311257 } }),
    );
    const result = await getRate({ fetchFn: fetchFn as never, overrideRate: 0 });
    expect(result.source).toBe('live');
    expect(result.rate).toBe(3509.311257);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('fetches the live rate and reports the source', async () => {
    resetRateCache();
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        result: 'success',
        time_last_update_utc: 'Wed, 09 Dec 2026 00:02:32 +0000',
        rates: { COP: 3509.311257 },
      }),
    );
    const result = await getRate({ fetchFn: fetchFn as never });
    expect(result.source).toBe('live');
    expect(result.rate).toBe(3509.311257);
    expect(result.updatedAt).toBe('Wed, 09 Dec 2026 00:02:32 +0000');
    expect((fetchFn.mock.calls[0] as unknown[])[0]).toBe(RATE_URL);
  });

  it('serves the cached rate on the second call without a second fetch', async () => {
    resetRateCache();
    const fetchFn = vi.fn(async () => jsonResponse({ result: 'success', rates: { COP: 3509 } }));
    await getRate({ fetchFn: fetchFn as never });
    const second = await getRate({ fetchFn: fetchFn as never });
    expect(second.source).toBe('cache');
    expect(second.rate).toBe(3509);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('falls back to the last cached rate when the service fails', async () => {
    resetRateCache();
    const failing = vi.fn(async () => {
      throw new Error('network down');
    });
    const first = await getRate({ fetchFn: failing as never });
    expect(first.source).toBe('fallback');
    expect(first.rate).toBe(0);

    // Now seed a good rate and break the service: the cache must answer.
    resetRateCache();
    const good = vi.fn(async () => jsonResponse({ result: 'success', rates: { COP: 3509 } }));
    await getRate({ fetchFn: good as never });
    const broken = await getRate({
      fetchFn: (async () => {
        throw new Error('network down');
      }) as never,
      nowFn: () => Date.now() + 2 * 60 * 60 * 1000,
    });
    expect(broken.source).toBe('cache');
    expect(broken.rate).toBe(3509);
  });

  it('never throws when the service answers with a non-200', async () => {
    resetRateCache();
    const fetchFn = vi.fn(async () => jsonResponse({}, false, 503));
    const result = await getRate({ fetchFn: fetchFn as never });
    expect(result.source).toBe('fallback');
    expect(result.rate).toBe(0);
    expect(result.updatedAt).toBeNull();
  });

  it('never throws on a malformed payload', async () => {
    resetRateCache();
    const fetchFn = vi.fn(async () => jsonResponse({ result: 'error' }));
    const result = await getRate({ fetchFn: fetchFn as never });
    expect(result.source).toBe('fallback');
    expect(result.rate).toBe(0);
  });

  it('falls back to the USD path (rate 0) when nothing is available', async () => {
    resetRateCache();
    const result = await getRate({ fetchFn: (async () => {
      throw new Error('offline');
    }) as never });
    expect(result).toEqual({ rate: 0, updatedAt: null, source: 'fallback' });
  });

  it('refreshes the cached rate once the TTL has passed', async () => {
    resetRateCache();
    const fetchFn = vi.fn(async () => jsonResponse({ result: 'success', rates: { COP: 3509 } }));
    const now = 1_700_000_000_000;
    await getRate({ fetchFn: fetchFn as never, nowFn: () => now });
    await getRate({ fetchFn: fetchFn as never, nowFn: () => now + 61 * 60 * 1000 });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('does not retry the dead service on a second call within the backoff', async () => {
    resetRateCache();
    const fetchFn = vi.fn(async () => {
      throw new Error('network down');
    });
    const now = 1_700_000_000_000;
    const first = await getRate({ fetchFn: fetchFn as never, nowFn: () => now });
    const second = await getRate({ fetchFn: fetchFn as never, nowFn: () => now + 1000 });
    expect(first.source).toBe('fallback');
    expect(second.source).toBe('fallback');
    // ONE network attempt for the whole backoff window: a page that
    // resolves the rate twice (prices + note) must not pay the timeout
    // twice when the service is down.
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('retries the service once the backoff has expired', async () => {
    resetRateCache();
    const fetchFn = vi.fn(async () => {
      throw new Error('network down');
    });
    const now = 1_700_000_000_000;
    await getRate({ fetchFn: fetchFn as never, nowFn: () => now });
    await getRate({ fetchFn: fetchFn as never, nowFn: () => now + 61 * 1000 });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('exposes the rate info shape the UI needs', async () => {
    resetRateCache();
    const info: RateInfo = await getRate({
      fetchFn: (async () => {
        throw new Error('offline');
      }) as never,
    });
    expect(Object.keys(info).sort()).toEqual(['rate', 'source', 'updatedAt']);
  });

  it('calls the endpoint it is given (the operator can point it elsewhere)', async () => {
    resetRateCache();
    const fetchFn = vi.fn(async () => jsonResponse({ result: 'success', rates: { COP: 3509 } }));
    await getRate({
      fetchFn: fetchFn as never,
      endpoint: 'https://rates.example.test/latest',
    });
    expect((fetchFn.mock.calls[0] as unknown[])[0]).toBe('https://rates.example.test/latest');
  });
});

/* ------------------------------------------------------------------ */
/* env helpers                                                         */
/* ------------------------------------------------------------------ */

describe('envOverrideRate', () => {
  it('reads a manual rate from the server environment value', () => {
    expect(envOverrideRate('3509.311257')).toBe(3509.311257);
    expect(envOverrideRate(' 3509 ')).toBe(3509);
  });

  it('ignores an absent or unusable manual rate', () => {
    expect(envOverrideRate(undefined)).toBeUndefined();
    expect(envOverrideRate('')).toBeUndefined();
    expect(envOverrideRate('0')).toBeUndefined();
    expect(envOverrideRate('muchos')).toBeUndefined();
  });
});

describe('envCopEnabled', () => {
  it('is ON by default (the user asked for pesos)', () => {
    expect(envCopEnabled(undefined)).toBe(true);
    expect(envCopEnabled('')).toBe(true);
    expect(envCopEnabled('1')).toBe(true);
  });

  it('is OFF when the switch is explicitly falsy', () => {
    expect(envCopEnabled('0')).toBe(false);
    expect(envCopEnabled('false')).toBe(false);
    expect(envCopEnabled('no')).toBe(false);
    expect(envCopEnabled('off')).toBe(false);
  });
});

describe('envRateEndpoint', () => {
  it('defaults to the free daily endpoint', () => {
    expect(envRateEndpoint(undefined)).toBe(RATE_ENDPOINT);
    expect(envRateEndpoint('')).toBe(RATE_ENDPOINT);
  });

  it('uses the configured endpoint when there is one', () => {
    expect(envRateEndpoint('https://rates.example.test/latest')).toBe(
      'https://rates.example.test/latest',
    );
  });
});
