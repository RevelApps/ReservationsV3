import {
  SUPPORTED_LOCALES,
  type CapacitySettings,
  type Location,
  type ServiceSettings,
  type UpdateCapacitySettingsRequest,
  type UpdateLocationRequest,
  type UpdateServiceSettingsRequest,
  type Zone,
} from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { useCan } from '../../lib/session/permissions';
import { PhoneField } from '../../ui/PhoneField';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { DownloadData } from '../hq/DownloadData';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Switch } from './controls';
import { Choice, InheritedStepper, NotYet, PartCard, PartsScreen, Row, useLocationAutosave, usePart } from './parts';
import { useSettingsKey, useSetupSteps, useStaff } from './queries';
import { OpeningHoursEditor } from './OpeningHoursEditor';
import { SETUP_STEP_LOOK } from './SetupPanel';

const KEYS = ['venue', 'guestHours', 'wait', 'msg', 'book', 'floor', 'users', 'plan', 'setupg', 'privacy'] as const;
type Key = (typeof KEYS)[number];
/** Decision B9: guest data is kept 60 months after the last visit, then anonymised. */
const RETENTION_MONTHS = 60;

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
    hidePhoneInGuestMessages: location.hidePhoneInGuestMessages,
    version: location.version,
  };
}
const capacityBody = (s: CapacitySettings): UpdateCapacitySettingsRequest => {
  const { locationId: _l, ...rest } = s;
  return rest;
};
const serviceBody = (s: ServiceSettings): UpdateServiceSettingsRequest => {
  const { locationId: _l, ...rest } = s;
  return rest;
};

/**
 * General as in the prototype v48 (FEAT-024 P8; `SCR.general`, `genEditor`):
 * nine parts with what is set now, and the chosen part's editor beside the
 * list. Each change is saved on its own with the version (DR-161 b); text is
 * saved when the field is left. The restaurant's own details need
 * location.manage (DR-73 d 3); while the restaurant system owns them they
 * are read only (block B34). A setting this version does not have is shown
 * as such (DR-161 u); deposits and fees are amounts only, never charged
 * (decision B19).
 */
export function GeneralPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const can = useCan();
  const toast = useToast();
  const navigate = useNavigate();
  const { location: current } = useCurrent();
  const [part, setPart] = usePart(KEYS);
  const loc = useLocationAutosave();
  const details = useQuery({ queryKey: useSettingsKey('location-details'), queryFn: () => api.location(scope) });
  const det = useAutosave(details.data ?? null);
  const capacity = useQuery({
    queryKey: useSettingsKey('capacity-settings'),
    queryFn: () => api.capacitySettings(scope),
  });
  const cap = useAutosave(capacity.data ?? null);
  const service = useQuery({ queryKey: useSettingsKey('service-settings'), queryFn: () => api.serviceSettings(scope) });
  const svc = useAutosave(service.data ?? null);
  const zones = useQuery({ queryKey: useSettingsKey('zones'), queryFn: () => api.zones(scope) });
  const tables = useQuery({ queryKey: useSettingsKey('tables'), queryFn: () => api.tables(scope) });
  const staff = useStaff();
  const setup = useSetupSteps();
  const pending = loc.query.isPending || details.isPending || capacity.isPending || service.isPending;
  if (pending) return <LoadingState />;
  const failed = loc.query.error ?? details.error ?? capacity.error ?? service.error;
  if (failed || !loc.settings || !details.data || !capacity.data || !service.data) {
    return (
      <ErrorState
        error={failed}
        onRetry={() =>
          void Promise.all([loc.query.refetch(), details.refetch(), capacity.refetch(), service.refetch()])
        }
      />
    );
  }
  const s = loc.settings;
  const d = det.latest.current ?? details.data;
  const c = cap.latest.current ?? capacity.data;
  const sv = svc.latest.current ?? service.data;
  const go = (path: string) => navigate(`/l/${current.id}/${path}`);
  const minutes = (n: number) => t('settings.units.minutes', { count: n });
  const liveZones = (zones.data?.items ?? []).filter((z) => !z.archived);
  const seatsOf = (zone: Zone) =>
    (tables.data?.items ?? []).filter((x) => !x.archived && x.zoneId === zone.id).reduce((n, x) => n + x.seats, 0);
  const activeStaff = (staff.data?.items ?? []).filter((m) => m.status === 'active').length;
  // FEAT-024 P10 (DR-161 ad): the five setup steps as the server keeps them.
  const steps = (setup.data?.items ?? []).map((x) => ({ ...x, path: SETUP_STEP_LOOK[x.key].path }));
  const stepsDone = setup.data?.done ?? 0;
  const overbooked = liveZones.filter((z) => z.overbookPct > 0);

  const storeDetails = (patch: Partial<UpdateLocationRequest>) =>
    void det.save((now) => api.updateLocation(scope, { ...detailsOf(now), ...patch, version: now.version }));
  const storeCap = (patch: Partial<UpdateCapacitySettingsRequest>) =>
    void cap.save((now) => api.updateCapacitySettings(scope, { ...capacityBody(now), ...patch, version: now.version }));
  const storeSvc = (patch: Partial<UpdateServiceSettingsRequest>) =>
    void svc.save((now) => api.updateServiceSettings(scope, { ...serviceBody(now), ...patch, version: now.version }));

  const summary: Record<Key, string> = {
    venue: [d.name, d.address.town].filter(Boolean).join(' · '),
    guestHours: d.openingHours.length
      ? t('settings.general2.sumGuestHours', { count: new Set(d.openingHours.map((b) => b.weekday)).size })
      : t('settings.general2.sumGuestHoursNone'),
    wait: s.waitlistEnabled
      ? t('settings.general2.sumWaitOn', { minutes: s.waitlistAnswerMinutes })
      : t('settings.general2.off'),
    msg: s.smsEnabled ? t('settings.general2.sumSms') : t('settings.general2.sumEmail'),
    book: t('settings.general2.sumBook', { minutes: c.arrivalSlotMinutes, count: s.inherited.onlineMaxParty.value }),
    floor: [
      c.overbookingEnabled
        ? t('settings.general2.sumOverOn', {
            zones: overbooked.map((z) => `${z.name} ${z.overbookPct}%`).join(', ') || '0%',
          })
        : t('settings.general2.sumOverOff'),
      sv.autoCheckoutMinutes
        ? t('settings.general2.sumCheckout', { minutes: sv.autoCheckoutMinutes })
        : t('settings.general2.sumCheckoutOff'),
    ].join(' · '),
    users: t('settings.general2.sumUsers', { count: activeStaff }),
    plan: t('settings.general2.sumPlan'),
    setupg: t('settings.general2.sumSetup', { done: stepsDone, total: setup.data?.total ?? 5 }),
    privacy: t('settings.general2.sumPrivacy', { count: RETENTION_MONTHS }),
  };
  const parts = KEYS.map((key) => ({
    key,
    name: t(`settings.general2.${key}`),
    sub: t(`settings.general2.${key}Sub`),
    summary: summary[key],
  }));

  const body: Record<Key, React.ReactNode> = {
    venue: (
      <Venue
        location={d}
        readOnly={!can('location.manage')}
        onSave={storeDetails}
        onLanguage={(l) => storeDetails({ defaultLanguage: l })}
      />
    ),
    // DR-191 (2): shown to guests only; when guests can book stays with the services.
    guestHours: (
      <OpeningHoursEditor
        value={d.openingHours}
        readOnly={!can('location.manage')}
        onSave={(blocks) => storeDetails({ openingHours: blocks })}
      />
    ),
    wait: (
      <>
        <div className="edsec">
          <h3>{t('settings.general2.w1')}</h3>
          <p className="sub">{t('settings.general2.w1Sub')}</p>
          <Row first title={t('settings.general2.waitlist')} hint={t('settings.general.waitlistEnabledHint')}>
            <Switch
              label={t('settings.general2.waitlist')}
              checked={s.waitlistEnabled}
              disabled={readOnly}
              onChange={(v) => void loc.store(() => ({ waitlistEnabled: v }))}
            />
          </Row>
          <Row title={t('settings.general2.quoted')} hint={t('settings.general2.quotedHint')}>
            <Choice<number | 'none'>
              label={t('settings.general2.quoted')}
              value={s.waitlistQuotedMinutes ?? 'none'}
              options={['none', 15, 30, 45, 60]}
              disabled={readOnly}
              format={(v) => (v === 'none' ? t('settings.general2.dontMention') : minutes(v))}
              onChange={(v) => void loc.store(() => ({ waitlistQuotedMinutes: v === 'none' ? null : v }))}
            />
          </Row>
          <Row title={t('settings.general2.maxParties')} hint={t('settings.general2.maxPartiesHint')}>
            <Choice<number | 'none'>
              label={t('settings.general2.maxParties')}
              value={s.waitlistMaxParties ?? 'none'}
              options={['none', 10, 20, 30, 50]}
              disabled={readOnly}
              format={(v) =>
                v === 'none' ? t('settings.general2.noLimit') : t('settings.general2.parties', { count: v })
              }
              onChange={(v) => void loc.store(() => ({ waitlistMaxParties: v === 'none' ? null : v }))}
            />
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.general2.w2')}</h3>
          <p className="sub">{t('settings.general2.w2Sub')}</p>
          <Row first title={t('settings.general2.answer')} hint={t('settings.general2.answerHint')}>
            <Choice
              label={t('settings.general2.answer')}
              value={s.waitlistAnswerMinutes}
              options={[5, 10, 15, 30]}
              disabled={readOnly}
              format={minutes}
              onChange={(v) => void loc.store(() => ({ waitlistAnswerMinutes: v }))}
            />
          </Row>
          <Row title={t('settings.general2.waitSms')} hint={t('settings.general2.waitSmsHint')}>
            <NotYet />
          </Row>
        </div>
      </>
    ),
    msg: (
      <>
        <div className="edsec">
          <h3>{t('settings.general2.m1')}</h3>
          <p className="sub">{t('settings.general2.m1Sub')}</p>
          <Row first title={t('settings.emails.smsEnabled.title')} hint={t('settings.emails.smsSub')}>
            <Switch
              label={t('settings.emails.smsEnabled.title')}
              checked={s.smsEnabled}
              disabled={readOnly}
              onChange={(v) => void loc.store(() => ({ smsEnabled: v }))}
            />
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.general2.m2')}</h3>
          <p className="sub">{t('settings.general2.m2Sub')}</p>
          <Row
            first
            title={t('settings.emails.reminderEnabled.title')}
            hint={t('settings.emails.reminderEnabled.hint')}
          >
            <Switch
              label={t('settings.emails.reminderEnabled.title')}
              checked={s.reminderEnabled}
              disabled={readOnly}
              onChange={(v) => void loc.store(() => ({ reminderEnabled: v }))}
            />
          </Row>
          <Row title={t('settings.emails.reminderDays.title')} hint={t('settings.emails.reminderDays.hint')}>
            <Choice
              label={t('settings.emails.reminderDays.title')}
              value={s.reminderMinDays}
              options={[0, 1, 2, 3, 7] as const}
              disabled={readOnly || !s.reminderEnabled}
              format={(n) =>
                n === 0 ? t('settings.emails.reminderDays.always') : t('settings.emails.days', { count: n })
              }
              onChange={(v) => void loc.store(() => ({ reminderMinDays: v }))}
            />
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.general2.m3')}</h3>
          <p className="sub">{t('settings.general2.m3Sub')}</p>
          <div className="secguide" style={{ margin: 0 }}>
            {t('settings.general2.noSmsCost')}{' '}
            <button type="button" className="btn-text" style={{ padding: 0 }} onClick={() => go('settings/emails')}>
              {t('settings.general2.editTexts')}
            </button>
          </div>
        </div>
      </>
    ),
    book: (
      <>
        <div className="edsec">
          <h3>{t('settings.general2.b1')}</h3>
          <p className="sub">{t('settings.general2.b1Sub')}</p>
          <Row first title={t('settings.general2.online')} hint={t('settings.general2.onlineHint')}>
            <Choice
              label={t('settings.general2.online')}
              value={c.arrivalSlotMinutes}
              options={[15, 30, 60] as const}
              disabled={readOnly}
              format={minutes}
              onChange={(v) => storeCap({ arrivalSlotMinutes: v })}
            />
          </Row>
          <Row title={t('settings.general2.softMin')} hint={t('settings.general2.softMinHint')}>
            <Choice
              label={t('settings.general2.softMin')}
              value={c.softMinimumExtraSeats ?? 0}
              options={[0, 1, 2] as const}
              disabled={readOnly}
              format={(n) =>
                n === 0 ? t('settings.general2.softMinOff') : t('settings.general2.softMinSeats', { count: n })
              }
              onChange={(v) => storeCap({ softMinimumExtraSeats: v === 0 ? null : v })}
            />
          </Row>
          <Row title={t('settings.general2.counter')} hint={t('settings.general2.counterHint')}>
            <NotYet />
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.general2.b2')}</h3>
          <p className="sub">{t('settings.general2.b2Sub')}</p>
          <Row first title={t('settings.general2.maxMode')} hint={t('settings.general2.maxModeHint')}>
            <NotYet />
          </Row>
          <InheritedStepper
            title={t('settings.general2.largest')}
            hint={t('settings.general2.largestHint')}
            inherited={s.inherited.onlineMaxParty}
            step={1}
            min={1}
            max={1000}
            unit={(v) => t('settings.units.guests', { count: v })}
            disabled={readOnly}
            onOverride={(v) => void loc.override({ onlineMaxParty: v })}
          />
          <Row title={t('settings.general2.defaultParty')} hint={t('settings.general2.defaultPartyHint')}>
            <NotYet />
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.general2.b3')}</h3>
          <p className="sub">{t('settings.general2.b3Sub')}</p>
          <Row first title={t('settings.general2.requests')} hint={t('settings.avail.groupRequests.hint')}>
            <Switch
              label={t('settings.general2.requests')}
              checked={s.groupRequestsEnabled}
              disabled={readOnly}
              onChange={(v) => void loc.store(() => ({ groupRequestsEnabled: v }))}
            />
          </Row>
          <Row title={t('settings.general2.recurring')} hint={t('settings.general2.recurringHint')}>
            <NotYet />
          </Row>
          <Row title={t('settings.general2.offerReq')} hint={t('settings.general2.offerReqHint')}>
            <NotYet />
          </Row>
          <Row title={t('settings.general2.extraNote')} hint={t('settings.general2.extraNoteHint')}>
            <Switch
              label={t('settings.general2.extraNote')}
              checked={s.widgetAskNote}
              disabled={readOnly}
              onChange={(v) => void loc.store(() => ({ widgetAskNote: v }))}
            />
          </Row>
        </div>
      </>
    ),
    floor: (
      <>
        <div className="edsec">
          <h3>{t('settings.general2.f1')}</h3>
          <p className="sub">{t('settings.general2.f1Sub')}</p>
          <Row first title={t('settings.general2.recommend')} hint={t('settings.general2.recommendHint')}>
            <NotYet />
          </Row>
          <Row title={t('settings.stay.autoCheckout')} hint={t('settings.stay.autoCheckoutHint')}>
            <Choice
              label={t('settings.stay.autoCheckout')}
              value={sv.autoCheckoutMinutes}
              options={[0, 15, 30, 60]}
              disabled={readOnly}
              format={(m) => (m === 0 ? t('settings.stay.autoCheckoutOff') : minutes(m))}
              onChange={(v) => storeSvc({ autoCheckoutMinutes: v })}
            />
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.general2.f2')}</h3>
          <p className="sub">{t('settings.general2.f2Sub')}</p>
          <Row first title={t('settings.rules.overbooking')} hint={t('settings.general2.overHint')}>
            <Switch
              label={t('settings.rules.overbooking')}
              checked={c.overbookingEnabled}
              disabled={readOnly}
              onChange={(v) => storeCap({ overbookingEnabled: v })}
            />
          </Row>
          {c.overbookingEnabled ? (
            liveZones.map((zone) => <ZoneMargin key={zone.id} zone={zone} seats={seatsOf(zone)} readOnly={readOnly} />)
          ) : (
            <p className="t-sm ink3" style={{ marginTop: 8 }}>
              {t('settings.general2.overOffHint')}
            </p>
          )}
        </div>
        <div className="edsec">
          <h3>{t('settings.general2.f3')}</h3>
          <p className="sub">{t('settings.general2.f3Sub')}</p>
          <Row first title={t('settings.general2.screensaver')} hint={t('settings.general2.screensaverHint')}>
            <NotYet />
          </Row>
        </div>
      </>
    ),
    users: (
      <>
        <div className="edsec">
          <h3>{t('settings.general2.u1')}</h3>
          <p className="sub">{t('settings.general2.u1Sub')}</p>
          {(staff.data?.items ?? []).map((m, i) => (
            <div className="linkrow" key={m.membershipId} style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="tx">
                <b>{m.name}</b>
                <span>{m.email}</span>
              </span>
              <span className={`pill ${m.status === 'active' ? 'neu' : 'cau'}`}>
                {m.role.name}
                {m.status === 'active' ? '' : ` · ${t('settings.general2.invited')}`}
              </span>
              <button type="button" className="btn-text" onClick={() => go('settings/staff')}>
                {t('settings.zones.intro2.open')}
              </button>
            </div>
          ))}
        </div>
        <div className="edsec">
          <h3>{t('settings.general2.u2')}</h3>
          <p className="sub">{t('settings.general2.u2Sub')}</p>
          <Row first title={t('settings.general2.manageStaff')} hint={t('settings.general2.manageStaffHint')}>
            <button type="button" className="btn-secondary" onClick={() => go('settings/staff')}>
              {t('settings.general2.toStaff')}
            </button>
          </Row>
        </div>
      </>
    ),
    plan: (
      <div className="edsec">
        <h3>{t('settings.general2.p1')}</h3>
        <p className="sub">{t('settings.general2.p1Sub')}</p>
        <Row first title={t('settings.general2.planDetails')} hint={t('settings.general2.planDetailsHint')}>
          <NotYet />
        </Row>
      </div>
    ),
    setupg: (
      <div className="edsec">
        <h3>{t('settings.general2.s1')}</h3>
        <p className="sub">{t('settings.general2.s1Sub', { done: stepsDone, total: setup.data?.total ?? 5 })}</p>
        <div className="hmbar" style={{ marginBottom: 14 }}>
          <i style={{ width: `${(stepsDone / (setup.data?.total ?? 5)) * 100}%` }} />
        </div>
        {steps.map((step) => (
          <div className="linkrow" key={step.key}>
            <span
              aria-hidden="true"
              style={{
                color: step.done ? 'var(--positive)' : 'var(--ink-3)',
                fontWeight: 700,
                width: 14,
                flex: 'none',
              }}
            >
              {step.done ? '✓' : '○'}
            </span>
            <span className="tx">
              <b>{t(`settings.setup.steps.${step.key}.title`)}</b>
              <span>{t(`settings.setup.steps.${step.key}.body`)}</span>
            </span>
            <button type="button" className="btn-secondary" onClick={() => go(step.path)}>
              {step.done ? t('settings.avail2.adjust') : t('settings.stay2.setUp')}
            </button>
          </div>
        ))}
      </div>
    ),
    privacy: (
      <>
        <div className="edsec">
          <h3>{t('settings.general2.d1')}</h3>
          <p className="sub">{t('settings.general2.d1Sub')}</p>
          <Row first title={t('settings.general2.export')} hint={t('settings.general2.exportHint')}>
            <DownloadData className="btn-secondary" label={t('settings.general2.exportButton')} />
          </Row>
          <Row title={t('settings.general2.retention')} hint={t('settings.general2.retentionHint')}>
            <span className="pill neu">{t('settings.general2.months', { count: RETENTION_MONTHS })}</span>
          </Row>
        </div>
        <div className="edsec">
          <h3>{t('settings.general2.d2')}</h3>
          <p className="sub">{t('settings.general2.d2Sub')}</p>
          <button type="button" className="btn-danger" onClick={() => toast.show(t('settings.general2.closeContact'))}>
            {t('settings.general2.close')}
          </button>
        </div>
      </>
    ),
  };

  const saving = loc.saving || det.saving || cap.saving || svc.saving;
  const problem = [...loc.problem, ...det.problem, ...cap.problem, ...svc.problem];
  return (
    <PartsScreen
      title={t('settings.general2.title')}
      sub={t('settings.general2.sub')}
      parts={parts}
      selected={part}
      onSelect={setPart}
    >
      <PartCard
        title={t(`settings.general2.${part}`)}
        meta={summary[part]}
        saving={saving}
        problem={problem}
        foot={<span className="mtd">{d.name}</span>}
      >
        {body[part]}
      </PartCard>
    </PartsScreen>
  );
}

/** One field that is saved when it is left; refused values stay visible, marked. */
function BlurField({
  id,
  label,
  value,
  required,
  disabled,
  type = 'text',
  maxLength,
  onCommit,
}: {
  id: string;
  label: string;
  value: string;
  required?: boolean;
  disabled?: boolean;
  type?: string;
  maxLength?: number;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  const empty = required === true && text.trim() === '';
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {required ? <span className="req">*</span> : null}
      </label>
      <input
        id={id}
        type={type}
        value={text}
        maxLength={maxLength}
        disabled={disabled}
        className={empty ? 'bad' : undefined}
        aria-invalid={empty || undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text.trim() === value.trim() || empty) return;
          onCommit(text.trim());
        }}
      />
    </div>
  );
}

function Venue({
  location,
  readOnly,
  onSave,
  onLanguage,
}: {
  location: Location;
  readOnly: boolean;
  onSave: (patch: Partial<UpdateLocationRequest>) => void;
  onLanguage: (locale: (typeof SUPPORTED_LOCALES)[number]) => void;
}) {
  const { t } = useTranslation();
  const owned = location.externallyOwned;
  const lock = readOnly || owned;
  const address = (patch: Partial<UpdateLocationRequest['address']>) =>
    onSave({ address: { ...detailsOf(location).address, ...patch } });
  const nullable = (v: string) => (v === '' ? null : v);
  const [phone, setPhone] = useState(location.phone ?? '');
  const [seenPhone, setSeenPhone] = useState(location.phone);
  if (seenPhone !== location.phone) {
    setSeenPhone(location.phone);
    setPhone(location.phone ?? '');
  }
  return (
    <>
      {owned ? (
        <div className="secguide" role="note" data-testid="externally-owned">
          {t('settings.general.externallyOwned')}
        </div>
      ) : null}
      <div className="edsec">
        <h3>
          {t('settings.general2.v1')} <span className="pill sig">{t('settings.zones.required')}</span>
        </h3>
        <p className="sub">{t('settings.general2.v1Sub')}</p>
        <BlurField
          id="gen-name"
          label={t('settings.general.name')}
          value={location.name}
          required
          maxLength={200}
          disabled={lock}
          onCommit={(v) => onSave({ name: v })}
        />
        <div className="fgrid2">
          <BlurField
            id="gen-line"
            label={t('settings.general.line')}
            value={location.address.line ?? ''}
            disabled={lock}
            onCommit={(v) => address({ line: nullable(v) })}
          />
          <BlurField
            id="gen-postal"
            label={t('settings.general.postalCode')}
            value={location.address.postalCode ?? ''}
            disabled={lock}
            onCommit={(v) => address({ postalCode: nullable(v) })}
          />
        </div>
        <BlurField
          id="gen-town"
          label={t('settings.general.town')}
          value={location.address.town}
          required
          disabled={lock}
          onCommit={(v) => address({ town: v })}
        />
      </div>
      <div className="edsec">
        <h3>{t('settings.general2.v2')}</h3>
        <p className="sub">{t('settings.general2.v2Sub')}</p>
        <div className="fgrid2">
          <div
            onBlur={(e) => {
              // Saved when the focus leaves the field (the country picker belongs to it).
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
              const next = nullable(phone.trim());
              if (next !== location.phone) onSave({ phone: next });
            }}
          >
            <PhoneField
              label={t('settings.general.phone')}
              value={phone}
              defaultCountry={location.address.country}
              disabled={lock}
              onChange={setPhone}
            />
          </div>
          <BlurField
            id="gen-email"
            type="email"
            label={t('settings.general.email')}
            value={location.email ?? ''}
            disabled={readOnly}
            onCommit={(v) => onSave({ email: nullable(v) })}
          />
        </div>
        {/* DR-191 (1): staff keep the number; guests no longer see it anywhere. */}
        <Row title={t('settings.general.hidePhone')} hint={t('settings.general.hidePhoneHint')}>
          <Switch
            label={t('settings.general.hidePhone')}
            checked={location.hidePhoneInGuestMessages}
            disabled={readOnly}
            onChange={(v) => onSave({ hidePhoneInGuestMessages: v })}
          />
        </Row>
      </div>
      <div className="edsec">
        <h3>{t('settings.general2.v3')}</h3>
        <p className="sub">{t('settings.general2.v3Sub')}</p>
        <Row first title={t('settings.general2.cuisine')}>
          <NotYet />
        </Row>
        <Row title={t('settings.general2.price')}>
          <NotYet />
        </Row>
      </div>
      <div className="edsec">
        <h3>{t('settings.general2.v4')}</h3>
        <p className="sub">{t('settings.general2.v4Sub')}</p>
        <Row first title={t('settings.general.publicSlug')} hint={t('settings.general.publicSlugHint')}>
          <code className="mono">{location.publicSlug}</code>
        </Row>
        <Row title={t('settings.general.timezone')}>
          <span className="mono">{location.timezone}</span>
        </Row>
        {/* FEAT-019: the first language of new staff and of the guest pages. */}
        <Row title={t('settings.general.defaultLanguage')} hint={t('settings.general.defaultLanguageHint')}>
          <span className="seg" role="group" aria-label={t('settings.general.defaultLanguage')}>
            {SUPPORTED_LOCALES.map((l) => (
              <button
                key={l}
                type="button"
                lang={l}
                aria-pressed={(location.defaultLanguage ?? 'nl') === l}
                className={(location.defaultLanguage ?? 'nl') === l ? 'on' : undefined}
                disabled={readOnly}
                onClick={() => onLanguage(l)}
              >
                {t(`language.${l}`)}
              </button>
            ))}
          </span>
        </Row>
        {owned || location.vatNumber || location.cocNumber ? (
          <>
            <Row title={t('settings.general.vat')}>
              <span className="mono">{location.vatNumber ?? '—'}</span>
            </Row>
            <Row title={t('settings.general.coc')}>
              <span className="mono">{location.cocNumber ?? '—'}</span>
            </Row>
          </>
        ) : null}
      </div>
    </>
  );
}

/** One zone's overbooking margin, 0–30 % (CAP-004; capacity.modify), saved when it changes. */
function ZoneMargin({ zone, seats, readOnly }: { zone: Zone; seats: number; readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const auto = useAutosave(zone);
  const [text, setText] = useState(String(zone.overbookPct));
  const pct = Number(text);
  return (
    <div className="linkrow">
      <span className="tx">
        <b>{zone.name}</b>
        <span>
          {t('settings.general2.zoneSeats', {
            count: seats,
            max: Math.floor(seats * (1 + (Number.isFinite(pct) ? pct : zone.overbookPct) / 100)),
          })}
        </span>
      </span>
      <span className="rowflex" style={{ flex: 'none', gap: 6 }}>
        <input
          type="number"
          className="selin"
          style={{ width: 74 }}
          min={0}
          max={30}
          step={1}
          inputMode="numeric"
          aria-label={t('settings.general2.zoneMargin', { name: zone.name })}
          value={text}
          disabled={readOnly}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const next = Number(text);
            if (!Number.isInteger(next) || next < 0 || next > 30) {
              toast.show(t('settings.general2.marginRange'));
              setText(String(auto.latest.current?.overbookPct ?? zone.overbookPct));
              return;
            }
            if (next === auto.latest.current?.overbookPct) return;
            void auto
              .save((now) => api.updateZoneOverbooking(scope, now.id, { overbookPct: next, version: now.version }))
              .catch((error: unknown) => toast.show(t(errorKey(error))));
          }}
        />
        <span className="t-sm ink3">%</span>
      </span>
    </div>
  );
}
