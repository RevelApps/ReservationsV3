import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode, passwordPolicyKeys } from '../../lib/api/messages';
import { Alert } from '../../ui/Alert';
import { PasswordField, TextField } from '../../ui/Field';
import { AuthLayout, takeHashToken } from './AuthLayout';

/**
 * Accept an invitation from `/accept-invitation#token=…` (block B16, register
 * DR-50; API of block B06). A new person chooses a password; someone who
 * already has an account confirms theirs. The API decides which applies.
 */
export function AcceptInvitationPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [token] = useState(takeHashToken);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await api.acceptInvitation({ token, password, ...(name.trim() ? { name: name.trim() } : {}) });
      queryClient.clear();
      await navigate('/', { replace: true });
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  };

  const policy = passwordPolicyKeys(error).map((key) => t(key));

  return (
    <AuthLayout title={t('auth.invitation.title')}>
      <h1>{t('auth.invitation.title')}</h1>
      {!token || isCode(error, 'TOKEN_INVALID') ? (
        <Alert tone="error">{token ? t('errors.TOKEN_INVALID') : t('auth.invitation.missingToken')}</Alert>
      ) : (
        <>
          <p className="lead">{t('auth.invitation.intro')}</p>
          <Alert tone="info">
            {t('auth.invitation.newAccount')} {t('auth.invitation.existingAccount')}
          </Alert>
          {error && policy.length === 0 ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
          <form onSubmit={(event) => void submit(event)} noValidate>
            <TextField
              label={t('auth.invitation.name')}
              autoComplete="name"
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <PasswordField
              label={t('auth.invitation.password')}
              autoComplete="new-password"
              required
              hint={t('passwordPolicy.hint')}
              errors={policy}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button type="submit" className="auth-submit" disabled={busy || !password}>
              {t('auth.invitation.submit')}
            </button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
