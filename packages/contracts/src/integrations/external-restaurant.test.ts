import { describe, expect, it } from 'vitest';
import { externalSyncState, normaliseExternal } from './external-restaurant.ts';

// Block B34 — mapping and validation of the normalised models
// (EXTERNAL-RESTAURANT-DATA.md § Tests; DR-02, DR-98).

describe('normaliseExternal', () => {
  it('normalises a restaurant: trims, empty text becomes null, VAT compacted and upper case', () => {
    const result = normaliseExternal('reference', {
      externalId: ' R-100 ',
      name: '  De Gouden Lepel ',
      street: '',
      postcode: ' 3511 AB ',
      town: 'Utrecht',
      country: 'nl',
      phone: null,
      vatNumber: 'nl 8123.45678.B01',
      cocNumber: '1234 5678',
    });
    expect(result).toEqual({
      ok: true,
      value: {
        externalId: 'R-100',
        name: 'De Gouden Lepel',
        street: null,
        postcode: '3511 AB',
        town: 'Utrecht',
        country: 'NL',
        phone: null,
        vatNumber: 'NL812345678B01',
        cocNumber: '12345678',
      },
    });
  });

  it('rejects a record with field names and codes only, never its values', () => {
    const result = normaliseExternal('reference', {
      externalId: 'R-7',
      name: '',
      town: 'Utrecht',
      country: 'Netherlands',
      vatNumber: 'secret-looking value 123',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((i) => i.field).sort()).toEqual(['country', 'name', 'vatNumber']);
    expect(result.issues.every((i) => i.externalId === 'R-7')).toBe(true);
    expect(JSON.stringify(result.issues)).not.toContain('secret');
    expect(JSON.stringify(result.issues)).not.toContain('Netherlands');
  });

  it('a record without a usable id is still reported, with a null id', () => {
    const result = normaliseExternal('products', { name: 'Koffie', priceCents: 300, active: true });
    expect(result).toMatchObject({ ok: false, issues: [{ externalId: null, field: 'externalId' }] });
    expect(normaliseExternal('products', 'not an object')).toMatchObject({ ok: false });
  });

  it('products: price in whole cents, never negative', () => {
    const base = { externalId: 'P1', name: 'Dame Blanche', groupId: 'G', groupName: 'Desserts', active: true };
    expect(normaliseExternal('products', { ...base, priceCents: 850 })).toMatchObject({ ok: true });
    expect(normaliseExternal('products', { ...base, priceCents: null })).toMatchObject({ ok: true });
    expect(normaliseExternal('products', { ...base, priceCents: 8.5 })).toMatchObject({ ok: false });
    expect(normaliseExternal('products', { ...base, priceCents: -1 })).toMatchObject({ ok: false });
  });

  it('revenue: a business date, cents (refunds negative), a currency code', () => {
    const base = { externalId: 'B1', businessDate: '2026-11-18', tableRef: '12', closedAt: null };
    expect(normaliseExternal('revenue', { ...base, amountCents: -1250, currency: 'eur' })).toMatchObject({
      ok: true,
      value: { amountCents: -1250, currency: 'EUR', tableRef: '12' },
    });
    expect(
      normaliseExternal('revenue', { ...base, businessDate: '18-11-2026', amountCents: 1, currency: 'EUR' }),
    ).toMatchObject({ ok: false, issues: [{ field: 'businessDate' }] });
  });
});

describe('externalSyncState', () => {
  it('derives the link state from the link and the last runs', () => {
    expect(externalSyncState('unlinked', [{ lastStatus: 'succeeded' }])).toBe('not_synced');
    expect(externalSyncState('proposed', [])).toBe('not_synced');
    expect(externalSyncState('verified', [{ lastStatus: null }, { lastStatus: null }])).toBe('never');
    expect(externalSyncState('verified', [{ lastStatus: 'succeeded' }, { lastStatus: 'failed' }])).toBe('failing');
    expect(externalSyncState('verified', [{ lastStatus: 'succeeded' }, { lastStatus: null }])).toBe('ok');
    expect(externalSyncState('verified', [{ lastStatus: 'running' }])).toBe('ok');
  });
});
