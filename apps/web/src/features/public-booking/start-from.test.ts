import { describe, expect, it } from 'vitest';
import { startFrom } from './BookingPage';

// ADR 0012 and FEAT-026: the booking link's query. A campaign e-mail's button
// opens the page with ?ref=campaign&cid=<campaign id>; the id travels with the
// booking so the reservation is counted for that campaign.

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('the booking link’s query', () => {
  it('reads pax, date and ref, and falls back on nonsense', () => {
    expect(startFrom(new URLSearchParams('pax=4&date=2027-05-14&ref=google'))).toEqual({
      pax: 4,
      date: '2027-05-14',
      ref: 'google',
    });
    expect(startFrom(new URLSearchParams('pax=0&date=morgen&ref=<x>'))).toEqual({ pax: 2, date: null, ref: undefined });
  });

  it('takes the campaign id only with ref=campaign and only when it is an id', () => {
    expect(startFrom(new URLSearchParams(`ref=campaign&cid=${id.toUpperCase()}`)).campaignId).toBe(id);
    expect(startFrom(new URLSearchParams(`ref=google&cid=${id}`)).campaignId).toBeUndefined();
    expect(startFrom(new URLSearchParams('ref=campaign&cid=not-an-id')).campaignId).toBeUndefined();
    expect(startFrom(new URLSearchParams('ref=campaign')).campaignId).toBeUndefined();
  });
});
