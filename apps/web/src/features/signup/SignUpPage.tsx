import {
  type CaptchaSettings,
  type CreateRegistrationRequest,
  REGISTRATION_COUNTRIES,
  type RegistrationCountry,
  TEST_CAPTCHA_TOKEN,
  pickLocale,
} from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { challengeWaits, refusedAnswers, TurnstileWidget } from '../../lib/captcha/Turnstile';
import { errorKey, isCode } from '../../lib/api/messages';
import { Alert } from '../../ui/Alert';
import { TextField } from '../../ui/Field';
import { AuthLayout } from '../auth/AuthLayout';
import { DEMO_INBOX, DemoRegistrationLink } from '../auth/DemoCode';
import { invalidFields } from '../settings/controls';

interface Draft {
  restaurantName: string;
  town: string;
  country: RegistrationCountry;
  name: string;
  email: string;
}

const blank: Draft = { restaurantName: '', town: '', country: 'NL', name: '', email: '' };

/**
 * Sign a restaurant up (block B28a; FEAT-002 ONB-001; decisions B1, B5;
 * register DR-81, amended by DR-119). One form: the restaurant and the person.
 * The answer is always "check your inbox" — whether the address already has
 * an account is told by email, never here (FEAT-002 § 7). A captcha appears
 * only after a burst of sign-ups from one network.
 */
export function SignUpPage() {
  const { t, i18n } = useTranslation();
  const id = useId();
  const settings = useQuery({ queryKey: ['signup', 'settings'], queryFn: () => api.registrationSettings() });
  const [draft, setDraft] = useState<Draft>(blank);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState(() => new Date());
  const [captchaNeeded, setCaptchaNeeded] = useState(false);
  // Each refusal mounts a fresh challenge: a Turnstile token verifies once (DR-77 a).
  const [captchaRound, setCaptchaRound] = useState(0);
  // DR-77: answers the server refused in a row; after one automatic retry the visitor starts the widget.
  const refused = useRef(0);
  const [captchaWaits, setCaptchaWaits] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));

  const send = async (captcha?: string) => {
    setBusy(true);
    setError(null);
    const body: CreateRegistrationRequest = {
      restaurantName: draft.restaurantName.trim(),
      town: draft.town.trim(),
      country: draft.country,
      name: draft.name.trim(),
      email: draft.email.trim(),
      locale: pickLocale([i18n.language]) ?? 'nl',
    };
    const at = new Date();
    try {
      await api.register(body, captcha);
      setSentAt(at);
      setSentTo(body.email);
      setCaptchaNeeded(false);
    } catch (failure) {
      if (isCode(failure, 'CAPTCHA_REQUIRED')) {
        refused.current = refusedAnswers(refused.current, captcha !== undefined);
        setCaptchaWaits(challengeWaits(refused.current));
        setCaptchaNeeded(true);
        setCaptchaRound((round) => round + 1);
      } else {
        // Any other answer (also after a solved captcha) is shown on the form.
        setCaptchaNeeded(false);
        setError(failure);
      }
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };

  const bad = invalidFields(error);
  const complete =
    draft.restaurantName.trim() !== '' &&
    draft.town.trim() !== '' &&
    draft.name.trim() !== '' &&
    draft.email.trim() !== '';
  const countries = settings.data?.countries ?? REGISTRATION_COUNTRIES;

  return (
    <AuthLayout title={t('signup.title')} wide>
      <h1>{t('signup.title')}</h1>
      {sentTo ? (
        <>
          <Alert tone="success">{t('signup.sent', { email: sentTo })}</Alert>
          <p className="lead">{t('signup.sentHint')}</p>
          {DEMO_INBOX ? <DemoRegistrationLink key={sentAt.getTime()} email={sentTo} since={sentAt} /> : null}
        </>
      ) : captchaNeeded ? (
        <Captcha
          key={captchaRound}
          captcha={settings.data?.captcha ?? { provider: 'unconfigured' }}
          busy={busy}
          onSolved={(token) => void send(token)}
          onBack={() => setCaptchaNeeded(false)}
          waits={captchaWaits}
        />
      ) : (
        <>
          <p className="lead">{t('signup.intro')}</p>
          {error && bad.size === 0 ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
          <form onSubmit={submit} noValidate>
            <h2 className="auth-step">{t('signup.restaurant')}</h2>
            <TextField
              label={t('signup.restaurantName')}
              autoComplete="organization"
              required
              maxLength={200}
              value={draft.restaurantName}
              errors={bad.has('restaurantName') ? [t('signup.invalid')] : []}
              onChange={(event) => set({ restaurantName: event.target.value })}
            />
            <div className="auth-pair">
              <TextField
                label={t('signup.town')}
                autoComplete="address-level2"
                required
                maxLength={100}
                value={draft.town}
                errors={bad.has('town') ? [t('signup.invalid')] : []}
                onChange={(event) => set({ town: event.target.value })}
              />
              <div className="field">
                <label htmlFor={`${id}-country`}>{t('signup.country')}</label>
                <select
                  id={`${id}-country`}
                  value={draft.country}
                  onChange={(event) => set({ country: event.target.value as RegistrationCountry })}
                >
                  {countries.map((code) => (
                    <option key={code} value={code}>
                      {t(`signup.countries.${code}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <h2 className="auth-step">{t('signup.you')}</h2>
            <div className="auth-pair">
              <TextField
                label={t('signup.name')}
                autoComplete="name"
                required
                maxLength={200}
                value={draft.name}
                errors={bad.has('name') ? [t('signup.invalid')] : []}
                onChange={(event) => set({ name: event.target.value })}
              />
              <TextField
                label={t('signup.email')}
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={draft.email}
                errors={bad.has('email') ? [t('signup.invalidEmail')] : []}
                onChange={(event) => set({ email: event.target.value })}
              />
            </div>
            <p className="field-hint">{t('signup.trialNote')}</p>
            <button type="submit" className="auth-submit" disabled={busy || !complete}>
              {busy ? t('signup.submitting') : t('signup.submit')}
            </button>
          </form>
        </>
      )}
      <div className="auth-links">
        <Link to="/login">{t('signup.haveAccount')}</Link>
      </div>
    </AuthLayout>
  );
}

/**
 * The captcha step (decision B10; register DR-67 a, DR-77 a): `turnstile`
 * renders Cloudflare's widget with the site key from GET /onboarding/settings;
 * `unconfigured` (or Turnstile without a site key) asks the visitor to try
 * later; `test` is the test double of the end-to-end tests.
 */
function Captcha({
  captcha,
  busy,
  onSolved,
  onBack,
  waits,
}: {
  captcha: CaptchaSettings;
  busy: boolean;
  onSolved: (token: string) => void;
  onBack: () => void;
  /** DR-77: more refused answers than the one automatic retry; the visitor starts the widget. */
  waits: boolean;
}) {
  const { t, i18n } = useTranslation();
  return (
    <section aria-labelledby="signup-captcha">
      <h2 id="signup-captcha" className="auth-step">
        {t('signup.captcha.title')}
      </h2>
      {captcha.provider === 'test' ? (
        <>
          <p className="lead">{t('signup.captcha.body')}</p>
          <button type="button" className="auth-submit" disabled={busy} onClick={() => onSolved(TEST_CAPTCHA_TOKEN)}>
            {t('signup.captcha.test')}
          </button>
        </>
      ) : captcha.provider === 'turnstile' && captcha.siteKey ? (
        <>
          <p className="lead">{t('signup.captcha.body')}</p>
          <TurnstileWidget
            siteKey={captcha.siteKey}
            language={i18n.resolvedLanguage}
            onSolved={onSolved}
            failedText={t('signup.captcha.unconfigured')}
            {...(waits
              ? {
                  waiting: {
                    text: t('signup.captcha.refused'),
                    retry: t('signup.captcha.retry'),
                    className: 'auth-submit',
                  },
                }
              : {})}
          />
        </>
      ) : (
        <Alert tone="error">{t('signup.captcha.unconfigured')}</Alert>
      )}
      <div className="auth-links">
        <button type="button" className="auth-link" onClick={onBack}>
          {t('signup.captcha.back')}
        </button>
      </div>
    </section>
  );
}
