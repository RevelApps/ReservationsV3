import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Demo inbox (owner 2026-11-24, register DR-120): shows the sign-in code that
 * was just emailed, so a demo needs no mailbox. Only in the development server
 * with VITE_DEMO_INBOX=on; `import.meta.env.DEV` is false in a production
 * build, so this component and its request are removed from it.
 */
export const DEMO_INBOX = import.meta.env.DEV && import.meta.env.VITE_DEMO_INBOX === 'on';
// Loaded only when the switch is on, so not even the styles reach a production build.
if (DEMO_INBOX) void import('../../styles/demo-inbox.css');

export function DemoCode({ email, since, onUse }: { email: string; since: Date; onUse: (code: string) => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const [late, setLate] = useState(false);

  // A new request remounts this card (the caller keys it by the request time).
  useEffect(() => {
    let stop = false;
    const started = Date.now();
    const poll = async () => {
      while (!stop && Date.now() - started < 60_000) {
        const query = new URLSearchParams({ email, since: new Date(since.getTime() - 5_000).toISOString() });
        const response = await fetch(`/__demo/login-code?${query}`).catch(() => null);
        if (response?.ok) {
          const found = (await response.json()) as { code: string };
          if (!stop) setCode(found.code);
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
  }, [email, since]);

  if (closed) return null;
  return (
    <aside className="demo-inbox" role="status" aria-label={t('auth.demoInbox.title')}>
      <div className="demo-inbox-head">
        <span className="demo-inbox-badge">{t('auth.demoInbox.badge')}</span>
        <strong>{t('auth.demoInbox.title')}</strong>
        <button
          type="button"
          className="demo-inbox-close"
          aria-label={t('auth.demoInbox.close')}
          onClick={() => setClosed(true)}
        >
          ×
        </button>
      </div>
      {code ? (
        <>
          <p>{t('auth.demoInbox.codeFor', { email })}</p>
          <p className="demo-inbox-code">{code}</p>
          <button
            type="button"
            className="demo-inbox-use"
            onClick={() => {
              onUse(code);
              setClosed(true);
            }}
          >
            {t('auth.demoInbox.use')}
          </button>
        </>
      ) : (
        <p>{t(late ? 'auth.demoInbox.notSent' : 'auth.demoInbox.waiting')}</p>
      )}
      <small>{t('auth.demoInbox.note')}</small>
    </aside>
  );
}
