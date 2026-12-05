import type { AvailabilitySlot, DayStatus, Locale, ManageView } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, NetworkError } from '../../lib/api/client';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatBusinessDate } from '../../lib/i18n';
import { LoadingState } from '../../ui/States';
import { publicApi } from '../public-booking/api';
import { PartyField } from '../public-booking/BookingFlow';
import { Calendar, selectable } from '../public-booking/Calendar';

const shift = (month: string, step: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const at = new Date(Date.UTC(y, m - 1 + step, 1));
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
};

/**
 * The guest changes their booking (FEAT-022 item 4; register DR-147,
 * DR-159): a new party size, date and time, with the times the booking page
 * would show; the server checks the change like a new online booking and
 * chooses the table. The e-mail's "Change reservation" button opens this
 * section (#change). Nothing is assumed in the browser: a refused change
 * says so and shows the fresh state.
 */
export function ManageChange({
  token,
  data,
  onChanged,
  onStale,
  contact,
}: {
  token: string;
  data: ManageView;
  onChanged: (view: ManageView) => void;
  onStale: () => void;
  contact: string;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { reservation } = data;
  const fromLink = typeof window !== 'undefined' && window.location.hash === '#change';
  const [open, setOpen] = useState(fromLink);
  const [pax, setPax] = useState(Math.min(reservation.partySize, data.maxPartySize));
  const [month, setMonth] = useState(reservation.date.slice(0, 7));
  const [chosen, setChosen] = useState<string | null>(reservation.date);
  const [slot, setSlot] = useState<AvailabilitySlot | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<'changed' | 'taken' | 'failed' | null>(null);
  const key = useSubmitKey();
  const section = useRef<HTMLElement>(null);
  const [firstMonth] = useState(() => new Date().toISOString().slice(0, 7));

  useEffect(() => {
    if (fromLink) section.current?.focus();
  }, [fromLink]);

  const monthQuery = useQuery({
    queryKey: ['pub', 'manage-month', token, month, pax],
    queryFn: () => publicApi.manageMonth(token, month, pax),
    enabled: open,
  });
  const statuses: Record<string, DayStatus> | undefined = monthQuery.data
    ? Object.fromEntries(monthQuery.data.days.map((d) => [d.date, d.status]))
    : undefined;
  const date = chosen && chosen.startsWith(month) && (!statuses || selectable(statuses[chosen])) ? chosen : null;
  const dayQuery = useQuery({
    queryKey: ['pub', 'manage-day', token, date, pax],
    queryFn: () => publicApi.manageDay(token, date!, pax),
    enabled: open && date !== null,
    staleTime: 0,
  });
  // A request (a party above the online limit) is not a change the guest can make here.
  const slots = (dayQuery.data?.slots ?? []).filter((option) => option.route !== 'request');
  const guests = t('pub.party.guests', { count: pax });
  const unchanged =
    slot !== null && date === reservation.date && slot.time === reservation.time && pax === reservation.partySize;

  const submit = () =>
    key.once(async () => {
      if (!slot || !date) return;
      setBusy(true);
      setMessage(null);
      try {
        const next = await publicApi.manageChange(
          token,
          { date, time: slot.time, partySize: pax, ...(slot.occurrence ? { occurrence: slot.occurrence } : {}) },
          key.current(),
        );
        key.renew();
        setSlot(null);
        setOpen(false);
        setMessage('changed');
        onChanged(next);
      } catch (error) {
        if (!(error instanceof NetworkError)) key.renew();
        if (error instanceof ApiError && error.code === 'CHANGE_NOT_ALLOWED') onStale();
        else if (error instanceof ApiError && error.code === 'CANCEL_WINDOW_CLOSED') onStale();
        else if (error instanceof ApiError && (error.status === 409 || error.status === 422)) {
          setMessage('taken');
          setSlot(null);
          void dayQuery.refetch();
        } else setMessage('failed');
      } finally {
        setBusy(false);
      }
    });

  if (!data.canChange) {
    return message === 'changed' ? (
      <p className="pub-note" role="status">
        {t('pub.manage.change.done')}
      </p>
    ) : null;
  }

  return (
    <section ref={section} id="change" tabIndex={-1} className="pub-change" aria-labelledby="pub-change-title">
      <h2 id="pub-change-title">{t('pub.manage.change.title')}</h2>
      {message === 'changed' ? (
        <p className="pub-note" role="status">
          {t('pub.manage.change.done')}
        </p>
      ) : null}
      {!open ? (
        <button type="button" className="pub-cta pub-secondary" onClick={() => setOpen(true)}>
          {t('pub.manage.change.open')}
        </button>
      ) : (
        <>
          <p className="pub-intro">{t('pub.manage.change.intro')}</p>
          <PartyField
            pax={pax}
            max={data.maxPartySize}
            onChange={(next) => {
              setPax(next);
              setSlot(null);
            }}
          />
          <Calendar
            month={month}
            statuses={statuses}
            selected={date}
            onSelect={(picked) => {
              setChosen(picked);
              setSlot(null);
            }}
            onMonth={(step) => {
              setMonth((current) => shift(current, step));
              setChosen(null);
              setSlot(null);
            }}
            canPrevious={month > firstMonth}
            canNext={month < shift(firstMonth, 12)}
          />
          {date ? (
            dayQuery.isPending ? (
              <LoadingState />
            ) : (
              <fieldset className="pub-fieldset" disabled={busy}>
                <legend>{t('pub.manage.change.pickTime', { date: formatBusinessDate(date, locale) })}</legend>
                {slots.length ? (
                  <div className="pub-opts">
                    {slots.map((option) => (
                      <button
                        key={`${option.time}-${option.occurrence ?? ''}`}
                        type="button"
                        className={`pub-opt${slot === option ? ' on' : ''}`}
                        aria-pressed={slot === option}
                        onClick={() => setSlot(option)}
                      >
                        {option.time}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="pub-note">{t('pub.time.none', { guests })}</p>
                )}
              </fieldset>
            )
          ) : null}
          {message === 'taken' ? (
            <p className="pub-note pub-warn" role="alert">
              {t('pub.manage.change.taken')}
            </p>
          ) : message === 'failed' ? (
            <p className="pub-note pub-warn" role="alert">
              {t('pub.manage.change.failed')}
            </p>
          ) : null}
          {slot && date ? (
            <p className="pub-note" role="status">
              {t('pub.manage.change.summary', {
                when: `${formatBusinessDate(date, locale)} · ${slot.time}`,
                guests,
              })}
            </p>
          ) : null}
          <div className="pub-actions">
            <button type="button" className="pub-cta" disabled={!slot || unchanged || busy} onClick={submit}>
              {busy ? t('pub.details.busy') : t('pub.manage.change.confirm')}
            </button>
            <button
              type="button"
              className="pub-back"
              onClick={() => {
                setOpen(false);
                setSlot(null);
                setMessage(null);
              }}
            >
              {t('pub.manage.change.close')}
            </button>
          </div>
          <p className="pub-hint">{t('pub.manage.change.rules', { contact })}</p>
        </>
      )}
    </section>
  );
}
