import type { RegistrationDuplicate } from '@guestit/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { Alert } from '../../ui/Alert';
import { AuthLayout } from '../auth/AuthLayout';
import { reasonOk, takeVerificationLink } from './model';

type Phase =
  | { kind: 'confirm' }
  | { kind: 'duplicate'; result: RegistrationDuplicate }
  | { kind: 'requested'; organisation: string };

const CLOSED_CODES = ['REGISTRATION_CLOSED', 'REGISTRATION_ACCOUNT_EXISTS'];

/**
 * The verification link (`/signup/verify#id=…&token=…`; block B28a; FEAT-002
 * ONB-003 as modified by v2.0; register DR-81). The visitor confirms with a
 * button — an email scanner that opens links does not start a trial. The API
 * then provisions the restaurant and signs in, or shows the restaurants it
 * resembles: ask one of them for access, or say it is a different
 * restaurant with a reason.
 */
export function VerifyRegistrationPage() {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [link] = useState(takeVerificationLink);
  const [phase, setPhase] = useState<Phase>({ kind: 'confirm' });
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  const enter = async () => {
    queryClient.clear();
    await navigate('/', { replace: true });
  };

  const confirm = () =>
    run(async () => {
      const result = await api.verifyRegistration(link!.id, link!.token);
      if (result.outcome === 'provisioned') await enter();
      else setPhase({ kind: 'duplicate', result });
    });

  const askAccess = (organisationId: string, organisation: string) =>
    run(async () => {
      await api.requestRegistrationAccess(link!.id, link!.token, organisationId);
      setPhase({ kind: 'requested', organisation });
    });

  const provision = () =>
    run(async () => {
      await api.provisionRegistration(link!.id, link!.token, reason.trim());
      await enter();
    });

  const invalid = !link || isCode(error, 'REGISTRATION_LINK_INVALID');
  const closed = CLOSED_CODES.some((code) => isCode(error, code));
  const limited = isCode(error, 'REGISTRATION_PROVISIONING_LIMIT');

  return (
    <AuthLayout title={t('signup.verify.title')}>
      <h1>{t('signup.verify.title')}</h1>
      {invalid ? (
        <>
          <Alert tone="error">{t('signup.verify.invalid')}</Alert>
          <div className="auth-links">
            <Link to="/signup">{t('signup.verify.again')}</Link>
          </div>
        </>
      ) : closed ? (
        <>
          <Alert tone="info">{t('signup.verify.closed')}</Alert>
          <div className="auth-links">
            <Link to="/login">{t('signup.verify.signIn')}</Link>
          </div>
        </>
      ) : phase.kind === 'requested' ? (
        <Alert tone="success">{t('signup.verify.requested', { organisation: phase.organisation })}</Alert>
      ) : phase.kind === 'duplicate' ? (
        <>
          <p className="lead">
            {t('signup.verify.duplicateIntro', {
              restaurant: phase.result.restaurantName,
              town: phase.result.town,
            })}
          </p>
          {error ? <Alert tone="error">{t(limited ? 'signup.verify.limited' : errorKey(error))}</Alert> : null}
          <h2 className="auth-step">{t('signup.verify.isItYours')}</h2>
          <ul className="auth-matches" aria-label={t('signup.verify.matches')}>
            {phase.result.matches.map((match) => (
              <li key={match.organisationId}>
                <span>
                  <b>{match.name}</b>
                  <span className="town">{match.town ?? '—'}</span>
                </span>
                <button
                  type="button"
                  className="auth-secondary"
                  disabled={busy}
                  onClick={() => void askAccess(match.organisationId, match.name)}
                >
                  {t('signup.verify.askAccess')}
                </button>
              </li>
            ))}
          </ul>
          <p className="field-hint">{t('signup.verify.askAccessHint')}</p>
          <h2 className="auth-step">{t('signup.verify.different')}</h2>
          <div className="field">
            <label htmlFor={`${id}-reason`}>{t('signup.verify.reason')}</label>
            <textarea
              id={`${id}-reason`}
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="field-hint">{t('signup.verify.reasonHint')}</p>
          </div>
          <button
            type="button"
            className="auth-submit"
            disabled={busy || !reasonOk(reason)}
            onClick={() => void provision()}
          >
            {t('signup.verify.provision')}
          </button>
        </>
      ) : (
        <>
          <p className="lead">{t('signup.verify.intro')}</p>
          {error ? <Alert tone="error">{t(limited ? 'signup.verify.limited' : errorKey(error))}</Alert> : null}
          <button type="button" className="auth-submit" disabled={busy} onClick={() => void confirm()}>
            {busy ? t('signup.verify.starting') : t('signup.verify.start')}
          </button>
        </>
      )}
    </AuthLayout>
  );
}
