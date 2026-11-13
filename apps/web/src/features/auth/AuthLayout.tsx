import { type ReactNode, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '../../ui/LanguageSwitch';

/**
 * The sign-in frame in the access page's visual language (DR-28): the form
 * on the left, the olive brand panel on the right, the language switch at
 * the top (L-15). Login tokens apply only inside it (DR-27 b).
 */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  useEffect(() => {
    document.title = `${title} · ${t('app.documentTitle')}`;
  }, [title, t]);
  return (
    <div className="auth">
      <div className="auth-utils">
        <LanguageSwitch />
      </div>
      <main className="auth-card" id="main">
        <div className="auth-pane">
          <div className="auth-inner">
            <div className="auth-brand">
              <span className="auth-logo" aria-hidden="true">
                G
              </span>
              <b>{t('app.productName')}</b>
            </div>
            {children}
          </div>
        </div>
        <aside className="auth-over" aria-hidden="true">
          <span className="k">{t('auth.panel.kicker')}</span>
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
