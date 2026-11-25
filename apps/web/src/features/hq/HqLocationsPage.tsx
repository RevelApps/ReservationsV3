import type { CreateLocationRequest, Location, UpdateLocationRequest } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useHqCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { PhoneField } from '../../ui/PhoneField';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useSubmitKey } from '../reservations/queries';
import { invalidFields, SaveBar, SettingRow, TextInput } from '../settings/controls';
import { stackTable } from '../../ui/stackTable';

/** The zones offered for a new location; the server accepts any IANA zone. */
const ZONES = ['Europe/Amsterdam', 'Europe/Brussels', 'Europe/Berlin', 'Europe/London', 'Europe/Paris'];

type Draft = CreateLocationRequest & { version?: number };

const blank = (): Draft => ({
  name: '',
  slug: '',
  publicSlug: '',
  timezone: 'Europe/Amsterdam',
  address: { line: null, postalCode: null, town: '', country: 'NL' },
  phone: null,
  email: null,
});

const draftOf = (l: Location): Draft => ({
  name: l.name,
  slug: l.slug,
  publicSlug: l.publicSlug,
  timezone: l.timezone,
  address: { line: l.address.line, postalCode: l.address.postalCode, town: l.address.town, country: l.address.country },
  phone: l.phone,
  email: l.email,
  version: l.version,
});

/**
 * HQ → Locations (block B22c; register DR-75 e): the organisation's
 * locations, a new one, and the details of one, through the block B04
 * routes. The time zone and the public address are fixed once a location
 * exists (bookings and public links depend on them). Archiving is not here
 * yet (open item of DR-75).
 */
export function HqLocationsPage() {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const organisationId = location.organisationId;
  const can = useHqCan();
  const list = useQuery({ queryKey: ['locations', organisationId], queryFn: () => api.locations(organisationId) });
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  if (list.isPending) return <LoadingState />;
  if (list.error || !list.data) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  const items = [...list.data.items].sort((a, b) => a.name.localeCompare(b.name));
  const chosen = selected && selected !== 'new' ? items.find((l) => l.id === selected) : undefined;
  return (
    <div className="resscreen">
      <div className="screenhead">
        <div>
          <h1>{t('hq.locations.title')}</h1>
          <p className="sub">{t('hq.locations.sub')}</p>
        </div>
        {can('location.manage') ? (
          <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
            <Icon name="plus" />
            {t('hq.locations.new')}
          </button>
        ) : null}
      </div>
      <div className="setstack">
        <div className="edcard setcard">
          <table className="tbl rowcards" ref={stackTable} aria-label={t('hq.locations.title')}>
            <thead>
              <tr>
                <th>{t('settings.general.name')}</th>
                <th>{t('settings.general.town')}</th>
                <th>{t('settings.general.publicSlug')}</th>
                <th>{t('settings.general.timezone')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((l) => (
                <tr key={l.id} aria-selected={l.id === selected}>
                  <td>
                    <button type="button" className="btn-text" onClick={() => setSelected(l.id)}>
                      {l.name}
                    </button>
                  </td>
                  <td>{l.address.town}</td>
                  <td className="mono">{l.publicSlug}</td>
                  <td className="mono">{l.timezone}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {selected === 'new' ? (
          <LocationForm key="new" organisationId={organisationId} onDone={(id) => setSelected(id)} />
        ) : chosen ? (
          <LocationForm
            key={`${chosen.id}:${chosen.version}`}
            organisationId={organisationId}
            existing={chosen}
            readOnly={!can('location.manage')}
            onDone={(id) => setSelected(id)}
          />
        ) : null}
      </div>
    </div>
  );
}

function LocationForm({
  organisationId,
  existing,
  readOnly = false,
  onDone,
}: {
  organisationId: string;
  existing?: Location;
  readOnly?: boolean;
  onDone: (id: string) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const initial = existing ? draftOf(existing) : blank();
  const [draft, setDraft] = useState<Draft>(initial);
  // One Idempotency-Key per submit: a double click creates one location (BUILD-PLAN, block B17).
  const submit = useSubmitKey();
  const save = useMutation({
    mutationFn: (body: Draft) =>
      existing
        ? api.updateLocation({ organisationId, locationId: existing.id }, body as UpdateLocationRequest)
        : api.createLocation(organisationId, body, { idempotencyKey: submit.current() }),
    onSuccess: async (saved) => {
      submit.renew();
      await queryClient.invalidateQueries({ queryKey: ['locations', organisationId] });
      await queryClient.invalidateQueries({ queryKey: ['hq', organisationId] });
      toast.show(existing ? t('settings.saved') : t('hq.locations.created', { name: saved.name }));
      onDone(saved.id);
    },
    onError: async (error) => {
      submit.renew();
      if (isCode(error, 'VALIDATION_FAILED')) return;
      if (isCode(error, 'STALE_VERSION'))
        await queryClient.invalidateQueries({ queryKey: ['locations', organisationId] });
      const known = ['LOCATION_SLUG_TAKEN', 'PUBLIC_SLUG_TAKEN', 'STALE_VERSION'].find((code) => isCode(error, code));
      toast.show(known ? t(`hq.locations.errors.${known}`) : t(errorKey(error)));
    },
  });
  const bad = invalidFields(save.error);
  const taken = (code: string) => isCode(save.error, code);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const set = (change: Partial<Draft>) => setDraft({ ...draft, ...change });
  const setAddress = (change: Partial<Draft['address']>) =>
    setDraft({ ...draft, address: { ...draft.address, ...change } });
  const nullable = (v: string) => (v.trim() === '' ? null : v);
  const fixed = Boolean(existing) || readOnly;
  // Linked to the restaurant system: it owns name, address and phone (block B34; DR-98 b).
  const owned = existing?.externallyOwned ?? false;
  return (
    <div className="edcard setcard">
      <SaveBar
        dirty={dirty}
        saving={save.isPending}
        onSave={() => submit.once(() => save.mutateAsync(draft))}
        onReset={() => setDraft(initial)}
        readOnly={readOnly}
      />
      <div className="edtitle">
        <h2>{existing ? existing.name : t('hq.locations.new')}</h2>
        <p className="meta">{existing ? t('hq.locations.editMeta') : t('hq.locations.newMeta')}</p>
      </div>
      <div className="pbody">
        {owned ? (
          <div className="secguide" role="note">
            {t('settings.general.externallyOwned')}
          </div>
        ) : null}
        <div className="edsec setgrid">
          <TextInput
            label={t('settings.general.name')}
            value={draft.name}
            required
            maxLength={200}
            disabled={readOnly || owned}
            invalid={bad.has('name')}
            onChange={(v) => set({ name: v })}
          />
          <TextInput
            label={t('hq.locations.slug')}
            value={draft.slug}
            required
            maxLength={63}
            disabled={readOnly}
            invalid={bad.has('slug') || taken('LOCATION_SLUG_TAKEN')}
            onChange={(v) => set({ slug: v.toLowerCase() })}
          />
          <TextInput
            label={t('settings.general.town')}
            value={draft.address.town}
            required
            disabled={readOnly || owned}
            invalid={bad.has('address.town')}
            onChange={(v) => setAddress({ town: v })}
          />
          <TextInput
            label={t('settings.general.line')}
            value={draft.address.line ?? ''}
            disabled={readOnly || owned}
            invalid={bad.has('address.line')}
            onChange={(v) => setAddress({ line: nullable(v) })}
          />
          <TextInput
            label={t('settings.general.postalCode')}
            value={draft.address.postalCode ?? ''}
            disabled={readOnly || owned}
            invalid={bad.has('address.postalCode')}
            onChange={(v) => setAddress({ postalCode: nullable(v) })}
          />
          <TextInput
            label={t('hq.locations.country')}
            value={draft.address.country}
            required
            maxLength={2}
            disabled={readOnly}
            invalid={bad.has('address.country')}
            onChange={(v) => setAddress({ country: v.toUpperCase() })}
          />
          <PhoneField
            label={t('settings.general.phone')}
            value={draft.phone ?? ''}
            defaultCountry={draft.address.country}
            disabled={readOnly || owned}
            invalid={bad.has('phone')}
            onChange={(v) => set({ phone: nullable(v) })}
          />
          <TextInput
            label={t('settings.general.email')}
            type="email"
            value={draft.email ?? ''}
            disabled={readOnly}
            invalid={bad.has('email')}
            onChange={(v) => set({ email: nullable(v) })}
          />
        </div>
        <div className="edsec">
          {fixed ? (
            <>
              <SettingRow first title={t('settings.general.publicSlug')} hint={t('settings.general.publicSlugHint')}>
                <code className="mono">{draft.publicSlug}</code>
              </SettingRow>
              <SettingRow title={t('settings.general.timezone')}>
                <span className="mono">{draft.timezone}</span>
              </SettingRow>
            </>
          ) : (
            <div className="setgrid">
              <TextInput
                label={t('settings.general.publicSlug')}
                value={draft.publicSlug}
                required
                maxLength={63}
                invalid={bad.has('publicSlug') || taken('PUBLIC_SLUG_TAKEN')}
                onChange={(v) => set({ publicSlug: v.toLowerCase() })}
              />
              <div className="field">
                <label htmlFor="hq-new-zone">{t('settings.general.timezone')}</label>
                <select
                  id="hq-new-zone"
                  className="selin"
                  value={draft.timezone}
                  onChange={(e) => set({ timezone: e.target.value })}
                >
                  {ZONES.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
