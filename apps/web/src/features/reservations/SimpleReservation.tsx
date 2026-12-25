import type { Reservation } from '@guestit/contracts';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../ui/Icon';
import { ReservationFiles } from '../attachments/ReservationFiles';
import { AdvancedRow, AdvancedRows } from './AdvancedRows';
import { BookingFacts, BookingNote, type CardStatus, StatusChip } from './BookingFacts';
import { originLabel } from './labels';
import { PartyInput } from './PartyInput';

export interface SimpleOption {
  value: string;
  label: string;
}

interface Props {
  reservation: Reservation;
  title: string;
  status: { kind: CardStatus; label: string };
  day: string;
  /** "12:15 – 16:15" */
  hours: string;
  table: string;
  /** What kind of booking and what to watch for: type, arrangement, tags, occasion. */
  marks: { key: string; label: string }[];
  saved: string;
  problem: ReactNode;
  /** A reward or gift card the guest comes with: only there when there is one. */
  extras: ReactNode;
  editable: boolean;
  party: number;
  onParty: (value: number) => void;
  /** While the number is typed; saved with `onLeave`, so the first digit of 15 is never saved as 1. */
  onTypeParty: (value: number) => void;
  date: string;
  onDate: (value: string) => void;
  times: SimpleOption[];
  time: string;
  onTime: (value: string) => void;
  tables: SimpleOption[];
  /** "+" beside the table: every table, with this one on (DR-207, DR-210). */
  addTable?: ReactNode;
  tableValue: string;
  /** null: this person may not choose a table, or the table is locked. */
  onTable: ((value: string) => void) | null;
  note: string;
  onNote: (value: string) => void;
  onLeave: () => void;
  /** The one next step: confirm a request, arrived, seated, table free. */
  step: { label: string; icon: 'check' | 'seat' | 'undo'; run: () => void; busy: boolean } | null;
  onNoShow: (() => void) | null;
  onCancel: (() => void) | null;
  /** Only for who manages the location; everyone else sees this panel only. */
  onAdvanced: ((part: 'attachments' | 'invoice' | null) => void) | null;
  /** "Move": the panel closes and the next tapped table is the new one; without a table every table is shown. */
  onMove?: () => void;
  onClose: () => void;
}

/**
 * The simple reservation panel (owner of De Koncurrent, 2026-12-23): who, when, how many, which table,
 * the remark and one large next step. It is what everybody sees first; "Advanced" opens the full editor
 * and is there only for who may change the settings.
 */
export function SimpleReservation(p: Props) {
  const { t } = useTranslation();
  const id = useId();
  const [asking, setAsking] = useState(false);
  const [changing, setChanging] = useState(false);
  const r = p.reservation;
  const phone = r.guest?.phone;
  // FEAT-009 § 5 item 4: a booking through Google says so here too; other sources stay in the full editor.
  const google = r.source === 'google';
  return (
    <div className="edcard simpleres" aria-labelledby={`${id}-title`} role="region">
      <div className="bc-top">
        <StatusChip status={p.status.kind} label={p.status.label} />
        {changing ? <span className="saved">{p.saved}</span> : null}
        <button
          type="button"
          className="icbtn"
          aria-label={t('res.editor.close')}
          title={t('res.editor.close')}
          onClick={p.onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="pbody">
        <h2 id={`${id}-title`}>{p.title}</h2>
        <p className="bc-day">{p.day}</p>
        <BookingFacts party={r.partySize} time={p.hours} table={<b>{p.table}</b>} />
        {r.guestBlocked ? (
          <div className="vmsg waar" role="note" data-testid="guest-blocked">
            <Icon name="userx" />
            <span>
              <strong>{t('res.guestBlocked.title')}</strong> {t('res.guestBlocked.detail')}
            </span>
          </div>
        ) : null}
        {p.problem}
        {p.extras}
        {!changing && (r.note || p.marks.length || google) ? (
          <div className="bc-lines">
            {r.note ? <BookingNote note={r.note} /> : null}
            {p.marks.length ? (
              <p className="bc-line">
                <Icon name="tag" />
                <span>{p.marks.map((m) => m.label).join(' · ')}</span>
              </p>
            ) : null}
            {google ? (
              <p className="bc-line">
                <Icon name="globe" />
                <span data-testid="origin-google">{originLabel(t, r)}</span>
              </p>
            ) : null}
          </div>
        ) : null}
        {p.step && !changing ? (
          <button type="button" className="btn-primary sr-step" disabled={p.step.busy} onClick={p.step.run}>
            <Icon name={p.step.icon} /> {p.step.label}
          </button>
        ) : null}
        {!changing && (phone || p.editable || p.onMove) ? (
          <div className="sr-two">
            {phone ? (
              <a className="btn-secondary" href={`tel:${phone}`}>
                <Icon name="phone" /> {t('res.waiting.call')}
              </a>
            ) : null}
            {p.editable ? (
              <button type="button" className="btn-secondary" onClick={() => setChanging(true)}>
                <Icon name="pencil" /> {t('res.simple.change')}
              </button>
            ) : null}
            {p.onMove ? (
              <button type="button" className={`btn-secondary${r.seatId ? ' sr-move' : ''}`} onClick={p.onMove}>
                <Icon name="table" /> {t(r.seatId ? 'res.move.button' : 'res.pick.title')}
              </button>
            ) : null}
          </div>
        ) : null}

        {!changing ? <ReservationFiles reservation={r} /> : null}

        {changing && p.editable ? (
          <div className="sr-form">
            <div className="field">
              <label htmlFor={`${id}-party`}>{t('res.field.party')}</label>
              <div className="stepper">
                <button
                  type="button"
                  aria-label={t('res.field.partyLess')}
                  onClick={() => p.onParty(Math.max(1, p.party - 1))}
                >
                  −
                </button>
                <PartyInput id={`${id}-party`} value={p.party} onChange={p.onTypeParty} onLeave={p.onLeave} />
                <button
                  type="button"
                  aria-label={t('res.field.partyMore')}
                  onClick={() => p.onParty(Math.min(1000, p.party + 1))}
                >
                  +
                </button>
              </div>
            </div>
            <div className="field">
              <label htmlFor={`${id}-table`}>{t('res.field.seat')}</label>
              <div className="sr-table">
                <select
                  id={`${id}-table`}
                  value={p.tableValue}
                  disabled={!p.onTable}
                  onChange={(e) => p.onTable?.(e.target.value)}
                >
                  {p.tables.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {p.addTable}
              </div>
            </div>
            <div className="field">
              <label htmlFor={`${id}-date`}>{t('res.field.date')}</label>
              <input id={`${id}-date`} type="date" value={p.date} onChange={(e) => p.onDate(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={`${id}-time`}>{t('res.field.time')}</label>
              <select id={`${id}-time`} value={p.time} onChange={(e) => p.onTime(e.target.value)}>
                {p.times.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field sr-wide">
              <label htmlFor={`${id}-note`}>{t('res.simple.note')}</label>
              <textarea
                id={`${id}-note`}
                rows={3}
                maxLength={1000}
                value={p.note}
                placeholder={t('res.simple.notePlaceholder')}
                onChange={(e) => p.onNote(e.target.value)}
                onBlur={p.onLeave}
              />
            </div>
          </div>
        ) : null}

        {changing && (p.onCancel || p.onNoShow) ? (
          asking ? (
            <div className="sr-ask" role="group" aria-label={t('res.simple.ask')}>
              <b>{t('res.simple.ask')}</b>
              <div>
                <button
                  type="button"
                  className="btn-secondary danger"
                  onClick={() => {
                    setAsking(false);
                    p.onCancel?.();
                  }}
                >
                  {t('res.simple.askYes')}
                </button>
                <button type="button" className="btn-secondary" onClick={() => setAsking(false)}>
                  {t('res.simple.askNo')}
                </button>
              </div>
            </div>
          ) : (
            <div className="sr-ends">
              {p.onNoShow ? (
                <button type="button" className="btn-quiet" onClick={p.onNoShow}>
                  {t('res.simple.noShow')}
                </button>
              ) : null}
              {p.onCancel ? (
                <button type="button" className="btn-quiet danger" onClick={() => setAsking(true)}>
                  {t('res.simple.cancel')}
                </button>
              ) : null}
            </div>
          )
        ) : null}
      </div>
      {changing ? (
        <div className="pfoot">
          <button
            type="button"
            className="btn-primary sr-adv"
            onClick={() => {
              p.onLeave();
              setAsking(false);
              setChanging(false);
            }}
          >
            {t('res.simple.done')}
          </button>
        </div>
      ) : p.onAdvanced ? (
        <div className="pfoot">
          <AdvancedRows>
            <AdvancedRow
              icon="clip"
              label={t('res.simple.attachments')}
              onClick={() => p.onAdvanced?.('attachments')}
            />
            <AdvancedRow icon="receipt" label={t('res.simple.invoice')} onClick={() => p.onAdvanced?.('invoice')} />
            <AdvancedRow icon="list" label={t('res.simple.everything')} onClick={() => p.onAdvanced?.(null)} />
          </AdvancedRows>
        </div>
      ) : null}
    </div>
  );
}
