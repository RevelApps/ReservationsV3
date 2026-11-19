import { describe, expect, it } from 'vitest';
import {
  ChannelReportQuery,
  GoogleLocationData,
  UpdateGoogleIntegrationRequest,
  googleLink,
  googleStatus,
} from './google.ts';

// Block B33 — the status of FEAT-009 P3 (phase 1 rows; DR-97 b), the link and the request rules.

const facts = (extra: Partial<Parameters<typeof googleStatus>[0]> = {}) => ({
  state: 'active' as const,
  problems: [],
  evidence: false,
  linkAdded: false,
  ...extra,
});

describe('googleStatus (P3)', () => {
  it('derives every phase-1 status in its order of precedence', () => {
    expect(googleStatus(facts())).toBe('link_available');
    expect(googleStatus(facts({ linkAdded: true }))).toBe('awaiting_google');
    expect(googleStatus(facts({ linkAdded: true, evidence: true }))).toBe('connected');
    expect(googleStatus(facts({ evidence: true }))).toBe('connected');
    expect(googleStatus(facts({ evidence: true, problems: ['booking_closed'] }))).toBe('sync_problem');
    expect(googleStatus(facts({ evidence: true, problems: ['no_online_table', 'booking_closed'] }))).toBe('not_set_up');
    expect(googleStatus(facts({ problems: ['no_service'] }))).toBe('not_set_up');
    for (const state of ['paused', 'off'] as const) {
      expect(googleStatus(facts({ state, evidence: true, problems: ['no_service'] }))).toBe('deactivated');
    }
  });

  it('never reports connected without evidence', () => {
    for (const linkAdded of [true, false]) {
      expect(googleStatus(facts({ linkAdded }))).not.toBe('connected');
    }
  });
});

describe('googleLink (P1, P2)', () => {
  it('is the public booking page with ?ref=google, whatever the base ends with', () => {
    expect(googleLink('https://reserve.guestit.com/', 'tatsu-utrecht')).toBe(
      'https://reserve.guestit.com/book/tatsu-utrecht?ref=google',
    );
    expect(googleLink('https://reserve.guestit.com', 'tatsu')).toBe(
      'https://reserve.guestit.com/book/tatsu?ref=google',
    );
  });
});

describe('request rules', () => {
  it('accepts Google Maps links and Place IDs only', () => {
    const ok = (mapsUrl: string | null, placeId: string | null) =>
      GoogleLocationData.partial().safeParse({ mapsUrl, placeId }).success;
    expect(ok('https://maps.app.goo.gl/AbC123', null)).toBe(true);
    expect(ok('https://www.google.com/maps/place/Tatsu', null)).toBe(true);
    expect(ok('https://maps.google.nl/?cid=1', null)).toBe(true);
    expect(ok('http://maps.app.goo.gl/AbC123', null)).toBe(false);
    expect(ok('https://example.com/maps', null)).toBe(false);
    expect(ok(null, 'ChIJ2V-Mo_l1nkcRfZixfUq4DAE')).toBe(true);
    expect(ok(null, 'short')).toBe(false);
    expect(ok(null, 'has spaces in it')).toBe(false);
  });

  it('a change needs something to change and refuses unknown fields', () => {
    expect(UpdateGoogleIntegrationRequest.safeParse({ version: 0 }).success).toBe(false);
    expect(UpdateGoogleIntegrationRequest.safeParse({ version: 0, state: 'paused' }).success).toBe(true);
    expect(UpdateGoogleIntegrationRequest.safeParse({ version: 0, status: 'connected' }).success).toBe(false);
  });

  it('the channel report covers google only, in order, at most 366 days', () => {
    const q = (source: string, from: string, to: string) => ChannelReportQuery.safeParse({ source, from, to }).success;
    expect(q('google', '2026-01-01', '2026-12-31')).toBe(true);
    expect(q('google', '2026-01-01', '2027-01-01')).toBe(true);
    expect(q('google', '2026-01-01', '2027-01-02')).toBe(false);
    expect(q('google', '2026-02-01', '2026-01-01')).toBe(false);
    expect(q('widget', '2026-01-01', '2026-01-31')).toBe(false);
  });
});
