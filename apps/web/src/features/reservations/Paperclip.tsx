import { hasAdditionalInfo, isRemark, type Reservation } from '@guestit/contracts';
import type { TFunction } from 'i18next';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../ui/Icon';

/** What the paperclip reports about one reservation (FEAT-004 P2: remark, files, invoice details). */
export interface InfoFacts {
  hasRemark: boolean;
  attachmentCount: number;
  hasInvoiceDetails: boolean;
}

export const infoFacts = (r: Pick<Reservation, 'note' | 'attachmentCount' | 'hasInvoiceDetails'>): InfoFacts => ({
  hasRemark: isRemark(r.note),
  attachmentCount: r.attachmentCount,
  hasInvoiceDetails: r.hasInvoiceDetails,
});

/** "Additional information: remark, 2 files and invoice details" — names what is present (FEAT-004 P4). */
export function infoLabel(t: TFunction, locale: string, facts: InfoFacts): string {
  const parts = [
    facts.hasRemark ? t('clip.remark') : null,
    facts.attachmentCount ? t('clip.files', { count: facts.attachmentCount }) : null,
    facts.hasInvoiceDetails ? t('clip.invoice') : null,
  ].filter((part): part is string => part !== null);
  return t('clip.label', { what: new Intl.ListFormat(locale, { type: 'conjunction' }).format(parts) });
}

/**
 * Block B31 — the one additional-information indicator (FEAT-004). Shown only
 * when the reservation has a remark, a file or invoice details; the count
 * appears only when there are files. With `onOpen` it is a real button that
 * opens the details at that information (the list); without, a marker
 * (time matrix, HQ overview).
 */
export function Paperclip({ facts, onOpen }: { facts: InfoFacts; onOpen?: () => void }) {
  const { t, i18n } = useTranslation();
  if (!hasAdditionalInfo(facts)) return null;
  const label = infoLabel(t, i18n.resolvedLanguage ?? 'nl', facts);
  const content = (
    <>
      <Icon name="clip" />
      {facts.attachmentCount ? <span className="clipn">{facts.attachmentCount}</span> : null}
    </>
  );
  if (!onOpen) {
    return (
      <span className="clip" role="img" aria-label={label} title={label} data-testid="paperclip">
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="clip clipbtn"
      aria-label={label}
      title={label}
      data-testid="paperclip"
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {content}
    </button>
  );
}

const PHONE = '(max-width: 820px)';
const subscribe = (change: () => void) => {
  const query = typeof window.matchMedia === 'function' ? window.matchMedia(PHONE) : null;
  query?.addEventListener('change', change);
  return () => query?.removeEventListener('change', change);
};
/** True at phone width, where the list's paperclip is a marker only (FEAT-004 P4). */
export function usePhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => (typeof window.matchMedia === 'function' ? window.matchMedia(PHONE).matches : false),
    () => false,
  );
}
