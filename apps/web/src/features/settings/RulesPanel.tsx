import type { CapacitySettings, Locale, UpdateCapacitySettingsRequest } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { localeTag } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Stepper, Switch } from './controls';
import { InheritedStepper, NotYet, PartCard, PartsScreen, Row, useLocationAutosave, usePart } from './parts';
import { useSettingsKey } from './queries';
import { durationLabel } from './StayPanel';

const KEYS = ['spread', 'online', 'noshow'] as const;
type Key = (typeof KEYS)[number];

const capacityBody = (s: CapacitySettings): UpdateCapacitySettingsRequest => {
  const { locationId: _l, ...rest } = s;
  return rest;
};

/** "15" → 15; a step of whole euros keeps the cents. */
const euros = (amount: string) => Number(amount);
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2).replace(/\.00$/, '');

/**
 * Reservation rules as in the prototype v48 (FEAT-024 P8; `SCR.rules`,
 * `ruleEditor`): three parts — Spread, Online booking, No-shows and
 * cancelling — each with what is set now, and its editor beside the list.
 * Each change is saved on its own with the version (DR-161 b). HQ's
 * defaults keep their source and "Use HQ's value" (DR-72). What this version
 * does not have yet is shown as such, never as a working switch (DR-161 u).
 */
export function RulesPanel({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const scope = useScope();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const [part, setPart] = useParts();
  const loc = useLocationAutosave();
  const capacity = useQuery({
    queryKey: useSettingsKey('capacity-settings'),
    queryFn: () => api.capacitySettings(scope),
  });
  const cap = useAutosave(capacity.data ?? null);
  const service = useQuery({ queryKey: useSettingsKey('service-settings'), queryFn: () => api.serviceSettings(scope) });
  const zones = useQuery({ queryKey: useSettingsKey('zones'), queryFn: () => api.zones(scope) });
  const [lastPerSlot, setLastPerSlot] = useState(14);
  if (loc.query.isPending || capacity.isPending) return <LoadingState />;
  if (loc.query.error || capacity.error || !loc.settings || !capacity.data) {
    return (
      <ErrorState
        error={loc.query.error ?? capacity.error}
        onRetry={() => void Promise.all([loc.query.refetch(), capacity.refetch()])}
      />
    );
  }
  const s = loc.settings;
  const c = cap.latest.current ?? capacity.data;
  const inh = s.inherited;
  const go = (path: string) => navigate(`/l/${location.id}/${path}`);
  const storeCap = (patch: Partial<UpdateCapacitySettingsRequest>) =>
    void cap.save((current) =>
      api.updateCapacitySettings(scope, { ...capacityBody(current), ...patch, version: current.version }),
    );
  const guests = (n: number) => t('settings.units.guests', { count: n });
  const eur = (v: number) =>
    new Intl.NumberFormat(localeTag(locale), { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(
      v,
    );
  const perSlotTitle = t('settings.rules2.perSlot', { minutes: c.arrivalSlotMinutes });
  const stayTwo =
    service.data?.partySizeRules.find((r) => r.partySize === 2)?.maxMinutes ?? service.data?.defaultStayMinutes;
  const overbooked = (zones.data?.items ?? []).filter((z) => !z.archived && z.overbookPct > 0);

  const summary: Record<Key, string> = {
    spread:
      c.arrivalMaxPerSlot === null
        ? t('settings.rules2.sumSpreadNone')
        : t('settings.rules2.sumSpread', { count: c.arrivalMaxPerSlot, minutes: c.arrivalSlotMinutes }),
    online: t('settings.rules2.sumOnline', { lead: inh.leadMinutes.value }),
    noshow: [
      s.deposit ? t('settings.rules2.sumDeposit', { count: s.deposit.fromParty }) : t('settings.rules2.sumNoDeposit'),
      t('settings.rules2.sumCancel', { count: inh.cancelHours.value }),
    ].join(' · '),
  };
  const parts = KEYS.map((key) => ({
    key,
    name: t(`settings.rules2.${key}`),
    sub: t(`settings.rules2.${key}Sub`),
    summary: summary[key],
  }));
  const saving = loc.saving || cap.saving;
  const problem = [...loc.problem, ...cap.problem];

  const related = (title: string, body: string, path: string, first = false) => (
    <Row title={title} hint={body} first={first}>
      <button type="button" className="btn-secondary" onClick={() => go(path)}>
        {t('settings.stay2.setUp')}
      </button>
    </Row>
  );

  const body: Record<Key, React.ReactNode> = {
    spread: (
      <>
        <div className="edsec">
          <h3>
            {t('settings.rules2.s1', { title: perSlotTitle })}{' '}
            <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t('settings.rules2.s1Sub')}</p>
          <Row first title={t('settings.rules2.maxGuests')} hint={t('settings.rules2.maxGuestsHint')}>
            <Switch
              label={t('settings.rules2.maxGuests')}
              checked={c.arrivalMaxPerSlot !== null}
              disabled={readOnly}
              onChange={(on) => {
                if (!on && c.arrivalMaxPerSlot !== null) setLastPerSlot(c.arrivalMaxPerSlot);
                storeCap({ arrivalMaxPerSlot: on ? lastPerSlot : null });
              }}
            />
            {c.arrivalMaxPerSlot !== null ? (
              <Stepper
                label={t('settings.rules2.maxGuests')}
                value={c.arrivalMaxPerSlot}
                unit={guests(c.arrivalMaxPerSlot)}
                min={1}
                max={10000}
                step={2}
                disabled={readOnly}
                onChange={(v) => storeCap({ arrivalMaxPerSlot: v })}
              />
            ) : null}
          </Row>
          {/* Ours, not in v48: how long a hold keeps a table while a booking is completed (DR-04). */}
          <Row title={t('settings.rules.hold')} hint={t('settings.rules.holdHint')}>
            <Stepper
              label={t('settings.rules.hold')}
              value={c.holdMinutes}
              unit={`${c.holdMinutes} ${t('settings.units.min')}`}
              min={1}
              max={60}
              disabled={readOnly}
              onChange={(v) => storeCap({ holdMinutes: v })}
            />
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.rules2.s2')}</h3>
          <p className="sub">{t('settings.rules2.s2Sub')}</p>
          {related(
            t('settings.rules2.slots'),
            t('settings.rules2.slotsBody', { minutes: c.arrivalSlotMinutes }),
            'settings/general?part=book',
            true,
          )}
          {related(
            t('settings.rules.overbooking'),
            !c.overbookingEnabled
              ? t('settings.rules2.overOff')
              : overbooked.length
                ? overbooked.map((z) => `${z.name} ${z.overbookPct}%`).join(', ')
                : t('settings.rules2.overZero'),
            'settings/general?part=floor',
          )}
          {related(
            t('settings.arrival2.windows'),
            t('settings.rules2.windowsBody', { count: c.arrivalWindows.length }),
            'settings/arrival',
          )}
          {related(
            t('settings.stay2.title'),
            stayTwo ? t('settings.rules2.stayBody', { duration: durationLabel(t, locale, stayTwo) }) : '',
            'settings/stay',
          )}
        </div>
      </>
    ),
    online: (
      <>
        <div className="edsec">
          <h3>{t('settings.rules2.o1')}</h3>
          <p className="sub">{t('settings.rules2.o1Sub')}</p>
          <Row first title={t('settings.rules2.autoConfirm')} hint={t('settings.rules2.autoConfirmHint')}>
            <span className="pill pos">{t('settings.parts.alwaysOn')}</span>
          </Row>
          <Row title={t('settings.rules2.autoAssign')} hint={t('settings.rules2.autoAssignHint')}>
            <span className="pill pos">{t('settings.parts.alwaysOn')}</span>
          </Row>
          <Row title={t('settings.general.walkins')} hint={t('settings.general.walkinsHint')}>
            <Switch
              label={t('settings.general.walkins')}
              checked={s.walkinsEnabled}
              disabled={readOnly}
              onChange={(v) => void loc.store(() => ({ walkinsEnabled: v }))}
            />
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.rules2.o2')}</h3>
          <p className="sub">{t('settings.rules2.o2Sub')}</p>
          <InheritedStepper
            first
            title={t('settings.avail.leadMinutes.title')}
            hint={t('settings.avail.leadMinutes.hint')}
            inherited={inh.leadMinutes}
            step={30}
            min={0}
            max={10080}
            unit={(v) => `${v} ${t('settings.units.min')}`}
            disabled={readOnly}
            onOverride={(v) => void loc.override({ leadMinutes: v })}
          />
          <InheritedStepper
            title={t('settings.avail.horizonDays.title')}
            hint={t('settings.avail.horizonDays.hint')}
            inherited={inh.horizonDays}
            step={30}
            min={0}
            max={730}
            unit={(v) => t('settings.units.days', { count: v })}
            disabled={readOnly}
            onOverride={(v) => void loc.override({ horizonDays: v })}
          />
        </div>
        <div className="edsec">
          <h3>{t('settings.rules2.o3')}</h3>
          <p className="sub">{t('settings.rules2.o3Sub')}</p>
          {related(
            t('settings.rules2.largest'),
            t('settings.rules2.largestBody', { count: inh.onlineMaxParty.value }),
            'settings/general?part=book',
            true,
          )}
          {related(
            t('settings.general.wait'),
            s.waitlistEnabled
              ? t('settings.rules2.waitOn', { minutes: s.waitlistAnswerMinutes })
              : t('settings.rules2.waitOff'),
            'settings/general?part=wait',
          )}
        </div>
      </>
    ),
    noshow: (
      <>
        <div className="edsec">
          <h3>{t('settings.rules2.n1')}</h3>
          <p className="sub">{t('settings.rules2.n1Sub')}</p>
          <Row first title={t('settings.rules2.risk')} hint={t('settings.rules2.riskHint')}>
            <NotYet />
          </Row>
          <Row title={t('settings.rules2.depositFrom')} hint={t('settings.general.depositHint')}>
            <Switch
              label={t('settings.general.deposit')}
              checked={s.deposit !== null}
              disabled={readOnly}
              onChange={(v) =>
                void loc.store(() => ({ deposit: v ? { fromParty: 8, perGuest: '15', currency: 'EUR' } : null }))
              }
            />
            {s.deposit ? (
              <Stepper
                label={t('settings.rules2.depositFrom')}
                value={s.deposit.fromParty}
                unit={guests(s.deposit.fromParty)}
                min={1}
                max={1000}
                disabled={readOnly}
                onChange={(v) => void loc.store((b) => ({ deposit: { ...b.deposit!, fromParty: v } }))}
              />
            ) : null}
          </Row>
          {s.deposit ? (
            <Row title={t('settings.rules2.depositPer')}>
              <Stepper
                label={t('settings.rules2.depositPer')}
                value={euros(s.deposit.perGuest)}
                unit={eur(euros(s.deposit.perGuest))}
                min={0}
                max={10000}
                step={5}
                disabled={readOnly}
                onChange={(v) => void loc.store((b) => ({ deposit: { ...b.deposit!, perGuest: money(v) } }))}
              />
            </Row>
          ) : null}
        </div>
        <div className="edsec">
          <h3>{t('settings.rules2.n2')}</h3>
          <p className="sub">{t('settings.rules2.n2Sub')}</p>
          <InheritedStepper
            first
            title={t('settings.avail.cancelHours.title')}
            hint={t('settings.avail.cancelHours.hint')}
            inherited={inh.cancelHours}
            step={2}
            min={0}
            max={720}
            unit={(v) => t('settings.rules2.hoursAhead', { count: v })}
            disabled={readOnly}
            onOverride={(v) => void loc.override({ cancelHours: v })}
          />
          {/* ZC item 1: after the deadline the guest may still cancel online; marked "late", never charged. */}
          <Row title={t('settings.rules2.lateCancel')} hint={t('settings.rules2.lateCancelHint')}>
            <Switch
              label={t('settings.rules2.lateCancel')}
              checked={s.lateCancelOnline ?? false}
              disabled={readOnly}
              onChange={(v) => void loc.store(() => ({ lateCancelOnline: v }))}
            />
          </Row>
          {/* ZC item 3: changing online may have its own window (Zenchef: until 1 hour before). */}
          <Row title={t('settings.rules2.changeHours')} hint={t('settings.rules2.changeHoursHint')}>
            <Switch
              label={t('settings.rules2.changeHoursOwn')}
              checked={s.changeHours != null}
              disabled={readOnly}
              onChange={(v) => void loc.store(() => ({ changeHours: v ? inh.cancelHours.value : null }))}
            />
            {s.changeHours != null ? (
              <Stepper
                label={t('settings.rules2.changeHours')}
                value={s.changeHours}
                unit={t('settings.rules2.hoursAhead', { count: s.changeHours })}
                min={0}
                max={720}
                disabled={readOnly}
                onChange={(v) => void loc.store(() => ({ changeHours: v }))}
              />
            ) : null}
          </Row>
          <Row
            title={t('settings.general.noShowFee')}
            hint={
              s.noShowFee
                ? t('settings.rules2.feeExample', {
                    fee: eur(euros(s.noShowFee.perGuest)),
                    total: eur(4 * euros(s.noShowFee.perGuest)),
                  })
                : t('settings.general.noShowFeeHint')
            }
          >
            <Switch
              label={t('settings.general.noShowFee')}
              checked={s.noShowFee !== null}
              disabled={readOnly}
              onChange={(v) => void loc.store(() => ({ noShowFee: v ? { perGuest: '20', currency: 'EUR' } : null }))}
            />
            {s.noShowFee ? (
              <Stepper
                label={t('settings.general.noShowFee')}
                value={euros(s.noShowFee.perGuest)}
                unit={eur(euros(s.noShowFee.perGuest))}
                min={0}
                max={10000}
                step={5}
                disabled={readOnly}
                onChange={(v) => void loc.store((b) => ({ noShowFee: { ...b.noShowFee!, perGuest: money(v) } }))}
              />
            ) : null}
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.rules2.n3')}</h3>
          <p className="sub">{t('settings.rules2.n3Sub')}</p>
          <Row first title="Mollie · Pay.nl · Adyen" hint={t('settings.rules2.providerBody')}>
            <NotYet />
          </Row>
        </div>
      </>
    ),
  };

  return (
    <PartsScreen
      title={t('settings.rules2.title')}
      sub={t('settings.rules2.sub')}
      guide={t('settings.rules2.guide')}
      parts={parts}
      selected={part}
      onSelect={setPart}
    >
      <PartCard
        title={t(`settings.rules2.${part}`)}
        meta={summary[part]}
        saving={saving}
        problem={problem}
        foot={
          <>
            <button type="button" className="btn-secondary" onClick={() => go('settings/widget')}>
              <Icon name="globe" /> {t('settings.rules2.effect')}
            </button>
            <span className="mtd">{t('settings.avail2.allZones')}</span>
          </>
        }
      >
        {body[part]}
      </PartCard>
    </PartsScreen>
  );
}

function useParts() {
  return usePart(KEYS);
}
