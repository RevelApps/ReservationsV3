import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { safeNext, trustedDevice } from '../../lib/session/browser-memory';
import { Alert } from '../../ui/Alert';
import { PasswordField, TextField } from '../../ui/Field';
import { AuthLayout } from './AuthLayout';

const NOTICES: Record<string, string> = {
  ended: 'auth.sessionEnded',
  'signed-out': 'auth.signedOut',
  reset: 'auth.reset.done',
};

/** Email and password sign-in (AUTH-001; L-02 rebuilt for passwords, DR-28). */
export function SignInPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const notice = NOTICES[params.get('reason') ?? ''];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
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
  };

  return (
    <AuthLayout title={t('auth.signIn.title')}>
      <h1>{t('auth.signIn.title')}</h1>
      <p className="lead">{t('auth.signIn.subtitle')}</p>
      {notice && !error ? <Alert tone="info">{t(notice)}</Alert> : null}
      {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
      <form onSubmit={(event) => void submit(event)} noValidate>
        <TextField
          label={t('auth.signIn.email')}
          type="email"
          name="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <PasswordField
          label={t('auth.signIn.password')}
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <button type="submit" className="auth-submit" disabled={busy || !email || !password}>
          {busy ? t('auth.signIn.submitting') : t('auth.signIn.submit')}
        </button>
      </form>
      <div className="auth-links">
        <Link to="/forgot-password">{t('auth.signIn.forgot')}</Link>
        {trustedDevice.get() ? <Link to="/pin">{t('auth.signIn.pinSwitch')}</Link> : null}
        <Link to="/signup">{t('auth.signIn.signUp')}</Link>
      </div>
    </AuthLayout>
  );
}
