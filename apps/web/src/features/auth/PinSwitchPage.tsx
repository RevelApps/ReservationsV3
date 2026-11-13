import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { trustedDevice } from '../../lib/session/browser-memory';
import { Alert } from '../../ui/Alert';
import { TextField } from '../../ui/Field';
import { LoadingState } from '../../ui/States';
import { AuthLayout } from './AuthLayout';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');

/**
 * PIN switch on a trusted device (AUTH-010; DR-18; acceptance 7): the people
 * with a membership at the device's location, then a six-digit PIN. The
 * previous person's session on this device ends (block B05).
 */
export function PinSwitchPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [storedDevice] = useState(trustedDevice.get);
  const [person, setPerson] = useState<{ userId: string; name: string } | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const pinWrap = useRef<HTMLDivElement>(null);

  const staff = useQuery({
    queryKey: ['device-staff', storedDevice],
    queryFn: () => api.deviceStaff(storedDevice!),
    enabled: storedDevice !== null,
    retry: false,
  });
  // The device was untrusted (or its cookie is gone): forget it.
  const revoked = staff.error instanceof ApiError && [401, 403, 404].includes(staff.error.status);
  const deviceId = revoked ? null : storedDevice;

  useEffect(() => {
    if (revoked) trustedDevice.set(null);
  }, [revoked]);

  useEffect(() => {
    if (person) pinWrap.current?.querySelector('input')?.focus();
  }, [person]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!person) return;
    setBusy(true);
    setError(null);
    try {
      const { session } = await api.pinSwitch(person.userId, pin);
      queryClient.clear();
      await navigate(session.activeLocationId ? `/l/${session.activeLocationId}/reservations` : '/', {
        replace: true,
      });
    } catch (failure) {
      setError(failure);
      setPin('');
      setBusy(false);
      pinWrap.current?.querySelector('input')?.focus();
    }
  };

  let body;
  if (deviceId === null) {
    body = (
      <>
        <Alert tone="info">{t('auth.pin.notTrusted')}</Alert>
        <div className="auth-links">
          <Link to="/login">{t('auth.pin.usePassword')}</Link>
        </div>
      </>
    );
  } else if (staff.isPending) {
    body = <LoadingState />;
  } else if (staff.error) {
    body = <Alert tone="error">{t(errorKey(staff.error))}</Alert>;
  } else {
    const people = staff.data?.items ?? [];
    body = (
      <>
        <p className="lead">{t('auth.pin.intro')}</p>
        {people.length === 0 ? <Alert tone="info">{t('auth.pin.nobody')}</Alert> : null}
        <ul className="choices" aria-label={t('auth.pin.title')}>
          {people.map((member) => (
            <li key={member.userId}>
              <button
                type="button"
                className="choice"
                aria-pressed={person?.userId === member.userId}
                onClick={() => {
                  setPerson(member);
                  setPin('');
                  setError(null);
                }}
              >
                <span className="ic" aria-hidden="true">
                  {initials(member.name)}
                </span>
                <span className="tx">
                  <span className="nm">{member.name}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {person ? (
          <form onSubmit={(event) => void submit(event)} noValidate>
            {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
            <div ref={pinWrap}>
              <TextField
                label={t('auth.pin.pinLabel', { name: person.name })}
                type="password"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                autoComplete="off"
                className="pin-field"
                value={pin}
                onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </div>
            <button type="submit" className="auth-submit" disabled={busy || pin.length !== 6}>
              {t('auth.pin.submit')}
            </button>
          </form>
        ) : null}
        <div className="auth-links">
          <Link to="/login">{t('auth.pin.usePassword')}</Link>
        </div>
      </>
    );
  }

  return (
    <AuthLayout title={t('auth.pin.title')}>
      <h1>{t('auth.pin.title')}</h1>
      {body}
    </AuthLayout>
  );
}
