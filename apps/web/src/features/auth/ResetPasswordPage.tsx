import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode, passwordPolicyKeys } from '../../lib/api/messages';
import { Alert } from '../../ui/Alert';
import { PasswordField } from '../../ui/Field';
import { AuthLayout, takeHashToken } from './AuthLayout';

/** Reset password from the emailed link `/reset-password#token=…` (AUTH-007; register DR-49). */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [token] = useState(takeHashToken);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await api.resetPassword(token, password);
      await navigate('/login?reason=reset', { replace: true });
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  };

  const policy = passwordPolicyKeys(error).map((key) => t(key));
  const dead = !token || isCode(error, 'TOKEN_INVALID');

  return (
    <AuthLayout title={t('auth.reset.title')}>
      <h1>{t('auth.reset.title')}</h1>
      {dead ? (
        <>
          <Alert tone="error">{token ? t('errors.TOKEN_INVALID') : t('auth.reset.missingToken')}</Alert>
          <div className="auth-links">
            <Link to="/forgot-password">{t('auth.reset.requestNew')}</Link>
          </div>
        </>
      ) : (
        <>
          <p className="lead">{t('auth.reset.intro')}</p>
          {error && policy.length === 0 ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
          <form onSubmit={(event) => void submit(event)} noValidate>
            <PasswordField
              label={t('auth.reset.newPassword')}
              autoComplete="new-password"
              required
              minLength={12}
              hint={t('passwordPolicy.hint')}
              errors={policy}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button type="submit" className="auth-submit" disabled={busy || password.length < 12}>
              {t('auth.reset.submit')}
            </button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
