import type { Floor, Locale, OperationalDay, Reservation } from '@guestit/contracts';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { formatTime } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { useReservationTypes } from '../settings/queries';
import { TYPE_NONE, TYPE_WALKIN, vividColour } from './block-colour';
import { guestLabel } from './labels';
import { isLive, seatIndex } from './model';
import { type Moment, tableTiles, tileMoments } from './phone-tables';
import { type TableMove, useCardDrag } from './useTableMove';

interface Props {
  rows: readonly Reservation[];
  floor: Floor | undefined;
  day: OperationalDay | undefined;
  /** The current instant on the location's today; null on another day. */
  now: number | null;
  /** The chosen zone, or null for the first one. */
  zoneId: string | null;
  onZone: (zoneId: string) => void;
  /** The chosen time ("HH:MM"), or null for now (today) or the evening (another day). */
  at: string | null;
  onAt: (time: string | null) => void;
  onOpen: (id: string) => void;
  /** A free table was tapped: a new reservation there, at the chosen time (none = now). */
  onFree: (tableId: string, moment: Moment | null) => void;
  move: TableMove;
}

/**
 * The tables of one zone as tiles, as on the Guestit handheld (owner of De
 * Koncurrent, 2026-12-24; register DR-206): who sits at each table, or how
 * long it stays free, now or at a chosen hour. A tap opens the booking or
 * starts one at that table. Every tile has the same size, so nothing moves.
 */
export function PhoneTables({ rows, floor, day, now, zoneId, onZone, at, onAt, onOpen, onFree, move }: Props) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const types = useReservationTypes().data?.items ?? [];
  const cards = useCardDrag(move, onZone);
  const marked = cards.carried ?? move.moving;
  const seats = seatIndex(floor);

  const zones = (floor?.zones ?? [])
    .filter((z) => !z.archived && floor?.tables.some((x) => x.zoneId === z.id && !x.archived))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const zone = zones.find((z) => z.id === zoneId) ?? zones[0];
  const moments = tileMoments(day).filter((m) => now === null || m.instant > now);
  const chosen =
    moments.find((m) => m.time === at) ??
    (now === null ? (moments.find((m) => m.time === '18:00') ?? moments[0] ?? null) : null);
  const instant = chosen?.instant ?? now;
  const clock = (value: number) => formatTime(new Date(value), locale, location.timezone);
  const tiles =
    zone && floor && instant !== null ? tableTiles(floor, zone.id, rows, seats, instant, chosen === null) : [];
  const unplaced = rows
    .filter((r) => isLive(r) && !r.seatId && r.visitStatus !== 'done')
    .sort((a, b) => a.startAt.localeCompare(b.startAt));

  const colourOf = (r: Reservation) => {
    const type = types.find((x) => x.id === r.reservationTypeId);
    return type ? vividColour(type.colour) : r.source === 'walkin' ? TYPE_WALKIN : TYPE_NONE;
  };

  return (
    <div className={`pb-tables${marked ? ' mv-on' : ''}`} aria-label={t('phone.view.tables')} role="region">
      {cards.ghost}
      {zones.length > 1 ? (
        <div className="pt-row" role="group" aria-label={t('floor.zoneLabel')}>
          {zones.map((z) => (
            <button
              key={z.id}
              type="button"
              aria-pressed={z.id === zone?.id}
              data-zone={z.id}
              onClick={() => onZone(z.id)}
            >
              {z.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="pt-row pt-times" role="group" aria-label={t('phone.tiles.time')}>
        {now !== null ? (
          <button type="button" aria-pressed={chosen === null} onClick={() => onAt(null)}>
            {t('phone.tiles.now')}
          </button>
        ) : null}
        {moments.map((m) => (
          <button key={m.instant} type="button" aria-pressed={m === chosen} onClick={() => onAt(m.time)}>
            {m.time}
          </button>
        ))}
      </div>
      {instant === null ? (
        <p className="pb-empty">{t('phone.empty')}</p>
      ) : (
        <>
          <p className="pb-totals">
            {t('phone.tiles.free', {
              free: tiles.filter((x) => !x.party && !x.block).length,
              count: tiles.length,
              time: clock(instant),
            })}
          </p>
          <ul className="pt-grid" aria-label={t('floor.tablesLabel', { zone: zone?.name ?? '' })}>
            {tiles.map(({ table, party, next, block }) => {
              const name = party ? (guestLabel(t, party.guest) ?? t('res.noName')) : '';
              const state = !party
                ? null
                : party.bookingStatus === 'request'
                  ? t('res.booking.request')
                  : t(`phone.tiles.${party.visitStatus === 'expected' ? 'expected' : 'seated'}`);
              const here = party !== null && party.visitStatus !== 'expected';
              const label = party
                ? `${t('floor.tileSeated', { table: table.label, name, count: party.partySize })}, ${state}`
                : block
                  ? t('floor.tileBlocked', { table: table.label, reason: t(`settings.blocks.reasons.${block.reason}`) })
                  : t('floor.tileFree', { table: table.label });
              return (
                <li key={table.id}>
                  <button
                    type="button"
                    className={`pt-tile${party && !marked ? ' full' : ''}${move.mark(marked, table.id)}${
                      cards.over === table.id ? ' mv-hot' : ''
                    }`}
                    style={party ? ({ '--tc': colourOf(party) } as CSSProperties) : undefined}
                    data-table={table.id}
                    data-label={table.label}
                    data-reservation={party?.id}
                    aria-label={marked ? `${table.label}, ${move.says(marked, table.id)}` : label}
                    disabled={!marked && !party && (block !== null || !can('reservation.create'))}
                    onPointerDown={(event) => cards.down(event, party)}
                    onClick={() =>
                      move.moving ? move.pick(table.id) : party ? onOpen(party.id) : onFree(table.id, chosen)
                    }
                  >
                    <span className="pt-no">
                      <b>{table.label}</b>
                      <span>
                        {t('phone.tiles.persons', { count: party && !marked ? party.partySize : table.seats })}
                      </span>
                    </span>
                    {marked ? (
                      <span className="pt-end">{move.says(marked, table.id)}</span>
                    ) : party ? (
                      <>
                        <span className="pt-name">{name}</span>
                        <span className="pt-sub">
                          {here
                            ? t('phone.tiles.until', {
                                time: clock(Date.parse(party.startAt) + party.durationMinutes * 60_000),
                              })
                            : t('phone.tiles.at', { time: party.time })}
                        </span>
                        <span className={`pt-end${here ? ' here' : ''}`}>{state}</span>
                      </>
                    ) : (
                      <span className="pt-end">
                        {block
                          ? t('phone.tiles.blocked')
                          : next
                            ? t('phone.tiles.freeUntil', { time: next.time })
                            : t('floor.free')}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {unplaced.length ? (
        <section className="pb-zone" aria-label={t('phone.unplaced')}>
          <h3>{t('phone.unplaced')}</h3>
          {unplaced.map((r) => (
            <button
              key={r.id}
              type="button"
              className="pt-loose"
              data-reservation={r.id}
              onPointerDown={(event) => cards.down(event, r)}
              onClick={() => onOpen(r.id)}
            >
              <b className="mono">{r.time}</b>
              <span className="pt-name">{guestLabel(t, r.guest) ?? t('res.noName')}</span>
              <span className="pt-sub">{t('phone.tiles.persons', { count: r.partySize })}</span>
            </button>
          ))}
        </section>
      ) : null}
    </div>
  );
}
