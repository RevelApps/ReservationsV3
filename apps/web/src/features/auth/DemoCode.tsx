import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Demo inbox (owner 2026-11-24, register DR-120; registration link DR-128):
 * shows what was just emailed — the sign-in code, or the link that confirms a
 * registration — so a demo needs no mailbox. Only in the development server
 * with VITE_DEMO_INBOX=on; `import.meta.env.DEV` is false in a production
 * build, so these components and their requests are removed from it.
 */
export const DEMO_INBOX = import.meta.env.DEV && import.meta.env.VITE_DEMO_INBOX === 'on';
// Loaded only when the switch is on, so not even the styles reach a production build.
if (DEMO_INBOX) void import('../../styles/demo-inbox.css');

/** Asks the dev server for the mail until it is there (a minute at most); `late` after 15 seconds. */
function useDemoMail<T>(path: string, email: string, since: Date): { found: T | null; late: boolean } {
  const [found, setFound] = useState<T | null>(null);
  const [late, setLate] = useState(false);

  // A new request remounts the card (the caller keys it by the request time).
  useEffect(() => {
    let stop = false;
    const started = Date.now();
    const poll = async () => {
      while (!stop && Date.now() - started < 60_000) {
        const query = new URLSearchParams({ email, since: new Date(since.getTime() - 5_000).toISOString() });
        const response = await fetch(`${path}?${query}`).catch(() => null);
        if (response?.ok) {
          const mail = (await response.json()) as T;
          if (!stop) setFound(mail);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
    };
    void poll();
    const slow = setTimeout(() => setLate(true), 15_000);
    return () => {
      stop = true;
      clearTimeout(slow);
    };
  }, [path, email, since]);

  return { found, late };
}

function Card({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <aside className="demo-inbox" role="status" aria-label={t('auth.demoInbox.title')}>
      <div className="demo-inbox-head">
        <span className="demo-inbox-badge">{t('auth.demoInbox.badge')}</span>
        <strong>{t('auth.demoInbox.title')}</strong>
        <button type="button" className="demo-inbox-close" aria-label={t('auth.demoInbox.close')} onClick={onClose}>
          ×
        </button>
      </div>
      {children}
      <small>{t('auth.demoInbox.note')}</small>
    </aside>
  );
}

export function DemoCode({ email, since, onUse }: { email: string; since: Date; onUse: (code: string) => void }) {
  const { t } = useTranslation();
  const [closed, setClosed] = useState(false);
  const { found, late } = useDemoMail<{ code: string }>('/__demo/login-code', email, since);

  if (closed) return null;
  return (
    <Card onClose={() => setClosed(true)}>
      {found ? (
        <>
          <p>{t('auth.demoInbox.codeFor', { email })}</p>
          <p className="demo-inbox-code">{found.code}</p>
          <button
            type="button"
            className="demo-inbox-use"
            onClick={() => {
              onUse(found.code);
              setClosed(true);
            }}
          >
            {t('auth.demoInbox.use')}
          </button>
        </>
      ) : (
        <p>{t(late ? 'auth.demoInbox.notSent' : 'auth.demoInbox.waiting')}</p>
      )}
    </Card>
  );
}

/** The link that confirms a registration, on the address the visitor is using (register DR-128). */
export function DemoRegistrationLink({ email, since }: { email: string; since: Date }) {
  const { t } = useTranslation();
  const [closed, setClosed] = useState(false);
  const { found, late } = useDemoMail<{ path: string }>('/__demo/registration-link', email, since);

  if (closed) return null;
  return (
    <Card onClose={() => setClosed(true)}>
      {found ? (
        <>
          <p>{t('auth.demoInbox.linkFor', { email })}</p>
          <a className="demo-inbox-use" href={found.path}>
            {t('auth.demoInbox.openLink')}
          </a>
        </>
      ) : (
        <p>{t(late ? 'auth.demoInbox.linkNotSent' : 'auth.demoInbox.waiting')}</p>
      )}
    </Card>
  );
}
