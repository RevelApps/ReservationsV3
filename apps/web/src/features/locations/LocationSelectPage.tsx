import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import { lastLocation } from '../../lib/session/browser-memory';
import { consoleRights } from '../admin/model';
import { useMe, useMyLocations } from '../../lib/session/session';
import { Alert } from '../../ui/Alert';
import { ErrorState, LoadingState } from '../../ui/States';
import { AuthLayout } from '../auth/AuthLayout';

/**
 * "Where are you working today?" (L-05; acceptance 4): only the locations
 * where the user holds a membership. One location skips the question.
 */
export function LocationSelectPage() {
  const { t } = useTranslation();
  const me = useMe();
  const { locations, pending, error, refetch } = useMyLocations(me.data);
  const last = lastLocation.get();

  useEffect(() => {
    document.title = `${t('locations.title')} · ${t('app.documentTitle')}`;
  }, [t]);

  if (pending) return <LoadingState />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const platform = consoleRights(me.data).member;
  if (locations.length === 1 && !platform) return <Navigate to={`/l/${locations[0]!.id}/reservations`} replace />;

  return (
    <AuthLayout title={t('locations.title')}>
      <h1>{t('locations.title')}</h1>
      {locations.length === 0 ? (
        <Alert tone="info">{t('locations.none')}</Alert>
      ) : (
        <>
          <p className="lead">{t('locations.intro')}</p>
          <ul className="choices" aria-label={t('locations.count', { count: locations.length })}>
            {locations.map((location) => (
              <li key={location.id}>
                <Link
                  className="choice"
                  to={`/l/${location.id}/reservations`}
                  aria-current={location.id === last ? 'true' : undefined}
                >
                  <span className="ic" aria-hidden="true">
                    {location.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="tx">
                    <span className="nm">{location.name}</span>
                    <span className="sb">{location.address.town}</span>
                  </span>
                  {location.id === last ? <span className="last">{t('locations.lastUsed')}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {platform ? (
        <p>
          <Link className="btn" to="/admin">
            {t('locations.toAdmin')}
          </Link>
        </p>
      ) : null}
    </AuthLayout>
  );
}
