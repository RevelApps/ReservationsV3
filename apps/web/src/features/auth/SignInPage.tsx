import type { EmailCodeChallenge } from '@guestit/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { safeNext, trustedDevice } from '../../lib/session/browser-memory';
import { Alert } from '../../ui/Alert';
import { PasswordField, TextField } from '../../ui/Field';
import { AuthLayout } from './AuthLayout';
import { DEMO_INBOX, DemoCode } from './DemoCode';

const NOTICES: Record<string, string> = {
  ended: 'auth.sessionEnded',
  'signed-out': 'auth.signedOut',
  reset: 'auth.reset.done',
};

/**
 * Three steps share fixed geometry, including reserved feedback space. A small
 * "sign in with password" link stays as a backup for accounts that have a
 * password (owner 2026-11-24, register DR-119): email codes are the default.
 */
export function SignInPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'welcome' | 'email' | 'code' | 'password'>('welcome');
  const [password, setPassword] = useState('');
  const [loginCode, setCode] = useState('');
  const [remember, setRemember] = useState(false);
  const [challenge, setChallenge] = useState<EmailCodeChallenge | null>(null);
  const [requestedAt, setRequestedAt] = useState(() => new Date());
  const [now, setNow] = useState(Date.now);
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const notice = NOTICES[params.get('reason') ?? ''];
  const seconds = challenge ? Math.max(0, Math.ceil((Date.parse(challenge.resendAt) - now) / 1000)) : 0;
  const expired = challenge !== null && now >= Date.parse(challenge.expiresAt);

  useEffect(() => {
    if (step !== 'welcome') form.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }, [step]);
  useEffect(() => {
    if (!challenge) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [challenge]);
  const requestCode = async () => {
    setBusy(true);
    setError(null);
    try {
      setRequestedAt(new Date());
      setChallenge(await api.requestEmailCode(email.trim(), remember));
      setCode('');
      setNow(Date.now());
      setStep('code');
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (step === 'email') {
      await requestCode();
      return;
    }
    if (step === 'password') {
      setBusy(true);
      setError(null);
      try {
        await api.login(email.trim(), password);
        queryClient.clear();
        await navigate(safeNext(params.get('next')) ?? '/', { replace: true });
      } catch (failure) {
        setError(failure);
        setPassword('');
        setBusy(false);
      }
      return;
    }
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      await api.verifyEmailCode(challenge.challengeId, loginCode);
      queryClient.clear();
      await navigate(safeNext(params.get('next')) ?? '/', { replace: true });
    } catch (failure) {
      setError(failure);
      setCode('');
      setBusy(false);
    }
  };

  return (
    <AuthLayout title={t('auth.signIn.title')} stableLogin>
      <section className="login-flow" aria-busy={busy}>
        <header className="login-heading">
          <h1>{t(`auth.code.${step}Title`)}</h1>
          <p className="lead">{t(`auth.code.${step}Intro`, { email })}</p>
        </header>
        <div className="login-feedback">
          {error ? (
            <Alert tone="error">{t(isCode(error, 'CODE_INVALID') ? 'auth.code.invalid' : errorKey(error))}</Alert>
          ) : expired && step === 'code' ? (
            <Alert tone="info">{t('auth.code.expired')}</Alert>
          ) : notice ? (
            <Alert tone="info">{t(notice)}</Alert>
          ) : null}
        </div>
        {step === 'welcome' ? (
          <div className="login-choices">
            <button
              className="login-choice"
              type="button"
              onClick={() => {
                setError(null);
                setStep('email');
              }}
            >
              <span className="login-choice-icon" aria-hidden="true">
                ↗
              </span>
              <span>
                <strong>{t('auth.code.signIn')}</strong>
                <small>{t('auth.code.signInHint')}</small>
              </span>
              <span aria-hidden="true">→</span>
            </button>
            <Link className="login-choice" to="/signup">
              <span className="login-choice-icon" aria-hidden="true">
                +
              </span>
              <span>
                <strong>{t('auth.signIn.signUp')}</strong>
                <small>{t('auth.code.signUpHint')}</small>
              </span>
              <span aria-hidden="true">→</span>
            </Link>
          </div>
        ) : (
          <form ref={form} onSubmit={(event) => void submit(event)} className="login-form">
            <div className="login-input-slot">
              {step === 'email' || step === 'password' ? (
                <TextField
                  label={t('auth.signIn.email')}
                  type="email"
                  name="email"
                  autoComplete="username"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={busy}
                />
              ) : (
                <TextField
                  label={t('auth.code.label')}
                  name="loginCode"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={loginCode}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  disabled={busy}
                  className="login-code-input"
                />
              )}
            </div>
            <div className="login-option-slot">
              {step === 'password' ? (
                <PasswordField
                  label={t('auth.signIn.password')}
                  name="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={busy}
                />
              ) : step === 'email' ? (
                <label className="login-remember">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(event) => setRemember(event.target.checked)}
                    disabled={busy}
                  />
                  <span>
                    <strong>{t('auth.code.remember')}</strong>
                    <small>{t('auth.code.rememberHint')}</small>
                  </span>
                </label>
              ) : (
                <p className="login-code-hint">{t('auth.code.deliveryHint')}</p>
              )}
            </div>
            <button
              type="submit"
              className="auth-submit"
              disabled={
                busy ||
                (step === 'email'
                  ? !email.trim()
                  : step === 'password'
                    ? !email.trim() || !password
                    : loginCode.length !== 6 || expired)
              }
            >
              {step === 'password'
                ? t(busy ? 'auth.signIn.submitting' : 'auth.signIn.submit')
                : busy
                  ? t('auth.code.working')
                  : t(step === 'email' ? 'auth.code.send' : 'auth.code.verify')}
            </button>
            <div className="auth-links">
              <button
                type="button"
                className="auth-link"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setCode('');
                  setPassword('');
                  setStep(step === 'code' || step === 'password' ? 'email' : 'welcome');
                }}
              >
                {t(
                  step === 'code'
                    ? 'auth.code.changeEmail'
                    : step === 'password'
                      ? 'auth.code.useCode'
                      : 'auth.code.back',
                )}
              </button>
              {step === 'email' ? (
                <button
                  type="button"
                  className="auth-link"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setStep('password');
                  }}
                >
                  {t('auth.code.usePassword')}
                </button>
              ) : null}
              {step === 'password' ? (
                <Link className="auth-link" to="/forgot-password">
                  {t('auth.signIn.forgot')}
                </Link>
              ) : null}
              {step === 'code' ? (
                <button
                  type="button"
                  className="auth-link"
                  disabled={busy || seconds > 0}
                  onClick={() => void requestCode()}
                >
                  {seconds > 0 ? t('auth.code.resendIn', { seconds }) : t('auth.code.resend')}
                </button>
              ) : null}
            </div>
          </form>
        )}
        {DEMO_INBOX && step === 'code' && challenge ? (
          <DemoCode key={requestedAt.getTime()} email={email.trim()} since={requestedAt} onUse={setCode} />
        ) : null}
        <p className="login-safety">{t('auth.code.safety')}</p>
        {trustedDevice.get() ? (
          <Link className="auth-link login-pin" to="/pin">
            {t('auth.signIn.pinSwitch')}
          </Link>
        ) : null}
      </section>
    </AuthLayout>
  );
}
