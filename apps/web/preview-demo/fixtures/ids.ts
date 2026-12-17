/**
 * DEMO ONLY — the made-up organisation of the clickable preview: "De Gouden
 * Lepel", two locations (Utrecht and Amersfoort). Every date is relative to the
 * restaurant's today, so the preview looks current whenever it is opened.
 */

export const ORG = '0192f0a0-0000-7000-8000-0000000000a1';
export const LOC_UTRECHT = '0192f0a0-0000-7000-8000-0000000000b1';
export const LOC_AMERSFOORT = '0192f0a0-0000-7000-8000-0000000000b2';
export const USER = '0192f0a0-0000-7000-8000-0000000000d1';
export const SLUG_UTRECHT = 'de-gouden-lepel';
export const SLUG_AMERSFOORT = 'de-gouden-lepel-amersfoort';
export const TZ = 'Europe/Amsterdam';

/** A stable made-up id: `0192f0a0-0000-7000-8000-<group><n>` in hex. */
export function demoId(group: number, n: number): string {
  return `0192f0a0-0000-7000-8000-${group.toString(16).padStart(4, '0')}${n.toString(16).padStart(8, '0')}`;
}

/** Reservation types of Utrecht: a plain dinner, the chef's menu and the Christmas package. */
export const RT_DINER = demoId(0x71, 1);
export const RT_CHEF = demoId(0x71, 2);
export const RT_KERST = demoId(0x71, 3);

/** The widget images of Utrecht (the voucher design may use one). */
export const ASSET_TERRACE = demoId(0xa5, 1);
export const ASSET_DISH = demoId(0xa5, 2);
export const ASSET_WINE = demoId(0xa5, 3);

/** Today's reservations that carry a card: a reserved package, and a gift card noted on the booking. */
export const RES_PACKAGE = demoId(0x5e, 1);
export const RES_NOTED = demoId(0x5e, 2);

let counter = 0x100000;
/** A fresh id for something made during the session. */
export function freshId(group: number): string {
  counter += 1;
  return demoId(group, counter);
}

/** The calendar date in Europe/Amsterdam at an instant. */
export function localDate(at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(at)
    .reduce<Record<string, string>>((all, p) => ({ ...all, [p.type]: p.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** The restaurant's today. */
export const today = (): string => localDate();

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Days from today: `rel(-3)` is three days ago. */
export const rel = (days: number): string => addDays(today(), days);

/** ISO weekday 1 (Monday) to 7 (Sunday) of a date. */
export function weekday(date: string): number {
  const day = new Date(`${date}T12:00:00.000Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** The UTC offset of Europe/Amsterdam at an instant, in minutes. */
function offsetMinutes(at: Date): number {
  const name =
    new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+01:00';
  const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!match) return 60;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] ?? 0));
}

/** A local date and time in Amsterdam as a UTC instant (ISO, with Z). */
export function instant(date: string, time: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const offset = offsetMinutes(new Date(guess));
  return new Date(guess - offset * 60_000).toISOString();
}

export const nowIso = (): string => new Date().toISOString();

/** An instant some days ago (or ahead) at a local time. */
export const relAt = (days: number, time: string): string => instant(rel(days), time);
