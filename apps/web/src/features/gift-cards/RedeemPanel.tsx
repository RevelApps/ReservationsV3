import { GIFT_CARD_CODE_LENGTH, normaliseGiftCardCode } from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { useScope } from '../reservations/queries';
import { GiftCardPanel } from './GiftCardPanel';
import { giftCardProblem } from './queries';

/**
 * *Inwisselen* (FEAT-025 § 3.4): type the code — or scan the QR with a
 * scanner that types it — and the card opens with its balance and the
 * redemption form. The code is sent in a POST body, never in a URL; one
 * answer for a code that does not exist here.
 */
export function RedeemPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const scope = useScope();
  const id = useId();
  const [code, setCode] = useState('');
  const [found, setFound] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const lookup = useMutation({
    mutationFn: () => api.lookupGiftCard(scope, code),
    onSuccess: (card) => {
      setProblem(null);
      setCode('');
      setFound(card.id);
    },
    onError: (error) => setProblem(giftCardProblem(error, t)),
  });
  if (found) return <GiftCardPanel id={found} onClose={onClose} />;
  const complete = normaliseGiftCardCode(code).length === GIFT_CARD_CODE_LENGTH;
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
          if (complete && !lookup.isPending) lookup.mutate();
        }}
      >
        <div className="field">
          <label htmlFor={`${id}-code`}>{t('gc.redeem.code')}</label>
          <input
            id={`${id}-code`}
            className="mono"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={40}
            placeholder="ABCD-EFGH-JKLM-NPQR"
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <span className="hint">{t('gc.redeem.codeHint')}</span>
        </div>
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
