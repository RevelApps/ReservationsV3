import { normaliseExternal } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { externalDataFromEnv, ProviderUnavailableError } from './provider.ts';
import { externalProviderFromEnv, SIMULATED_RESTAURANTS, simulatedProvider } from './simulated-provider.ts';

// Block B34 — the simulated provider (DR-02) and the switch (DR-98 d).

describe('simulated provider', () => {
  it('pages products with a cursor until the last page', async () => {
    const provider = simulatedProvider({ pageSize: 3 });
    const first = await provider.products('SIM-1001', null);
    expect(first.items).toHaveLength(3);
    expect(first.next).toBe('3');
    const last = await provider.products('SIM-1001', '6');
    expect(last).toEqual({ items: [expect.objectContaining({ externalId: 'P-7' })], next: null });
  });

  it('generates the same revenue on every call: two bills per business date', async () => {
    const provider = simulatedProvider();
    const a = await provider.revenue('SIM-1001', '2026-11-01', '2026-11-03', null);
    const b = await provider.revenue('SIM-1001', '2026-11-01', '2026-11-03', null);
    expect(a.items).toHaveLength(6);
    expect(a).toEqual(b);
    for (const item of a.items) expect(normaliseExternal('revenue', item).ok).toBe(true);
    expect((await provider.revenue('SIM-1003', '2026-11-01', '2026-11-03', null)).items).toEqual([]);
  });

  it('every fixture restaurant is a valid normalised record; SIM-1003 carries one invalid product', () => {
    for (const r of SIMULATED_RESTAURANTS) expect(normaliseExternal('reference', r.record).ok).toBe(true);
    const invalid = SIMULATED_RESTAURANTS.flatMap((r) => r.products).filter(
      (p) => !normaliseExternal('products', p).ok,
    );
    expect(invalid.map((p) => p.externalId)).toEqual(['M-2']);
  });

  it('searches by name, town or id; injected failures are transport errors', async () => {
    const provider = simulatedProvider({ fail: (call) => call.method === 'restaurant' });
    expect((await provider.search('utrecht')).map((r) => (r as { externalId: string }).externalId)).toEqual([
      'SIM-1001',
    ]);
    expect(await provider.search('SIM-100')).toHaveLength(3);
    expect(() => provider.restaurant('SIM-1001')).toThrow(ProviderUnavailableError);
  });
});

describe('configuration', () => {
  it('synchronisation is off unless EXTERNAL_DATA=on', () => {
    expect(externalDataFromEnv({})).toEqual({ enabled: false });
    expect(externalDataFromEnv({ EXTERNAL_DATA: 'true' })).toEqual({ enabled: false });
    expect(externalDataFromEnv({ EXTERNAL_DATA: 'on' })).toEqual({ enabled: true });
  });

  it('the simulated provider is refused in production; without configuration there is no provider', () => {
    expect(externalProviderFromEnv({})).toBeNull();
    expect(externalProviderFromEnv({ EXTERNAL_DATA_PROVIDER: 'simulated' })?.name).toBe('simulated');
    expect(() => externalProviderFromEnv({ EXTERNAL_DATA_PROVIDER: 'simulated', NODE_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
  });
});
