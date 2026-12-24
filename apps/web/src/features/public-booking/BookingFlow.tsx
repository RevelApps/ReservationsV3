import type {
  AvailabilitySlot,
  DayStatus,
  ExperienceOffer,
  Locale,
  PublicHold,
  PublicLocation,
  PublicReservation,
  WidgetTextKey,
} from '@guestit/contracts';
import { translated } from '@guestit/contracts';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, newIdempotencyKey, randomId } from '../../lib/api/client';
import { keepsSubmitKey, useSubmitKey } from '../../lib/api/submit-key';
import { challengeWaits, refusedAnswers } from '../../lib/captcha/Turnstile';
import { addDays, formatBusinessDate, formatMoney, formatTime } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { LoadingState } from '../../ui/States';
import { publicApi } from './api';
import { Calendar, selectable } from './Calendar';
import { CaptchaChallenge } from './CaptchaChallenge';
import { DetailsForm, type GuestDetails } from './DetailsForm';
import { type AppliedGiftCard, GiftCardCode } from './GiftCardCode';
import { AgreedExperience, ExperienceCard, useRewardPhrase } from './ExperienceCard';
import { useWidgetImages } from './widget-images';
import { useAttempt } from './attempt';

export interface FlowStart {
  pax: number;
  date: string | null;
  ref: string | undefined;
  /** FEAT-026: the campaign whose button opened the page (?ref=campaign&cid=…); absent otherwise. */
  campaignId?: string | undefined;
}

type Step = 'choose' | 'details' | 'done';
type Notice = 'expired' | 'taken' | 'failed';

const monthOf = (date: string) => date.slice(0, 7);
/** How far the date list reaches: the booking horizon, at most this many days (the prototype lists 21). */
const MAX_DATES = 90;
const slotKey = (slot: AvailabilitySlot) => `${slot.time}-${slot.occurrence ?? ''}`;

/** How many times the first screen shows before "All times" (B37 redesign, product owner 21-12-2026). */
export const FIRST_TIMES = 8;

/**
 * At most `max` times spread evenly over the list, in their own order; the
 * guest's own choice always stays in view, in place of the nearest pick.
 */
export function representativeTimes<T>(list: readonly T[], keep: T | null, max = FIRST_TIMES): T[] {
  if (list.length <= max) return [...list];
  const picked = new Set<number>();
  for (let i = 0; i < max; i++) picked.add(Math.round((i * (list.length - 1)) / (max - 1)));
  const kept = keep === null ? -1 : list.indexOf(keep);
  if (kept >= 0 && !picked.has(kept)) {
    let nearest = -1;
    let best = Infinity;
    for (const i of picked) {
      if (Math.abs(i - kept) < best) {
        best = Math.abs(i - kept);
        nearest = i;
      }
    }
    picked.delete(nearest);
    picked.add(kept);
  }
  return [...picked].sort((a, b) => a - b).map((i) => list[i]!);
}

/**
 * The times of a chosen type (owner of De Koncurrent, 24-12-2026): one per half hour, on the clock
 * (12:00, 12:30), so the guest sees every moment at once and never a random quarter. Is the half hour
 * itself full, then the next free time in it takes its place; the guest's own choice stays in view.
 */
export function halfHourTimes<T extends { time: string; occurrence?: unknown; route?: string }>(
  list: readonly T[],
  keep: T | null,
): T[] {
  const byHalf = new Map<string, T>();
  for (const slot of list) {
    const half = `${slot.time.slice(0, 2)}${Number(slot.time.slice(3, 5)) < 30 ? 'a' : 'b'}${String(slot.occurrence ?? '')}`;
    const seen = byHalf.get(half);
    // A time to book goes before one that is only a request.
    if (!seen || slot === keep || (seen !== keep && seen.route === 'request' && slot.route === 'book')) {
      byHalf.set(half, slot);
    }
  }
  return [...byHalf.values()];
}

/** YYYY-MM moved by whole months. */
function shiftMonth(month: string, step: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + step, 1)).toISOString().slice(0, 7);
}

function formatDay(date: string, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`))
    .replace(/\./g, '');
}

/** "december 2026", or both months (and years) when the week crosses a boundary. */
export function weekLabel(first: string, last: string, locale: string): string {
  if (first.slice(0, 7) === last.slice(0, 7)) return formatDay(first, locale, { month: 'long', year: 'numeric' });
  const end = formatDay(last, locale, { month: 'short', year: 'numeric' });
  return first.slice(0, 4) === last.slice(0, 4)
    ? `${formatDay(first, locale, { month: 'short' })} – ${end}`
    : `${formatDay(first, locale, { month: 'short', year: 'numeric' })} – ${end}`;
}

const isCode = (error: unknown, code: string) => error instanceof ApiError && error.code === code;

/** ISO weekday of a calendar date, 1 = Monday … 7 = Sunday (FEAT-020: the weekdays a type is offered on). */
function weekdayOf(date: string): number {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * The guest's booking flow (block B37; the prototype's guestSurface, decision
 * T11). Since FEAT-024 (DR-161 an) laid out as the prototype's widget
 * (`wedWidget`): one first screen with the party and date as two lists, what
 * the guest comes for, the available times and Continue; then the details and
 * the confirmation. Every offer comes
 * from the server; choosing a time takes a short hold (CAP-009), confirming
 * consumes it, and an expired hold brings the guest back to fresh times with
 * nothing booked. A party above the online maximum sends a request without a
 * hold (RES-014). A captcha appears only when the server asks for one.
 *
 * Block B32 (FEAT-007 P3–P5): while the location offers Booking Experiences,
 * choosing a time first asks for offers; with none the flow is exactly the
 * one above. With offers a card appears below the times, the guest's own time
 * pre-selected; an alternative is held with the experience's duration. When
 * the server refuses the offer at confirmation, the guest is returned to
 * their own time with their details kept, and told so.
 */
export function BookingFlow({
  slug,
  location,
  start,
  preview = false,
}: {
  slug: string;
  location: PublicLocation;
  start: FlowStart;
  /**
   * FEAT-021: the widget editor's preview — fully clickable on the real
   * offer, but it never holds, books or counts anything; confirming shows the
   * confirmation of a booking that was not made.
   */
  preview?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  // FEAT-021: the restaurant's own text in the guest's language, else the standard one.
  const own = (key: WidgetTextKey, standard: string) => location.design.texts[locale]?.[key]?.trim() || standard;
  // ZC item 10: the restaurant's welcome text in the guest's language, as plain text; none shows nothing.
  const welcome = location.design.welcome?.[locale]?.trim();
  const packages = location.design.packages;
  const packageOf = (id: string) => packages.items[id];
  // ZC item 9: the price with what it is for; no basis shows the amount alone. Nothing is charged.
  const priceText = (cents: number, basis: 'per_person' | 'per_reservation' | null | undefined) => {
    const price = formatMoney(cents, 'EUR', locale);
    if (basis === 'per_person') return t('pub.type.pricePerPerson', { price });
    if (basis === 'per_reservation') return t('pub.type.pricePerReservation', { price });
    return price;
  };
  // Part (b): the package photo, when the layout shows photos and the image can be shown.
  const images = useWidgetImages();
  const photoOf = (id: string) => (packages.photo === 'none' ? null : images.url(packageOf(id)?.photo));
  const queryClient = useQueryClient();
  // FEAT-039 (DR-199): the booking analysis, only where the location measures; never in the editor's preview.
  // FEAT-039: the attempt starts with the guest's first action; see `attempt.onStart` below.
  const attempt = useAttempt(slug, location.measureAttempts === true && !preview);
  /** The booking call, telling the analysis when it never reached the server. */
  const reserveMeasured: typeof publicApi.reserve = (...args) =>
    publicApi.reserve(...args).catch((error: unknown) => {
      if (!(error instanceof ApiError)) attempt.track('technical_error', { errorCode: 'network' });
      throw error;
    });
  const today = location.today;

  const [step, setStep] = useState<Step>('choose');
  // B37 redesign: the first step's own sub-views (the month calendar, the gift card code), the week shown
  // (an index into the dates; null follows the chosen date), the calendar's month and "all times".
  const [view, setView] = useState<'main' | 'calendar' | 'gift'>('main');
  const [weekStart, setWeekStart] = useState<number | null>(null);
  const [calendarMonth, setCalendarMonth] = useState<string | null>(null);
  const [allTimes, setAllTimes] = useState(false);
  const [pax, setPax] = useState(start.pax);
  // The date the guest picked (or the link preselected); else the first date with room.
  const [chosen, setChosen] = useState<string | null>(start.date && start.date >= today ? start.date : null);
  // The time the guest tapped; Continue takes it (a hold, or the offers first).
  const [selected, setSelected] = useState<AvailabilitySlot | null>(null);
  const [slot, setSlot] = useState<AvailabilitySlot | null>(null);
  // Block B29 (FEAT-003 C1, C2): what the guest comes for, when the restaurant asks; names only.
  // FEAT-019 item 4: the name in the guest's language when the restaurant wrote one.
  const lang = i18n.resolvedLanguage ?? 'nl';
  const types = (location.reservationTypes ?? []).map((type) => ({
    ...type,
    name: translated(type.name, type.translations, lang, 'name'),
  }));
  const [typeId, setTypeId] = useState<string | null>(null);
  // FEAT-025 § 3.4 (slice 3c): a code the server accepted. A package books with its own type, until its last day.
  const [giftCard, setGiftCard] = useState<AppliedGiftCard | null>(null);
  const packageCheck = giftCard?.check.kind === 'package' ? giftCard.check : null;
  // DR-191 (K), review round 4: the package's code goes with availability and holds, so its type is offered.
  const packageCode = packageCheck ? giftCard!.code : null;
  const packageType = packageCheck?.reservationTypeId ?? null;
  const [hold, setHold] = useState<PublicHold | null>(null);
  const [result, setResult] = useState<PublicReservation | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<((token: string) => void) | null>(null);
  // The guest's own time is being held again after an offer went (P5): the form waits for it.
  const [reholding, setReholding] = useState(false);
  // Every challenge mounts a fresh captcha widget: a Turnstile token verifies once (DR-77 a).
  const [challengeRound, setChallengeRound] = useState(0);
  const [challengeWaitsForGuest, setChallengeWaits] = useState(false);
  const refused = useRef(0);
  const holdKey = useSubmitKey();
  const heading = useRef<HTMLHeadingElement>(null);
  // Block B32: the offers for the time the guest chose, what they picked, and the choice being booked.
  const [offers, setOffers] = useState<{ chosen: AvailabilitySlot; list: ExperienceOffer[] } | null>(null);
  const [picked, setPicked] = useState<ExperienceOffer | null>(null);
  const [experience, setExperience] = useState<{ offer: ExperienceOffer; own: AvailabilitySlot } | null>(null);
  const [experienceNotice, setExperienceNotice] = useState<{ alternative: string; own: string | null } | null>(null);
  const session = useRef<string | null>(null);
  const counted = useRef(new Set<string>());
  const phrase = useRewardPhrase();

  // The dates the list offers: today to the end of the horizon (at most MAX_DATES), with each month's status.
  const lastDate = addDays(today, Math.min(location.horizonDays, MAX_DATES));
  const dates: string[] = [];
  for (let d = today; d <= lastDate && (!packageCheck || d <= packageCheck.expiresOn); d = addDays(d, 1)) dates.push(d);
  const months = [...new Set(dates.map(monthOf))];
  const monthQueries = useQueries({
    queries: months.map((month) => ({
      queryKey: ['pub', 'month', slug, month, pax, packageType ?? typeId, packageCode],
      queryFn: () => publicApi.month(slug, month, pax, packageType ?? typeId, packageCode),
      enabled: step === 'choose',
    })),
  });
  const monthsLoaded = monthQueries.every((query) => query.data);
  const statuses: Record<string, DayStatus> | undefined = monthsLoaded
    ? Object.fromEntries(monthQueries.flatMap((query) => query.data!.days.map((d) => [d.date, d.status] as const)))
    : undefined;
  const route = monthQueries[0]?.data?.partyRoute ?? 'book';
  const open = (status: DayStatus | undefined) => status === 'bookable' || status === 'full';
  // The picked date while it can still be picked; else the first date with room.
  const date =
    chosen && dates.includes(chosen) && (!statuses || open(statuses[chosen]))
      ? chosen
      : statuses
        ? (dates.find((d) => statuses[d] === 'bookable') ?? null)
        : null;
  // FEAT-020 (AC-1): only the types offered on the date shown; a chosen type the date leaves out no longer counts.
  const typesOfDay = date
    ? types.filter(
        (type) =>
          (type.weekdays.length === 0 || type.weekdays.includes(weekdayOf(date))) &&
          // DR-191 (K): only inside the type's period (both ends inclusive).
          (!type.validFrom || date >= type.validFrom) &&
          (!type.validUntil || date <= type.validUntil),
      )
    : types;
  const chosenType = typesOfDay.some((type) => type.id === typeId) ? typeId : null;
  // A package with a type replaces the guest's choice (the server enforces it): no question, no missing type.
  const bookedType = packageType ?? chosenType;
  // DR-191 (K, review round 2): as the server, a type whose period ended before the date no longer asks for a
  // choice; with none left that day the booking needs no type (as once the type left the page).
  const typesAsked = date ? types.filter((type) => !type.validUntil || type.validUntil >= date) : types;
  const typeMissing = !packageType && typesAsked.length > 0 && chosenType === null;
  const noTypeThisDay = !packageType && typesAsked.length > 0 && typesOfDay.length === 0;
  const dayQuery = useQuery({
    queryKey: ['pub', 'day', slug, date, pax, bookedType, packageCode],
    queryFn: () => publicApi.day(slug, date!, pax, bookedType, packageCode, attempt.search(date!, pax)),
    enabled: step === 'choose' && date !== null && route !== 'too-large',
    staleTime: 0,
  });
  // FEAT-039: a date from the link or the floating button was searched before the guest acted. At the first
  // action that search is recorded again, with the attempt, and the times on screen count as seen.
  useEffect(() => {
    attempt.onStart(() => {
      if (step !== 'choose' || !date || route === 'too-large' || !dayQuery.data) return;
      publicApi.day(slug, date, pax, bookedType, packageCode, attempt.search(date, pax)).catch(() => {});
      if (typeMissing) return; // no times on screen yet
      attempt.track('offer_viewed', { offeredTimes: dayQuery.data.slots.map((option) => option.time).slice(0, 200) });
    });
  });
  // FEAT-039: above the online maximum with requests off the widget shows no times; the party is the demand.
  useEffect(() => {
    if (route === 'too-large') attempt.track('party_too_large', { partySize: pax });
  }, [route, pax, attempt]);
  // FEAT-039: the times the guest was offered for this search; a failure that never reached the server.
  useEffect(() => {
    if (step === 'choose' && dayQuery.data && !typeMissing) {
      attempt.track('offer_viewed', { offeredTimes: dayQuery.data.slots.map((option) => option.time).slice(0, 200) });
    }
  }, [dayQuery.data, step, typeMissing, attempt]);
  useEffect(() => {
    if (dayQuery.error && !(dayQuery.error instanceof ApiError))
      attempt.track('technical_error', { errorCode: 'network' });
  }, [dayQuery.error, attempt]);

  // A new step moves the focus to its heading, for keyboard and screen-reader users.
  // The editor's preview (FEAT-021) does not take the focus when it opens, only when the guest moves on.
  const opened = useRef(!preview);
  useEffect(() => {
    if (!opened.current) {
      opened.current = true;
      return;
    }
    heading.current?.focus({ preventScroll: preview });
  }, [step, view, preview]);

  const guests = t('pub.party.guests', { count: pax });
  const status = date ? statuses?.[date] : undefined;
  const nextFree = date && statuses ? dates.find((d) => d > date && statuses[d] === 'bookable') : undefined;

  const go = (next: Step) => {
    setChallenge(null);
    setReholding(false);
    setView('main');
    setStep(next);
  };

  /**
   * After 403 CAPTCHA_REQUIRED: shows the challenge, then repeats the refused write with its answer.
   * `refusedWithAnswer`: the refused write carried an answer; after one automatic retry the guest
   * starts each further widget (DR-77), so a widget that solves itself cannot loop into 429.
   */
  const requestCaptcha = (retry: (token: string) => void, refusedWithAnswer = false) => {
    refused.current = refusedAnswers(refused.current, refusedWithAnswer);
    setChallengeWaits(challengeWaits(refused.current));
    setChallengeRound((round) => round + 1);
    setChallenge(() => (token: string) => {
      setChallenge(null);
      retry(token);
    });
  };

  /** P13 (DR-19): "shown" and "selected", once per widget session and offer; a lost signal is no error. */
  const signal = (kind: 'shown' | 'selected', chosen: AvailabilitySlot, offer: ExperienceOffer) => {
    if (preview) return;
    const key = [kind, date, chosen.time, pax, offer.experienceId, offer.alternativeTime].join('|');
    if (counted.current.has(key)) return;
    counted.current.add(key);
    session.current ??= randomId();
    publicApi
      .experienceEvent(
        slug,
        {
          sessionId: session.current,
          experienceId: offer.experienceId,
          date: date!,
          chosenTime: chosen.time,
          alternativeTime: offer.alternativeTime,
          partySize: pax,
          kind,
        },
        newIdempotencyKey(),
      )
      .catch(() => undefined);
  };

  const chooseTime = (option: AvailabilitySlot) => {
    setNotice(null);
    setExperienceNotice(null);
    setOffers(null);
    setPicked(null);
    setExperience(null);
    if (option.route === 'book' && location.bookingExperiences) {
      void lookForOffers(option);
      return;
    }
    takeHold(option);
  };

  /** Block B32: the offers for this time; without any (or when asking fails) the guest books as always. */
  const lookForOffers = async (option: AvailabilitySlot) => {
    setBusy(true);
    let list: ExperienceOffer[] = [];
    try {
      list = (await publicApi.experiences(slug, date!, option.time, pax)).offers;
    } catch {
      // The offer is extra: when asking fails the guest books as always.
    } finally {
      setBusy(false);
    }
    if (!list.length) {
      takeHold(option);
      return;
    }
    setOffers({ chosen: option, list });
    for (const offer of list) signal('shown', option, offer);
  };

  const holdAt = async (
    time: string,
    occurrence: AvailabilitySlot['occurrence'],
    extra: object,
    captchaToken?: string,
  ) => {
    const taken = await publicApi.hold(
      slug,
      {
        date: date!,
        time,
        occurrence,
        partySize: pax,
        ...(bookedType ? { reservationTypeId: bookedType } : {}),
        ...extra,
      },
      { idempotencyKey: holdKey.current(), giftCardCode: packageCode, ...(captchaToken ? { captchaToken } : {}) },
    );
    holdKey.renew();
    return taken;
  };

  const takeHold = (option: AvailabilitySlot, offer?: ExperienceOffer, captchaToken?: string) => {
    if (option.route === 'request') {
      // A request books without a table, so it holds nothing (RES-014; DR-67 interpretation 2).
      setSlot(option);
      setHold(null);
      go('details');
      return;
    }
    if (preview) {
      // FEAT-021: the preview holds nothing; with an offer it shows the alternative as the guest would get it.
      setSlot(
        offer
          ? { ...option, time: offer.alternativeTime, occurrence: offer.occurrence, shortened: false, route: 'book' }
          : option,
      );
      setHold(null);
      if (offer) setExperience({ offer, own: option });
      setOffers(null);
      go('details');
      return;
    }
    holdKey.once(async () => {
      setBusy(true);
      // A captcha token verifies once (Turnstile, DR-77 a): once the alternative's hold used it, the
      // guest's own time goes without it, and a new challenge retries the own time only.
      let offerTried = false;
      try {
        if (offer) {
          try {
            const taken = await holdAt(
              offer.alternativeTime,
              offer.occurrence,
              { experienceId: offer.experienceId },
              captchaToken,
            );
            setSlot({
              time: offer.alternativeTime,
              occurrence: offer.occurrence,
              startAt: taken.startAt,
              durationMinutes: taken.durationMinutes,
              shortened: false,
              route: 'book',
            });
            setHold(taken);
            setExperience({ offer, own: option });
            setOffers(null);
            go('details');
            return;
          } catch (error) {
            if (!(error instanceof ApiError && (error.status === 409 || error.status === 422))) throw error;
            // P5: the alternative went meanwhile — the guest's own time instead, said plainly.
            offerTried = true;
            holdKey.renew();
            setExperienceNotice({ alternative: offer.alternativeTime, own: option.time });
          }
        }
        const taken = await holdAt(option.time, option.occurrence, {}, offerTried ? undefined : captchaToken);
        setSlot(option);
        setHold(taken);
        setOffers(null);
        go('details');
      } catch (error) {
        // DR-77 (review round 3): a challenge keeps the key, so its answer repeats the same hold.
        if (!keepsSubmitKey(error)) holdKey.renew();
        if (isCode(error, 'CAPTCHA_REQUIRED')) {
          requestCaptcha(
            (token) => takeHold(option, offerTried ? undefined : offer, token),
            captchaToken !== undefined && !offerTried,
          );
          return;
        }
        if (isCode(error, 'PUBLIC_BOOKING_CLOSED')) {
          // Block B28b: the trial ended meanwhile; the page reloads its facts and shows itself closed.
          await queryClient.invalidateQueries({ queryKey: ['pub', 'location', slug] });
          return;
        }
        setOffers(null);
        setNotice(error instanceof ApiError && (error.status === 409 || error.status === 422) ? 'taken' : 'failed');
        await queryClient.invalidateQueries({ queryKey: ['pub', 'day', slug] });
      } finally {
        setBusy(false);
      }
    });
  };

  /**
   * P5: the server refused the offer at confirmation and booked nothing. The
   * guest's own time is held again; the form stays, with what they typed.
   */
  const experienceGone = async () => {
    if (!experience || !slot) return;
    const { own } = experience;
    const alternative = slot.time;
    setExperience(null);
    setExperienceNotice({ alternative, own: own.time });
    await holdOwnTime(own, alternative);
  };

  /**
   * The guest's own time after the offer went (P5). A 403 CAPTCHA_REQUIRED shows the challenge and holds the
   * own time again with its answer, the form kept but hidden until that hold is there (DR-77, review rounds 2-4);
   * a refusal of the time itself, or the guest leaving the challenge, sends the guest back to the times.
   */
  const holdOwnTime = async (
    own: AvailabilitySlot,
    alternative: string,
    captchaToken?: string,
    // DR-77 (review round 3): one key for this hold, also across its challenge (a lost answer is replayed).
    idempotencyKey = newIdempotencyKey(),
  ) => {
    // Review round 3: no confirm until the own time is held (or refused).
    setReholding(true);
    try {
      const taken = await publicApi.hold(
        slug,
        {
          date: date!,
          time: own.time,
          occurrence: own.occurrence,
          partySize: pax,
          ...(bookedType ? { reservationTypeId: bookedType } : {}),
        },
        { idempotencyKey, giftCardCode: packageCode, ...(captchaToken ? { captchaToken } : {}) },
      );
      setSlot(own);
      setHold(taken);
      setReholding(false);
    } catch (error) {
      if (isCode(error, 'CAPTCHA_REQUIRED')) {
        // Until it is held the form stays hidden (review round 4: also behind the challenge, whose way back leads
        // to the times), and no longer carries the alternative's spent hold.
        setSlot(own);
        setHold(null);
        requestCaptcha(
          (token) => void holdOwnTime(own, alternative, token, idempotencyKey),
          captchaToken !== undefined,
        );
        return;
      }
      setExperienceNotice({ alternative, own: null });
      backToTimes('taken');
    }
  };

  /** DR-77 (12), review round 4: the guest left the own time's challenge; nothing is held, so back to the times. */
  const leaveRehold = () => {
    setExperienceNotice(null);
    setNotice(null);
    setHold(null);
    setSlot(null);
    setSelected(null);
    go('choose');
  };

  /** The hold ran out (or the time was taken meanwhile): back to fresh times of the same date, nothing booked. */
  const backToTimes = (reason: Notice) => {
    setNotice(reason);
    setHold(null);
    setSlot(null);
    setSelected(null);
    void queryClient.invalidateQueries({ queryKey: ['pub', 'day', slug] });
    go('choose');
  };

  const reset = () => {
    // FEAT-039: another booking is a new attempt.
    attempt.track('widget_opened', {}, true);
    setResult(null);
    setOffers(null);
    setPicked(null);
    setExperience(null);
    setExperienceNotice(null);
    setHold(null);
    setSlot(null);
    setSelected(null);
    setNotice(null);
    go('choose');
  };

  let body: ReactNode;
  const slots = dayQuery.data?.slots ?? [];
  // B37 redesign: the guest's time stays chosen while the new date or party still offers it, never another one.
  const current =
    selected && date && status === 'bookable' && !typeMissing
      ? (slots.find((option) => slotKey(option) === slotKey(selected)) ?? null)
      : null;
  const maxPax = location.groupRequestsEnabled
    ? Math.max(20, location.onlineMaxParty)
    : Math.max(12, location.onlineMaxParty);
  /** A date from the week, the calendar or a suggestion; the time stays if that date offers it too. */
  const pickDate = (next: string) => {
    setChosen(next);
    setOffers(null);
    setWeekStart(null);
    setCalendarMonth(null);
    setView('main');
  };
  const back = (label: string) => (
    <button type="button" className="pub-round" aria-label={label} onClick={() => setView('main')}>
      <Icon name="left" />
    </button>
  );
  if (step === 'choose' && view === 'calendar') {
    const first = dates[0]!.slice(0, 7);
    const last = dates[dates.length - 1]!.slice(0, 7);
    const month = calendarMonth ?? (date ?? today).slice(0, 7);
    const tomorrow = addDays(today, 1);
    body = (
      <>
        <div className="pub-subhead">
          {back(t('pub.details.back'))}
          <h1 ref={heading} tabIndex={-1}>
            {t('pub.calendar.title')}
          </h1>
        </div>
        <Calendar
          month={month}
          statuses={statuses}
          selected={date}
          onSelect={pickDate}
          onMonth={(stepBy) => setCalendarMonth(shiftMonth(month, stepBy))}
          canPrevious={month > first}
          canNext={month < last}
        />
        <div className="pub-quick">
          <button
            type="button"
            className="pub-outline"
            disabled={!selectable(statuses?.[today])}
            onClick={() => pickDate(today)}
          >
            {t('pub.calendar.today')}
          </button>
          <button
            type="button"
            className="pub-outline"
            disabled={!dates.includes(tomorrow) || !selectable(statuses?.[tomorrow])}
            onClick={() => pickDate(tomorrow)}
          >
            {t('pub.calendar.tomorrow')}
          </button>
        </div>
      </>
    );
  } else if (step === 'choose' && view === 'gift') {
    body = (
      <>
        <div className="pub-subhead">
          {back(t('pub.details.back'))}
          <h1 ref={heading} tabIndex={-1}>
            {t('pub.giftCard.title')}
          </h1>
        </div>
        <GiftCardCode
          slug={slug}
          preview={preview}
          applied={null}
          startOpen
          onApply={(applied) => {
            setGiftCard(applied);
            setSelected(null);
            setOffers(null);
            // A package suggests its guests; the guest may still change the party.
            const guestsOfPackage = applied.check.kind === 'package' ? applied.check.packageGuests : null;
            if (guestsOfPackage && guestsOfPackage <= maxPax) setPax(guestsOfPackage);
            setView('main');
          }}
          onRemove={() => setGiftCard(null)}
        />
      </>
    );
  } else if (step === 'choose') {
    const tooLarge = route === 'too-large';
    // The week shown: seven dates from today on, the one with the chosen date unless the guest paged.
    const at = date ? Math.max(0, dates.indexOf(date)) : 0;
    const weekFrom = Math.min(weekStart ?? at - (at % 7), Math.max(0, dates.length - 1));
    const week = dates.slice(weekFrom, weekFrom + 7);
    const monthText = week.length ? weekLabel(week[0]!, week[week.length - 1]!, locale) : '';
    // A type has its own hours: its times show at once, without "All times".
    const ownTimes = Boolean(chosenType || packageType);
    const shownTimes = ownTimes
      ? halfHourTimes(slots, current)
      : allTimes
        ? slots
        : representativeTimes(slots, current);
    const ownButton = Boolean(location.design.texts[locale]?.button?.trim());
    const label = own('button', t('pub.continue'));
    body = (
      <>
        <h1 ref={heading} tabIndex={-1}>
          {own('title', t('pub.party.title'))}
        </h1>
        {welcome ? <p className="pub-intro pub-welcome">{welcome}</p> : null}
        <Notices location={location} locale={locale} />
        {/* Locked while a challenge is open (DR-77): its answer repeats exactly the hold the guest asked for. */}
        <fieldset className="pub-choose-fields" disabled={challenge !== null}>
          {/* B37 redesign: the party with − and +, the inspiration's first row. */}
          <div className="pub-partyrow" role="group" aria-label={t('pub.party.label')}>
            <span className="pub-partycount" aria-live="polite">
              <Icon name="users" />
              {t('pub.party.persons', { count: pax })}
            </span>
            <span className="pub-stepper">
              <button
                type="button"
                aria-label={t('pub.party.less')}
                disabled={pax <= 1}
                onClick={() => {
                  setPax(pax - 1);
                  setOffers(null);
                }}
              >
                −
              </button>
              <button
                type="button"
                aria-label={t('pub.party.more')}
                disabled={pax >= maxPax}
                onClick={() => {
                  setPax(pax + 1);
                  setOffers(null);
                }}
              >
                +
              </button>
            </span>
          </div>
          {/* Seven dates in a row; the month opens the whole calendar. */}
          <div className="pub-dayhead">
            <button
              type="button"
              className="pub-monthbtn"
              aria-label={t('pub.week.open', { month: monthText })}
              onClick={() => {
                setCalendarMonth(null);
                setView('calendar');
                attempt.track('calendar_opened');
              }}
            >
              <Icon name="cal" />
              <span>{monthText}</span>
              <Icon name="chev" />
            </button>
            <span className="pub-weeknav">
              <button
                type="button"
                aria-label={t('pub.week.previous')}
                disabled={weekFrom === 0}
                onClick={() => {
                  setWeekStart(Math.max(0, weekFrom - 7));
                  attempt.track('week_browsed');
                }}
              >
                <Icon name="left" />
              </button>
              <button
                type="button"
                aria-label={t('pub.week.next')}
                disabled={weekFrom + 7 >= dates.length}
                onClick={() => {
                  setWeekStart(weekFrom + 7);
                  attempt.track('week_browsed');
                }}
              >
                <Icon name="right" />
              </button>
            </span>
          </div>
          <div className="pub-week" role="group" aria-label={t('pub.date.label')}>
            {week.map((d) => {
              const dayStatus = statuses?.[d];
              return (
                <button
                  key={d}
                  type="button"
                  className="pub-wday"
                  data-date={d}
                  data-status={dayStatus ?? 'loading'}
                  aria-pressed={d === date}
                  // Tappable while the month loads; only a known closed, past or outside day is shut.
                  disabled={dayStatus !== undefined && !open(dayStatus)}
                  aria-label={`${formatBusinessDate(d, locale)}${
                    dayStatus && dayStatus !== 'bookable' ? `, ${t(`pub.calendar.day.${dayStatus}`)}` : ''
                  }`}
                  onClick={() => pickDate(d)}
                >
                  <small>{formatDay(d, locale, { weekday: 'short' })}</small>
                  <b>{Number(d.slice(8))}</b>
                  {dayStatus === 'full' ? <i>{t('pub.week.full')}</i> : null}
                </button>
              );
            })}
          </div>
        </fieldset>
        {route === 'request' ? (
          <p className="pub-note">{t('pub.party.request', { max: location.onlineMaxParty })}</p>
        ) : null}
        {tooLarge ? (
          <p className="pub-note" role="status">
            {location.phone
              ? t('pub.party.tooLargePhone', { max: location.onlineMaxParty, phone: location.phone })
              : t('pub.party.tooLarge', { max: location.onlineMaxParty })}
          </p>
        ) : (
          <>
            {statuses && !date ? (
              <p className="pub-note" role="status">
                {t('pub.date.noneInRange', { guests })}
              </p>
            ) : null}
            {date && status === 'full' ? (
              <div className="pub-note" role="status">
                <p>{t('pub.date.full', { date: formatBusinessDate(date, locale), guests })}</p>
                {nextFree ? (
                  <p>
                    {t('pub.date.next')}{' '}
                    <button
                      type="button"
                      className="pub-link"
                      disabled={challenge !== null}
                      onClick={() => setChosen(nextFree)}
                    >
                      {formatBusinessDate(nextFree, locale)}
                    </button>
                  </p>
                ) : null}
                <Siblings location={location} date={date} pax={pax} />
              </div>
            ) : null}
            {noTypeThisDay ? (
              <p className="pub-note" role="status">
                {t('pub.type.noneThisDay')}
              </p>
            ) : null}
            {typesOfDay.length && !packageType ? (
              <>
                <h2 className="pub-h" id="pub-types-h">
                  {own('packageQuestion', t('pub.type.label'))}
                </h2>
                {/* The prototype's `ww-arr`: one radio card per type, with the photo, description and price the restaurant gave. */}
                <div
                  className="pub-pkgs"
                  role="radiogroup"
                  aria-labelledby="pub-types-h"
                  aria-required="true"
                  data-cols={packages.columns}
                  data-photo={packages.photo}
                >
                  {typesOfDay.map((type) => {
                    const item = packageOf(type.id);
                    const description = item?.description[locale]?.trim();
                    const photo = photoOf(type.id);
                    const body = (
                      <span className="pub-pkg-body">
                        <span className="pub-pkg-name">{type.name}</span>
                        {description ? <span className="pub-pkg-desc">{description}</span> : null}
                        {item?.priceCents != null ? (
                          <span className="pub-pkg-price">{priceText(item.priceCents, item.priceBasis)}</span>
                        ) : null}
                      </span>
                    );
                    return (
                      <button
                        key={type.id}
                        type="button"
                        role="radio"
                        className="pub-pkg"
                        aria-checked={chosenType === type.id}
                        disabled={challenge !== null}
                        onClick={() => {
                          setTypeId(type.id);
                          setSelected(null);
                          setOffers(null);
                        }}
                      >
                        {packages.photo === 'none' ? null : (
                          // The prototype's `ww-it .f`: the photo, or an empty place for it; in the editor a click uploads one.
                          <span
                            className="pub-pkg-photo"
                            data-empty={photo ? undefined : true}
                            aria-hidden="true"
                            onClick={
                              images.edit
                                ? (event) => {
                                    event.stopPropagation();
                                    images.edit?.(`package:${type.id}`);
                                  }
                                : undefined
                            }
                          >
                            {photo ? <img src={photo} alt="" /> : images.edit ? t('pub.preview.photo') : null}
                          </span>
                        )}
                        {packages.photo === 'top' ? (
                          <span className="pub-pkg-o">
                            <span className="pub-dot" aria-hidden="true" />
                            {body}
                          </span>
                        ) : (
                          <>
                            <span className="pub-dot" aria-hidden="true" />
                            {body}
                          </>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
            <div className="pub-timeshead">
              <h2 className="pub-h" id="pub-times-h">
                {own('timesHeading', t('pub.time.label'))}
              </h2>
              {date &&
              status === 'bookable' &&
              !typeMissing &&
              !ownTimes &&
              slots.length > FIRST_TIMES &&
              !challenge ? (
                <button
                  type="button"
                  className="pub-more"
                  aria-expanded={allTimes}
                  onClick={() => {
                    if (!allTimes) attempt.track('all_times_opened');
                    setAllTimes(!allTimes);
                  }}
                >
                  {allTimes ? t('pub.time.fewer') : t('pub.time.all', { count: slots.length })}
                  <Icon name={allTimes ? 'chevup' : 'chev'} />
                </button>
              ) : null}
            </div>
            {experienceNotice ? (
              <p className="pub-note pub-warn" role="alert">
                {t('pub.experience.goneTaken', { alternative: experienceNotice.alternative })}
              </p>
            ) : null}
            {notice ? (
              <p className="pub-note pub-warn" role="alert">
                {t(`pub.notice.${notice}`)}
              </p>
            ) : null}
            {challenge ? (
              <CaptchaChallenge
                key={challengeRound}
                captcha={location.captcha}
                phone={location.phone}
                onSolved={challenge}
                onBack={() => setChallenge(null)}
                waits={challengeWaitsForGuest}
              />
            ) : typeMissing && status === 'bookable' ? (
              // Every type has its own times (owner of De Koncurrent, 24-12-2026): first the type, then its times.
              <p className="pub-hint">{t('pub.type.first')}</p>
            ) : !statuses || (date && dayQuery.isPending) ? (
              <LoadingState />
            ) : (
              <div className="pub-times" role="group" aria-labelledby="pub-times-h" aria-busy={busy || undefined}>
                {date && status === 'bookable' && slots.length ? (
                  shownTimes.map((option) => {
                    const on = current ? slotKey(current) === slotKey(option) : false;
                    return (
                      <button
                        key={slotKey(option)}
                        type="button"
                        className="pub-time"
                        disabled={busy}
                        aria-pressed={on}
                        onClick={() => {
                          setNotice(null);
                          setExperienceNotice(null);
                          setOffers(null);
                          setPicked(null);
                          setSelected(option);
                          attempt.track('slot_selected', { chosenTime: option.time });
                        }}
                      >
                        {on ? <Icon name="check" /> : null}
                        {option.time}
                        {option.route === 'request' ? <small> {t('pub.time.request')}</small> : null}
                      </button>
                    );
                  })
                ) : (
                  <span className="pub-none">{t('pub.time.noneDay')}</span>
                )}
              </div>
            )}
            {busy ? <p role="status">{t('pub.time.holding')}</p> : null}
            {offers && !challenge ? (
              <ExperienceCard
                offers={offers.list}
                chosenTime={offers.chosen.time}
                picked={picked}
                busy={busy}
                onPick={(offer) => {
                  setPicked(offer);
                  if (offer) signal('selected', offers.chosen, offer);
                }}
                onContinue={() => takeHold(offers.chosen, picked ?? undefined)}
              />
            ) : null}
            {/* B37 redesign: the gift card or package as one row, with a step of its own. */}
            {giftCard ? (
              <GiftCardCode
                slug={slug}
                preview={preview}
                applied={giftCard}
                onApply={() => undefined}
                onRemove={() => {
                  setGiftCard(null);
                  setSelected(null);
                  setOffers(null);
                }}
              />
            ) : (
              <button
                type="button"
                className="pub-giftrow"
                disabled={challenge !== null}
                onClick={() => setView('gift')}
              >
                <Icon name="gift" />
                <span>{t('pub.giftCard.open')}</span>
                <Icon name="right" />
              </button>
            )}
            {offers && !challenge ? null : (
              // The action stays in view at the bottom while the middle scrolls; it names the chosen time.
              <div className="pub-actbar">
                <button
                  type="button"
                  className="pub-cta"
                  disabled={!current || typeMissing || busy || challenge !== null}
                  onClick={() => current && chooseTime(current)}
                >
                  {current
                    ? t('pub.continueAt', { label, time: current.time })
                    : ownButton
                      ? label
                      : typeMissing && status === 'bookable'
                        ? t('pub.type.pick')
                        : t('pub.date.choose')}
                </button>
              </div>
            )}
          </>
        )}
      </>
    );
  } else if (step === 'details') {
    body = (
      <>
        <h1 ref={heading} tabIndex={-1}>
          {t('pub.details.title')}
        </h1>
        {challenge ? (
          <CaptchaChallenge
            key={challengeRound}
            captcha={location.captcha}
            phone={location.phone}
            onSolved={challenge}
            onBack={reholding ? leaveRehold : () => setChallenge(null)}
            waits={challengeWaitsForGuest}
          />
        ) : null}
        {reholding && !challenge ? <p role="status">{t('pub.time.holding')}</p> : null}
        <div hidden={challenge !== null || reholding} onFocusCapture={() => attempt.track('form_started', {}, true)}>
          <DetailsForm
            location={location}
            date={date!}
            pax={pax}
            slot={slot!}
            hold={hold}
            reward={experience ? phrase(experience.offer.reward) : null}
            notice={
              experienceNotice?.own
                ? t('pub.experience.gone', { alternative: experienceNotice.alternative, own: experienceNotice.own })
                : null
            }
            onExperienceGone={() => void experienceGone()}
            // ZC item 11: the server required a field the page's settings did not; reload them. Fetched and set
            // directly, so a failed reload leaves the page (and what the guest typed) as it is. Only a current
            // reload writes: one a newer reload or a newer 422 outdated never overwrites newer settings.
            onSettingsStale={
              preview
                ? undefined
                : async (isCurrent) => {
                    const fresh = await publicApi.location(slug);
                    if (!isCurrent()) throw new Error('superseded');
                    queryClient.setQueryData(['pub', 'location', slug], fresh);
                  }
            }
            onBack={() => {
              // B37 redesign: back to change the choice; the time stays chosen, Continue holds it again.
              setHold(null);
              setExperience(null);
              setExperienceNotice(null);
              go('choose');
            }}
            submit={async (details: GuestDetails, idempotencyKey: string, captchaToken?: string) => {
              if (preview) {
                // FEAT-021: nothing is sent; the confirmation shows what the guest would see.
                setResult({
                  id: '00000000-0000-4000-8000-000000000000',
                  date: date!,
                  time: slot!.time,
                  startAt: slot!.startAt,
                  durationMinutes: slot!.durationMinutes,
                  partySize: pax,
                  bookingStatus: slot!.route === 'request' ? 'request' : 'confirmed',
                  language: locale,
                  manageUrl: '',
                  experience: null,
                });
                go('done');
                return;
              }
              attempt.track('booking_submitted');
              const { reservation } = await reserveMeasured(
                slug,
                {
                  holdId: hold?.id ?? null,
                  date: date!,
                  time: slot!.time,
                  occurrence: slot!.occurrence,
                  partySize: pax,
                  language: locale,
                  guest: details.guest,
                  ...(details.occasion ? { occasion: details.occasion } : {}),
                  ...(details.note ? { note: details.note } : {}),
                  ...(details.offerId ? { offerId: details.offerId } : {}),
                  ...(chosenType && !packageType ? { reservationTypeId: chosenType } : {}),
                  ...(giftCard ? { giftCardCode: giftCard.code } : {}),
                  ...(experience
                    ? { experience: { id: experience.offer.experienceId, originalTime: experience.own.time } }
                    : {}),
                  ...(start.ref ? { ref: start.ref } : {}),
                  ...(start.ref === 'campaign' && start.campaignId ? { campaignId: start.campaignId } : {}),
                },
                { idempotencyKey, ...(captchaToken ? { captchaToken } : {}), attempt: attempt.headers() },
              );
              attempt.finish();
              setResult(reservation);
              go('done');
            }}
            requestCaptcha={requestCaptcha}
            onExpired={() => backToTimes('expired')}
            onTaken={() => backToTimes('taken')}
          />
        </div>
      </>
    );
  } else {
    body = (
      <Done
        result={result!}
        location={location}
        typeName={packageCheck?.productName ?? types.find((x) => x.id === chosenType)?.name ?? null}
        onAgain={reset}
        heading={heading}
      />
    );
  }
  return <div className="pub-flow">{body}</div>;
}

export function PartyField({ pax, max, onChange }: { pax: number; max: number; onChange: (pax: number) => void }) {
  const { t } = useTranslation();
  const set = (value: number) => onChange(Math.min(max, Math.max(1, Math.round(value) || 1)));
  return (
    <div className="pub-party">
      <label htmlFor="pub-pax">{t('pub.party.label')}</label>
      <span className="pub-stepper">
        <button type="button" aria-label={t('pub.party.less')} disabled={pax <= 1} onClick={() => set(pax - 1)}>
          −
        </button>
        <input
          id="pub-pax"
          type="number"
          inputMode="numeric"
          min={1}
          max={max}
          value={pax}
          onChange={(event) => set(Number(event.target.value))}
        />
        <button type="button" aria-label={t('pub.party.more')} disabled={pax >= max} onClick={() => set(pax + 1)}>
          +
        </button>
      </span>
    </div>
  );
}

/** HQ-007 (DR-75 d): the group's other suggested locations, when the chosen date is full; no unified search (DR-01). */
/**
 * FEAT-024 P8 (DR-161 s; prototype `gMeldingen`): the restaurant's coming
 * closures that ask for a notice, with its own text.
 */
function Notices({ location, locale }: { location: PublicLocation; locale: Locale }) {
  const { t } = useTranslation();
  if (!location.notices.length) return null;
  return (
    <div className="pub-notices">
      {location.notices.map((notice) => {
        const when =
          notice.dateTo !== notice.dateFrom
            ? t('pub.notice.period', {
                from: formatBusinessDate(notice.dateFrom, locale),
                to: formatBusinessDate(notice.dateTo, locale),
              })
            : t('pub.notice.day', { date: formatBusinessDate(notice.dateFrom, locale) });
        return (
          <div className="closvb" role="note" key={`${notice.dateFrom}-${notice.closedFrom ?? ''}`}>
            <b>
              {notice.closedFrom && notice.closedTo
                ? t('pub.notice.partDay', { when, from: notice.closedFrom, to: notice.closedTo })
                : t('pub.notice.wholeDay', { when })}
            </b>
            {notice.text ? <span>{notice.text}</span> : null}
          </div>
        );
      })}
    </div>
  );
}

function Siblings({ location, date, pax }: { location: PublicLocation; date: string; pax: number }) {
  const { t } = useTranslation();
  if (!location.siblings.length) return null;
  return (
    <nav className="pub-siblings" aria-label={t('pub.siblings.title')}>
      <h2>{t('pub.siblings.title')}</h2>
      <p>{t('pub.siblings.intro')}</p>
      <ul>
        {location.siblings.map((sibling) => (
          <li key={sibling.publicSlug}>
            <a href={`/book/${encodeURIComponent(sibling.publicSlug)}?date=${date}&pax=${pax}`}>
              {sibling.name}
              <span className="pub-town"> · {sibling.town}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Done({
  result,
  location,
  typeName,
  onAgain,
  heading,
}: {
  result: PublicReservation;
  location: PublicLocation;
  typeName: string | null;
  onAgain: () => void;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const request = result.bookingStatus === 'request';
  const until = formatTime(
    new Date(new Date(result.startAt).getTime() + result.durationMinutes * 60_000),
    locale,
    location.timeZone,
  );
  return (
    <div className="pub-done">
      <h1 ref={heading} tabIndex={-1}>
        {request ? t('pub.done.request') : t('pub.done.booked')}
      </h1>
      <p>{request ? t('pub.done.requestBody') : t('pub.done.bookedBody')}</p>
      <dl className="pub-sum">
        <div>
          <dt>{t('pub.done.when')}</dt>
          <dd>
            {formatBusinessDate(result.date, locale)} · {result.time}
          </dd>
        </div>
        <div>
          <dt>{t('pub.done.guests')}</dt>
          <dd>{t('pub.party.guests', { count: result.partySize })}</dd>
        </div>
        {typeName ? (
          <div>
            <dt>{t('pub.type.summary')}</dt>
            <dd>{typeName}</dd>
          </div>
        ) : null}
        {result.experience ? <AgreedExperience experience={result.experience} /> : null}
        {request ? null : (
          <div>
            <dt>{t('pub.done.stay')}</dt>
            <dd>{t('pub.done.stayValue', { minutes: result.durationMinutes, until })}</dd>
          </div>
        )}
      </dl>
      {result.manageUrl ? (
        <p>
          <a className="pub-secondary" href={result.manageUrl}>
            {t('pub.done.manage')}
          </a>
          <span className="pub-hint">{t('pub.done.manageHint')}</span>
        </p>
      ) : null}
      <button type="button" className="pub-cta" onClick={onAgain}>
        {t('pub.done.again')}
      </button>
    </div>
  );
}
