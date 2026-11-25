import type { AdminOrganisation, CreateAdminOrganisationRequest } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { useMe } from '../../lib/session/session';
import { Icon } from '../../ui/Icon';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { invalidFields, TextInput } from '../settings/controls';
import { ExternalCreateForm } from './ExternalCreateForm';
import { consoleRights, reasonOk, slugify } from './model';
import { ADMIN_KEY, useAdminOrganisations } from './queries';
import { stackTable } from '../../ui/stackTable';

const ZONES = ['Europe/Amsterdam', 'Europe/Brussels', 'Europe/Berlin', 'Europe/London', 'Europe/Paris'];

interface Draft {
  name: string;
  slug: string;
  country: string;
  locationName: string;
  town: string;
  publicSlug: string;
  timezone: string;
  ownerEmail: string;
  /** Slugs follow the name until someone edits them. */
  slugTouched: boolean;
  publicTouched: boolean;
  locationTouched: boolean;
}

const blank = (): Draft => ({
  name: '',
  slug: '',
  country: 'NL',
  locationName: '',
  town: '',
  publicSlug: '',
  timezone: 'Europe/Amsterdam',
  ownerEmail: '',
  slugTouched: false,
  publicTouched: false,
  locationTouched: false,
});

const requestOf = (d: Draft, duplicateReason?: string): CreateAdminOrganisationRequest => ({
  organisation: { name: d.name.trim(), slug: d.slug, country: d.country },
  firstLocation: {
    name: d.locationName.trim(),
    slug: 'main',
    publicSlug: d.publicSlug,
    timezone: d.timezone,
    address: { line: null, postalCode: null, town: d.town.trim(), country: d.country },
  },
  ownerEmail: d.ownerEmail.trim(),
  ...(duplicateReason ? { duplicateReason: duplicateReason.trim() } : {}),
});

/**
 * Guestit Admin → Organisations (block B27a; ADM-001; decision B4; register
 * DR-79 a): every organisation with its first location and owner, and a new
 * one through the one onboarding service. A suspected duplicate is shown
 * with its matches; an admin may create it anyway with a written reason.
 */
export function OrganisationsPage() {
  const { t, i18n } = useTranslation();
  const me = useMe();
  const rights = consoleRights(me.data);
  const list = useAdminOrganisations(rights.read);
  const [creating, setCreating] = useState<false | 'manual' | 'external'>(false);
  if (!rights.read) return <EmptyState title={t('admin.orgs.noAccess')} />;
  if (list.isPending) return <LoadingState />;
  if (list.error || !list.data) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  const items = list.data.items;
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' });
  return (
    <div className="resscreen admpage">
      <div className="screenhead">
        <div>
          <h1>{t('admin.orgs.title')}</h1>
          <p className="sub">{t('admin.orgs.sub', { count: items.length })}</p>
        </div>
        {rights.create && !creating ? (
          <div className="admactions">
            {rights.verify ? (
              <button type="button" className="btn-secondary" onClick={() => setCreating('external')}>
                <Icon name="search" />
                {t('admin.external.open')}
              </button>
            ) : null}
            <button type="button" className="btn-primary" onClick={() => setCreating('manual')}>
              <Icon name="plus" />
              {t('admin.orgs.new')}
            </button>
          </div>
        ) : null}
      </div>
      <div className="setstack">
        {creating === 'manual' ? <CreateForm onDone={() => setCreating(false)} /> : null}
        {creating === 'external' ? <ExternalCreateForm onDone={() => setCreating(false)} /> : null}
        <TrialPanel organisations={items} convert={rights.convert} date={date} />
        <div className="edcard setcard admscroll">
          {items.length === 0 ? (
            <EmptyState title={t('admin.orgs.empty')} />
          ) : (
            <table className="tbl rowcards" ref={stackTable} aria-label={t('admin.orgs.title')}>
              <thead>
                <tr>
                  <th>{t('admin.orgs.name')}</th>
                  <th>{t('admin.orgs.town')}</th>
                  <th className="admhide">{t('admin.orgs.locations')}</th>
                  <th>{t('admin.orgs.owner')}</th>
                  <th className="admhide">{t('admin.trial.column')}</th>
                  <th className="admhide">{t('admin.orgs.created')}</th>
                  {rights.access ? <th aria-label={t('admin.orgs.actions')} /> : null}
                </tr>
              </thead>
              <tbody>
                {items.map((o) => (
                  <OrganisationRow key={o.id} organisation={o} date={date} support={rights.access} />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Trials and conversion (block B28a; decision B5; register DR-79 d, DR-81):
 * every organisation still in its trial, grace or read-only period, with the
 * end date, any duplicate reason given at sign-up, and — for a
 * platform_admin (trial.convert) — "Convert to customer" after the password.
 * The conversion is version-checked by the server.
 */
function TrialPanel({
  organisations,
  convert,
  date,
}: {
  organisations: AdminOrganisation[];
  convert: boolean;
  date: Intl.DateTimeFormat;
}) {
  const { t } = useTranslation();
  const trials = organisations.filter((o) => o.trial.state !== 'active' && o.trial.state !== 'deleted');
  return (
    <section className="edcard setcard" aria-labelledby="adm-trial-title">
      <div className="edtitle">
        <h2 id="adm-trial-title">{t('admin.trial.title')}</h2>
        <p className="meta">
          {trials.length === 0 ? t('admin.trial.none') : t('admin.trial.sub', { count: trials.length })}
        </p>
      </div>
      {trials.length > 0 ? (
        <div className="admscroll">
          <table className="tbl rowcards" ref={stackTable} aria-label={t('admin.trial.title')}>
            <thead>
              <tr>
                <th>{t('admin.orgs.name')}</th>
                <th>{t('admin.trial.column')}</th>
                <th>{t('admin.trial.endsAt')}</th>
                <th className="admhide">{t('admin.trial.duplicate')}</th>
                {convert ? <th aria-label={t('admin.orgs.actions')} /> : null}
              </tr>
            </thead>
            <tbody>
              {trials.map((o) => (
                <TrialRow key={o.id} organisation={o} convert={convert} date={date} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function TrialRow({
  organisation: o,
  convert,
  date,
}: {
  organisation: AdminOrganisation;
  convert: boolean;
  date: Intl.DateTimeFormat;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const submit = useSubmitKey();
  const { guard, panel } = useStepUp();
  const run = useMutation({
    mutationFn: () => guard(() => api.convertTrial(o.id, o.trial.version, { idempotencyKey: submit.current() })),
    onSuccess: async () => {
      submit.renew();
      await queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
      toast.show(t('admin.trial.converted', { name: o.name }));
    },
    onError: async (error) => {
      submit.renew();
      if (error instanceof StepUpCancelled) return;
      if (isCode(error, 'TRIAL_NOT_CONVERTIBLE') || isCode(error, 'STALE_VERSION')) {
        await queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
        toast.show(t('admin.trial.changed'));
        return;
      }
      toast.show(t(errorKey(error)));
    },
  });
  const ends = o.trial.state === 'trial' ? o.trial.trialEndsAt : o.trial.graceEndsAt;
  return (
    <tr>
      <td>
        <b>{o.name}</b>
        <div className="t-sm ink3">{o.town ?? '—'}</div>
      </td>
      <td>
        <span className="pill cau">{t(`admin.trial.state.${o.trial.state}`)}</span>
      </td>
      <td className="t-sm">{ends ? date.format(new Date(ends)) : '—'}</td>
      <td className="t-sm admhide">{o.trial.duplicateReason ?? <span className="ink3">—</span>}</td>
      {convert ? (
        <td>
          <button type="button" className="btn-primary" disabled={run.isPending} onClick={() => run.mutate()}>
            {t('admin.trial.convert')}
          </button>
          {panel}
        </td>
      ) : null}
    </tr>
  );
}

function OrganisationRow({
  organisation: o,
  date,
  support,
}: {
  organisation: AdminOrganisation;
  date: Intl.DateTimeFormat;
  support: boolean;
}) {
  const { t } = useTranslation();
  return (
    <tr>
      <td>
        <b>{o.name}</b>
        <div className="t-sm ink3 mono">{o.slug}</div>
      </td>
      <td>{o.town ?? '—'}</td>
      <td className="mono admhide">{o.locationCount}</td>
      <td>
        {o.owner ? (
          <>
            <span className="t-sm">{o.owner.email}</span>{' '}
            <span className={`pill ${o.owner.status === 'active' ? 'pos' : 'cau'}`}>
              {t(`admin.orgs.ownerStatus.${o.owner.status}`)}
            </span>
          </>
        ) : (
          <span className="ink3">—</span>
        )}
      </td>
      <td className="t-sm admhide">
        <span className={`pill ${o.trial.state === 'active' ? 'pos' : 'cau'}`}>
          {t(`admin.trial.state.${o.trial.state}`)}
        </span>
        {o.trial.duplicateReason ? (
          <>
            {' '}
            <span className="pill neu" title={o.trial.duplicateReason}>
              {t('admin.trial.flagged')}
            </span>
          </>
        ) : null}
      </td>
      <td className="t-sm admhide">
        {date.format(new Date(o.createdAt))}
        {o.archived ? (
          <>
            {' '}
            <span className="pill neu">{t('admin.orgs.archived')}</span>
          </>
        ) : null}
      </td>
      {support ? (
        <td>
          {o.archived ? null : (
            <Link className="btn-secondary" to={`/admin/support?organisation=${o.id}`}>
              <Icon name="lock" /> {t('admin.orgs.supportAccess')}
            </Link>
          )}
        </td>
      ) : null}
    </tr>
  );
}

function CreateForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const reasonId = useId();
  const submit = useSubmitKey();
  const { guard, panel } = useStepUp();
  const [draft, setDraft] = useState<Draft>(blank);
  const [reason, setReason] = useState('');
  const create = useMutation({
    mutationFn: (withReason: boolean) =>
      guard(() =>
        api.createAdminOrganisation(requestOf(draft, withReason ? reason : undefined), {
          idempotencyKey: submit.current(),
        }),
      ),
    onSuccess: async () => {
      submit.renew();
      await queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
      toast.show(t('admin.orgs.createdDone', { name: draft.name.trim(), email: draft.ownerEmail.trim() }));
      onDone();
    },
    onError: (error) => {
      submit.renew();
      if (error instanceof StepUpCancelled) return;
      if (isCode(error, 'VALIDATION_FAILED') || isCode(error, 'ORGANISATION_POSSIBLE_DUPLICATE')) return;
      const known = ['ORGANISATION_SLUG_TAKEN', 'PUBLIC_SLUG_TAKEN'].find((code) => isCode(error, code));
      toast.show(known ? t(`admin.orgs.errors.${known}`) : t(errorKey(error)));
    },
  });
  const bad = invalidFields(create.error);
  const duplicates =
    create.error instanceof ApiError && create.error.code === 'ORGANISATION_POSSIBLE_DUPLICATE'
      ? create.error.duplicates
      : [];
  const set = (change: Partial<Draft>) => {
    const next = { ...draft, ...change };
    if (change.name !== undefined) {
      if (!next.slugTouched) next.slug = slugify(change.name);
      if (!next.publicTouched) next.publicSlug = slugify(change.name);
      if (!next.locationTouched) next.locationName = change.name;
    }
    setDraft(next);
  };
  const complete =
    draft.name.trim() !== '' &&
    draft.slug !== '' &&
    draft.locationName.trim() !== '' &&
    draft.town.trim() !== '' &&
    draft.publicSlug !== '' &&
    draft.ownerEmail.includes('@');
  return (
    <div className="edcard setcard">
      <div className="edbar">
        <span className="saved">{t('admin.orgs.new')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onDone}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{draft.name.trim() || t('admin.orgs.new')}</h2>
        <p className="meta">{t('admin.orgs.newMeta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('admin.orgs.organisation')}</h3>
          <div className="setgrid">
            <TextInput
              label={t('admin.orgs.name')}
              required
              maxLength={200}
              value={draft.name}
              invalid={bad.has('organisation.name')}
              onChange={(v) => set({ name: v })}
            />
            <TextInput
              label={t('admin.orgs.slug')}
              required
              maxLength={63}
              value={draft.slug}
              invalid={bad.has('organisation.slug') || isCode(create.error, 'ORGANISATION_SLUG_TAKEN')}
              onChange={(v) => set({ slug: v.toLowerCase(), slugTouched: true })}
            />
            <TextInput
              label={t('admin.orgs.country')}
              required
              maxLength={2}
              value={draft.country}
              invalid={bad.has('organisation.country')}
              onChange={(v) => set({ country: v.toUpperCase() })}
            />
          </div>
        </div>
        <div className="edsec">
          <h3>{t('admin.orgs.firstLocation')}</h3>
          <p className="sub">{t('admin.orgs.firstLocationSub')}</p>
          <div className="setgrid">
            <TextInput
              label={t('admin.orgs.locationName')}
              required
              maxLength={200}
              value={draft.locationName}
              invalid={bad.has('firstLocation.name')}
              onChange={(v) => set({ locationName: v, locationTouched: true })}
            />
            <TextInput
              label={t('admin.orgs.town')}
              required
              value={draft.town}
              invalid={bad.has('firstLocation.address.town')}
              onChange={(v) => set({ town: v })}
            />
            <TextInput
              label={t('admin.orgs.publicSlug')}
              required
              maxLength={63}
              value={draft.publicSlug}
              invalid={bad.has('firstLocation.publicSlug') || isCode(create.error, 'PUBLIC_SLUG_TAKEN')}
              onChange={(v) => set({ publicSlug: v.toLowerCase(), publicTouched: true })}
            />
            <div className="field">
              <label htmlFor={`${reasonId}-zone`}>{t('admin.orgs.timezone')}</label>
              <select
                id={`${reasonId}-zone`}
                value={draft.timezone}
                onChange={(e) => set({ timezone: e.target.value })}
              >
                {ZONES.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
        <div className="edsec">
          <h3>{t('admin.orgs.ownerTitle')}</h3>
          <p className="sub">{t('admin.orgs.ownerSub')}</p>
          <TextInput
            label={t('admin.orgs.ownerEmail')}
            type="email"
            required
            maxLength={254}
            value={draft.ownerEmail}
            invalid={bad.has('ownerEmail')}
            onChange={(v) => set({ ownerEmail: v })}
          />
        </div>
        {duplicates.length > 0 ? (
          <div className="edsec">
            <div className="secguide warn" role="alert">
              <b>{t('admin.orgs.duplicateTitle')}</b>
              <p>{t('admin.orgs.duplicateBody')}</p>
              <ul className="admdups">
                {duplicates.map((d) => (
                  <li key={`${d.organisationId}:${d.signal}`}>
                    <b>{d.name}</b>
                    {d.town ? ` · ${d.town}` : ''} — {t(`admin.orgs.signal.${d.signal}`)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="field">
              <label htmlFor={reasonId}>
                {t('admin.orgs.duplicateReason')}
                <span className="req">*</span>
              </label>
              <textarea
                id={reasonId}
                rows={3}
                maxLength={500}
                value={reason}
                aria-invalid={bad.has('duplicateReason') || undefined}
                onChange={(e) => setReason(e.target.value)}
              />
              <p className="t-sm ink3">{t('admin.orgs.duplicateHint')}</p>
            </div>
          </div>
        ) : null}
        {panel}
      </div>
      <div className="pfoot">
        <button type="button" className="btn-secondary" onClick={onDone}>
          {t('common.cancel')}
        </button>
        {duplicates.length > 0 ? (
          <button
            type="button"
            className="btn-primary"
            disabled={create.isPending || !reasonOk(reason)}
            onClick={() => submit.once(() => create.mutateAsync(true))}
          >
            {t('admin.orgs.createAnyway')}
          </button>
        ) : (
          <button
            type="button"
            className="btn-primary"
            disabled={create.isPending || !complete}
            onClick={() => submit.once(() => create.mutateAsync(false))}
          >
            {t('admin.orgs.create')}
          </button>
        )}
      </div>
    </div>
  );
}
