import {
  BIRTHDAY_MONTH_DAYS,
  type Guest,
  isBirthday,
  type Locale,
  type Reservation,
  Salutation,
} from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getCountries } from 'libphonenumber-js/max';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { businessDate, formatBusinessDate, formatDateTime, formatTime } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { PhoneField } from '../../ui/PhoneField';
import { LoadingState, ErrorState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { BOOKING_PILL, describeProblem } from '../reservations/labels';
import { seatIndex } from '../reservations/model';
import { useFloor, useScope } from '../reservations/queries';
import { useTags } from '../settings/queries';

/**
 * FEAT-024 P6 (register DR-161; prototype `guestEditor`): the guest profile in
 * the docked right pane. Every change is saved at once (a choice) or when the
 * field is left (typed text), one request at a time with the version the
 * previous one returned (DR-161 b); a stale version reloads and says so.
 * "Delete" anonymises (DR-161 e), with a reason, for managers only.
 */
interface Form {
  name: string;
  /** DR-189: the FEAT-023 salutation and name parts ('' = none). */
  salutation: Salutation | '';
  firstName: string;
  lastName: string;
  companyName: string;
  /** DR-189 (part 2): ISO code ('' = none); birthday month and day ('' = none), never a year. */
  country: string;
  birthMonth: string;
  birthDay: string;
  phone: string;
  email: string;
  tags: string[];
  notes: string;
}

const formOf = (g: Guest): Form => ({
  name: g.name ?? '',
  salutation: g.salutation ?? '',
  firstName: g.firstName ?? '',
  lastName: g.lastName ?? '',
  companyName: g.companyName ?? '',
  country: g.country ?? '',
  birthMonth: g.birthday ? String(g.birthday.month) : '',
  birthDay: g.birthday ? String(g.birthday.day) : '',
  phone: g.phone ?? '',
  email: g.email ?? '',
  tags: g.tags,
  notes: g.notes ?? '',
});

const SALUTATIONS = Salutation.options;
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
/** DR-189 (part 2): the countries a guest may have (the phone field's list), named in the user's language. */
const COUNTRY_CODES: readonly string[] = getCountries();

/** DR-189 (part 2): the birthday of the form, or null when month or day is missing or the day does not exist. */
const birthdayOf = (form: Form) =>
  form.birthMonth && form.birthDay && isBirthday(Number(form.birthMonth), Number(form.birthDay))
    ? { month: Number(form.birthMonth), day: Number(form.birthDay) }
    : null;

export const guestKey = (organisationId: string, id: string) => ['guest', organisationId, id] as const;

export function GuestEditor({ guestId, onClose }: { guestId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const query = useQuery({
    queryKey: guestKey(location.organisationId, guestId),
    queryFn: () => api.guest(location.organisationId, guestId),
  });
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data.status !== 'live') {
    return (
      <div className="edcard">
        <div className="edbar">
          <span className="saved">{t('guests.empty.searchTitle')}</span>
          <button type="button" className="icbtn" aria-label={t('guests.editor.close')} onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
      </div>
    );
  }
  return <Profile key={query.data.id} guest={query.data} onClose={onClose} />;
}

function Profile({ guest, onClose }: { guest: Guest; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const scope = useScope();
  const can = useCan();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const id = useId();
  const editable = can('guest.modify');
  const [form, setForm] = useState<Form>(() => formOf(guest));
  const [saving, setSaving] = useState(0);
  const [problem, setProblem] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState('');
  // The newest server copy: each save starts from its version (one request at a time).
  const latest = useRef(guest);
  const formRef = useRef(form);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useLayoutEffect(() => {
    formRef.current = form;
  });
  useEffect(() => {
    latest.current = guest;
  }, [guest]);

  const key = guestKey(location.organisationId, guest.id);
  const refreshList = () => queryClient.invalidateQueries({ queryKey: ['guests', location.organisationId] });

  /** Saves the form as it is now (queued); nothing when it equals the server copy. */
  const save = () => {
    queue.current = queue.current.then(async () => {
      const current = latest.current;
      const next = formRef.current;
      const same = JSON.stringify(formOf(current)) === JSON.stringify(next);
      if (same || !next.name.trim()) return;
      setSaving((n) => n + 1);
      try {
        const saved = await api.updateGuest(location.organisationId, current.id, {
          name: next.name.trim(),
          salutation: next.salutation || null,
          firstName: next.firstName.trim() || null,
          lastName: next.lastName.trim() || null,
          companyName: next.companyName.trim() || null,
          country: next.country || null,
          // Half a birthday (month without day, or the reverse) keeps the stored one.
          birthday: Boolean(next.birthMonth) === Boolean(next.birthDay) ? birthdayOf(next) : undefined,
          email: next.email.trim() || null,
          phone: next.phone.trim() || null,
          language: current.language,
          tags: next.tags,
          notes: next.notes.trim() || null,
          blocked: current.blocked,
          version: current.version,
        });
        latest.current = saved;
        queryClient.setQueryData(key, saved);
        setProblem([]);
        void refreshList();
      } catch (error) {
        if (error instanceof ApiError && error.code === 'STALE_VERSION') {
          toast.show(t('guests.editor.conflict'));
          const fresh = await api.guest(location.organisationId, current.id);
          latest.current = fresh;
          queryClient.setQueryData(key, fresh);
          setForm(formOf(fresh));
        } else {
          setProblem(describeProblem(error, t).messages);
        }
      } finally {
        setSaving((n) => n - 1);
      }
    });
  };
  // Leaving the profile saves what was typed.
  const saveRef = useRef(save);
  useLayoutEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => () => saveRef.current(), []);

  // A choice is saved at once (DR-161 b), as a tag is.
  const setSalutation = (salutation: Form['salutation']) => {
    formRef.current = { ...form, salutation };
    setForm(formRef.current);
    save();
  };
  // DR-189 (part 2): country and birthday are choices too. A birthday is saved once month and day form
  // one (or both are cleared); a day the month lacks is not offered.
  const setChoice = (change: Partial<Pick<Form, 'country' | 'birthMonth' | 'birthDay'>>) => {
    const next = { ...form, ...change };
    if (next.birthMonth && next.birthDay && !isBirthday(Number(next.birthMonth), Number(next.birthDay))) {
      next.birthDay = '';
    }
    formRef.current = next;
    setForm(next);
    if (Boolean(next.birthMonth) === Boolean(next.birthDay)) save();
  };
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'region' });
    return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
      a.name.localeCompare(b.name, locale),
    );
  }, [locale]);
  const monthNames = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
    return MONTHS.map((m) => format.format(new Date(Date.UTC(2000, m - 1, 1))));
  }, [locale]);

  const toggleTag = (name: string) => {
    const next = form.tags.includes(name) ? form.tags.filter((x) => x !== name) : [...form.tags, name];
    formRef.current = { ...form, tags: next };
    setForm(formRef.current);
    save();
  };

  // Guest tags: the active catalogue plus the tags the guest already has.
  const tagData = useTags('guest').data;
  const tagChoices = useMemo(() => {
    const catalogue = tagData?.items ?? [];
    const active = catalogue.filter((x) => x.active || form.tags.includes(x.name));
    const extra = form.tags.filter((name) => !catalogue.some((x) => x.name === name));
    return [
      ...active.map((x) => ({ name: x.name, colour: x.colour, description: x.description })),
      ...extra.map((name) => ({ name, colour: null as string | null, description: null as string | null })),
    ];
  }, [tagData, form.tags]);

  const here = guest.locations.find((x) => x.locationId === location.id);
  const history = useQuery({
    queryKey: ['guest-history', scope.locationId, guest.id],
    queryFn: () => api.guestReservations(scope, guest.id),
    enabled: can('reservation.read'),
  });
  const visits: Reservation[] = history.data?.items ?? [];
  const lastVisit = visits.find((r) => r.visitStatus === 'done');
  const today = businessDate(new Date(), location.timezone);
  const floor = useFloor(today);
  const seats = useMemo(() => seatIndex(floor.data), [floor.data]);
  const experiences = visits.filter((r) => r.experience).slice(0, 5);

  const removeInvoice = useMutation({
    mutationFn: () =>
      api.saveGuestInvoiceDetails(location.organisationId, guest.id, {
        version: latest.current.version,
        invoiceDetails: null,
      }),
    onSuccess: (saved) => {
      latest.current = saved;
      queryClient.setQueryData(key, saved);
      toast.show(t('guests.editor.invoiceRemoved'));
    },
    onError: (error) => setProblem(describeProblem(error, t).messages),
  });
  const anonymise = useMutation({
    mutationFn: () =>
      api.anonymiseGuest(location.organisationId, guest.id, { version: latest.current.version, reason: reason.trim() }),
    onSuccess: () => {
      toast.show(t('guests.delete.done', { name: guest.name ?? '' }));
      void refreshList();
      queryClient.removeQueries({ queryKey: key });
      onClose();
    },
    onError: (error) => setProblem(describeProblem(error, t).messages),
  });

  // DR-189: the profile shows the salutation before the name, and the company below it.
  const salutationLabel =
    form.salutation && form.salutation !== 'company' ? t(`res.salutation.${form.salutation}`) : null;
  const title = form.name.trim() ? [salutationLabel, form.name.trim()].filter(Boolean).join(' ') : t('guests.newGuest');
  const invoice = guest.invoiceDetails;
  const invoiceRows = invoice
    ? (
        [
          ['name', t('invoice.field.name')],
          ['address', t('invoice.field.address')],
          ['email', t('invoice.field.email')],
          ['attn', t('invoice.field.attn')],
          ['vatNumber', t('invoice.field.vatNumber')],
          ['kvkNumber', t('invoice.field.kvkNumber')],
          ['description', t('invoice.field.description')],
        ] as const
      ).filter(([field]) => invoice[field])
    : [];

  return (
    <div className="edcard" aria-labelledby={`${id}-title`} role="region">
      <div className="edbar">
        <span className="saved">
          {!form.name.trim() ? (
            <span className="err">{t('guests.editor.nameMissing')}</span>
          ) : saving > 0 ? (
            t('guests.editor.saving')
          ) : (
            t('guests.editor.saved')
          )}
        </span>
        {can('guest.merge') ? (
          <button
            type="button"
            className="icbtn"
            title={t('guests.editor.delete')}
            aria-label={t('guests.editor.delete')}
            aria-expanded={deleting}
            onClick={() => setDeleting((v) => !v)}
          >
            <Icon name="trash" />
          </button>
        ) : null}
        <button
          type="button"
          className="icbtn"
          aria-label={t('guests.editor.close')}
          title={t('guests.editor.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2 id={`${id}-title`}>{title}</h2>
            {guest.companyName ? (
              <p className="meta" data-testid="guest-company">
                {guest.companyName}
              </p>
            ) : null}
            {guest.birthday ? (
              <p className="meta" data-testid="guest-birthday">
                {t('guests.editor.birthdayOn', {
                  date: `${guest.birthday.day} ${monthNames[guest.birthday.month - 1] ?? ''}`,
                })}
              </p>
            ) : null}
            {guest.customerSince ? (
              <p className="meta" data-testid="guest-customer-since">
                {t('guests.editor.customerSince', {
                  date: formatBusinessDate(businessDate(new Date(guest.customerSince), location.timezone), locale),
                })}
              </p>
            ) : null}
            <p className="meta">
              {here && here.visits > 0
                ? t('guests.editor.meta', {
                    visits: here.visits,
                    last: lastVisit ? formatBusinessDate(lastVisit.businessDate, locale) : '—',
                  })
                : t('guests.editor.noVisits')}
            </p>
            {/* DR-194: the source system's own history, as imported; never part of our visits or no-shows. */}
            {here && (here.importedBookings != null || here.importedNoShow) ? (
              <p className="meta" data-testid="guest-imported-history">
                {here.importedBookings != null
                  ? t('guests.editor.importedBookings', {
                      source: here.importedSource ?? t('guests.editor.oldSystem'),
                      count: here.importedBookings,
                    })
                  : null}
                {here.importedBookings != null && here.importedNoShow ? ' · ' : null}
                {here.importedNoShow
                  ? t('guests.editor.importedNoShow', { source: here.importedSource ?? t('guests.editor.oldSystem') })
                  : null}
              </p>
            ) : null}
            {(guest.reviewConsent ?? [])
              .filter((consent) => consent.since !== null)
              .map((consent) => (
                <p key={consent.kind} className="meta" data-testid={`guest-review-consent-${consent.kind}`}>
                  {consent.kind === 'review_email'
                    ? t(consent.granted ? 'guests.editor.reviewEmailYes' : 'guests.editor.reviewEmailNo')
                    : t(consent.granted ? 'guests.editor.reviewSmsYes' : 'guests.editor.reviewSmsNo')}
                </p>
              ))}
          </div>
          {form.tags.includes('VIP') ? (
            <span className="pill sig">VIP</span>
          ) : here && here.noShows > 0 ? (
            <span className="pill neg">{t('guests.editor.noShows', { count: here.noShows })}</span>
          ) : null}
          {/* ZC item 1: late cancellations, staff only. */}
          {here && (here.lateCancellations ?? 0) > 0 ? (
            <span className="pill cau">{t('guests.editor.lateCancellations', { count: here.lateCancellations })}</span>
          ) : null}
        </div>
      </div>
      <div className="pbody">
        {/* DR-194: allergies (health data) only here, in the guest detail; an imported one is marked unconfirmed. */}
        {guest.allergies && guest.allergies.length > 0 ? (
          <section className="vwrap" data-testid="guest-allergies" aria-label={t('guests.editor.allergies')}>
            <strong>{t('guests.editor.allergies')}</strong>
            {guest.allergies.map((allergy, index) => (
              <div key={index}>
                {[...allergy.allergens.map((key) => t(`guests.editor.allergen.${key}`)), allergy.text ?? '']
                  .filter(Boolean)
                  .join(', ')}
                {allergy.confirmedAt === null ? (
                  <span className="meta"> ({t('guests.editor.allergyUnconfirmed')})</span>
                ) : null}
              </div>
            ))}
          </section>
        ) : null}
        {problem.length ? (
          <div className="vwrap" role="alert">
            {problem.map((message) => (
              <div key={message} className="vmsg fout">
                <Icon name="x" />
                <span>{message}</span>
              </div>
            ))}
          </div>
        ) : null}
        {deleting ? (
          <div className="edsec guestdelete" role="group" aria-labelledby={`${id}-del`}>
            <h3 id={`${id}-del`}>{t('guests.delete.title')}</h3>
            <p className="sub">{t('guests.delete.body')}</p>
            <div className="field">
              <label htmlFor={`${id}-reason`}>{t('guests.delete.reason')}</label>
              <input
                id={`${id}-reason`}
                type="text"
                maxLength={500}
                value={reason}
                placeholder={t('guests.delete.reasonPlaceholder')}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <div className="rowflex" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn-danger"
                disabled={reason.trim().length < 3 || anonymise.isPending}
                onClick={() => anonymise.mutate()}
              >
                <Icon name="trash" /> {t('guests.delete.confirm')}
              </button>
              <button type="button" className="btn-text" onClick={() => setDeleting(false)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        ) : null}
        <div className="edsec" onBlur={editable ? save : undefined}>
          <h3>
            {t('guests.editor.contact')} <span className="pill sig">{t('guests.editor.required')}</span>
          </h3>
          <p className="sub">{t('guests.editor.contactSub')}</p>
          <div className="fgrid2">
            <div className="field">
              <label htmlFor={`${id}-name`}>
                {t('res.field.name')}
                <span className="req">*</span>
              </label>
              <input
                id={`${id}-name`}
                type="text"
                className={form.name.trim() ? undefined : 'bad'}
                autoComplete="off"
                autoCapitalize="words"
                maxLength={200}
                disabled={!editable}
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <PhoneField
              label={t('res.field.phone')}
              value={form.phone}
              defaultCountry={location.address.country}
              disabled={!editable}
              onChange={(v) => setForm((f) => ({ ...f, phone: v }))}
            />
            <div className="field">
              <label htmlFor={`${id}-email`}>{t('res.field.email')}</label>
              <input
                id={`${id}-email`}
                type="email"
                inputMode="email"
                autoComplete="off"
                maxLength={254}
                disabled={!editable}
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              />
            </div>
          </div>
          <div className="fgrid2" data-testid="guest-name-parts">
            <div className="field">
              <label htmlFor={`${id}-salutation`}>{t('res.quick.salutation')}</label>
              <select
                id={`${id}-salutation`}
                className="selin"
                disabled={!editable}
                value={form.salutation}
                onChange={(e) => setSalutation(e.target.value as Form['salutation'])}
              >
                <option value="">{t('guests.editor.noSalutation')}</option>
                {SALUTATIONS.map((s) => (
                  <option key={s} value={s}>
                    {t(`res.salutation.${s}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`${id}-company`}>{t('res.quick.company')}</label>
              <input
                id={`${id}-company`}
                type="text"
                autoComplete="off"
                maxLength={200}
                disabled={!editable}
                value={form.companyName}
                onChange={(e) => setForm((f) => ({ ...f, companyName: e.target.value }))}
              />
            </div>
            <div className="field">
              <label htmlFor={`${id}-first`}>{t('res.quick.firstName')}</label>
              <input
                id={`${id}-first`}
                type="text"
                autoComplete="off"
                autoCapitalize="words"
                maxLength={100}
                disabled={!editable}
                value={form.firstName}
                onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
              />
            </div>
            <div className="field">
              <label htmlFor={`${id}-last`}>{t('res.quick.lastName')}</label>
              <input
                id={`${id}-last`}
                type="text"
                autoComplete="off"
                autoCapitalize="words"
                maxLength={200}
                disabled={!editable}
                value={form.lastName}
                onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
              />
            </div>
          </div>
          <div className="fgrid2" data-testid="guest-country-birthday">
            <div className="field">
              <label htmlFor={`${id}-country`}>{t('guests.editor.country')}</label>
              <select
                id={`${id}-country`}
                className="selin"
                disabled={!editable}
                value={form.country}
                onChange={(e) => setChoice({ country: e.target.value })}
              >
                <option value="">{t('guests.editor.noCountry')}</option>
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <span className="label" id={`${id}-birthday`}>
                {t('guests.editor.birthday')}
              </span>
              <div className="rowflex" role="group" aria-labelledby={`${id}-birthday`} style={{ gap: 7 }}>
                <select
                  className="selin"
                  aria-label={t('guests.editor.birthDay')}
                  disabled={!editable}
                  value={form.birthDay}
                  onChange={(e) => setChoice({ birthDay: e.target.value })}
                >
                  <option value="">{t('guests.editor.birthDay')}</option>
                  {Array.from(
                    { length: form.birthMonth ? (BIRTHDAY_MONTH_DAYS[Number(form.birthMonth) - 1] ?? 31) : 31 },
                    (_, i) => i + 1,
                  ).map((d) => (
                    <option key={d} value={String(d)}>
                      {d}
                    </option>
                  ))}
                </select>
                <select
                  className="selin"
                  aria-label={t('guests.editor.birthMonth')}
                  disabled={!editable}
                  value={form.birthMonth}
                  onChange={(e) => setChoice({ birthMonth: e.target.value })}
                >
                  <option value="">{t('guests.editor.birthMonth')}</option>
                  {MONTHS.map((m) => (
                    <option key={m} value={String(m)}>
                      {monthNames[m - 1]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          <div className="field" style={{ margin: 0 }}>
            <span className="label" id={`${id}-tags`}>
              {t('guests.editor.tags')}
            </span>
            <div className="rowflex" role="group" aria-labelledby={`${id}-tags`} style={{ gap: 7, flexWrap: 'wrap' }}>
              {tagChoices.map((tag) => {
                const on = form.tags.includes(tag.name);
                return (
                  <button
                    key={tag.name}
                    type="button"
                    className="tagbtn"
                    aria-pressed={on}
                    title={tag.description ?? undefined}
                    disabled={!editable}
                    onClick={() => toggleTag(tag.name)}
                  >
                    <span
                      className="tagpill"
                      style={
                        on
                          ? { color: colour(tag), borderColor: `${colour(tag)}44`, background: `${colour(tag)}14` }
                          : undefined
                      }
                    >
                      <i className="tagdot" style={{ background: on ? colour(tag) : 'var(--hairline)' }} />
                      {tag.name}
                    </span>
                  </button>
                );
              })}
            </div>
            {can('settings.modify') ? (
              <span className="hint">
                {t('guests.editor.tagsHint')}{' '}
                <Link className="btn-text inline" to={`/l/${location.id}/settings/gtags`}>
                  {t('guests.editor.tagsLink')}
                </Link>
                .
              </span>
            ) : null}
          </div>
        </div>
        <div className="edsec">
          <h3>{t('guests.editor.note')}</h3>
          <p className="sub">{t('guests.editor.noteSub')}</p>
          <div className="field" style={{ margin: 0 }}>
            <label className="sr-only" htmlFor={`${id}-notes`}>
              {t('guests.editor.noteLabel')}
            </label>
            <textarea
              id={`${id}-notes`}
              maxLength={4000}
              disabled={!editable}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              onBlur={editable ? save : undefined}
            />
          </div>
        </div>
        {can('reservation.read') ? (
          <div className="edsec">
            <h3>
              {t('guests.editor.history')} <span className="pill neu">{visits.length}</span>
            </h3>
            <p className="sub">{t('guests.editor.historySub')}</p>
            {visits.length ? (
              visits.map((r) => (
                <div className="linkrow" key={r.id}>
                  <span className="mono t-sm guesthist-when">
                    {formatBusinessDate(r.businessDate, locale)} · {formatTime(r.startAt, locale, r.timeZone)}
                  </span>
                  <span className="tx">
                    <b>
                      {t('guests.editor.historyRow', {
                        party: r.partySize,
                        table: (r.seatId ? seats.get(r.seatId)?.label : null) ?? '—',
                      })}
                    </b>
                  </span>
                  <span className={`pill ${BOOKING_PILL[r.bookingStatus]}`}>{t(`res.booking.${r.bookingStatus}`)}</span>
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() =>
                      navigate(`/l/${location.id}/reservations?date=${r.businessDate}&r=${encodeURIComponent(r.id)}`)
                    }
                  >
                    {t('guests.editor.open')}
                  </button>
                </div>
              ))
            ) : (
              <p className="t-sm ink3">{t('guests.editor.historyNone')}</p>
            )}
          </div>
        ) : null}
        {invoiceRows.length ? (
          <div className="edsec">
            <h3>
              {t('guests.editor.invoice')} <span className="pill neu">{t('guests.editor.invoiceSaved')}</span>
            </h3>
            <p className="sub">{t('guests.editor.invoiceSub')}</p>
            {invoiceRows.map(([field, label]) => (
              <div className="spread guestinvoice-row" key={field}>
                <span className="t-sm ink3">{label}</span>
                <b className="t-sm">{invoice?.[field]}</b>
              </div>
            ))}
            {editable ? (
              <button
                type="button"
                className="btn-quiet"
                style={{ marginTop: 8 }}
                disabled={removeInvoice.isPending}
                onClick={() => removeInvoice.mutate()}
              >
                <Icon name="trash" /> {t('guests.editor.invoiceRemove')}
              </button>
            ) : null}
          </div>
        ) : null}
        {experiences.length ? (
          <div className="edsec">
            <h3>
              {t('guests.editor.bx')} <span className="pill neu">{experiences.length}×</span>
            </h3>
            <p className="sub">{t('guests.editor.bxSub')}</p>
            {experiences.map((r) => (
              <div className="linkrow" key={r.id}>
                <span className="mono t-sm guesthist-when">{formatBusinessDate(r.businessDate, locale)}</span>
                <span className="tx">
                  <b>{r.experience!.experienceName}</b>
                  <span>
                    {r.experience!.rewardLabel} ·{' '}
                    {r.experience!.used > 0 ? t('guests.editor.bxGiven') : t('guests.editor.bxNotGiven')}
                  </span>
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <div className="pfoot">
        <button
          type="button"
          className="btn-secondary"
          onClick={() => navigate(`/l/${location.id}/messages?guest=${encodeURIComponent(guest.id)}`)}
        >
          <Icon name="chat" /> {t('guests.editor.message')}
        </button>
        <span className="mtd">
          {t('guests.editor.lastChanged', { at: formatDateTime(guest.updatedAt, locale, location.timezone) })}
        </span>
      </div>
    </div>
  );
}

/** A tag's colour; a tag outside the catalogue is neutral olive (the prototype's accent). */
const colour = (tag: { colour: string | null }) => tag.colour ?? '#7D7B57';
