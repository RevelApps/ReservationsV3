import {
  INVOICE_FIELDS,
  type InvoiceDetails,
  invoiceSummary,
  looksLikeDutchVat,
  looksLikeKvk,
  normaliseInvoiceDetails,
} from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { describeProblem } from './labels';
import { useScope } from './queries';

export type InvoiceField = (typeof INVOICE_FIELDS)[number];
/** The seven fields as the editor's draft holds them ('' = empty). */
export type InvoiceForm = Record<InvoiceField, string>;

export const invoiceFormOf = (details: InvoiceDetails | null | undefined): InvoiceForm =>
  Object.fromEntries(INVOICE_FIELDS.map((field) => [field, details?.[field] ?? ''])) as InvoiceForm;

/** The draft as the API takes it: trimmed, empty fields null, no values at all → null (FEAT-006 P1). */
export const invoiceDetailsOf = (form: InvoiceForm) => normaliseInvoiceDetails(form);

const MULTILINE: readonly InvoiceField[] = ['address', 'description'];
const MAX: Record<InvoiceField, number> = {
  name: 200,
  address: 500,
  email: 254,
  attn: 200,
  vatNumber: 40,
  kvkNumber: 40,
  description: 1000,
};

interface Props {
  value: InvoiceForm;
  onChange: (next: InvoiceForm) => void;
  open: boolean;
  onToggle: (open: boolean) => void;
  /** reservation.modify (or .create for a new one) on a live reservation. */
  editable: boolean;
  /** The guest's name and e-mail as the form holds them. */
  guestName: string;
  guestEmail: string;
  /** The saved guest profile, once the reservation has one. */
  guestId: string | null;
}

/**
 * Block B31 — invoice details (FEAT-006): a collapsed section below the remark
 * and the files, with a one-line summary (P3). The values are part of the
 * reservation's draft and are saved with it (P1, P5). Nothing is filled in
 * automatically: the guest's name and e-mail and the details saved on the
 * guest profile are taken over only on a click (P4; register DR-93).
 */
export function InvoiceSection({ value, onChange, open, onToggle, editable, guestName, guestEmail, guestId }: Props) {
  const { t } = useTranslation();
  const can = useCan();
  const toast = useToast();
  const scope = useScope();
  const client = useQueryClient();
  const id = useId();
  const current = invoiceDetailsOf(value);
  const summary = invoiceSummary(current);

  const guestKey = ['guest', scope.organisationId, guestId] as const;
  const guest = useQuery({
    queryKey: guestKey,
    queryFn: () => api.guest(scope.organisationId, guestId!),
    enabled: open && editable && guestId !== null && can('guest.read'),
  });
  const saved = guest.data?.invoiceDetails ?? null;
  const saveToGuest = useMutation({
    mutationFn: () =>
      api.saveGuestInvoiceDetails(scope.organisationId, guestId!, {
        version: guest.data!.version,
        invoiceDetails: current,
      }),
    onSuccess: (next) => {
      client.setQueryData(guestKey, next);
      toast.show(t('invoice.savedToGuest'));
    },
    onError: (error) => toast.show(describeProblem(error, t).messages.join(' ')),
  });

  const set = (field: InvoiceField, text: string) => onChange({ ...value, [field]: text });
  const takeOver = () =>
    onChange({
      ...value,
      name: value.name.trim() ? value.name : guestName.trim(),
      email: value.email.trim() ? value.email : guestEmail.trim(),
    });
  const canTakeOver =
    (!value.name.trim() && guestName.trim() !== '') || (!value.email.trim() && guestEmail.trim() !== '');
  const sameAsSaved = saved !== null && JSON.stringify(invoiceFormOf(saved)) === JSON.stringify(invoiceFormOf(current));

  const hint = (field: InvoiceField) => {
    const text = value[field].trim();
    if (field === 'vatNumber' && text && !looksLikeDutchVat(text)) return t('invoice.hint.vat');
    if (field === 'kvkNumber' && text && !looksLikeKvk(text)) return t('invoice.hint.kvk');
    return null;
  };

  return (
    <div className="edsec invoice" data-testid="invoice" data-info="invoice">
      <h3>
        <button
          type="button"
          className="disclose"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => onToggle(!open)}
        >
          <Icon name={open ? 'down' : 'right'} />
          {t('invoice.title')}
        </button>
      </h3>
      {!open ? (
        <p className="sub" data-testid="invoice-summary">
          {summary ?? (current ? t('invoice.filled') : t('invoice.none'))}
        </p>
      ) : (
        <div id={`${id}-body`}>
          <p className="sub">{editable ? t('invoice.sub') : t('invoice.subRead')}</p>
          {editable ? (
            <>
              <div className="fgrid2">
                {INVOICE_FIELDS.map((field) => {
                  const note = hint(field);
                  const Input = MULTILINE.includes(field) ? 'textarea' : 'input';
                  return (
                    <div key={field} className={`field${MULTILINE.includes(field) ? ' span2' : ''}`}>
                      <label htmlFor={`${id}-${field}`}>{t(`invoice.field.${field}`)}</label>
                      <Input
                        id={`${id}-${field}`}
                        {...(Input === 'input' ? { type: field === 'email' ? 'email' : 'text' } : {})}
                        value={value[field]}
                        maxLength={MAX[field]}
                        autoComplete="off"
                        aria-describedby={note ? `${id}-${field}-hint` : undefined}
                        onChange={(event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                          set(field, event.target.value)
                        }
                      />
                      {note ? (
                        <span className="hint" id={`${id}-${field}-hint`}>
                          {note}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              <div className="rowflex wrap">
                <button type="button" className="btn-secondary" disabled={!canTakeOver} onClick={takeOver}>
                  {t('invoice.takeOver')}
                </button>
                {saved && !sameAsSaved ? (
                  <button type="button" className="btn-secondary" onClick={() => onChange(invoiceFormOf(saved))}>
                    {t('invoice.useSaved', { name: guestName.trim() || t('res.noName') })}
                  </button>
                ) : null}
                {guestId && can('guest.modify') && guest.data ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={current === null || sameAsSaved || saveToGuest.isPending}
                    onClick={() => saveToGuest.mutate()}
                  >
                    {t('invoice.saveToGuest')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn-quiet"
                  disabled={current === null}
                  onClick={() => onChange(invoiceFormOf(null))}
                >
                  {t('invoice.clear')}
                </button>
              </div>
              <span className="hint">{t('invoice.saveHint')}</span>
            </>
          ) : current ? (
            <dl className="readonly">
              {INVOICE_FIELDS.filter((field) => current[field]).map((field) => (
                <div key={field} style={{ display: 'contents' }}>
                  <dt>{t(`invoice.field.${field}`)}</dt>
                  <dd className="prewrap">{current[field]}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="ink3">{t('invoice.none')}</p>
          )}
        </div>
      )}
    </div>
  );
}
