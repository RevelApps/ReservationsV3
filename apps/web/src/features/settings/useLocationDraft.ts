import type { LocationSettings, UpdateLocationSettingsRequest } from '@guestit/contracts';
import { useState } from 'react';
import { api } from '../../lib/api/endpoints';
import { useScope } from '../reservations/queries';
import { useLocationSettings, useSettingsMutation } from './queries';

export type LocationDraft = UpdateLocationSettingsRequest;

/** The PUT body that keeps everything as it is: an override only where the location set one. */
export function draftOf(settings: LocationSettings): LocationDraft {
  const { locationId: _l, inherited, ...local } = settings;
  const own = <T>(v: { value: T; source: string }) => (v.source === 'location' ? v.value : null);
  return {
    ...local,
    overrides: {
      leadMinutes: own(inherited.leadMinutes),
      horizonDays: own(inherited.horizonDays),
      onlineMaxParty: own(inherited.onlineMaxParty),
      cancelHours: own(inherited.cancelHours),
      widgetStyle: own(inherited.widgetStyle),
      widgetAccent: own(inherited.widgetAccent),
      widgetHeadings: own(inherited.widgetHeadings),
      widgetCorners: own(inherited.widgetCorners),
    },
  };
}

/**
 * One draft of the location's settings (GET/PUT …/settings), shared by the
 * restaurant, bookability and widget screens: edit locally, save all at once
 * with the version last read.
 */
export function useLocationDraft() {
  const scope = useScope();
  const query = useLocationSettings();
  const [draft, setDraft] = useState<LocationDraft | null>(() => (query.data ? draftOf(query.data) : null));
  const loaded = query.data ? draftOf(query.data) : null;
  // Fresh data from the server replaces the draft (adjusting state while rendering).
  const [seen, setSeen] = useState(query.data);
  if (seen !== query.data) {
    setSeen(query.data);
    if (query.data) setDraft(draftOf(query.data));
  }
  const save = useSettingsMutation((body: LocationDraft) => api.updateLocationSettings(scope, body));
  const dirty = draft !== null && loaded !== null && JSON.stringify(draft) !== JSON.stringify(loaded);
  const update = (change: Partial<LocationDraft>) => setDraft((d) => (d ? { ...d, ...change } : d));
  const override = (change: Partial<LocationDraft['overrides']>) =>
    setDraft((d) => (d ? { ...d, overrides: { ...d.overrides, ...change } } : d));
  return {
    query,
    settings: query.data,
    draft,
    dirty,
    update,
    override,
    reset: () => loaded && setDraft(loaded),
    save: () => draft && save.mutate(draft),
    saving: save.isPending,
    error: save.error,
  };
}
