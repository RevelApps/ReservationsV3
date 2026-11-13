import type { Locale } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { useSaveLocale } from '../../app/StaffLayout';
import { api } from '../../lib/api/endpoints';
import { errorKey, passwordPolicyKeys } from '../../lib/api/messages';
import { formatDateTime } from '../../lib/i18n';
import { trustedDevice } from '../../lib/session/browser-memory';
import { holdsAt, ME_KEY } from '../../lib/session/session';
import { Alert } from '../../ui/Alert';
import { PasswordField, TextField } from '../../ui/Field';
import { LanguageSwitch } from '../../ui/LanguageSwitch';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';

function Section({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  const id = title.replace(/\W+/g, '-').toLowerCase();
  return (
    <section className="card" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {intro ? <p className="sub">{intro}</p> : null}
      {children}
    </section>
  );
}

/** Result of a form action: an error to show, or nothing (StepUpCancelled is not an error). */
const failureOf = (error: unknown) => (error instanceof StepUpCancelled ? null : error);

/**
 * My account (AUTH-006, AUTH-008, AUTH-009, AUTH-010): language, PIN,
 * password, sessions, and trusting this device. Sensitive actions confirm
 * with the password in an inline panel (acceptance 7).
 */
export function AccountPage() {
  const { t, i18n } = useTranslation();
  const { me, location } = useCurrent();
  const saveLocale = useSaveLocale();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;

  useEffect(() => {
    document.title = `${t('account.title')} · ${t('app.documentTitle')}`;
  }, [t]);

  return (
    <div className="page">
      <div className="screenhead">
        <div>
          <h1>{t('account.title')}</h1>
          <p className="sub">
            {me.user.name} · {me.user.email}
          </p>
        </div>
      </div>
      <Section title={t('account.profile')} intro={t('account.languageIntro')}>
        <LanguageSwitch onChange={(next) => saveLocale.mutate(next)} />
      </Section>
      {me.session.authMethod === 'password' ? <PinSection /> : null}
      <PasswordSection />
      <SessionsSection locale={locale} />
      {holdsAt(me, 'device.trust', location) ? <DeviceSection /> : null}
    </div>
  );
}

function PinSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const { guard, panel } = useStepUp();
  const [pin, setPin] = useState('');
  const save = useMutation({
    mutationFn: () => guard(() => api.setPin(pin)),
    onSuccess: () => {
      setPin('');
      toast.show(t('account.pin.saved'));
    },
  });
  const error = failureOf(save.error);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!save.isPending) save.mutate();
  };
  return (
    <Section title={t('account.pin.title')} intro={t('account.pin.intro')}>
      <form onSubmit={submit} noValidate>
        {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
        <TextField
          label={t('account.pin.label')}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          hint={t('account.pin.invalid')}
          value={pin}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
        />
        {panel}
        <button type="submit" className="btn-primary" disabled={pin.length !== 6}>
          {t('account.pin.submit')}
        </button>
      </form>
    </Section>
  );
}

function PasswordSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { guard, panel } = useStepUp();
  const [password, setPassword] = useState('');
  const save = useMutation({
    mutationFn: () => guard(() => api.changePassword(password)),
    onSuccess: () => {
      setPassword('');
      toast.show(t('account.password.saved'));
      void queryClient.invalidateQueries();
    },
  });
  const error = failureOf(save.error);
  const policy = passwordPolicyKeys(error).map((key) => t(key));
  return (
    <Section title={t('account.password.title')}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!save.isPending) save.mutate();
        }}
        noValidate
      >
        {error && policy.length === 0 ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
        <PasswordField
          label={t('account.password.label')}
          autoComplete="new-password"
          hint={t('passwordPolicy.hint')}
          errors={policy}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {panel}
        <button type="submit" className="btn-primary" disabled={password.length < 12}>
          {t('account.password.submit')}
        </button>
      </form>
    </Section>
  );
}

function SessionsSection({ locale }: { locale: Locale }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: api.sessions });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sessions'] });
  const revoke = useMutation({ mutationFn: api.revokeSession, onSettled: refresh });
  const revokeOthers = useMutation({ mutationFn: api.revokeOtherSessions, onSettled: refresh });
  const error = revoke.error ?? revokeOthers.error;

  let body: ReactNode;
  if (sessions.isPending) body = <LoadingState />;
  else if (sessions.error) body = <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />;
  else {
    const items = sessions.data.items;
    const others = items.filter((s) => !s.current);
    body = (
      <>
        {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
        <ul className="choices">
          {items.map((s) => (
            <li key={s.id} className="choice">
              <span className="tx">
                <span className="nm">
                  {s.current ? t('account.sessions.current') : (s.userAgent ?? '—')} ·{' '}
                  {t(`account.sessions.${s.authMethod}`)}
                </span>
                <span className="sb">
                  {t('account.sessions.lastSeen', { when: formatDateTime(s.lastSeenAt, locale) })}
                </span>
              </span>
              {s.current ? null : (
                <button
                  type="button"
                  className="btn-danger"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(s.id)}
                >
                  {t('account.sessions.revoke')}
                </button>
              )}
            </li>
          ))}
        </ul>
        {others.length === 0 ? (
          <p className="field-hint">{t('account.sessions.none')}</p>
        ) : (
          <button
            type="button"
            className="btn-danger"
            disabled={revokeOthers.isPending}
            onClick={() => revokeOthers.mutate()}
          >
            {t('account.sessions.revokeOthers')}
          </button>
        )}
      </>
    );
  }
  return (
    <Section title={t('account.sessions.title')} intro={t('account.sessions.intro')}>
      {body}
    </Section>
  );
}

function DeviceSection() {
  const { t } = useTranslation();
  const { me, location } = useCurrent();
  const queryClient = useQueryClient();
  const { guard, panel } = useStepUp();
  const [label, setLabel] = useState('');
  const trust = useMutation({
    mutationFn: () =>
      guard(() =>
        api.trustDevice({ organisationId: location.organisationId, locationId: location.id, label: label.trim() }),
      ),
    onSuccess: (device) => {
      trustedDevice.set(device.id);
      void queryClient.invalidateQueries({ queryKey: ME_KEY });
    },
  });
  const error = failureOf(trust.error);
  const trusted = trust.data !== undefined || me.session.trustedDeviceId !== null;
  return (
    <Section title={t('account.device.title')} intro={t('account.device.intro')}>
      {trusted ? (
        <Alert tone="success">
          {trust.data ? t('account.device.trusted', { location: location.name }) : t('account.device.isTrusted')}
        </Alert>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!trust.isPending) trust.mutate();
          }}
          noValidate
        >
          {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
          <TextField
            label={t('account.device.label')}
            maxLength={100}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
          {panel}
          <button type="submit" className="btn-primary" disabled={!label.trim()}>
            {t('account.device.submit')}
          </button>
        </form>
      )}
    </Section>
  );
}
