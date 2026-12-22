import {
  type AvailabilitySlot,
  type Locale,
  offerRefusal,
  type PublicHold,
  type PublicLocation,
} from '@guestit/contracts';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { translated } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError, NetworkError } from '../../lib/api/client';
import { keepsSubmitKey, useSubmitKey } from '../../lib/api/submit-key';
import { formatBusinessDate, formatMoney, formatTime } from '../../lib/i18n';
import { TextField } from '../../ui/Field';
import { GiftIcon } from './ExperienceCard';
import { PhoneField } from '../../ui/PhoneField';

export interface GuestDetails {
  guest: { name: string; email: string; phone?: string; marketingConsent?: boolean };
  occasion?: string;
  note?: string;
  offerId?: string;
}

interface Props {
  location: PublicLocation;
  date: string;
  pax: number;
  slot: AvailabilitySlot;
  /** The live hold of a table booking; null for a request (RES-014). */
  hold: PublicHold | null;
  /** Books; throws the API's error. */
  submit: (details: GuestDetails, idempotencyKey: string, captchaToken?: string) => Promise<void>;
  /** `refusedWithAnswer`: the refused booking carried a captcha answer (DR-77: one automatic retry). */
  requestCaptcha: (retry: (token: string) => void, refusedWithAnswer?: boolean) => void;
  onExpired: () => void;
  onTaken: () => void;
  onBack: () => void;
  /** Block B32 (FEAT-007 P4): the agreed reward as a phrase, when the guest took a Booking Experience. */
  reward?: string | null;
  /** Block B32 (P5): why the time changed back to the guest's own. */
  notice?: string | null;
  /** Block B32 (P5): the server refused the offer (409 EXPERIENCE_UNAVAILABLE); nothing was booked. */
  onExperienceGone?: () => void;
  /**
   * ZC item 11: reloads the widget settings when the server requires a field the
   * form did not show or did not require (the restaurant changed them meanwhile).
   * What the guest typed stays. `isCurrent` turns false once a newer 422 makes this
   * reload outdated; the settings it brings are then not written.
   */
  onSettingsStale?: (isCurrent: () => boolean) => Promise<void>;
}

type Field = 'name' | 'email' | 'phone' | 'occasion' | 'note';
/** ZC item 11: the fields the restaurant decides on; the server may require one the form did not. */
type Optional = 'phone' | 'occasion' | 'note';
const isOptional = (field: Field | undefined): field is Optional =>
  field === 'phone' || field === 'occasion' || field === 'note';
/** ZC item 11: a settings reload gives up after this long; it never holds the confirm button. */
const RELOAD_TIMEOUT_MS = 8_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIELD_OF: Record<string, Field> = {
  'guest.name': 'name',
  'guest.email': 'email',
  'guest.phone': 'phone',
  occasion: 'occasion',
  note: 'note',
};

/**
 * The guest's details and the confirm button (block B37; SET-003 applied: the
 * widget decides which fields are asked; SET-004 offers; SET-007 deposit shown,
 * never charged). One Idempotency-Key per submit and one submit at a time, so
 * a double click books once (acceptance 2).
 */
export function DetailsForm({
  location,
  date,
  pax,
  slot,
  hold,
  submit,
  requestCaptcha,
  onExpired,
  onTaken,
  onBack,
  reward = null,
  notice = null,
  onExperienceGone,
  onSettingsStale,
}: Props) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const widget = location.widget;
  const key = useSubmitKey();
  const [values, setValues] = useState({ name: '', email: '', phone: '', occasion: '', note: '' });
  const [marketing, setMarketing] = useState(false);
  const [offerId, setOfferId] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // FEAT-021 item 7: after the first attempt every field is checked again as the guest types.
  const [attempted, setAttempted] = useState(false);
  const request = slot.route === 'request';
  // ZC item 11: the fields a 422 named as required. The restaurant may have changed its settings while the guest
  // was on the form; these are then shown and required even before (or without) the reloaded settings.
  const [serverRequired, setServerRequired] = useState<ReadonlySet<Optional>>(new Set());
  // ZC item 11: the fields the latest 422 named as required, and whether a settings reload is under way. The reload
  // is separate from `busy`: the guest can fill in the field and confirm again while it runs.
  const lastRequired = useRef<readonly Optional[]>([]);
  const reloading = useRef(false);
  // ZC item 11: a 422 during a reload outdates it (the sequence number moves on) and queues exactly one more.
  const reloadSequence = useRef(0);
  const pendingReload = useRef(false);
  // ZC item 11: once the form closes (the guest went back), a reload it started is outdated and writes nothing,
  // so a late answer can never overwrite the settings a reopened form reloaded meanwhile; a queued one never starts.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      reloadSequence.current += 1;
      pendingReload.current = false;
    };
  }, []);
  // ZC item 11: the restaurant may require an asked occasion or note; the server checks the same rule.
  const askPhone = widget.askPhone || serverRequired.has('phone');
  const askOccasion = widget.askOccasion || serverRequired.has('occasion');
  const askNote = widget.askNote || serverRequired.has('note');
  const occasionRequired = (widget.askOccasion && widget.requireOccasion === true) || serverRequired.has('occasion');
  const noteRequired = (widget.askNote && widget.requireNote === true) || serverRequired.has('note');

  // The offers of exactly this date, time and party: the one rule the server also checks (SET-004).
  const offers = widget.showOffers
    ? location.offers.filter(
        (offer) =>
          offerRefusal(
            { ...offer, active: true, online: true, archived: false },
            { date, time: slot.time, partySize: pax, channel: 'online' },
          ) === null,
      )
    : [];
  // ZC item 11: an offer the guest picked that the (reloaded) settings no longer show is left out, never sent.
  const chosenOffer = offers.some((offer) => offer.id === offerId) ? offerId : '';
  const deposit = location.deposit && pax >= location.deposit.fromParty ? location.deposit : null;
  const until = formatTime(
    new Date(new Date(slot.startAt).getTime() + slot.durationMinutes * 60_000),
    locale,
    location.timeZone,
  );

  const change = (field: Field, value: string) => {
    const next = { ...values, [field]: value };
    setValues(next);
    if (attempted) {
      const found = validate(next);
      setErrors(found);
      if (!Object.keys(found).length) setFormError(null);
    }
  };
  const set = (field: Field) => (event: { target: { value: string } }) => change(field, event.target.value);

  const validate = (v = values): Partial<Record<Field, string>> => {
    const found: Partial<Record<Field, string>> = {};
    if (!v.name.trim()) found.name = t('pub.details.required');
    if (!v.email.trim()) found.email = t('pub.details.required');
    else if (!EMAIL.test(v.email.trim())) found.email = t('pub.details.invalidEmail');
    // ZC item 11: only a field the form shows is checked; one the (reloaded) settings hide is neither checked nor sent.
    const phone = v.phone.trim();
    if (askPhone && !phone) found.phone = t('pub.details.required');
    else if (askPhone && (phone.length < 6 || phone.length > 32)) found.phone = t('pub.details.invalidPhone');
    if (askOccasion && occasionRequired && !v.occasion.trim()) found.occasion = t('pub.details.required');
    if (askNote && noteRequired && !v.note.trim()) found.note = t('pub.details.required');
    return found;
  };

  const details = (): GuestDetails => ({
    guest: {
      name: values.name.trim(),
      email: values.email.trim(),
      ...(askPhone && values.phone.trim() ? { phone: values.phone.trim() } : {}),
      ...(widget.askMarketing ? { marketingConsent: marketing } : {}),
    },
    ...(askOccasion && values.occasion.trim() ? { occasion: values.occasion.trim() } : {}),
    ...(askNote && values.note.trim() ? { note: values.note.trim() } : {}),
    ...(chosenOffer ? { offerId: chosenOffer } : {}),
  });

  const book = (captchaToken?: string) =>
    key.once(async () => {
      setBusy(true);
      setFormError(null);
      try {
        await submit(details(), key.current(), captchaToken);
      } catch (error) {
        // DR-77 (review round 3): the challenge's answer repeats the same booking with the same key, so a booking
        // whose answer got lost is replayed, never made twice.
        if (!keepsSubmitKey(error)) key.renew();
        handle(error, captchaToken);
      } finally {
        setBusy(false);
      }
    });

  /**
   * ZC item 11: reloads the settings without blocking the form, at most one at a time and for at most
   * RELOAD_TIMEOUT_MS. Once they arrive, the fields only the fallback required follow them again: only those the
   * latest 422 named stay required. A failed or timed-out reload keeps the fallback. A 422 that arrives while a
   * reload runs outdates it (what it brings is not written) and starts exactly one new reload once it is done.
   */
  const reloadSettings = () => {
    if (!onSettingsStale || !mounted.current) return;
    if (reloading.current) {
      reloadSequence.current += 1;
      pendingReload.current = true;
      return;
    }
    reloading.current = true;
    const run = ++reloadSequence.current;
    const isCurrent = () => run === reloadSequence.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), RELOAD_TIMEOUT_MS);
    });
    void Promise.race([onSettingsStale(isCurrent).then(() => 'loaded' as const), timeout])
      .then((outcome) => {
        if (outcome === 'loaded' && isCurrent()) setServerRequired(new Set(lastRequired.current));
      })
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(timer);
        reloading.current = false;
        if (pendingReload.current) {
          pendingReload.current = false;
          reloadSettings();
        }
      });
  };

  const handle = (error: unknown, captchaToken?: string) => {
    if (error instanceof NetworkError) return setFormError(t('pub.details.errors.NETWORK'));
    if (!(error instanceof ApiError)) return setFormError(t('pub.details.errors.failed'));
    if (error.code === 'CAPTCHA_REQUIRED') return requestCaptcha((token) => book(token), captchaToken !== undefined);
    if (error.code === 'HOLD_EXPIRED') return onExpired();
    if (error.code === 'EXPERIENCE_UNAVAILABLE' && onExperienceGone) return onExperienceGone();
    if (error.code === 'CAPACITY_CHANGED' || error.fieldCodes()['partySize'] || error.fieldCodes()['time']) {
      return onTaken();
    }
    if (
      error.code === 'DUPLICATE_RESERVATION' ||
      error.code === 'RATE_LIMITED' ||
      error.code === 'PUBLIC_BOOKING_CLOSED' ||
      error.code === 'GOOGLE_PAUSED' ||
      // FEAT-025 § 3.4: the code can no longer be used (used, expired, reserved meanwhile); nothing was booked.
      error.code === 'GIFT_CARD_NOT_FOUND'
    ) {
      return setFormError(t(`pub.details.errors.${error.code}`));
    }
    if (error.status === 422) {
      const byField: Partial<Record<Field, string>> = {};
      for (const detail of error.details) {
        const field = FIELD_OF[detail.field];
        if (field) byField[field] = detail.code === 'required' ? t('pub.details.required') : t('pub.details.fixFields');
      }
      // ZC item 11: a required field the form did not show or did not require means the settings changed
      // meanwhile. Show and require it at once (so the guest is never stuck) and reload the settings.
      const required = error.details
        .filter((detail) => detail.code === 'required')
        .map((detail) => FIELD_OF[detail.field])
        .filter(isOptional);
      const stale = required.some(
        (field) =>
          (field === 'phone' && !askPhone) ||
          (field === 'occasion' && !occasionRequired) ||
          (field === 'note' && !noteRequired),
      );
      // An offer the server refuses (switched off or no longer valid) is cleared; the settings show what is left.
      const offerRefused = error.details.some((detail) => detail.field === 'offerId');
      if (required.length) {
        lastRequired.current = required;
        setServerRequired((prev) => new Set([...prev, ...required]));
      } else if (offerRefused) {
        // The server checks the required fields before the offer: a 422 about the offer alone means none is
        // missing, so a field only an earlier 422 required follows the reloaded settings again.
        lastRequired.current = [];
      }
      if (offerRefused) setOfferId('');
      if (stale || offerRefused) reloadSettings();
      if (Object.keys(byField).length) {
        setErrors(byField);
        return setFormError(t('pub.details.fixFields'));
      }
    }
    setFormError(t('pub.details.errors.failed'));
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) {
      setFormError(t('pub.details.fixFields'));
      return;
    }
    book();
  };

  return (
    <form className="pub-form" noValidate onSubmit={onSubmit}>
      {notice ? (
        <p className="pub-note pub-warn" role="alert">
          {notice}
        </p>
      ) : null}
      {/* The prototype's summary box (`ww-sam`): when, and for how many. */}
      <div className="pub-sam">
        {/* B37 redesign: the summary can be changed, back on the first step with the choice kept. */}
        <span className="pub-sam-row">
          <b>
            {formatBusinessDate(date, locale)} · {slot.time}
          </b>
          <button type="button" className="pub-link" onClick={onBack}>
            {t('pub.details.change')}
          </button>
        </span>
        <span>{t('pub.party.persons', { count: pax })}</span>
      </div>
      {reward ? (
        <p className="pub-bx-summary">
          <GiftIcon /> {t('pub.experience.summary', { reward })}
        </p>
      ) : null}
      {request ? (
        <p className="pub-note">{t('pub.details.request')}</p>
      ) : (
        <p className="pub-note">
          {slot.shortened
            ? t('pub.time.shortened', { time: slot.time, minutes: slot.durationMinutes, until })
            : t('pub.time.stay', { minutes: slot.durationMinutes })}
          {hold ? (
            <>
              <br />
              {t('pub.details.heldUntil', { time: formatTime(hold.expiresAt, locale, location.timeZone) })}
            </>
          ) : null}
        </p>
      )}

      <TextField
        label={t('pub.details.name')}
        autoComplete="name"
        required
        maxLength={200}
        value={values.name}
        onChange={set('name')}
        errors={errors.name ? [errors.name] : []}
      />
      <TextField
        label={t('pub.details.email')}
        type="email"
        autoComplete="email"
        required
        maxLength={254}
        value={values.email}
        onChange={set('email')}
        errors={errors.email ? [errors.email] : []}
      />
      {askPhone ? (
        <PhoneField
          label={t('pub.details.phone')}
          autoComplete="tel"
          required
          value={values.phone}
          onChange={(phone) => change('phone', phone)}
          errors={errors.phone ? [errors.phone] : []}
        />
      ) : null}
      {askOccasion ? (
        <TextField
          label={occasionRequired ? t('pub.details.occasionRequired') : t('pub.details.occasion')}
          required={occasionRequired}
          maxLength={200}
          value={values.occasion}
          onChange={set('occasion')}
          errors={errors.occasion ? [errors.occasion] : []}
        />
      ) : null}
      {askNote ? (
        <TextField
          label={noteRequired ? t('pub.details.noteRequired') : t('pub.details.note')}
          required={noteRequired}
          maxLength={1000}
          value={values.note}
          onChange={set('note')}
          errors={errors.note ? [errors.note] : []}
        />
      ) : null}

      {offers.length ? (
        <fieldset className="pub-fieldset">
          <legend>{t('pub.offers.label')}</legend>
          <label className="pub-radio">
            <input type="radio" name="offer" checked={chosenOffer === ''} onChange={() => setOfferId('')} />
            {t('pub.offers.none')}
          </label>
          {offers.map((offer) => (
            <label key={offer.id} className="pub-radio">
              <input
                type="radio"
                name="offer"
                checked={chosenOffer === offer.id}
                onChange={() => setOfferId(offer.id)}
              />
              <span>
                {translated(offer.name, offer.translations, locale, 'name')}
                {offer.description ? (
                  <small className="pub-hint">
                    {translated(offer.description, offer.translations, locale, 'description')}
                  </small>
                ) : null}
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {widget.askMarketing ? (
        <label className="pub-check">
          <input type="checkbox" checked={marketing} onChange={(event) => setMarketing(event.target.checked)} />
          {t('pub.details.marketing')}
        </label>
      ) : null}

      {deposit ? (
        <p className="pub-note">
          {t('pub.details.deposit', {
            from: deposit.fromParty,
            amount: formatMoney(Math.round(Number(deposit.perGuest) * 100), deposit.currency, locale),
          })}
        </p>
      ) : null}
      <p className="pub-hint">{t('pub.details.cancelPolicy', { hours: location.cancelHours })}</p>

      {formError ? (
        <p className="pub-note pub-warn" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="pub-actbar">
        <button type="submit" className="pub-cta" disabled={busy} aria-disabled={busy}>
          {busy ? t('pub.details.busy') : request ? t('pub.details.sendRequest') : t('pub.details.confirm')}
        </button>
        <button type="button" className="pub-back" onClick={onBack}>
          ← {t('pub.details.back')}
        </button>
      </div>
    </form>
  );
}
