import type { Location, Me } from '@guestit/contracts';
import { createContext, type ReactNode, useContext, useEffect } from 'react';
import { useParams } from 'react-router';
import { lastLocation } from '../lib/session/browser-memory';
import { useMe, useMyLocations } from '../lib/session/session';
import { ErrorState, LoadingState } from '../ui/States';
import { NotFoundPage } from '../features/system/NotFoundPage';

interface Current {
  me: Me;
  location: Location;
  locations: Location[];
}

const CurrentContext = createContext<Current | null>(null);

/**
 * `/l/:locationId/*`: the location must be one of the user's (acceptance 4).
 * Anything else answers "not found", as the API does (out of scope → 404).
 */
export function LocationGate({ children }: { children: ReactNode }) {
  const { locationId } = useParams();
  const me = useMe();
  const { locations, pending, error, refetch } = useMyLocations(me.data);
  const location = locations.find((l) => l.id === locationId);

  useEffect(() => {
    if (location) lastLocation.set(location.id);
  }, [location]);

  if (pending || !me.data) return <LoadingState />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (!location) return <NotFoundPage />;
  return <CurrentContext.Provider value={{ me: me.data, location, locations }}>{children}</CurrentContext.Provider>;
}

export function useCurrent(): Current {
  const current = useContext(CurrentContext);
  if (!current) throw new Error('useCurrent outside LocationGate');
  return current;
}
