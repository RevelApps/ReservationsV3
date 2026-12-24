import { type ReactNode, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '../../ui/LanguageSwitch';
import { Wordmark } from '../../ui/Wordmark';
import '../../styles/login.css';

/**
 * Owner-supplied CMS 35751e4 visual reference: form and language switch
 * on the left, curved restaurant photo on the right. Existing auth flows
 * and the separate login tokens (DR-27 b) remain in use.
 */
export function AuthLayout({
  title,
  children,
  stableLogin = false,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  stableLogin?: boolean;
  /** A longer form: a wider card that fits the height of a desktop or tablet screen (register DR-131). */
  wide?: boolean;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    document.title = `${title} · ${t('app.documentTitle')}`;
  }, [title, t]);
  return (
    <div className={`auth${stableLogin ? ' auth-login' : ''}${wide ? ' auth-wide' : ''}`}>
      {stableLogin ? (
        <div className="login-ambient" aria-hidden="true">
          <i className="login-orbit orbit-one" />
          <i className="login-orbit orbit-two" />
          <i className="login-ring" />
        </div>
      ) : null}
      <main className="auth-card" id="main">
        <div className="auth-pane">
          <div className="auth-inner">
            <div className="auth-brand">
              <Wordmark product="book" />
            </div>
            {children}
            <div className="auth-languages">
              <LanguageSwitch codes />
            </div>
          </div>
        </div>
        <aside className="auth-over" aria-hidden="true">
          <span className="h">{t('auth.panel.title')}</span>
          <span className="p">{t('auth.panel.body')}</span>
        </aside>
      </main>
      <p className="auth-foot">{t('auth.panel.foot')}</p>
    </div>
  );
}

/** Reads a link token from the URL fragment (`#token=…`, register DR-49) and removes it from the address bar. */
export function takeHashToken(): string | null {
  const match = /(?:^#|&)token=([A-Za-z0-9_-]{20,200})(?:&|$)/.exec(window.location.hash);
  if (window.location.hash) {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }
  return match ? match[1]! : null;
}

/** Reads the sign-in link of the code e-mail (`/login#id=…&code=…`) and removes it from the address bar. */
export function takeSignInLink(): { challengeId: string; code: string } | null {
  const hash = window.location.hash;
  const challengeId = /(?:^#|&)id=([0-9a-f-]{36})(?:&|$)/.exec(hash)?.[1];
  const code = /(?:^#|&)code=([0-9]{6})(?:&|$)/.exec(hash)?.[1];
  if (!challengeId || !code) return null;
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  return { challengeId, code };
}
