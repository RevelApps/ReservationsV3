import {
  GIFT_CARD_CODE_LENGTH,
  type Locale,
  normaliseGiftCardCode,
  type PublicGiftCardCheck,
} from '@guestit/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, NetworkError } from '../../lib/api/client';
import { formatBusinessDate, formatMoney } from '../../lib/i18n';
import { publicApi } from './api';

export interface AppliedGiftCard {
  /** As the guest typed it; sent once more with the booking, never put in a URL. */
  code: string;
  check: PublicGiftCardCheck;
}

/**
 * The booking page's "I have a gift card or package" (FEAT-025 § 3.4; P1
 * slice 3c, DR-170). The code is checked by the server: a package then books
 * with its reservation type and only until its last day; a gift card is only
 * noted for the restaurant. Every reason a code cannot be used is the same
 * answer; too many tries wait a while.
 */
export function GiftCardCode({
  slug,
  applied,
  onApply,
  onRemove,
  preview,
  startOpen = false,
}: {
  slug: string;
  applied: AppliedGiftCard | null;
  onApply: (applied: AppliedGiftCard) => void;
  onRemove: () => void;
  preview: boolean;
  /** B37 redesign: on its own step the field shows at once, without the "I have a gift card" link. */
  startOpen?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const id = useId();
  const [open, setOpen] = useState(startOpen);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (applied) {
    const c = applied.check;
    return (
      <div className="pub-note pub-giftcard" role="status" data-kind={c.kind}>
        <b>
          {c.kind === 'package'
            ? t('pub.giftCard.package', { name: c.productName, count: c.packageGuests ?? 0 })
            : t('pub.giftCard.giftCard', { amount: formatMoney(c.balanceCents, c.currency, locale) })}
        </b>{' '}
        {c.kind === 'package'
          ? t('pub.giftCard.packageUntil', { date: formatBusinessDate(c.expiresOn, locale) })
          : t('pub.giftCard.giftCardNoted')}{' '}
        <button type="button" className="pub-link" onClick={onRemove}>
          {t('pub.giftCard.remove')}
        </button>
      </div>
    );
  }
  if (!open)
    return (
      <p className="pub-giftcard-open">
        <button type="button" className="pub-link" onClick={() => setOpen(true)}>
          {t('pub.giftCard.open')}
        </button>
      </p>
    );
  const complete = normaliseGiftCardCode(code).length === GIFT_CARD_CODE_LENGTH;
  const apply = async () => {
    if (!complete || busy || preview) return;
    setBusy(true);
    setProblem(null);
    try {
      const check = await publicApi.giftCardCheck(slug, code);
      onApply({ code, check });
      setCode('');
    } catch (error) {
      setProblem(
        error instanceof NetworkError
          ? t('pub.details.errors.NETWORK')
          : error instanceof ApiError && error.code === 'RATE_LIMITED'
            ? t('pub.giftCard.tooMany')
            : t('pub.giftCard.unknown'),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="pub-giftcard-form"
      onSubmit={(e) => {
        e.preventDefault();
        void apply();
      }}
    >
      <label htmlFor={`${id}-code`} className="pub-h">
        {t('pub.giftCard.label')}
      </label>
      <div className="pub-row">
        <input
          id={`${id}-code`}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={40}
          value={code}
          aria-describedby={`${id}-hint`}
          onChange={(e) => setCode(e.target.value)}
        />
        <button type="submit" className="pub-cta pub-cta-small" disabled={!complete || busy || preview}>
          {t('pub.giftCard.apply')}
        </button>
      </div>
      <p className="pub-hint" id={`${id}-hint`}>
        {preview ? t('pub.giftCard.preview') : t('pub.giftCard.hint')}
      </p>
      {problem ? (
        <p className="pub-note pub-warn" role="alert">
          {problem}
        </p>
      ) : null}
    </form>
  );
}
