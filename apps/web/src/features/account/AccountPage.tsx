import type { Locale } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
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
import { Icon, type IconName } from '../../ui/Icon';
import { LanguageSwitch } from '../../ui/LanguageSwitch';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { sessionDevice } from './session-device';
import '../../styles/account.css';

function Section({
  title,
  intro,
  icon,
  anchor,
  children,
}: {
  title: string;
  intro?: string;
  icon: IconName;
  /** FEAT-024 P1: the user menu's "Active sessions" opens `/account#sessions`. */
  anchor?: string;
  children: ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (anchor && window.location.hash === `#${anchor}`) ref.current?.scrollIntoView?.({ block: 'start' });
  }, [anchor]);
  return (
    <section ref={ref} id={anchor} className="card account-card" aria-labelledby={id}>
      <div className="account-card-heading">
        <span className="account-icon">
          <Icon name={icon} />
        </span>
        <div>
          <h2 id={id}>{title}</h2>
          {intro ? <p className="sub">{intro}</p> : null}
        </div>
      </div>
      <div className="account-card-body">{children}</div>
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

  return (
    <div className="page account-page">
      <div className="screenhead account-heading">
        <span className="account-icon account-icon-hero">
          <Icon name="user" />
        </span>
        <div>
          <h1>{t('account.title')}</h1>
          <p className="sub">{t('account.intro')}</p>
        </div>
      </div>
      <div className="account-grid">
        <div className="account-main">
          <Section title={t('account.profile')} intro={t('account.languageIntro')} icon="globe">
            <LanguageSwitch onChange={(next) => saveLocale.mutate(next)} />
          </Section>
          {me.session.authMethod !== 'pin' ? <PinSection /> : null}
          {me.session.authMethod !== 'email' ? <PasswordSection /> : null}
          <SessionsSection locale={locale} />
          {holdsAt(me, 'device.trust', location) ? <DeviceSection /> : null}
        </div>
        <aside className="account-aside" aria-label={t('account.overview')}>
          <section className="account-profile" aria-label={t('account.identity')}>
            <span className="account-initials" aria-hidden="true">
              {me.user.name
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0])
                .join('')
                .toUpperCase()}
            </span>
            <div>
              <h2>{me.user.name}</h2>
              <p>{me.user.email}</p>
            </div>
          </section>
          <Section title={t('account.security.title')} intro={t('account.security.intro')} icon="shield">
            <dl className="account-security">
              <div>
                <dt>{t('account.security.method')}</dt>
                <dd>
                  <Icon name="lock" />
                  {t(`account.sessions.${me.session.authMethod}`)}
                </dd>
              </div>
              <div>
                <dt>{t('account.security.location')}</dt>
                <dd>
                  <Icon name="location" />
                  {location.name}
                </dd>
              </div>
              <div>
                <dt>{t('account.security.verification')}</dt>
                <dd>
                  <Icon name="shield" />
                  {t(
                    me.session.authMethod === 'password'
                      ? 'account.security.verificationValue'
                      : 'auth.code.stepUpTitle',
                  )}
                </dd>
              </div>
            </dl>
            <p className="account-note">{t('account.security.tip')}</p>
          </Section>
          <Section title={t('account.help.title')} icon="help">
            <div className="account-help">
              {([me.session.authMethod === 'password' ? 'password' : 'email', 'pin', 'sessions'] as const).map(
                (topic) => (
                  <details key={topic}>
                    <summary>{t(`account.help.${topic}.title`)}</summary>
                    <p>{t(`account.help.${topic}.body`)}</p>
                  </details>
                ),
              )}
            </div>
          </Section>
        </aside>
      </div>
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
    if (!save.isPending && /^\d{6}$/.test(pin)) save.mutate();
  };
  return (
    <Section title={t('account.pin.title')} intro={t('account.pin.intro')} icon="keypad">
      <form onSubmit={submit} noValidate>
        {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
        <PasswordField
          label={t('account.pin.label')}
          className="account-pin-field"
          inputMode="numeric"
          autoComplete="off"
          hint={t('account.pin.invalid')}
          disabled={save.isPending}
          value={pin}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
        />
        {panel}
        <div className="account-form-actions">
          <button type="submit" className="btn-primary" disabled={pin.length !== 6} aria-disabled={save.isPending}>
            {t(save.isPending ? 'account.saving' : 'account.pin.submit')}
          </button>
        </div>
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
  const [confirmation, setConfirmation] = useState('');
  const save = useMutation({
    mutationFn: () => guard(() => api.changePassword(password)),
    onSuccess: () => {
      setPassword('');
      setConfirmation('');
      toast.show(t('account.password.saved'));
      void queryClient.invalidateQueries();
    },
  });
  const error = failureOf(save.error);
  const policy = passwordPolicyKeys(error).map((key) => t(key));
  const mismatch = confirmation.length > 0 && confirmation !== password;
  const valid = password.length >= 12 && password === confirmation;
  return (
    <Section title={t('account.password.title')} icon="lock">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!save.isPending && valid) save.mutate();
        }}
        noValidate
      >
        {error && policy.length === 0 ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
        <div className="account-password-fields">
          <PasswordField
            label={t('account.password.label')}
            autoComplete="new-password"
            hint={t('passwordPolicy.hint')}
            errors={policy}
            disabled={save.isPending}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <PasswordField
            label={t('account.password.confirm')}
            autoComplete="new-password"
            value={confirmation}
            disabled={save.isPending}
            errors={mismatch ? [t('account.password.mismatch')] : []}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </div>
        {panel}
        <div className="account-form-actions">
          <button type="submit" className="btn-primary" disabled={!valid} aria-disabled={save.isPending}>
            {t(save.isPending ? 'account.saving' : 'account.password.submit')}
          </button>
        </div>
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
  const busy = revoke.isPending || revokeOthers.isPending;

  let body: ReactNode;
  if (sessions.isPending) body = <LoadingState />;
  else if (sessions.error) body = <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />;
  else {
    const items = sessions.data.items;
    const others = items.filter((s) => !s.current);
    body = (
      <>
        {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
        <ul className="account-sessions">
          {[...items]
            .sort((a, b) => Number(b.current) - Number(a.current))
            .map((s) => {
              const device = sessionDevice(s.userAgent);
              const name = t(`account.sessionDevice.${device.device}`);
              return (
                <li key={s.id} className={`account-session${s.current ? ' account-session-current' : ''}`}>
                  <span className="account-icon">
                    <Icon name={device.icon} />
                  </span>
                  <div className="account-session-info">
                    <div className="account-session-title">
                      <strong>{name}</strong>
                      {s.current ? <span className="account-current">{t('account.sessions.current')}</span> : null}
                    </div>
                    <p>
                      {t(`account.sessionBrowser.${device.browser}`)} · {t(`account.sessions.${s.authMethod}`)}
                    </p>
                    <p>{t('account.sessions.lastSeen', { when: formatDateTime(s.lastSeenAt, locale) })}</p>
                    {s.userAgent ? (
                      <details className="account-session-details">
                        <summary>{t('account.sessions.details')}</summary>
                        <p>{s.userAgent}</p>
                      </details>
                    ) : null}
                  </div>
                  {s.current ? null : (
                    <button
                      type="button"
                      className="btn-danger"
                      disabled={busy}
                      aria-label={t('account.sessions.revokeNamed', { name })}
                      onClick={() => revoke.mutate(s.id)}
                    >
                      <Icon name="trash" />
                      {t('account.sessions.revoke')}
                    </button>
                  )}
                </li>
              );
            })}
        </ul>
        {others.length === 0 ? (
          <p className="field-hint">{t('account.sessions.none')}</p>
        ) : (
          <button type="button" className="btn-danger" disabled={busy} onClick={() => revokeOthers.mutate()}>
            {t('account.sessions.revokeOthers')}
          </button>
        )}
      </>
    );
  }
  return (
    <Section title={t('account.sessions.title')} intro={t('account.sessions.intro')} icon="monitor" anchor="sessions">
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
    <Section title={t('account.device.title')} intro={t('account.device.intro')} icon="monitor">
      {trusted ? (
        <Alert tone="success">
          {trust.data ? t('account.device.trusted', { location: location.name }) : t('account.device.isTrusted')}
        </Alert>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!trust.isPending && label.trim()) trust.mutate();
          }}
          noValidate
        >
          {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
          <TextField
            label={t('account.device.label')}
            maxLength={100}
            disabled={trust.isPending}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
          {panel}
          <div className="account-form-actions">
            <button type="submit" className="btn-primary" disabled={!label.trim()} aria-disabled={trust.isPending}>
              {t(trust.isPending ? 'account.saving' : 'account.device.submit')}
            </button>
          </div>
        </form>
      )}
    </Section>
  );
}
