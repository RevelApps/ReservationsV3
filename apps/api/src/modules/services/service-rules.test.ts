import type { ChannelPolicy } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import {
  businessDateOf,
  clampWindow,
  closedAt,
  type DateException,
  interval,
  serviceAt,
  serviceKey,
  servicesOfDay,
  stayFor,
  stayRule,
  type StaySettings,
  wallClock,
  type WeekService,
  type Window,
} from './service-rules';

// Block B09. Translated from the prototype tests t_ronde13.py §1–3 and §7 and
// t_middernacht.py (dates of September 2026: Tue 22, Fri 25, Sat 26, Sun 27).
const TUE = '2026-09-22';
const FRI = '2026-09-25';
const SAT = '2026-09-26';
const SUN = '2026-09-27';

const inherit: ChannelPolicy = { mode: 'inherit' };
let seq = 0;
function service(fields: Partial<WeekService> & Pick<WeekService, 'weekday' | 'startTime' | 'endTime'>): WeekService {
  seq += 1;
  return {
    id: `00000000-0000-7000-8000-${String(seq).padStart(12, '0')}`,
    name: 'Diner',
    capacity: { mode: 'inherit' },
    channels: { online: inherit, counter: inherit },
    sortOrder: 0,
    active: true,
    archived: false,
    ...fields,
  };
}
const span = (w: Window) =>
  w.open ? `${wallClock('2000-01-01', w.from!).time}-${wallClock('2000-01-01', w.to!).time}` : 'closed';

describe('§1 channel windows on the week service', () => {
  const diner = service({
    weekday: 2,
    startTime: '17:00',
    endTime: '00:00',
    channels: {
      online: { mode: 'own', from: '17:00', to: '21:30' },
      counter: { mode: 'own', from: '17:00', to: '23:30' },
    },
  });
  const day = () => servicesOfDay(TUE, [diner], []);

  it('one operational service 17:00–00:00; the channel windows are not a second service', () => {
    expect(day()).toHaveLength(1);
    expect(day()[0]).toMatchObject({ from: 1020, to: 1440, crossesMidnight: true, closed: false });
  });

  it('online 17:00–21:30, counter 17:00–23:30', () => {
    expect(span(day()[0]!.windows.online)).toBe('17:00-21:30');
    expect(span(day()[0]!.windows.counter)).toBe('17:00-23:30');
    expect(day()[0]!.windows.online.source).toBe('policy');
  });

  it('22:00 is bookable at the counter, not online; 23:45 on neither channel but inside the service', () => {
    expect(serviceAt(TUE, '22:00', [diner], [], 'counter')?.day.service.id).toBe(diner.id);
    expect(serviceAt(TUE, '22:00', [diner], [], 'online')).toBeNull();
    expect(serviceAt(TUE, '23:45', [diner], [], 'counter')).toBeNull();
    expect(serviceAt(TUE, '23:45', [diner], [])?.day.service.id).toBe(diner.id);
  });

  it('a channel window cannot stretch the service', () => {
    const wide = {
      ...diner,
      channels: { ...diner.channels, counter: { mode: 'own', from: '12:00', to: '23:30' } as ChannelPolicy },
    };
    const window = servicesOfDay(TUE, [wide], [])[0]!.windows.counter;
    expect(span(window)).toBe('17:00-23:30');
    expect(window.clamped).toBe(true);
  });

  it('a window after midnight is read on the next day; one fully outside the service is closed', () => {
    expect(clampWindow(interval('17:00', '01:00'), '00:15', '00:30')).toEqual({
      open: true,
      from: 1455,
      to: 1470,
      clamped: false,
    });
    expect(clampWindow(interval('17:00', '23:00'), '10:00', '12:00')).toMatchObject({ open: false, clamped: true });
  });
});

describe('§2 precedence: exception over week policy over service times', () => {
  const make = () =>
    service({
      weekday: 2,
      startTime: '17:00',
      endTime: '00:00',
      channels: {
        online: { mode: 'own', from: '17:00', to: '21:30' },
        counter: { mode: 'own', from: '17:00', to: '23:30' },
      },
    });
  const amend = (svc: WeekService, shift: DateException['shifts'][number] | null): DateException => ({
    id: '00000000-0000-7000-9000-000000000001',
    kind: 'amend',
    dateFrom: TUE,
    dateTo: TUE,
    online: true,
    counter: false,
    shifts: shift ? [shift] : [],
  });

  it('1. a date exception beats the week policy, only on its channel', () => {
    const svc = make();
    const day = servicesOfDay(
      TUE,
      [svc],
      [amend(svc, { serviceId: svc.id, mode: 'override', from: '18:00', to: '19:00' })],
    )[0]!;
    expect(span(day.windows.online)).toBe('18:00-19:00');
    expect(day.windows.online.source).toBe('exception');
    expect(span(day.windows.counter)).toBe('17:00-23:30');
    expect(day.exceptionIds).toEqual(['00000000-0000-7000-9000-000000000001']);
  });

  it('2. inherit falls back to the week policy; closed closes only that channel; a service not listed is closed', () => {
    const svc = make();
    expect(
      span(servicesOfDay(TUE, [svc], [amend(svc, { serviceId: svc.id, mode: 'inherit' })])[0]!.windows.online),
    ).toBe('17:00-21:30');
    const closed = servicesOfDay(TUE, [svc], [amend(svc, { serviceId: svc.id, mode: 'closed' })])[0]!;
    expect(closed.windows.online.open).toBe(false);
    expect(closed.windows.counter.open).toBe(true);
    expect(closed.closed).toBe(false);
    expect(servicesOfDay(TUE, [svc], [amend(svc, null)])[0]!.windows.online).toMatchObject({
      open: false,
      source: 'exception',
    });
  });

  it('3. without policy or exception the service times apply', () => {
    const svc = service({ weekday: 2, startTime: '17:00', endTime: '00:00' });
    const day = servicesOfDay(TUE, [svc], [])[0]!;
    expect([span(day.windows.online), span(day.windows.counter)]).toEqual(['17:00-00:00', '17:00-00:00']);
    expect(day.windows.online.source).toBe('service');
  });

  it('a close exception beats an amend; an exception outside its dates has no effect', () => {
    const svc = make();
    const close: DateException = {
      ...amend(svc, null),
      id: '00000000-0000-7000-9000-000000000002',
      kind: 'close',
      counter: true,
    };
    const day = servicesOfDay(TUE, [svc], [amend(svc, { serviceId: svc.id, mode: 'inherit' }), close])[0]!;
    expect(day.closed).toBe(true);
    expect(day.windows.online.exceptionIds).toEqual([close.id]);
    expect(servicesOfDay('2026-09-29', [{ ...svc }], [close])[0]!.closed).toBe(false);
  });

  it('a policy closed channel and an override window are clamped to the service', () => {
    const svc = { ...make(), channels: { online: { mode: 'closed' } as ChannelPolicy, counter: inherit } };
    expect(servicesOfDay(TUE, [svc], [])[0]!.windows.online).toMatchObject({ open: false, source: 'policy' });
    const day = servicesOfDay(
      TUE,
      [svc],
      [amend(svc, { serviceId: svc.id, mode: 'override', from: '16:00', to: '18:00' })],
    )[0]!;
    expect(span(day.windows.online)).toBe('17:00-18:00');
    expect(day.windows.online.clamped).toBe(true);
  });
});

describe('§3 a service past midnight and the business date', () => {
  const late = service({
    weekday: 6,
    startTime: '17:00',
    endTime: '01:00',
    channels: {
      online: { mode: 'own', from: '17:00', to: '21:30' },
      counter: { mode: 'own', from: '17:00', to: '00:30' },
    },
  });

  it('23:30 Saturday and 00:15 Sunday both have business date Saturday, in the same operational service', () => {
    const before = serviceAt(SAT, '23:30', [late], [])!;
    const after = serviceAt(SUN, '00:15', [late], [])!;
    expect(before.businessDate).toBe(SAT);
    expect(after.businessDate).toBe(SAT);
    expect(serviceKey(before.day)).toBe(serviceKey(after.day));
    expect(businessDateOf(SUN, '00:15', [late], [])).toBe(SAT);
  });

  it('online may not book at 23:30, the counter may; after 00:30 neither, while the service runs on', () => {
    expect(serviceAt(SAT, '23:30', [late], [], 'online')).toBeNull();
    expect(serviceAt(SAT, '23:30', [late], [], 'counter')).not.toBeNull();
    expect(serviceAt(SUN, '00:45', [late], [], 'counter')).toBeNull();
    expect(serviceAt(SUN, '00:45', [late], [])).not.toBeNull();
  });

  it('outside every service the business date is the calendar date', () => {
    expect(serviceAt(SUN, '01:15', [late], [])).toBeNull();
    expect(businessDateOf(SUN, '01:15', [late], [])).toBe(SUN);
  });

  it('wall clock of minutes past midnight is on the next date', () => {
    expect(wallClock(SAT, 1470)).toEqual({ date: SUN, time: '00:30' });
  });
});

describe('§7 archive instead of delete', () => {
  const svc = service({ weekday: 2, startTime: '17:00', endTime: '23:00', archived: true });

  it('an archived service is no longer bookable on any channel', () => {
    expect(servicesOfDay(TUE, [svc], [])).toEqual([]);
    expect(serviceAt(TUE, '19:00', [svc], [], 'counter')).toBeNull();
    expect(serviceAt(TUE, '19:00', [svc], [], 'online')).toBeNull();
  });

  it('existing arrivals keep their service', () => {
    expect(serviceAt(TUE, '19:00', [svc], [])?.day.service.id).toBe(svc.id);
    expect(servicesOfDay(TUE, [svc], [], { includeArchived: true })).toHaveLength(1);
  });
});

// FEAT-024 P8 (register DR-161 s): a closing day for part of the day.
describe('a part-day closure (prototype closureEditor, heleDag off)', () => {
  const lunch = service({ weekday: 2, startTime: '12:00', endTime: '15:00' });
  const diner = service({ weekday: 2, startTime: '17:00', endTime: '22:00' });
  const party: DateException = {
    id: 'p',
    kind: 'close',
    dateFrom: TUE,
    dateTo: TUE,
    online: true,
    counter: true,
    shifts: [],
    closedFrom: '13:00',
    closedTo: '17:30',
  };

  it('closes arrivals inside the window only; the end is free again', () => {
    expect(serviceAt(TUE, '12:30', [lunch, diner], [party], 'online')?.day.service.id).toBe(lunch.id);
    expect(serviceAt(TUE, '13:00', [lunch, diner], [party], 'online')).toBeNull();
    expect(serviceAt(TUE, '17:15', [lunch, diner], [party], 'counter')).toBeNull();
    expect(serviceAt(TUE, '17:30', [lunch, diner], [party], 'counter')?.day.service.id).toBe(diner.id);
  });

  it('keeps the services open as a whole and still classifies existing arrivals', () => {
    const day = servicesOfDay(TUE, [lunch, diner], [party]);
    expect(day.map((d) => d.closed)).toEqual([false, false]);
    expect(serviceAt(TUE, '14:00', [lunch, diner], [party])?.day.service.id).toBe(lunch.id);
  });

  it('applies only to its channels and its dates', () => {
    const onlineOnly = { ...party, counter: false };
    expect(closedAt(TUE, 14 * 60, [onlineOnly], 'online')).toBe(true);
    expect(closedAt(TUE, 14 * 60, [onlineOnly], 'counter')).toBe(false);
    expect(closedAt('2026-09-29', 14 * 60, [onlineOnly], 'online')).toBe(false);
  });

  it('a whole-day closure still closes every service of the day', () => {
    const whole = { ...party, closedFrom: null, closedTo: null };
    expect(servicesOfDay(TUE, [lunch, diner], [whole]).every((d) => d.closed)).toBe(true);
  });
});

describe('an inactive service (prototype actief)', () => {
  const svc = service({ weekday: 2, startTime: '17:00', endTime: '23:00', active: false });

  it('is listed but closed on every channel, and still classifies existing arrivals', () => {
    const day = servicesOfDay(TUE, [svc], [])[0]!;
    expect(day.closed).toBe(true);
    expect(day.windows.online).toMatchObject({ open: false, source: 'inactive' });
    expect(serviceAt(TUE, '19:00', [svc], [], 'counter')).toBeNull();
    expect(serviceAt(TUE, '19:00', [svc], [])?.day.service.id).toBe(svc.id);
  });
});

describe('midnight regression (t_middernacht)', () => {
  const lunch = service({ weekday: 6, startTime: '12:00', endTime: '15:00', name: 'Lunch' });
  const satDinner = service({ weekday: 6, startTime: '17:00', endTime: '23:00' });
  const friDinner = service({ weekday: 5, startTime: '18:00', endTime: '01:00' });
  const all = [lunch, satDinner, friDinner];

  it('ordinary day services', () => {
    expect(serviceAt(SAT, '12:00', all, [])).not.toBeNull();
    expect(serviceAt(SAT, '16:00', all, [])).toBeNull();
    expect(serviceAt(SAT, '23:00', all, [])).not.toBeNull();
    expect(serviceAt(SAT, '23:15', all, [])).toBeNull();
    expect(serviceAt(SUN, '00:30', all, [])).toBeNull();
  });

  it('Friday 18:00–01:00: Saturday 00:30 and 01:00 belong to Friday, 01:15 to nothing', () => {
    expect(serviceAt(FRI, '23:30', all, [])?.businessDate).toBe(FRI);
    const tail = serviceAt(SAT, '00:30', all, [], 'counter')!;
    expect([tail.day.service.name, tail.businessDate, tail.day.crossesMidnight]).toEqual(['Diner', FRI, true]);
    expect(serviceAt(SAT, '01:00', all, [])).not.toBeNull();
    expect(serviceAt(SAT, '01:15', all, [])).toBeNull();
  });

  it('closing Friday closes its tail; Saturday’s own lunch stays open', () => {
    const close: DateException = {
      id: '00000000-0000-7000-9000-000000000003',
      kind: 'close',
      dateFrom: FRI,
      dateTo: FRI,
      online: true,
      counter: true,
      shifts: [],
    };
    expect(serviceAt(SAT, '00:30', all, [close], 'counter')).toBeNull();
    expect(serviceAt(SAT, '12:00', all, [close], 'counter')).not.toBeNull();
    // An existing arrival in the closed tail still belongs to Friday.
    expect(serviceAt(SAT, '00:30', all, [close])?.businessDate).toBe(FRI);
  });
});

describe('overlap priority (PRODUCT-DECISIONS §1)', () => {
  it('earliest start, then shortest, then id — never the sort order or the name', () => {
    const long = service({ weekday: 2, startTime: '17:00', endTime: '23:00', name: 'A', sortOrder: 0 });
    const short = service({ weekday: 2, startTime: '17:00', endTime: '20:00', name: 'Z', sortOrder: 9 });
    const later = service({ weekday: 2, startTime: '18:00', endTime: '19:00', name: 'B' });
    expect(serviceAt(TUE, '18:30', [long, later, short], [])?.day.service.id).toBe(short.id);
    expect(servicesOfDay(TUE, [later, long, short], []).map((d) => d.service.id)).toEqual([
      short.id,
      long.id,
      later.id,
    ]);
    const twin = { ...short, id: '00000000-0000-7000-8000-000000000000' };
    expect(serviceAt(TUE, '18:30', [short, twin], [])?.day.service.id).toBe(twin.id);
  });

  it('a service ending at midnight still wins its own day before a tail from the day before', () => {
    const mon = service({ weekday: 1, startTime: '20:00', endTime: '02:00' });
    const tue = service({ weekday: 2, startTime: '01:00', endTime: '03:00' });
    // 01:30 Tue: Monday's tail started earlier (Mon 20:00).
    expect(serviceAt(TUE, '01:30', [mon, tue], [])?.businessDate).toBe('2026-09-21');
    expect(serviceAt(TUE, '02:30', [mon, tue], [])?.businessDate).toBe(TUE);
  });
});

describe('stay duration (SVC-007; prototype stayRule)', () => {
  const settings: StaySettings = {
    defaultStayMinutes: 90,
    turnMinutes: 15,
    partySizeRules: [
      { partySize: 2, minMinutes: 90, maxMinutes: 105 },
      { partySize: 6, minMinutes: 120, maxMinutes: 150 },
    ],
    customRules: [
      { partySize: 2, weekdays: [1, 2, 3, 4, 5], from: '12:00', to: '15:00', minMinutes: 75, maxMinutes: 90 },
      { partySize: 2, weekdays: [], from: '12:00', to: '13:00', minMinutes: 60, maxMinutes: 60 },
      { partySize: 2, weekdays: [6], from: '22:00', to: '01:00', minMinutes: 60, maxMinutes: 75 },
      { partySize: 4, weekdays: [7], from: null, to: null, minMinutes: 120, maxMinutes: 135 },
    ],
  };

  it('the narrowest matching custom window wins', () => {
    expect(stayRule(settings, 2, TUE, '14:00')).toEqual({ minMinutes: 75, maxMinutes: 90, source: 'custom' });
    expect(stayRule(settings, 2, TUE, '12:30')).toEqual({ minMinutes: 60, maxMinutes: 60, source: 'custom' });
  });

  it('weekdays and windows past midnight are respected', () => {
    expect(stayFor(settings, 2, SAT, '14:00')).toBe(105);
    expect(stayFor(settings, 2, SAT, '23:30')).toBe(75);
    expect(stayFor(settings, 2, SAT, '00:30')).toBe(75);
    expect(stayFor(settings, 2, TUE, '23:30')).toBe(105);
    expect(stayFor(settings, 4, SUN, '19:00')).toBe(135);
    expect(stayFor(settings, 4, SAT, '19:00')).toBe(90);
  });

  it('then the party-size rule, then the default', () => {
    expect(stayRule(settings, 6, TUE, '19:00')).toEqual({ minMinutes: 120, maxMinutes: 150, source: 'party_size' });
    expect(stayRule(settings, 3, TUE, '19:00')).toEqual({ minMinutes: 90, maxMinutes: 90, source: 'default' });
  });

  it('on equal width the lowest position wins', () => {
    const tie: StaySettings = {
      ...settings,
      customRules: [
        { partySize: 5, weekdays: [], from: '18:00', to: '20:00', minMinutes: 100, maxMinutes: 100 },
        { partySize: 5, weekdays: [], from: '19:00', to: '21:00', minMinutes: 110, maxMinutes: 110 },
      ],
    };
    expect(stayFor(tie, 5, TUE, '19:30')).toBe(100);
  });
});

describe('ZC item 14: arrival times closed online every week', () => {
  it('refuses an online arrival at a closed time; the counter and another open service still take it', () => {
    const diner = service({ weekday: 2, startTime: '17:00', endTime: '22:00', onlineClosedTimes: ['19:00'] });
    expect(serviceAt(TUE, '19:00', [diner], [], 'online')).toBeNull();
    expect(serviceAt(TUE, '19:00', [diner], [], 'counter')?.day.service.id).toBe(diner.id);
    expect(serviceAt(TUE, '19:15', [diner], [], 'online')?.day.service.id).toBe(diner.id);
    // Classifying an existing arrival (no channel) is unchanged.
    expect(serviceAt(TUE, '19:00', [diner], [])?.day.service.id).toBe(diner.id);
    const bar = service({ weekday: 2, startTime: '18:00', endTime: '23:00', name: 'Bar' });
    expect(serviceAt(TUE, '19:00', [diner, bar], [], 'online')?.day.service.id).toBe(bar.id);
  });

  it('after midnight the closed time is the wall clock of the next date', () => {
    const late = service({ weekday: 6, startTime: '22:00', endTime: '01:00', onlineClosedTimes: ['00:30'] });
    expect(serviceAt(SUN, '00:30', [late], [], 'online')).toBeNull();
    expect(serviceAt(SUN, '00:30', [late], [], 'counter')?.day.service.id).toBe(late.id);
  });
});
