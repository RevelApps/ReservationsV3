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
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, NetworkError, newIdempotencyKey, randomId } from '../../lib/api/client';
import { useSubmitKey } from '../../lib/api/submit-key';
import { addDays, formatBusinessDate, formatMoney, formatTime } from '../../lib/i18n';
import { LoadingState } from '../../ui/States';
import { publicApi } from './api';
import { Calendar, selectable } from './Calendar';
import { CaptchaChallenge } from './CaptchaChallenge';
import { DetailsForm, type GuestDetails } from './DetailsForm';
import { AgreedExperience, ExperienceCard, useRewardPhrase } from './ExperienceCard';
import { useWidgetImages } from './widget-images';

export interface FlowStart {
  pax: number;
  date: string | null;
  ref: string | undefined;
}

type Step = 'party' | 'time' | 'details' | 'done';
type Notice = 'expired' | 'taken' | 'failed';

const monthOf = (date: string) => date.slice(0, 7);
function shiftMonth(month: string, step: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const date = new Date(Date.UTC(y, m - 1 + step, 1));
  return date.toISOString().slice(0, 7);
}
const isCode = (error: unknown, code: string) => error instanceof ApiError && error.code === code;

/** ISO weekday of a calendar date, 1 = Monday … 7 = Sunday (FEAT-020: the weekdays a type is offered on). */
function weekdayOf(date: string): number {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * The guest's booking flow (block B37; the prototype's guestSurface, decision
 * T11): party and date → time → details → confirmation. Every offer comes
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
  const packages = location.design.packages;
  const packageOf = (id: string) => packages.items[id];
  // Part (b): the package photo, when the layout shows photos and the image can be shown.
  const images = useWidgetImages();
  const photoOf = (id: string) => (packages.photo === 'none' ? null : images.url(packageOf(id)?.photo));
  const queryClient = useQueryClient();
  const today = location.today;
  const horizonEnd = addDays(today, location.horizonDays);

  const [step, setStep] = useState<Step>('party');
  const [pax, setPax] = useState(start.pax);
  // The date the guest picked (or the link preselected); the page falls back to the month's first free date.
  const [chosen, setChosen] = useState<string | null>(start.date && start.date >= today ? start.date : null);
  const [month, setMonth] = useState(monthOf(chosen ?? today));
  const [slot, setSlot] = useState<AvailabilitySlot | null>(null);
  // Block B29 (FEAT-003 C1, C2): what the guest comes for, when the restaurant asks; names only.
  // FEAT-019 item 4: the name in the guest's language when the restaurant wrote one.
  const lang = i18n.resolvedLanguage ?? 'nl';
  const types = (location.reservationTypes ?? []).map((type) => ({
    ...type,
    name: translated(type.name, type.translations, lang, 'name'),
  }));
  const [typeId, setTypeId] = useState<string | null>(null);
  const [hold, setHold] = useState<PublicHold | null>(null);
  const [result, setResult] = useState<PublicReservation | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<((token: string) => void) | null>(null);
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

  const monthQuery = useQuery({
    queryKey: ['pub', 'month', slug, month, pax, typeId],
    queryFn: () => publicApi.month(slug, month, pax, typeId),
    enabled: step === 'party',
  });
  const statuses: Record<string, DayStatus> | undefined = monthQuery.data
    ? Object.fromEntries(monthQuery.data.days.map((d) => [d.date, d.status]))
    : undefined;
  const route = monthQuery.data?.partyRoute ?? 'book';
  // The picked date while it is in the month shown and still selectable; else the first date with room.
  const date =
    chosen && monthOf(chosen) === month && (!statuses || selectable(statuses[chosen]))
      ? chosen
      : (monthQuery.data?.days.find((d) => d.status === 'bookable')?.date ?? null);
  // FEAT-020 (AC-1): only the types offered on the date shown; a chosen type the date leaves out no longer counts.
  const typesOfDay = date
    ? types.filter((type) => type.weekdays.length === 0 || type.weekdays.includes(weekdayOf(date)))
    : types;
  const chosenType = typesOfDay.some((type) => type.id === typeId) ? typeId : null;
  const typeMissing = types.length > 0 && chosenType === null;
  const noTypeThisDay = types.length > 0 && typesOfDay.length === 0;
  const dayQuery = useQuery({
    queryKey: ['pub', 'day', slug, date, pax, chosenType],
    queryFn: () => publicApi.day(slug, date!, pax, chosenType),
    enabled: step === 'time' && date !== null,
    staleTime: 0,
  });

  // A new step moves the focus to its heading, for keyboard and screen-reader users.
  // The editor's preview (FEAT-021) does not take the focus when it opens, only when the guest moves on.
  const opened = useRef(!preview);
  useEffect(() => {
    if (!opened.current) {
      opened.current = true;
      return;
    }
    heading.current?.focus({ preventScroll: preview });
  }, [step, preview]);

  const guests = t('pub.party.guests', { count: pax });
  const status = date ? statuses?.[date] : undefined;
  const nextFree =
    date && statuses ? monthQuery.data!.days.find((d) => d.date > date && d.status === 'bookable')?.date : undefined;

  const go = (next: Step) => {
    setChallenge(null);
    setStep(next);
  };

  /** After 403 CAPTCHA_REQUIRED: shows the challenge, then repeats the refused write with its answer. */
  const requestCaptcha = (retry: (token: string) => void) =>
    setChallenge(() => (token: string) => {
      setChallenge(null);
      retry(token);
    });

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
        ...(chosenType ? { reservationTypeId: chosenType } : {}),
        ...extra,
      },
      { idempotencyKey: holdKey.current(), ...(captchaToken ? { captchaToken } : {}) },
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
            holdKey.renew();
            setExperienceNotice({ alternative: offer.alternativeTime, own: option.time });
          }
        }
        const taken = await holdAt(option.time, option.occurrence, {}, captchaToken);
        setSlot(option);
        setHold(taken);
        setOffers(null);
        go('details');
      } catch (error) {
        if (!(error instanceof NetworkError)) holdKey.renew();
        if (isCode(error, 'CAPTCHA_REQUIRED')) {
          requestCaptcha((token) => takeHold(option, offer, token));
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
    try {
      const taken = await publicApi.hold(
        slug,
        {
          date: date!,
          time: own.time,
          occurrence: own.occurrence,
          partySize: pax,
          ...(chosenType ? { reservationTypeId: chosenType } : {}),
        },
        { idempotencyKey: newIdempotencyKey() },
      );
      setSlot(own);
      setHold(taken);
    } catch {
      setExperienceNotice({ alternative, own: null });
      backToTimes('taken');
    }
  };

  /** The hold ran out (or the time was taken meanwhile): back to fresh times of the same date, nothing booked. */
  const backToTimes = (reason: Notice) => {
    setNotice(reason);
    setHold(null);
    setSlot(null);
    void queryClient.invalidateQueries({ queryKey: ['pub', 'day', slug] });
    go('time');
  };

  const reset = () => {
    setResult(null);
    setOffers(null);
    setPicked(null);
    setExperience(null);
    setExperienceNotice(null);
    setHold(null);
    setSlot(null);
    setNotice(null);
    go('party');
  };

  let body: ReactNode;
  if (step === 'party') {
    const canPrevious = month > monthOf(today);
    const canNext = month < monthOf(horizonEnd);
    body = (
      <>
        <StepBar step={1} />
        <h1 ref={heading} tabIndex={-1}>
          {own('title', t('pub.party.title'))}
        </h1>
        <p className="pub-intro">{t('pub.party.intro')}</p>
        <Notices location={location} locale={locale} />
        <PartyField
          pax={pax}
          max={location.groupRequestsEnabled ? 1000 : location.onlineMaxParty}
          onChange={(next) => {
            setPax(next);
          }}
        />
        {route === 'request' ? (
          <p className="pub-note">{t('pub.party.request', { max: location.onlineMaxParty })}</p>
        ) : null}
        {route === 'too-large' ? (
          <p className="pub-note" role="status">
            {location.phone
              ? t('pub.party.tooLargePhone', { max: location.onlineMaxParty, phone: location.phone })
              : t('pub.party.tooLarge', { max: location.onlineMaxParty })}
          </p>
        ) : (
          <>
            <Calendar
              month={month}
              statuses={statuses}
              selected={date}
              onSelect={(picked) => setChosen(picked)}
              onMonth={(stepBy) => {
                setMonth((current) => shiftMonth(current, stepBy));
                setChosen(null);
              }}
              canPrevious={canPrevious}
              canNext={canNext}
            />
            {statuses && !date ? (
              <p className="pub-note" role="status">
                {t('pub.date.noneThisMonth', { guests })}{' '}
                {canNext ? (
                  <button
                    type="button"
                    className="pub-link"
                    onClick={() => setMonth((current) => shiftMonth(current, 1))}
                  >
                    {t('pub.date.nextMonth')}
                  </button>
                ) : null}
              </p>
            ) : null}
            {date && status === 'full' ? (
              <div className="pub-note" role="status">
                <p>{t('pub.date.full', { date: formatBusinessDate(date, locale), guests })}</p>
                {nextFree ? (
                  <p>
                    {t('pub.date.next')}{' '}
                    <button type="button" className="pub-link" onClick={() => setChosen(nextFree)}>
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
            {typesOfDay.length ? (
              <fieldset className="pub-fieldset pub-types">
                <legend>
                  {own('packageQuestion', t('pub.type.label'))}{' '}
                  <span className="pub-req">{t('pub.type.required')}</span>
                </legend>
                {location.design.layout === 'compact' &&
                typesOfDay.every((type) => !hasDetails(packageOf(type.id), locale) && !photoOf(type.id)) ? (
                  <div className="pub-opts">
                    {typesOfDay.map((type) => (
                      <button
                        key={type.id}
                        type="button"
                        className={`pub-opt${chosenType === type.id ? ' on' : ''}`}
                        aria-pressed={chosenType === type.id}
                        onClick={() => setTypeId(type.id)}
                      >
                        {type.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  // FEAT-021: packages as cards, with the description and price the restaurant wrote.
                  <div className="pub-pkgs" data-cols={packages.columns} data-photo={packages.photo}>
                    {typesOfDay.map((type) => {
                      const item = packageOf(type.id);
                      const description = item?.description[locale]?.trim();
                      const photo = photoOf(type.id);
                      return (
                        <button
                          key={type.id}
                          type="button"
                          className="pub-pkg"
                          aria-pressed={chosenType === type.id}
                          onClick={() => setTypeId(type.id)}
                        >
                          {photo ? <img className="pub-pkg-photo" src={photo} alt="" /> : null}
                          <span className="pub-pkg-body">
                            <span className="pub-pkg-name">{type.name}</span>
                            {description ? <span className="pub-pkg-desc">{description}</span> : null}
                            {item?.priceCents != null ? (
                              <span className="pub-pkg-price">{formatMoney(item.priceCents, 'EUR', locale)}</span>
                            ) : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {typeMissing && date && status === 'bookable' ? (
                  <p className="pub-hint">{t('pub.type.choose')}</p>
                ) : null}
              </fieldset>
            ) : null}
            <button
              type="button"
              className="pub-cta"
              disabled={!date || status !== 'bookable' || typeMissing}
              onClick={() => {
                setNotice(null);
                go('time');
              }}
            >
              {own('button', t('pub.date.choose'))}
            </button>
          </>
        )}
      </>
    );
  } else if (step === 'time') {
    const slots = dayQuery.data?.slots ?? [];
    body = (
      <>
        <StepBar step={2} />
        <h1 ref={heading} tabIndex={-1}>
          {formatBusinessDate(date!, locale)}
        </h1>
        <p className="pub-intro">{guests}</p>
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
            provider={location.captcha.provider}
            phone={location.phone}
            onSolved={challenge}
            onBack={() => setChallenge(null)}
          />
        ) : dayQuery.isPending ? (
          <LoadingState />
        ) : (
          <fieldset className="pub-fieldset" disabled={busy}>
            <legend>{own('timesHeading', t('pub.time.label'))}</legend>
            {slots.length ? (
              <div className="pub-opts">
                {slots.map((option) => (
                  <button
                    key={`${option.time}-${option.occurrence ?? ''}`}
                    type="button"
                    className={`pub-opt${offers?.chosen === option ? ' on' : ''}`}
                    {...(offers ? { 'aria-pressed': offers.chosen === option } : {})}
                    onClick={() => chooseTime(option)}
                  >
                    {option.time}
                    {option.route === 'request' ? <small> · {t('pub.time.request')}</small> : null}
                  </button>
                ))}
              </div>
            ) : (
              <p className="pub-note">{t('pub.time.none', { guests })}</p>
            )}
            {busy ? <p role="status">{t('pub.time.holding')}</p> : null}
          </fieldset>
        )}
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
        <button type="button" className="pub-back" onClick={() => go('party')}>
          ← {t('pub.time.back')}
        </button>
      </>
    );
  } else if (step === 'details') {
    body = (
      <>
        <StepBar step={3} />
        <h1 ref={heading} tabIndex={-1}>
          {t('pub.details.title')}
        </h1>
        {challenge ? (
          <CaptchaChallenge
            provider={location.captcha.provider}
            phone={location.phone}
            onSolved={challenge}
            onBack={() => setChallenge(null)}
          />
        ) : null}
        <div hidden={challenge !== null}>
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
            onBack={() => {
              setHold(null);
              setExperience(null);
              setExperienceNotice(null);
              go('time');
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
              const { reservation } = await publicApi.reserve(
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
                  ...(chosenType ? { reservationTypeId: chosenType } : {}),
                  ...(experience
                    ? { experience: { id: experience.offer.experienceId, originalTime: experience.own.time } }
                    : {}),
                  ...(start.ref ? { ref: start.ref } : {}),
                },
                { idempotencyKey, ...(captchaToken ? { captchaToken } : {}) },
              );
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
        typeName={types.find((x) => x.id === chosenType)?.name ?? null}
        onAgain={reset}
        heading={heading}
      />
    );
  }
  return <div className="pub-flow">{body}</div>;
}

function StepBar({ step }: { step: 1 | 2 | 3 }) {
  const { t } = useTranslation();
  return (
    <div className="pub-steps">
      <span className="pub-steps-bar" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <i key={n} className={n <= step ? 'on' : ''} />
        ))}
      </span>
      <span className="pub-step-label">{t('pub.stepOf', { step, total: 3 })}</span>
    </div>
  );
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
      <span className="pub-ok" aria-hidden="true">
        ✓
      </span>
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

/** A package the restaurant described or priced (FEAT-021). */
function hasDetails(item: PublicLocation['design']['packages']['items'][string] | undefined, locale: Locale): boolean {
  return Boolean(item && (item.priceCents != null || item.description[locale]?.trim()));
}
