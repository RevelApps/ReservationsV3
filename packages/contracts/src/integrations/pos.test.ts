import { describe, expect, it } from 'vitest';
import { PosWalkInEvent, posEventTiming, posSigningInput, posTableKey } from './pos.ts';

// Block B35 — the normalised walk-in event and its pure rules (FEAT-008 v2.0; DR-99).

describe('PosWalkInEvent', () => {
  const base = { eventId: ' E-1 ', type: 'walk_in', occurredAt: '2026-11-19T18:02:00+01:00', partySize: 4 };

  it('normalises an event and drops what Guestit does not keep (a guest name, a phone)', () => {
    const parsed = PosWalkInEvent.parse({ ...base, tableRef: ' 12 ', guestName: 'Jan', phone: '0612345678' });
    expect(parsed).toEqual({
      eventId: 'E-1',
      type: 'walk_in',
      occurredAt: '2026-11-19T18:02:00+01:00',
      partySize: 4,
      tableRef: '12',
    });
  });

  it('a missing or empty table is null; an invalid party, type or time is refused', () => {
    expect(PosWalkInEvent.parse(base).tableRef).toBeNull();
    expect(PosWalkInEvent.parse({ ...base, tableRef: '  ' }).tableRef).toBeNull();
    expect(PosWalkInEvent.safeParse({ ...base, partySize: 0 }).success).toBe(false);
    expect(PosWalkInEvent.safeParse({ ...base, partySize: 2.5 }).success).toBe(false);
    expect(PosWalkInEvent.safeParse({ ...base, type: 'order_closed' }).success).toBe(false);
    expect(PosWalkInEvent.safeParse({ ...base, occurredAt: '2026-11-19 18:02' }).success).toBe(false);
    expect(PosWalkInEvent.safeParse({ ...base, eventId: '' }).success).toBe(false);
  });
});

describe('posEventTiming (DR-99 e)', () => {
  const now = new Date('2026-11-19T18:00:00Z');
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

  it('accepts up to two hours old and five minutes ahead', () => {
    expect(posEventTiming(at(0), now)).toBe('ok');
    expect(posEventTiming(at(-120), now)).toBe('ok');
    expect(posEventTiming(at(5), now)).toBe('ok');
  });

  it('rejects older or further ahead', () => {
    expect(posEventTiming(at(-121), now)).toBe('too_old');
    expect(posEventTiming(at(6), now)).toBe('in_future');
  });
});

describe('helpers', () => {
  it('a table name matches ignoring case and spaces', () => {
    expect(posTableKey(' Terras  4 ')).toBe(posTableKey('terras 4'));
    expect(posTableKey('T4')).not.toBe(posTableKey('T 4'));
  });

  it('the signed input is the timestamp, a dot and the raw body', () => {
    expect(posSigningInput('1763575200', '{"a":1}')).toBe('1763575200.{"a":1}');
  });
});
