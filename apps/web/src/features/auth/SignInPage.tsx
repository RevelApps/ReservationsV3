import type { EmailCodeChallenge } from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { GuestitLogin, type LoginLanguage, type LoginTexts } from '../../../vendor/guestit-one/react/GuestitLogin';
import '../../../vendor/guestit-one/login.css';
import authPhoto from '../../assets/cms/auth-photo.webp';
import { NetworkError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { safeNext, trustedDevice } from '../../lib/session/browser-memory';
import { Alert } from '../../ui/Alert';
import { LanguageSwitch } from '../../ui/LanguageSwitch';
import { PasswordField, TextField } from '../../ui/Field';
import { AuthLayout, takeSignInLink } from './AuthLayout';
import { DEMO_INBOX, DemoCode } from './DemoCode';

const NOTICES: Record<string, string> = {
  ended: 'auth.sessionEnded',
  'signed-out': 'auth.signedOut',
  reset: 'auth.reset.done',
};

/** Book's own words in the guestit. one sign-in: the package's text names, the keys Book translates. */
const TEXT_KEYS: Record<keyof LoginTexts, string> = {
  welcomeTitle: 'auth.code.welcomeTitle',
  welcomeIntro: 'auth.code.welcomeIntro',
  emailTitle: 'auth.code.emailTitle',
  emailIntro: 'auth.code.emailIntro',
  codeTitle: 'auth.code.codeTitle',
  codeIntro: 'auth.code.codeIntro',
  signIn: 'auth.code.signIn',
  signInHint: 'auth.code.signInHint',
  signUp: 'auth.signIn.signUp',
  signUpHint: 'auth.code.signUpHint',
  email: 'auth.signIn.email',
  code: 'auth.code.label',
  remember: 'auth.code.remember',
  rememberHint: 'auth.code.rememberHint',
  deliveryHint: 'auth.code.deliveryHint',
  send: 'auth.code.send',
  verify: 'auth.code.verify',
  working: 'auth.code.working',
  back: 'auth.code.back',
  changeEmail: 'auth.code.changeEmail',
  resend: 'auth.code.resend',
  resendIn: 'auth.code.resendIn',
  invalid: 'auth.code.invalid',
  expired: 'auth.code.expired',
  safety: 'auth.code.safety',
  panelTitle: 'auth.panel.title',
  panelBody: 'auth.panel.body',
  foot: 'auth.panel.foot',
  signInTitle: 'auth.signIn.title',
  enteredTitle: 'auth.code.enteredTitle',
  enteredBody: 'auth.code.enteredBody',
};

/** Codex e9c9b29: a code request that hangs fails after this long, so the other ways in come back. */
export const CODE_REQUEST_TIMEOUT_MS = 15_000;

/** How long "Je bent binnen" stays before Book opens (a click or Enter moves on at once). Never in unit tests;
    the browser tests set VITE_LOGIN_WELCOME_MS=0. */
const WELCOME_MS = import.meta.env.MODE === 'test' ? 0 : Number(import.meta.env.VITE_LOGIN_WELCOME_MS ?? 1200);

/**
 * Email codes in the guestit. one sign-in (OS-003, product owner 19-12-2026): the package draws welcome, email and code;
 * Book keeps every rule — the codes, remember, the non-revealing errors and rate limits (errorKey), the redirect.
 * A small "sign in with password" link stays as a backup for accounts that have a password (owner 2026-11-24,
 * register DR-119); that step keeps Book's own screen.
 */
export function SignInPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<'code' | 'password' | 'back'>('code');
  const [email, setEmail] = useState('');
  const [requestedAt, setRequestedAt] = useState(() => new Date());
  const challenge = useRef<EmailCodeChallenge | null>(null);
  // Codex 1585c92: the browser keeps the verification cookie of whichever answer lands last, so while a code request is
  // on its way the user cannot leave for the password step (as before the shared sign-in).
  const [requesting, setRequesting] = useState(false);
  // Demo switch (DR-195): while the server has no real email, the address alone signs in.
  const demoEmailOnly = useQuery({ queryKey: ['client-config'], queryFn: api.clientConfig, staleTime: Infinity }).data
    ?.demoEmailOnlySignIn;
  // The link of the code e-mail: this browser asked for the code, so the code it carries signs in at once.
  const [link] = useState(takeSignInLink);
  const [linkFailure, setLinkFailure] = useState<unknown>(null);
  const linkUsed = useRef(false);
  const notice = linkFailure
    ? isCode(linkFailure, 'CODE_INVALID')
      ? 'auth.code.linkFailed'
      : errorKey(linkFailure)
    : NOTICES[params.get('reason') ?? ''];
  const next = () => safeNext(params.get('next')) ?? '/';

  useEffect(() => {
    if (!link || linkUsed.current) return;
    linkUsed.current = true;
    api.verifyEmailCode(link.challengeId, link.code).then(
      () => {
        queryClient.clear();
        void navigate(next(), { replace: true });
      },
      (failure: unknown) => setLinkFailure(failure),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per link
  }, [link]);

  useEffect(() => {
    if (mode !== 'password') document.title = `${t('auth.signIn.title')} · ${t('app.documentTitle')}`;
  }, [mode, t]);

  if (link && !linkFailure)
    return (
      <AuthLayout title={t('auth.signIn.title')} stableLogin>
        <section className="login-flow" aria-busy="true">
          <header className="login-heading">
            <h1 role="status">{t('auth.code.working')}</h1>
          </header>
        </section>
      </AuthLayout>
    );

  if (mode === 'password')
    return (
      <PasswordStep
        email={email}
        notice={notice ? t(notice) : undefined}
        onCode={(typed) => {
          setEmail(typed);
          setMode('back');
        }}
        onSignedIn={async () => {
          queryClient.clear();
          await navigate(next(), { replace: true });
        }}
      />
    );

  const texts = Object.fromEntries(
    Object.entries(TEXT_KEYS).map(([name, key]) => [name, t(key, { email: '{email}', seconds: '{seconds}' })]),
  ) as LoginTexts;
  const lang = (
    ['nl', 'en', 'de', 'fr'].includes(i18n.resolvedLanguage ?? '') ? i18n.resolvedLanguage : 'nl'
  ) as LoginLanguage;

  return (
    <GuestitLogin
      product="Book"
      lang={lang}
      texts={texts}
      photo={authPhoto}
      notice={notice ? t(notice) : undefined}
      languages={<LanguageSwitch codes />}
      initialStep={mode === 'back' || linkFailure ? 'email' : 'welcome'}
      initialEmail={email}
      requestCode={async (address, remember) => {
        if (demoEmailOnly) {
          await api.signInWithoutCode(address, remember);
          queryClient.clear();
          await navigate(next(), { replace: true });
          // The page is left: the code step never shows.
          return new Promise<never>(() => {});
        }
        setEmail(address);
        setRequestedAt(new Date());
        setRequesting(true);
        // Codex f8bba602: a request that times out is cancelled, not only abandoned; otherwise its late answer
        // sets an older verification cookie and the newer code fails.
        const controller = new AbortController();
        let timer: number | undefined;
        try {
          const hung = new Promise<never>((_, reject) => {
            timer = window.setTimeout(() => {
              controller.abort();
              reject(new NetworkError());
            }, CODE_REQUEST_TIMEOUT_MS);
          });
          challenge.current = await Promise.race([api.requestEmailCode(address, remember, controller.signal), hung]);
          return challenge.current;
        } finally {
          window.clearTimeout(timer);
          setRequesting(false);
        }
      }}
      verifyCode={async (code) => {
        if (!challenge.current) throw new Error('no challenge');
        await api.verifyEmailCode(challenge.current.challengeId, code);
        queryClient.clear();
      }}
      onEntered={() => void navigate(next(), { replace: true })}
      enteredDelay={WELCOME_MS}
      errorText={(failure) => t(isCode(failure, 'CODE_INVALID') ? 'auth.code.invalid' : errorKey(failure))}
      secondChoice={{
        title: t('auth.signIn.signUp'),
        hint: t('auth.code.signUpHint'),
        href: '/signup',
        onClick: (event) => {
          event.preventDefault();
          void navigate('/signup');
        },
      }}
      otherWay={(typed) => (
        <button
          type="button"
          className="auth-link"
          disabled={requesting}
          onClick={() => {
            setEmail(typed);
            setMode('password');
          }}
        >
          {t('auth.code.usePassword')}
        </button>
      )}
      demo={
        DEMO_INBOX
          ? ({ email: address, fill }) => (
              <DemoCode key={requestedAt.getTime()} email={address} since={requestedAt} onUse={fill} />
            )
          : undefined
      }
      footer={
        trustedDevice.get() ? (
          requesting ? (
            <span className="auth-link login-pin" aria-disabled="true">
              {t('auth.signIn.pinSwitch')}
            </span>
          ) : (
            <Link className="auth-link login-pin" to="/pin">
              {t('auth.signIn.pinSwitch')}
            </Link>
          )
        ) : null
      }
    />
  );
}

/** The password backup in Book's own screen, unchanged in what it does. */
function PasswordStep({
  email: initialEmail,
  notice,
  onCode,
  onSignedIn,
}: {
  email: string;
  notice?: string;
  onCode: (email: string) => void;
  onSignedIn: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current
      ?.querySelector<HTMLInputElement>(initialEmail ? 'input[name=password]' : 'input')
      ?.focus({ preventScroll: true });
  }, [initialEmail]);
  // Codex a81ed4c7: a sign-in that is left behind (any navigation away, or a newer sign-in) is cancelled, and an answer
  // that still arrives is ignored, so on a shared device it can never replace the next person's session.
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError(null);
    try {
      await api.login(email.trim(), password, request.signal);
      if (request.signal.aborted) return;
      await onSignedIn();
    } catch (failure) {
      if (request.signal.aborted) return;
      setError(failure);
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <AuthLayout title={t('auth.signIn.title')} stableLogin>
      <section className="login-flow" aria-busy={busy}>
        <header className="login-heading">
          <h1>{t('auth.code.passwordTitle')}</h1>
          <p className="lead">{t('auth.code.passwordIntro', { email })}</p>
        </header>
        <div className="login-feedback">
          {error ? (
            <Alert tone="error">{t(errorKey(error))}</Alert>
          ) : notice ? (
            <Alert tone="info">{notice}</Alert>
          ) : null}
        </div>
        <form ref={form} onSubmit={(event) => void submit(event)} className="login-form">
          <div className="login-input-slot">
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
          </div>
          <div className="login-option-slot">
            <PasswordField
              label={t('auth.signIn.password')}
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
            />
          </div>
          <button type="submit" className="auth-submit" disabled={busy || !email.trim() || !password}>
            {t(busy ? 'auth.signIn.submitting' : 'auth.signIn.submit')}
          </button>
          <div className="auth-links">
            <button type="button" className="auth-link" disabled={busy} onClick={() => onCode(email.trim())}>
              {t('auth.code.useCode')}
            </button>
            <Link className="auth-link" to="/forgot-password">
              {t('auth.signIn.forgot')}
            </Link>
          </div>
        </form>
        <p className="login-safety">{t('auth.code.safety')}</p>
        {/* Codex f8bba602: no PIN switch while the password answer is on its way; on a shared device a late answer
            would otherwise replace the session of the employee who switched in. */}
        {trustedDevice.get() ? (
          busy ? (
            <span className="auth-link login-pin" aria-disabled="true">
              {t('auth.signIn.pinSwitch')}
            </span>
          ) : (
            <Link className="auth-link login-pin" to="/pin">
              {t('auth.signIn.pinSwitch')}
            </Link>
          )
        ) : null}
      </section>
    </AuthLayout>
  );
}
