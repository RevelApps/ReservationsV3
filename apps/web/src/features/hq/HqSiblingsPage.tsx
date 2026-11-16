import type { SiblingLinks } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { useHqCan } from '../../lib/session/permissions';
import { ErrorState, LoadingState } from '../../ui/States';
import { SaveBar, SettingRow, Switch } from '../settings/controls';
import { useSettingsMutation } from '../settings/queries';

interface Draft {
  enabled: boolean;
  hidden: string[];
}

const draftOf = (links: SiblingLinks): Draft => ({
  enabled: links.enabled,
  hidden: links.locations.filter((l) => !l.shown).map((l) => l.locationId),
});

/**
 * HQ → Sibling links (block B22c; HQ-007; register DR-75 d): whether the
 * public booking page suggests the organisation's other locations, and
 * which locations are suggested. The public page shows them from block B37.
 */
export function HqSiblingsPage() {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const organisationId = location.organisationId;
  const readOnly = !useHqCan()('settings.modify');
  const query = useQuery({
    queryKey: ['settings', 'org', organisationId, 'siblings'],
    queryFn: () => api.siblingLinks(organisationId),
  });
  const [draft, setDraft] = useState<Draft | null>(() => (query.data ? draftOf(query.data) : null));
  // Fresh data from the server replaces the draft (adjusting state while rendering).
  const [seen, setSeen] = useState(query.data);
  if (seen !== query.data) {
    setSeen(query.data);
    if (query.data) setDraft(draftOf(query.data));
  }
  const save = useSettingsMutation((body: Draft) =>
    api.saveSiblingLinks(organisationId, { ...body, version: query.data!.version }),
  );
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data || !draft)
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(query.data));
  const toggle = (id: string, shown: boolean) =>
    setDraft({ ...draft, hidden: shown ? draft.hidden.filter((h) => h !== id) : [...draft.hidden, id] });
  return (
    <div className="resscreen">
      <div className="screenhead">
        <div>
          <h1>{t('hq.siblings.title')}</h1>
          <p className="sub">{t('hq.siblings.sub')}</p>
        </div>
      </div>
      <div className="setstack">
        <div className="edcard setcard">
          <SaveBar
            dirty={dirty}
            saving={save.isPending}
            onSave={() => save.mutate(draft)}
            onReset={() => setDraft(draftOf(query.data))}
            readOnly={readOnly}
          />
          <div className="pbody">
            <div className="edsec">
              <SettingRow first title={t('hq.siblings.enabled')} hint={t('hq.siblings.enabledHint')}>
                <Switch
                  label={t('hq.siblings.enabled')}
                  checked={draft.enabled}
                  disabled={readOnly}
                  onChange={(enabled) => setDraft({ ...draft, enabled })}
                />
              </SettingRow>
            </div>
            <div className="edsec">
              <h3>{t('hq.siblings.locations')}</h3>
              {query.data.locations.length < 2 ? <p className="empty-note">{t('hq.siblings.single')}</p> : null}
              {query.data.locations.map((l, i) => {
                const shown = !draft.hidden.includes(l.locationId);
                return (
                  <SettingRow key={l.locationId} first={i === 0} title={l.name} hint={l.town}>
                    <Switch
                      label={t('hq.siblings.shown', { name: l.name })}
                      checked={shown}
                      disabled={readOnly || !draft.enabled}
                      onChange={(next) => toggle(l.locationId, next)}
                    />
                  </SettingRow>
                );
              })}
            </div>
            <p className="meta">{t('hq.siblings.publicNote')}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
