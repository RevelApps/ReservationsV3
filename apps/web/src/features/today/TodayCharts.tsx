import type { DaySummary, Floor, Locale, Reservation } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { addDays } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { TYPE_NONE, vividColour } from '../reservations/block-colour';
import { originLabel } from '../reservations/labels';
import { seatIndex } from '../reservations/model';

/**
 * FEAT-024 P7 (prototype `dashBezetting`, `dashGrafieken`, `dgStaaf`,
 * `dgBalk`): the occupancy details behind the Occupancy tile and the chart
 * cards on Today. Every figure comes from the day's reservations, the floor
 * and the day summaries the server already gives; nothing is estimated.
 */

export const isLive = (r: Reservation) => r.bookingStatus === 'confirmed' || r.bookingStatus === 'request';
const guestsOf = (list: readonly Reservation[]) => list.reduce((sum, r) => sum + r.partySize, 0);

interface Bar {
  key: string;
  label: string;
  axis?: React.ReactNode;
  value: number;
  title?: string;
  colour?: string;
}

/** Vertical bars (prototype `dgStaaf`): value labels above, the peak in coral, an optional dashed line. */
export function Columns({
  rows,
  label,
  max,
  line,
}: {
  rows: Bar[];
  label: string;
  max?: number;
  line?: { value: number; text: string };
}) {
  const top = Math.max(1, max ?? 0, ...rows.map((x) => x.value));
  const peak = Math.max(...rows.map((x) => x.value));
  return (
    <>
      <div className="dg-vbw">
        {line ? (
          <div className="dg-lijn" aria-hidden="true" style={{ bottom: `${Math.min(100, (line.value / top) * 100)}%` }}>
            <span>{line.text}</span>
          </div>
        ) : null}
        <ol className="dg-vb" aria-label={label}>
          {rows.map((x) => (
            <li
              key={x.key}
              className={`dg-vc${x.value && x.value === peak ? ' piek' : ''}`}
              title={x.title ?? `${x.label}: ${x.value}`}
              aria-label={x.title ?? `${x.label}: ${x.value}`}
            >
              <span className={`n${rows.length > 12 ? ' veel' : ''}`} aria-hidden="true">
                {x.value || ''}
              </span>
              <i aria-hidden="true" style={{ height: `${(x.value / top) * 100}%` }} />
            </li>
          ))}
        </ol>
      </div>
      <div className="dg-x" aria-hidden="true">
        {rows.map((x) => (
          <span key={x.key}>{x.axis ?? x.label}</span>
        ))}
      </div>
    </>
  );
}

/** Horizontal bars with the share (prototype `dgBalk`). */
export function Rows({ rows, label }: { rows: Bar[]; label: string }) {
  const top = Math.max(1, ...rows.map((x) => x.value));
  const total = rows.reduce((sum, x) => sum + x.value, 0) || 1;
  return (
    <ul className="dg-rows" aria-label={label}>
      {rows.map((x) => (
        <li className="dg-hr" key={x.key}>
          <span className="l">
            {x.colour ? <i aria-hidden="true" style={{ background: x.colour }} /> : null}
            <span>{x.label}</span>
          </span>
          <span className="b" aria-hidden="true">
            <i style={{ width: `${(x.value / top) * 100}%`, ...(x.colour ? { background: x.colour } : {}) }} />
          </span>
          <span className="n">
            {x.value} <small>{Math.round((x.value / total) * 100)}%</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Card({
  title,
  summary,
  wide,
  children,
}: {
  title: string;
  summary?: React.ReactNode;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={`dg${wide ? ' breed' : ''}`} aria-label={title}>
      <h3>{title}</h3>
      {summary ? <p className="som">{summary}</p> : null}
      {children}
    </section>
  );
}

/** The six chart cards after "Occupancy through the day" (prototype `dashGrafieken` 2–7). */
export function DayCharts({
  reservations,
  week,
  today,
  types,
  locale,
}: {
  reservations: readonly Reservation[];
  week: readonly DaySummary[] | undefined;
  today: string;
  types: ReadonlyMap<string, { name: string; colour: string | null }>;
  locale: Locale;
}) {
  const { t } = useTranslation();
  const live = reservations.filter(isLive);
  const empty = <p className="leeg">{t('today.charts.empty')}</p>;

  // Arrivals per hour: guests arriving in each hour, from the first to the last hour with arrivals.
  const perHour = new Map<number, number>();
  for (const r of live) {
    const hour = Number(r.time.slice(0, 2));
    perHour.set(hour, (perHour.get(hour) ?? 0) + r.partySize);
  }
  const hours = [...perHour.keys()].sort((a, b) => a - b);
  const arrivals: Bar[] = hours.length
    ? Array.from({ length: hours[hours.length - 1]! - hours[0]! + 1 }, (_, i) => {
        const h = String(hours[0]! + i).padStart(2, '0');
        return { key: h, label: `${h}:00`, axis: h, value: perHour.get(hours[0]! + i) ?? 0 };
      })
    : [];
  const busiestHour = arrivals.reduce<Bar | null>((a, x) => (x.value > (a?.value ?? 0) ? x : a), null);

  // Guests in the next 7 days, from the day summaries.
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  const longDay = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const days: Bar[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i);
    const day = week?.find((x) => x.businessDate === date);
    const at = new Date(`${date}T12:00:00Z`);
    return {
      key: date,
      label: weekday.format(at),
      axis: (
        <>
          {weekday.format(at)}
          <small>{Number(date.slice(8))}</small>
        </>
      ),
      value: day?.guests ?? 0,
      title: t('today.charts.weekTitle', { day: longDay.format(at), count: day?.reservations ?? 0 }),
    };
  });
  const busiestDay = days.reduce<Bar | null>((a, x) => (x.value > (a?.value ?? 0) ? x : a), null);
  const busiestDayCount = busiestDay ? (week?.find((x) => x.businessDate === busiestDay.key)?.reservations ?? 0) : 0;

  // Guests per type, the type colour as in the matrix.
  const perType = new Map<string | null, number>();
  for (const r of live) {
    const key = r.reservationTypeId && types.has(r.reservationTypeId) ? r.reservationTypeId : null;
    perType.set(key, (perType.get(key) ?? 0) + r.partySize);
  }
  const typeRows: Bar[] = [...perType.entries()]
    .map(([id, value]) => {
      const type = id ? types.get(id) : undefined;
      return {
        key: id ?? 'none',
        label: type?.name ?? t('today.charts.noType'),
        value,
        colour: type ? vividColour(type.colour) : TYPE_NONE,
      };
    })
    .filter((x) => x.value)
    .sort((a, b) => b.value - a.value);

  // Reservations per origin.
  const perOrigin = new Map<string, number>();
  for (const r of live) {
    const label = originLabel(t, r);
    perOrigin.set(label, (perOrigin.get(label) ?? 0) + 1);
  }
  const originRows: Bar[] = [...perOrigin.entries()]
    .map(([label, value]) => ({ key: label, label, value }))
    .sort((a, b) => b.value - a.value);

  // Reservations per party size.
  const sizes: [string, (n: number) => boolean][] = [
    ['1-2', (n) => n <= 2],
    ['3-4', (n) => n >= 3 && n <= 4],
    ['5-6', (n) => n >= 5 && n <= 6],
    ['7', (n) => n >= 7],
  ];
  const sizeRows: Bar[] = sizes.map(([key, test]) => ({
    key,
    label: t(`today.charts.size.${key}`),
    value: live.filter((r) => test(r.partySize)).length,
  }));
  const average = live.length ? guestsOf(live) / live.length : 0;

  // Reservations per status: every reservation of the day.
  const perStatus = new Map<string, number>();
  for (const r of reservations) perStatus.set(r.bookingStatus, (perStatus.get(r.bookingStatus) ?? 0) + 1);
  const statusRows: Bar[] = [...perStatus.entries()]
    .map(([status, value]) => ({ key: status, label: t(`res.booking.${status}`), value }))
    .sort((a, b) => b.value - a.value);

  return (
    <>
      <Card
        title={t('today.charts.arrivals')}
        summary={
          busiestHour?.value
            ? t('today.charts.arrivalsPeak', { hour: busiestHour.label, guests: busiestHour.value })
            : null
        }
      >
        {arrivals.length ? <Columns rows={arrivals} label={t('today.charts.arrivals')} /> : empty}
      </Card>
      <Card
        title={t('today.charts.week')}
        summary={
          busiestDay?.value
            ? t('today.charts.weekPeak', { day: busiestDay.label, guests: busiestDay.value, count: busiestDayCount })
            : null
        }
      >
        <Columns rows={days} label={t('today.charts.week')} />
      </Card>
      <Card title={t('today.charts.types')}>
        {typeRows.length ? <Rows rows={typeRows} label={t('today.charts.types')} /> : empty}
      </Card>
      <Card title={t('today.charts.origin')}>
        {originRows.length ? <Rows rows={originRows} label={t('today.charts.origin')} /> : empty}
      </Card>
      <Card
        title={t('today.charts.sizeTitle')}
        summary={
          live.length
            ? t('today.charts.sizeAverage', {
                average: new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
                  average,
                ),
              })
            : null
        }
      >
        {live.length ? <Rows rows={sizeRows} label={t('today.charts.sizeTitle')} /> : empty}
      </Card>
      <Card title={t('today.charts.status')}>
        {statusRows.length ? <Rows rows={statusRows} label={t('today.charts.status')} /> : empty}
      </Card>
    </>
  );
}

/** "Occupancy through the day" in the prototype's form: the seats as a dashed line, the peak in coral. */
export function OccupancyThroughDay({
  byTime,
  seats,
  locale,
}: {
  byTime: { time: string; guests: number }[];
  seats: number;
  locale: Locale;
}) {
  const { t } = useTranslation();
  const peak = byTime.reduce<{ time: string; guests: number } | null>(
    (best, slot) => (!best || slot.guests > best.guests ? slot : best),
    null,
  );
  const share = (n: number) =>
    new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(seats ? n / seats : 0);
  return (
    <Card
      wide
      title={t('today.chart.title')}
      summary={
        peak && peak.guests > 0
          ? seats > 0
            ? t('today.chart.peak', { time: peak.time, guests: peak.guests, share: share(peak.guests), seats })
            : t('today.chart.peakNoSeats', { time: peak.time, guests: peak.guests })
          : null
      }
    >
      {byTime.length && peak && peak.guests > 0 ? (
        <Columns
          label={t('today.chart.title')}
          max={seats}
          line={seats > 0 ? { value: seats, text: t('today.chart.seatsLine', { seats }) } : undefined}
          rows={byTime.map((slot) => ({
            key: slot.time,
            label: slot.time,
            axis: slot.time.endsWith(':00') ? slot.time.slice(0, 2) : '',
            value: slot.guests,
            title: t('today.chart.slot', { time: slot.time, guests: slot.guests }),
          }))}
        />
      ) : (
        <p className="leeg">{t('today.chart.empty')}</p>
      )}
    </Card>
  );
}

/** The details behind the Occupancy tile (prototype `dashBezetting`). */
export function OccupancyDetails({
  id,
  title,
  reservations,
  floor,
  services,
  types,
  nowMinute,
  onClose,
}: {
  id: string;
  title: string;
  reservations: readonly Reservation[];
  floor: Floor | undefined;
  services: DaySummary['services'];
  types: ReadonlyMap<string, { name: string; colour: string | null }>;
  /** Minutes since midnight in the location's zone when the day is today, else null. */
  nowMinute: number | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const live = reservations.filter(isLive);
  const seats = seatIndex(floor);
  const tables = (floor?.tables ?? []).filter((x) => !x.archived);
  const zoneName = new Map((floor?.zones ?? []).map((z) => [z.id, z.name]));
  const onTable = (tableId: string) =>
    live
      .filter((r) => r.seatId && seats.get(r.seatId)?.tableIds.includes(tableId))
      .sort((a, b) => a.time.localeCompare(b.time));
  const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const booked = tables.filter((x) => onTable(x.id).length).length;
  const now =
    nowMinute === null
      ? null
      : tables.filter((x) =>
          onTable(x.id).some((r) => minute(r.time) <= nowMinute && nowMinute < minute(r.time) + r.durationMinutes),
        ).length;
  const withoutTable = live.filter((r) => !r.seatId).length;

  const perType = new Map<string | null, Reservation[]>();
  for (const r of live) {
    const key = r.reservationTypeId && types.has(r.reservationTypeId) ? r.reservationTypeId : null;
    perType.set(key, [...(perType.get(key) ?? []), r]);
  }
  const chip = (key: string, name: string, list: { reservations: number; guests: number }, colour?: string) => (
    <span key={key}>
      {colour ? <i aria-hidden="true" style={{ background: colour }} /> : null}
      <b>{name}</b> {t('today.occ.chip', { count: list.reservations, guests: list.guests })}
    </span>
  );

  return (
    <section className="card dashocc" id={id} aria-label={title}>
      <div className="spread">
        <h3 className="t-h3">{title}</h3>
        <button
          type="button"
          className="icbtn"
          aria-label={t('today.occ.close')}
          title={t('today.occ.closeShort')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="docc-kpis">
        <div>
          <b>
            {booked}/{tables.length}
          </b>
          <span>{t('today.occ.booked')}</span>
        </div>
        {now !== null ? (
          <div>
            <b>
              {now}/{tables.length}
            </b>
            <span>{t('today.occ.now')}</span>
          </div>
        ) : null}
        <div>
          <b>{guestsOf(live)}</b>
          <span>{t('today.occ.guests')}</span>
        </div>
        <div>
          <b>{live.length}</b>
          <span>{t('today.occ.reservations')}</span>
        </div>
        <div>
          <b>{withoutTable}</b>
          <span>{t('today.occ.withoutTable')}</span>
        </div>
      </div>
      <div className="docc-h">{t('today.occ.perType')}</div>
      <div className="docc-chips">
        {perType.size ? (
          [...perType.entries()].map(([typeId, list]) => {
            const type = typeId ? types.get(typeId) : undefined;
            return chip(
              typeId ?? 'none',
              type?.name ?? t('today.charts.noType'),
              { reservations: list.length, guests: guestsOf(list) },
              type ? vividColour(type.colour) : TYPE_NONE,
            );
          })
        ) : (
          <span>{t('today.occ.none')}</span>
        )}
      </div>
      <div className="docc-h">{t('today.occ.perService')}</div>
      <div className="docc-chips">
        {services.some((s) => s.reservations > 0) ? (
          services
            .filter((s) => s.reservations > 0)
            .map((s, i) => chip(`${s.name ?? 'outside'}-${i}`, s.name ?? t('today.occ.outside'), s))
        ) : (
          <span>{t('today.occ.none')}</span>
        )}
      </div>
      <div className="docc-h">{t('today.occ.perTable')}</div>
      <div className="docc-tafels">
        {tables.map((table) => {
          const list = onTable(table.id);
          return (
            <div className={`docc-t${list.length ? '' : ' vrij'}`} key={table.id}>
              <div className="k">
                {t('today.occ.table', { table: table.label })}{' '}
                <span>{t('today.occ.tableMeta', { zone: zoneName.get(table.zoneId) ?? '', seats: table.seats })}</span>
              </div>
              {list.length ? (
                list.map((r) => {
                  const seat = r.seatId ? seats.get(r.seatId) : undefined;
                  return (
                    <div className="r" key={r.id}>
                      <b>
                        {r.partySize}/{seat?.seats ?? table.seats}
                      </b>
                      <span>
                        {r.time} · {r.guest?.name ?? t('res.noName')}
                        {seat?.kind === 'combination' ? ` · ${t('today.occ.combination')}` : ''}
                      </span>
                    </div>
                  );
                })
              ) : (
                <div className="r">
                  <span>{t('today.occ.free')}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
