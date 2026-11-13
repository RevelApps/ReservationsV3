import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { Alert } from '../../ui/Alert';
import { TextField } from '../../ui/Field';
import { AuthLayout } from './AuthLayout';

/**
 * Forgot password (AUTH-007). The answer never reveals whether the address
 * has an account (the API answers the same, block B05); only a rate limit or
 * a lost connection is shown as an error.
 */
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status !== 429 && failure.status < 500) setSent(true);
      else setError(failure);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title={t('auth.forgot.title')}>
      <h1>{t('auth.forgot.title')}</h1>
      {sent ? (
        <Alert tone="success">{t('auth.forgot.sent')}</Alert>
      ) : (
        <>
          <p className="lead">{t('auth.forgot.intro')}</p>
          {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
          <form onSubmit={(event) => void submit(event)} noValidate>
            <TextField
              label={t('auth.forgot.email')}
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <button type="submit" className="auth-submit" disabled={busy || !email}>
              {t('auth.forgot.submit')}
            </button>
          </form>
        </>
      )}
      <div className="auth-links">
        <Link to="/login">{t('auth.forgot.backToSignIn')}</Link>
      </div>
    </AuthLayout>
  );
}
