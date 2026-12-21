import type { Reservation, VisitStatus } from '@guestit/contracts';
import { memo } from 'react';
import { GiftMark } from '../experiences/RewardPanel';
import { infoFacts, Paperclip, usePhone } from './Paperclip';
import { useTranslation } from 'react-i18next';
import type { Can } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { BOOKING_PILL, bookingLabel, guestLabel, originLabel } from './labels';
import { OptionPill } from './OptionPill';
import { isLive, isNextDay, nextVisit, type SeatInfo } from './model';
import { topTag } from './block-colour';
import { openProposal, ProposalBadge } from './ProposeTime';
import { stackTable } from '../../ui/stackTable';

/** A reservation type as the team sees it (block B29): the name and the colour. */
export interface TypeInfo {
  name: string;
  colour: string;
  active: boolean;
}

export interface RowActions {
  open: (id: string) => void;
  /** Block B31: open the details at the additional information (the paperclip; FEAT-004 P4). */
  openInfo: (id: string) => void;
  visit: (r: Reservation, to: VisitStatus) => void;
  noShow: (r: Reservation) => void;
  cancel: (r: Reservation) => void;
}

interface Props {
  rows: Reservation[];
  selectedId: string | null;
  seats: Map<string, SeatInfo>;
  zones: Map<string, string>;
  /** The location's reservation types by id (block B29). */
  types: Map<string, TypeInfo>;
  /** The service view also shows until when each guest stays. */
  showEnd: boolean;
  can: Can;
  actions: RowActions;
  /** Shown instead of the rows when there are none. */
  empty: { title: string; body: string };
}

const endTime = (r: Reservation) => {
  const end = new Date(Date.parse(r.startAt) + r.durationMinutes * 60_000);
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: r.timeZone }).format(end);
};

/**
 * The day or service as a list (the prototype's SCR.res list), ordered by
 * arrival. Quick actions per permission: the next visit step
 * (reservation.service), no-show and cancel (reservation.cancel).
 */
export function ReservationList({ rows, selectedId, seats, zones, types, showEnd, can, actions, empty }: Props) {
  const { t } = useTranslation();
  const phone = usePhone();
  return (
    <div className="card flush listscroll">
      <table
        className={`tbl rowcards rescards${showEnd ? ' ends' : ''}`}
        ref={stackTable}
        aria-label={t('res.list.label')}
      >
        <thead>
          <tr>
            <th scope="col">{t('res.list.time')}</th>
            <th scope="col">{t('res.list.guest')}</th>
            <th scope="col">{t('res.list.party')}</th>
            <th scope="col">{t('res.list.table')}</th>
            <th scope="col" className="col-src">
              {t('res.list.source')}
            </th>
            <th scope="col">{t('res.list.status')}</th>
            <th scope="col" className="col-qa" style={{ textAlign: 'right' }}>
              {t('res.list.quick')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={7}>
                <div className="empty">
                  <b>{empty.title}</b>
                  {empty.body}
                </div>
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <Row
                key={r.id}
                r={r}
                selected={r.id === selectedId}
                seat={r.seatId ? seats.get(r.seatId) : undefined}
                zone={zones.get(r.zoneId) ?? ''}
                type={r.reservationTypeId ? types.get(r.reservationTypeId) : undefined}
                showEnd={showEnd}
                can={can}
                actions={actions}
                phone={phone}
              />
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

interface RowProps {
  r: Reservation;
  selected: boolean;
  seat: SeatInfo | undefined;
  zone: string;
  type: TypeInfo | undefined;
  showEnd: boolean;
  can: Can;
  actions: RowActions;
  /** At phone width the paperclip is a marker only; the row opens the reservation (FEAT-004 P4). */
  phone: boolean;
}

const Row = memo(function Row({ r, selected, seat, zone, type, showEnd, can, actions, phone }: RowProps) {
  const tag = topTag(r.tags);
  const { t } = useTranslation();
  const plus = isNextDay(r) ? (
    <span className="plus1" title={t('res.nextDayTitle')}>
      +1
    </span>
  ) : null;
  const next = nextVisit(r);
  const live = isLive(r);
  const name = guestLabel(t, r.guest) ?? t('res.noName');
  const stop = (event: React.MouseEvent) => event.stopPropagation();
  return (
    <tr
      className={[selected ? 'on' : '', type ? 'typed' : ''].join(' ').trim() || undefined}
      style={type ? ({ '--tc': type.colour } as React.CSSProperties) : undefined}
      onClick={() => actions.open(r.id)}
      data-reservation={r.id}
    >
      <td className="mono c-time" style={{ fontWeight: 600 }}>
        {r.time}
        {plus}
        {showEnd ? (
          <div className="t-sm ink3" style={{ fontWeight: 400 }}>
            {t('res.until', { time: endTime(r) })}
          </div>
        ) : null}
      </td>
      <td className="c-guest">
        <button
          type="button"
          className="rowlink"
          aria-current={selected || undefined}
          onClick={(event) => {
            stop(event);
            actions.open(r.id);
          }}
        >
          {name}
        </button>
        {tag ? (
          <span className="btag" title={r.tags.join(', ')}>
            {tag.icon}
          </span>
        ) : null}
        <Paperclip facts={infoFacts(r)} onOpen={phone ? undefined : () => actions.openInfo(r.id)} />
        <GiftMark r={r} />
        {r.guestBlocked ? (
          // DR-191 (BG): the guest is blocked (an online booking by them arrives as a request).
          <span className="pill neg" style={{ marginLeft: 8 }} data-testid="row-guest-blocked">
            {t('res.guestBlocked.title')}
          </span>
        ) : null}
        {r.occasion ? (
          <span className="pill neu" style={{ marginLeft: 8 }}>
            {r.occasion}
          </span>
        ) : null}
        {/* FEAT-024 P2 (prototype regelOnder): the type and the note on one line under the name. */}
        {type ? (
          <span className="under rsub">
            <TypeLabel type={type} />
            {r.note ? ` · ${r.note}` : ''}
          </span>
        ) : r.note ? (
          <span className="under rsub">{r.note}</span>
        ) : null}
      </td>
      <td className="mono c-party">
        <Icon name="users" className="cardicon" />
        {r.partySize}
      </td>
      <td className={`mono c-table${seat ? ' placed' : ''}`}>
        {seat ? (
          <>
            {seat.label}
            <AssignmentMark r={r} />
          </>
        ) : live ? (
          <>
            <span className="pill cau">{t('res.toPlace')}</span> <span className="t-sm ink3">{zone}</span>
          </>
        ) : (
          <span className="ink3">—</span>
        )}
      </td>
      <td className="ink2 t-sm col-src">{originLabel(t, r)}</td>
      <td className="c-status">
        <span className={`pill ${BOOKING_PILL[r.bookingStatus]}`}>{bookingLabel(t, r)}</span>
        <OptionPill r={r} />
        {openProposal(r) ? (
          <>
            {' '}
            <ProposalBadge reservation={r} />
          </>
        ) : null}
        {live && r.visitStatus !== 'expected' ? (
          <>
            {' '}
            <span className="pill sig" data-visit={r.visitStatus}>
              {t(`res.visit.${r.visitStatus}`)}
            </span>
          </>
        ) : null}
      </td>
      <td className="col-qa" style={{ textAlign: 'right' }}>
        <span className="qa" onClick={stop}>
          {next && can('reservation.service') ? (
            <button
              type="button"
              className="icbtn"
              title={t(`res.visitAction.${next}`)}
              aria-label={`${t(`res.visitAction.${next}`)}: ${name}`}
              onClick={() => actions.visit(r, next)}
            >
              <Icon name={next === 'seated' ? 'seat' : 'check'} />
            </button>
          ) : null}
          {r.bookingStatus === 'confirmed' && r.visitStatus === 'expected' && can('reservation.cancel') ? (
            <button
              type="button"
              className="icbtn"
              title={t('res.action.noShow')}
              aria-label={`${t('res.action.noShow')}: ${name}`}
              onClick={() => actions.noShow(r)}
            >
              <Icon name="userx" />
            </button>
          ) : null}
          {live && r.visitStatus === 'expected' && can('reservation.cancel') ? (
            <button
              type="button"
              className="icbtn warn"
              title={t('res.action.cancel')}
              aria-label={`${t('res.action.cancel')}: ${name}`}
              onClick={() => actions.cancel(r)}
            >
              <Icon name="x" />
            </button>
          ) : null}
        </span>
      </td>
    </tr>
  );
});

/**
 * Block B18 (TABLE-007; register DR-71): the team sees which tables are
 * provisional (chosen by the server for an online booking) and which are
 * locked; final unlocked tables carry no mark.
 */
export function AssignmentMark({ r }: { r: Pick<Reservation, 'assignment'> }) {
  const { t } = useTranslation();
  if (!r.assignment) return null;
  if (r.assignment.locked) {
    return (
      <span className="amark locked" title={t('assignment.locked')}>
        <Icon name="lock" />
        <span className="sr-only">{t('assignment.locked')}</span>
      </span>
    );
  }
  if (r.assignment.state === 'provisional') {
    return (
      <span className="pill neu amark prov" title={t('assignment.provisionalHint')}>
        {t('assignment.provisional')}
      </span>
    );
  }
  return null;
}

/** The type of a reservation in a row or block: the colour dot and the name (block B29; FEAT-003 C5). */
export function TypeLabel({ type }: { type: Pick<TypeInfo, 'name' | 'colour'> }) {
  return (
    <span className="rtype">
      <i className="typedot" style={{ background: type.colour }} />
      {type.name}
    </span>
  );
}
