import { useTranslation } from 'react-i18next';
import { ErrorState, LoadingState } from '../../ui/States';
import { InheritedRow, invalidFields, NumberInput, SaveBar, SettingRow, Switch } from './controls';
import { useLocationDraft } from './useLocationDraft';

/**
 * Bookability (block B22a; the prototype's "Boekbaarheid", SET-001, HQ-003):
 * the four values a location inherits from HQ — minimum notice, how far
 * ahead, the largest online party and the free cancellation window — each
 * "from HQ" until the location sets its own (acceptance 1); and whether a
 * larger party may send a request. The lead time is the minimum notice only
 * (register DR-73 d 1).
 */
export function OnlineDefaultsCard({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const d = useLocationDraft();
  if (d.query.isPending) return <LoadingState />;
  if (d.query.error || !d.settings || !d.draft)
    return <ErrorState error={d.query.error} onRetry={() => void d.query.refetch()} />;
  const { inherited } = d.settings;
  const o = d.draft.overrides;
  const bad = invalidFields(d.error);
  const minutes = (v: number) => t('settings.units.minutes', { count: v });
  const number =
    (key: keyof typeof o, unit: string, min: number, max: number) => (value: number, set: (n: number) => void) => (
      <NumberInput
        label={t(`settings.avail.${key}.title`)}
        value={value}
        min={min}
        max={max}
        unit={unit}
        invalid={bad.has(`overrides.${key}`)}
        disabled={readOnly}
        onChange={(n) => set(n ?? min)}
      />
    );
  return (
    <div className="edcard setcard">
      <SaveBar dirty={d.dirty} saving={d.saving} onSave={d.save} onReset={d.reset} readOnly={readOnly} />
      <div className="edtitle">
        <h2>{t('settings.avail.title')}</h2>
        <p className="meta">{t('settings.avail.meta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.avail.online')}</h3>
          <p className="sub">{t('settings.avail.onlineSub')}</p>
          <InheritedRow
            first
            title={t('settings.avail.leadMinutes.title')}
            hint={t('settings.avail.leadMinutes.hint')}
            inherited={inherited.leadMinutes}
            override={o.leadMinutes}
            onOverride={(v) => d.override({ leadMinutes: v })}
            format={minutes}
            editor={number('leadMinutes', t('settings.units.min'), 0, 10080)}
            disabled={readOnly}
          />
          <InheritedRow
            title={t('settings.avail.horizonDays.title')}
            hint={t('settings.avail.horizonDays.hint')}
            inherited={inherited.horizonDays}
            override={o.horizonDays}
            onOverride={(v) => d.override({ horizonDays: v })}
            format={(v) => t('settings.units.days', { count: v })}
            editor={number('horizonDays', t('settings.units.daysShort'), 0, 730)}
            disabled={readOnly}
          />
          <InheritedRow
            title={t('settings.avail.onlineMaxParty.title')}
            hint={t('settings.avail.onlineMaxParty.hint')}
            inherited={inherited.onlineMaxParty}
            override={o.onlineMaxParty}
            onOverride={(v) => d.override({ onlineMaxParty: v })}
            format={(v) => t('settings.units.guests', { count: v })}
            editor={number('onlineMaxParty', t('settings.units.guestsShort'), 1, 1000)}
            disabled={readOnly}
          />
          <SettingRow title={t('settings.avail.groupRequests.title')} hint={t('settings.avail.groupRequests.hint')}>
            <Switch
              label={t('settings.avail.groupRequests.title')}
              checked={d.draft.groupRequestsEnabled}
              disabled={readOnly}
              onChange={(v) => d.update({ groupRequestsEnabled: v })}
            />
          </SettingRow>
        </div>
        <div className="edsec">
          <h3>{t('settings.avail.cancel')}</h3>
          <p className="sub">{t('settings.avail.cancelSub')}</p>
          <InheritedRow
            first
            title={t('settings.avail.cancelHours.title')}
            hint={t('settings.avail.cancelHours.hint')}
            inherited={inherited.cancelHours}
            override={o.cancelHours}
            onOverride={(v) => d.override({ cancelHours: v })}
            format={(v) => t('settings.units.hours', { count: v })}
            editor={number('cancelHours', t('settings.units.hoursShort'), 0, 720)}
            disabled={readOnly}
          />
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.noSilentChanges')}</span>
      </div>
    </div>
  );
}
