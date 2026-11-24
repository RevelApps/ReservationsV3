import { useQueryClient } from '@tanstack/react-query';
import type { EmailCodeChallenge, Me } from '@guestit/contracts';
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { ME_KEY } from '../../lib/session/session';
import { Alert } from '../../ui/Alert';
import { PasswordField, TextField } from '../../ui/Field';
import { DEMO_INBOX, DemoCode } from './DemoCode';

/** Thrown when the user closes the step-up panel instead of confirming. */
export class StepUpCancelled extends Error {
  constructor() {
    super('step-up cancelled');
    this.name = 'StepUpCancelled';
  }
}

interface Pending {
  resolve: () => void;
  reject: (error: unknown) => void;
  returnFocus: HTMLElement | null;
}

/**
 * Step-up for sensitive actions (AUTH-009; acceptance 7): when the API
 * answers 403 STEP_UP_REQUIRED, an inline panel asks for fresh email proof
 * (or a password for a legacy password session) right
 * where the action was started — never a pop-up dialog (DR-27 a) — and the
 * action runs again after confirmation. Focus moves into the panel and
 * returns to where it was when the panel closes.
 */
export function useStepUp() {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);

  const guard = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    // The control that started the action gets focus back when the panel closes.
    const returnFocus = document.activeElement as HTMLElement | null;
    try {
      return await action();
    } catch (error) {
      if (!isCode(error, 'STEP_UP_REQUIRED')) throw error;
      await new Promise<void>((resolve, reject) => {
        const next = { resolve, reject, returnFocus };
        pendingRef.current = next;
        setPending(next);
      });
      return action();
    }
  }, []);

  const finish = useCallback((confirmed: boolean) => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    if (!current) return;
    if (confirmed) current.resolve();
    else current.reject(new StepUpCancelled());
    // Back to the control that started the action (after React removed the panel).
    queueMicrotask(() => current.returnFocus?.focus());
  }, []);

  const panel: ReactNode = pending ? (
    <StepUpPanel onConfirmed={() => finish(true)} onCancel={() => finish(false)} />
  ) : null;

  return { guard, panel, open: pending !== null };
}

function StepUpPanel({ onConfirmed, onCancel }: { onConfirmed: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const headingId = useId();
  const [password, setPassword] = useState('');
  const me = queryClient.getQueryData<Me>(ME_KEY);
  const method = me?.session.authMethod;
  const [requestedAt, setRequestedAt] = useState(() => new Date());
  const emailMode = method === 'email' || method === 'pin';
  const [challenge, setChallenge] = useState<EmailCodeChallenge | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const region = useRef<HTMLElement>(null);

  useEffect(() => {
    region.current?.querySelector<HTMLElement>('input, button')?.focus();
  }, [challenge]);

  const submit = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (emailMode && !challenge) {
        setRequestedAt(new Date());
        setChallenge(await api.requestStepUpCode());
        setBusy(false);
        return;
      }
      if (emailMode && challenge) await api.verifyStepUpCode(challenge.challengeId, password);
      else await api.stepUp(password);
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
      onConfirmed();
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  };

  return (
    <section
      ref={region}
      className="inline-panel"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <h3 id={headingId}>{t(emailMode ? 'auth.code.stepUpTitle' : 'auth.stepUp.title')}</h3>
      <p>{t(emailMode ? 'auth.code.stepUpIntro' : 'auth.stepUp.intro')}</p>
      {/* A div, not a nested form: the panel may sit inside another form. */}
      <div>
        {error ? <Alert tone="error">{t(errorKey(error))}</Alert> : null}
        {emailMode ? (
          challenge ? (
            <TextField
              label={t('auth.code.label')}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={password}
              onChange={(event) => setPassword(event.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void submit(event);
              }}
            />
          ) : null
        ) : (
          <PasswordField
            label={t('auth.stepUp.password')}
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit(event);
            }}
          />
        )}
        {DEMO_INBOX && emailMode && challenge && me ? (
          <DemoCode key={requestedAt.getTime()} email={me.user.email} since={requestedAt} onUse={setPassword} />
        ) : null}
        <div className="actions">
          <button
            type="button"
            className="btn-primary"
            disabled={busy || (emailMode ? challenge !== null && password.length !== 6 : !password)}
            onClick={(e) => void submit(e)}
          >
            {t(emailMode && !challenge ? 'auth.code.send' : 'auth.stepUp.submit')}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </section>
  );
}
