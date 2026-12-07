import { SUPPORTED_LOCALES, type Location, type UpdateLocationRequest } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, NumberInput, SaveBar, SettingRow, Switch, TextInput } from './controls';
import { useSettingsKey, useSettingsMutation } from './queries';
import { useLocationDraft } from './useLocationDraft';
import { PhoneField } from '../../ui/PhoneField';

function detailsOf(location: Location): UpdateLocationRequest {
  return {
    name: location.name,
    slug: location.slug,
    publicSlug: location.publicSlug,
    timezone: location.timezone,
    address: {
      line: location.address.line,
      postalCode: location.address.postalCode,
      town: location.address.town,
      country: location.address.country,
    },
    phone: location.phone,
    email: location.email,
    defaultLanguage: location.defaultLanguage,
    version: location.version,
  };
}

/**
 * Restaurant details (block B22a; the prototype's "Restaurantgegevens"): the
 * restaurant's own details (location.manage; read only without it, register
 * DR-73 d 3), and its local rules for the waitlist, walk-ins, the no-show fee
 * and the deposit — amounts only, never charged (decision B19).
 */
export function GeneralPanel({ readOnly }: { readOnly: boolean }) {
  return (
    <div className="setstack">
      <DetailsCard />
      <RulesCard readOnly={readOnly} />
    </div>
  );
}

function DetailsCard() {
  const { t } = useTranslation();
  const scope = useScope();
  const can = useCan();
  const readOnly = !can('location.manage');
  const query = useQuery({ queryKey: useSettingsKey('location-details'), queryFn: () => api.location(scope) });
  const [draft, setDraft] = useState<UpdateLocationRequest | null>(() => (query.data ? detailsOf(query.data) : null));
  // Fresh data from the server replaces the draft (adjusting state while rendering).
  const [seen, setSeen] = useState(query.data);
  if (seen !== query.data) {
    setSeen(query.data);
    if (query.data) setDraft(detailsOf(query.data));
  }
  const save = useSettingsMutation((body: UpdateLocationRequest) => api.updateLocation(scope, body));
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data || !draft)
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const dirty = JSON.stringify(draft) !== JSON.stringify(detailsOf(query.data));
  const bad = invalidFields(save.error);
  const set = (change: Partial<UpdateLocationRequest>) => setDraft({ ...draft, ...change });
  const setAddress = (change: Partial<UpdateLocationRequest['address']>) =>
    setDraft({ ...draft, address: { ...draft.address, ...change } });
  const nullable = (v: string) => (v.trim() === '' ? null : v);
  // While linked to the restaurant system, it owns name, address and phone (block B34; DR-98 b).
  const owned = query.data.externallyOwned;
  return (
    <div className="edcard setcard">
      <SaveBar
        dirty={dirty}
        saving={save.isPending}
        onSave={() => save.mutate(draft)}
        onReset={() => setDraft(detailsOf(query.data))}
        readOnly={readOnly}
      />
      <div className="edtitle">
        <h2>{t('settings.general.details')}</h2>
        <p className="meta">{t('settings.general.detailsMeta')}</p>
      </div>
      <div className="pbody">
        {owned ? (
          <div className="secguide" role="note" data-testid="externally-owned">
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
            label={t('settings.general.town')}
            value={draft.address.town}
            required
            disabled={readOnly || owned}
            invalid={bad.has('address.town')}
            onChange={(v) => setAddress({ town: v })}
          />
        </div>
        <div className="edsec">
          <SettingRow first title={t('settings.general.publicSlug')} hint={t('settings.general.publicSlugHint')}>
            <code className="mono">{draft.publicSlug}</code>
          </SettingRow>
          <SettingRow title={t('settings.general.timezone')}>
            <span className="mono">{draft.timezone}</span>
          </SettingRow>
          {/* FEAT-019: the first language of new staff and of the guest pages. */}
          <SettingRow title={t('settings.general.defaultLanguage')} hint={t('settings.general.defaultLanguageHint')}>
            <span className="seg" role="group" aria-label={t('settings.general.defaultLanguage')}>
              {SUPPORTED_LOCALES.map((l) => (
                <button
                  key={l}
                  type="button"
                  lang={l}
                  aria-pressed={(draft.defaultLanguage ?? 'nl') === l}
                  disabled={readOnly}
                  onClick={() => set({ defaultLanguage: l })}
                >
                  {t(`language.${l}`)}
                </button>
              ))}
            </span>
          </SettingRow>
          {owned || query.data.vatNumber || query.data.cocNumber ? (
            <>
              <SettingRow title={t('settings.general.vat')}>
                <span className="mono">{query.data.vatNumber ?? '—'}</span>
              </SettingRow>
              <SettingRow title={t('settings.general.coc')}>
                <span className="mono">{query.data.cocNumber ?? '—'}</span>
              </SettingRow>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function RulesCard({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const d = useLocationDraft();
  if (d.query.isPending) return <LoadingState />;
  if (d.query.error || !d.draft) return <ErrorState error={d.query.error} onRetry={() => void d.query.refetch()} />;
  const draft = d.draft;
  const bad = invalidFields(d.error);
  const amount = (v: string) => v.replace(',', '.').trim();
  return (
    <div className="edcard setcard">
      <SaveBar dirty={d.dirty} saving={d.saving} onSave={d.save} onReset={d.reset} readOnly={readOnly} />
      <div className="edtitle">
        <h2>{t('settings.general.service')}</h2>
        <p className="meta">{t('settings.general.serviceMeta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.general.wait')}</h3>
          <SettingRow
            first
            title={t('settings.general.waitlistEnabled')}
            hint={t('settings.general.waitlistEnabledHint')}
          >
            <Switch
              label={t('settings.general.waitlistEnabled')}
              checked={draft.waitlistEnabled}
              disabled={readOnly}
              onChange={(v) => d.update({ waitlistEnabled: v })}
            />
          </SettingRow>
          <SettingRow title={t('settings.general.quoted')} hint={t('settings.general.quotedHint')}>
            <NumberInput
              label={t('settings.general.quoted')}
              value={draft.waitlistQuotedMinutes}
              min={1}
              max={240}
              unit={t('settings.units.min')}
              disabled={readOnly}
              invalid={bad.has('waitlistQuotedMinutes')}
              onChange={(v) => d.update({ waitlistQuotedMinutes: v })}
            />
          </SettingRow>
          <SettingRow title={t('settings.general.answer')} hint={t('settings.general.answerHint')}>
            <NumberInput
              label={t('settings.general.answer')}
              value={draft.waitlistAnswerMinutes}
              min={1}
              max={120}
              unit={t('settings.units.min')}
              disabled={readOnly}
              invalid={bad.has('waitlistAnswerMinutes')}
              onChange={(v) => d.update({ waitlistAnswerMinutes: v ?? 15 })}
            />
          </SettingRow>
          <SettingRow title={t('settings.general.walkins')} hint={t('settings.general.walkinsHint')}>
            <Switch
              label={t('settings.general.walkins')}
              checked={draft.walkinsEnabled}
              disabled={readOnly}
              onChange={(v) => d.update({ walkinsEnabled: v })}
            />
          </SettingRow>
        </div>
        <div className="edsec">
          <h3>{t('settings.general.money')}</h3>
          <p className="sub">{t('settings.general.moneySub')}</p>
          <SettingRow first title={t('settings.general.noShowFee')} hint={t('settings.general.noShowFeeHint')}>
            <Switch
              label={t('settings.general.noShowFee')}
              checked={draft.noShowFee !== null}
              disabled={readOnly}
              onChange={(v) => d.update({ noShowFee: v ? { perGuest: '20', currency: 'EUR' } : null })}
            />
            {draft.noShowFee ? (
              <span className="numin">
                <input
                  className={`selin${bad.has('noShowFee.perGuest') ? ' bad' : ''}`}
                  inputMode="decimal"
                  aria-label={t('settings.general.perGuest')}
                  value={draft.noShowFee.perGuest}
                  disabled={readOnly}
                  onChange={(e) => d.update({ noShowFee: { ...draft.noShowFee!, perGuest: amount(e.target.value) } })}
                />
                <span className="unit">{t('settings.general.eurPerGuest')}</span>
              </span>
            ) : null}
          </SettingRow>
          <SettingRow title={t('settings.general.deposit')} hint={t('settings.general.depositHint')}>
            <Switch
              label={t('settings.general.deposit')}
              checked={draft.deposit !== null}
              disabled={readOnly}
              onChange={(v) => d.update({ deposit: v ? { fromParty: 8, perGuest: '15', currency: 'EUR' } : null })}
            />
          </SettingRow>
          {draft.deposit ? (
            <SettingRow title={t('settings.general.depositFrom')}>
              <NumberInput
                label={t('settings.general.depositFrom')}
                value={draft.deposit.fromParty}
                min={1}
                max={1000}
                unit={t('settings.units.guestsShort')}
                disabled={readOnly}
                invalid={bad.has('deposit.fromParty')}
                onChange={(v) => d.update({ deposit: { ...draft.deposit!, fromParty: v ?? 1 } })}
              />
              <span className="numin">
                <input
                  className={`selin${bad.has('deposit.perGuest') ? ' bad' : ''}`}
                  inputMode="decimal"
                  aria-label={t('settings.general.depositPerGuest')}
                  value={draft.deposit.perGuest}
                  disabled={readOnly}
                  onChange={(e) => d.update({ deposit: { ...draft.deposit!, perGuest: amount(e.target.value) } })}
                />
                <span className="unit">{t('settings.general.eurPerGuest')}</span>
              </span>
            </SettingRow>
          ) : null}
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.general.neverCharged')}</span>
      </div>
    </div>
  );
}
