import type { Locale, Reservation } from '@guestit/contracts';
import { useQueries } from '@tanstack/react-query';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { formatBusinessDate, formatTime } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import type { SeatInfo } from './model';

/** DR-191 (P): only live bookings are printed — confirmed, from expected to done; no cancellations, no-shows or requests. */
export function printableRows(rows: readonly Reservation[]): Reservation[] {
  return rows
    .filter((r) => r.bookingStatus === 'confirmed')
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt) || a.createdAt.localeCompare(b.createdAt));
}

const guestsOf = (rows: readonly Reservation[]) => [
  ...new Set(rows.map((r) => r.guestId).filter((id): id is string => id !== null)),
];

/**
 * The print view of the service list (DR-191 (P)): the browser's own print
 * (window.print and @media print in print.css) — no server export, no stored
 * PDF, nothing about a guest in the address. One list sorted by time, with
 * totals per arrival time and for the whole list; every page repeats the
 * date, service and location (the table header) and carries a page number
 * (@page). The same permissions as the screen: the guest profile's note and
 * tags are read only with `guest.read`; without it they are left out and the
 * page says so.
 *
 * No allergies until FEAT-029: the reservation note is printed as the guest
 * or the team wrote it, and no separate allergy field exists or is printed.
 */
export function ServicePrint({
  rows,
  date,
  serviceName,
  locationName,
  organisationId,
  timeZone,
  locale,
  seats,
  onDone,
}: {
  rows: readonly Reservation[];
  date: string;
  serviceName: string;
  locationName: string;
  organisationId: string;
  timeZone: string;
  locale: Locale;
  seats: Map<string, SeatInfo>;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const can = useCan();
  const mayReadGuests = can('guest.read');
  const printed = printableRows(rows);
  const ids = mayReadGuests ? guestsOf(printed) : [];
  const guests = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['print-guest', organisationId, id],
      queryFn: () => api.guest(organisationId, id),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const ready = guests.every((query) => !query.isPending);
  const profiles = new Map(guests.flatMap((query, i) => (query.data ? [[ids[i]!, query.data] as const] : [])));

  useEffect(() => {
    if (!ready) return;
    const after = () => onDone();
    window.addEventListener('afterprint', after, { once: true });
    window.print();
    return () => window.removeEventListener('afterprint', after);
  }, [ready, onDone]);

  const time = (r: Reservation) => formatTime(r.startAt, locale, timeZone);
  const slots = new Map<string, Reservation[]>();
  for (const r of printed) slots.set(time(r), [...(slots.get(time(r)) ?? []), r]);
  const guestsIn = (list: readonly Reservation[]) => list.reduce((sum, r) => sum + r.partySize, 0);
  const heading = t('res.print.heading', {
    date: formatBusinessDate(date, locale),
    service: serviceName,
    location: locationName,
  });

  return createPortal(
    <div className="svcprint" data-testid="service-print">
      {mayReadGuests ? null : <p className="svcprint-note">{t('res.print.noGuestNotes')}</p>}
      <table>
        <thead>
          <tr>
            <th colSpan={7} className="svcprint-head">
              {heading}
            </th>
          </tr>
          <tr>
            <th>{t('res.print.time')}</th>
            <th>{t('res.print.party')}</th>
            <th>{t('res.print.guest')}</th>
            <th>{t('res.print.table')}</th>
            <th>{t('res.print.status')}</th>
            <th>{t('res.print.source')}</th>
            <th>{t('res.print.created')}</th>
          </tr>
        </thead>
        {[...slots.entries()].map(([slot, list]) => (
          <tbody key={slot}>
            {list.map((r) => {
              const profile = r.guestId ? profiles.get(r.guestId) : undefined;
              const here = profile?.locations.find((l) => l.locationId === r.locationId);
              const profileNote = [profile?.notes, here?.notes].filter(Boolean).join(' · ');
              const tags = [...r.tags, ...(here?.tags ?? []), ...(profile?.tags ?? [])];
              const notes = [
                r.note ? t('res.print.resNote', { note: r.note }) : null,
                profileNote ? t('res.print.guestNote', { note: profileNote }) : null,
                tags.length ? t('res.print.tags', { tags: [...new Set(tags)].join(', ') }) : null,
              ].filter((x): x is string => x !== null);
              return [
                <tr key={r.id} className="svcprint-row">
                  <td>{slot}</td>
                  <td>{r.partySize}</td>
                  <td>
                    {r.guest?.name ?? t('walkin.name')}
                    {r.guest?.phone ? <div className="svcprint-sub">{r.guest.phone}</div> : null}
                  </td>
                  <td>{r.seatId ? (seats.get(r.seatId)?.label ?? '—') : '—'}</td>
                  <td>{t(`res.visit.${r.visitStatus}`)}</td>
                  <td>{t(`res.source.${r.source}`)}</td>
                  <td>{formatTime(r.createdAt, locale, timeZone)}</td>
                </tr>,
                notes.length ? (
                  <tr key={`${r.id}-notes`} className="svcprint-notes">
                    <td />
                    <td colSpan={6}>
                      {notes.map((line) => (
                        <div key={line}>{line}</div>
                      ))}
                    </td>
                  </tr>
                ) : null,
              ];
            })}
            <tr className="svcprint-total">
              <td colSpan={7}>
                {t('res.print.slotTotal', { time: slot, count: list.length, guests: guestsIn(list) })}
              </td>
            </tr>
          </tbody>
        ))}
        <tfoot>
          <tr className="svcprint-total">
            <td colSpan={7}>{t('res.print.total', { count: printed.length, guests: guestsIn(printed) })}</td>
          </tr>
        </tfoot>
      </table>
    </div>,
    document.body,
  );
}
