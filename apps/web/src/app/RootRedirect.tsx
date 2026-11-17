import { Navigate } from 'react-router';
import { ApiError } from '../lib/api/client';
import { consoleOnly } from '../features/admin/model';
import { useMe } from '../lib/session/session';
import { ErrorState, LoadingState } from '../ui/States';

/** `/`: signed in → the location picker (which skips itself for one location) or the Guestit Admin console; otherwise sign-in. */
export function RootRedirect() {
  const me = useMe();
  if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to="/login" replace />;
  if (me.error) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) return <LoadingState />;
  // A Guestit user without a restaurant membership works in the console (block B27a).
  return <Navigate to={consoleOnly(me.data) ? '/admin' : '/select-location'} replace />;
}
