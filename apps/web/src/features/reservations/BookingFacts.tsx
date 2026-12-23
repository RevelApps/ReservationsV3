import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../ui/Icon';

export type CardStatus = 'expected' | 'waiting' | 'here' | 'ended';

/** The coloured status at the top of a booking card. */
export function StatusChip({ status, label }: { status: CardStatus; label: string }) {
  return <span className={`bc-status ${status}`}>{label}</span>;
}

/** How many, when and where, in one row: the three facts staff need. */
export function BookingFacts({ party, time, table }: { party: number; time: string; table: ReactNode }) {
  const { t } = useTranslation();
  return (
    <p className="bc-facts">
      <span>
        <Icon name="users" />
        <b>{t('res.guests', { count: party })}</b>
      </span>
      <span>
        <Icon name="clock" />
        <b>{time}</b>
      </span>
      <span>
        <Icon name="table" />
        {table}
      </span>
    </p>
  );
}

const HIGHCHAIR = /kinderstoel|high ?chair|hochstuhl|kinderstuhl|chaise haute/i;

/** What the guest asked for, below the line. */
export function BookingNote({ note }: { note: string }) {
  const chair = HIGHCHAIR.test(note);
  return (
    <p className={`bc-line${chair ? ' chair' : ''}`}>
      <Icon name={chair ? 'highchair' : 'file'} />
      <span>{note}</span>
    </p>
  );
}
