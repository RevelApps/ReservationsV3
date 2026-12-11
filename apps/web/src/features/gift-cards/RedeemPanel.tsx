import {
  GIFT_CARD_CODE_LENGTH,
  type LookupGiftCardRequest,
  normaliseGiftCardCode,
  voucherTokenFromInput,
} from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { useScope } from '../reservations/queries';
import { GiftCardPanel } from './GiftCardPanel';
import { type CameraProblem, QrScanner } from './QrScanner';
import { giftCardProblem } from './queries';

/**
 * *Inwisselen* (FEAT-025 § 3.4): type the code, or scan the voucher QR — with
 * a handheld scanner that types the page URL into the field, or with the
 * camera (DR-171 f) — and the card opens with its balance and the redemption
 * form. The QR holds the page URL `…/bon/<token>`, never the code: a URL or a
 * bare token is looked up by token, anything else by code. Both are sent in a
 * POST body, never in a URL; one answer for a card that does not exist here.
 */
export function RedeemPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const scope = useScope();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [found, setFound] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const lookup = useMutation({
    mutationFn: (body: LookupGiftCardRequest) => api.lookupGiftCard(scope, body),
    onSuccess: (card) => {
      setProblem(null);
      setCode('');
      setFound(card.id);
    },
    onError: (error, body) =>
      setProblem(
        'token' in body && error instanceof ApiError && error.status === 404
          ? t('gc.redeem.qrUnknown')
          : giftCardProblem(error, t),
      ),
  });
  if (found) return <GiftCardPanel id={found} onClose={onClose} />;
  const token = voucherTokenFromInput(code);
  const complete = token !== null || normaliseGiftCardCode(code).length === GIFT_CARD_CODE_LENGTH;
  const cameraProblem = (kind: CameraProblem) => {
    setScanning(false);
    setProblem(t(`gc.redeem.camera.${kind}`));
    input.current?.focus();
  };
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('gc.redeem.title')}</span>
        <button
          type="button"
          className="icbtn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{t('gc.redeem.title')}</h2>
        <p className="meta">{t('gc.redeem.sub')}</p>
      </div>
      <form
        className="pbody"
        onSubmit={(e) => {
          e.preventDefault();
          if (!complete || lookup.isPending) return;
          lookup.mutate(token ? { token } : { code });
        }}
      >
        <div className="field">
          <label htmlFor={`${id}-code`}>{t('gc.redeem.code')}</label>
          <input
            ref={input}
            id={`${id}-code`}
            className="mono"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={300}
            placeholder="ABCD-EFGH-JKLM-NPQR"
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <span className="hint">{t('gc.redeem.codeHint')}</span>
        </div>
        {scanning ? (
          <QrScanner
            onToken={(scanned) => {
              setScanning(false);
              setProblem(null);
              lookup.mutate({ token: scanned });
            }}
            onProblem={cameraProblem}
            onClose={() => setScanning(false)}
          />
        ) : (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setProblem(null);
              setScanning(true);
            }}
          >
            <Icon name="grid" /> {t('gc.redeem.scan')}
          </button>
        )}
        {problem ? (
          <p className="field-error" role="alert">
            {problem}
          </p>
        ) : null}
        <button type="submit" className="btn-primary" disabled={!complete || lookup.isPending}>
          <Icon name="search" /> {t('gc.redeem.find')}
        </button>
      </form>
    </div>
  );
}
