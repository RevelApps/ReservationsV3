import { pickLocale } from '@guestit/contracts';
import { type ReactNode, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation } from 'react-router';
import { ApiError } from '../api/client';
import { ErrorState, LoadingState } from '../../ui/States';
import { uiLocale } from './browser-memory';
import { useMe } from './session';

/**
 * The auth guard (acceptance 1): without a session every route goes to
 * sign-in, remembering where the user wanted to go. A session that ends while
 * the app is open (expired or revoked elsewhere) adds a message.
 */
export function RequireSession({ children }: { children: ReactNode }) {
  const me = useMe();
  const location = useLocation();
  useUserLocale(me.data?.user.locale);
  if (me.error instanceof ApiError && me.error.status === 401) {
    const params = new URLSearchParams({ next: `${location.pathname}${location.search}` });
    if (me.data) params.set('reason', 'ended');
    return <Navigate to={`/login?${params.toString()}`} replace />;
  }
  if (me.error && !me.data) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) return <LoadingState />;
  return <>{children}</>;
}

/**
 * After sign-in the user's stored language applies (decision B7; register
 * DR-51): when the stored value first arrives or changes. A switch in the
 * app saves first, so the refreshed value matches and nothing flips back.
 */
function useUserLocale(stored: string | undefined) {
  const { i18n } = useTranslation();
  const applied = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!stored || stored === applied.current) return;
    applied.current = stored;
    const locale = pickLocale([stored]);
    if (locale === stored) uiLocale.set(locale);
    if (i18n.resolvedLanguage !== stored) void i18n.changeLanguage(stored);
  }, [stored, i18n]);
}
