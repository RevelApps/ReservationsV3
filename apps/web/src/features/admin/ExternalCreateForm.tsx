import type { ExternalRecord } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { invalidFields, TextInput } from '../settings/controls';
import { reasonOk, slugify } from './model';
import { ADMIN_KEY } from './queries';

const ZONES = ['Europe/Amsterdam', 'Europe/Brussels', 'Europe/Berlin', 'Europe/London', 'Europe/Paris'];

interface Draft {
  slug: string;
  publicSlug: string;
  timezone: string;
  ownerEmail: string;
  email: string;
}

/**
 * Guestit Admin → Organisations → "From the restaurant system" (block B34;
 * decision B4, third channel; DR-98 c). The admin searches the third-party
 * restaurant system, picks a record and fills in only what Guestit owns; the
 * name, address, phone, VAT and Chamber of Commerce numbers come from the
 * record, which the server reads again. Creating asks for the password; the
 * link is verified at once and synchronised.
 */
export function ExternalCreateForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const id = useId();
  const queryClient = useQueryClient();
  const submit = useSubmitKey();
  const { guard, panel } = useStepUp();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<ExternalRecord | null>(null);
  const [draft, setDraft] = useState<Draft>({
    slug: '',
    publicSlug: '',
    timezone: 'Europe/Amsterdam',
    ownerEmail: '',
    email: '',
  });
  const [reason, setReason] = useState('');
  const search = useMutation({ mutationFn: (q: string) => api.searchExternalRecords(q) });
  const create = useMutation({
    mutationFn: (withReason: boolean) =>
      guard(() =>
        api.createOrganisationFromExternal(
          {
            externalRestaurantId: picked!.externalId,
            slug: draft.slug,
            publicSlug: draft.publicSlug,
            timezone: draft.timezone,
            ownerEmail: draft.ownerEmail.trim(),
            ...(draft.email.trim() ? { email: draft.email.trim() } : {}),
            ...(withReason ? { duplicateReason: reason.trim() } : {}),
          },
          { idempotencyKey: submit.current() },
        ),
      ),
    onSuccess: async () => {
      submit.renew();
      await queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
      toast.show(t('admin.external.createdDone', { name: picked!.name, email: draft.ownerEmail.trim() }));
      onDone();
    },
    onError: (error) => {
      submit.renew();
      if (error instanceof StepUpCancelled) return;
      if (isCode(error, 'VALIDATION_FAILED') || isCode(error, 'ORGANISATION_POSSIBLE_DUPLICATE')) return;
      const known = [
        'ORGANISATION_SLUG_TAKEN',
        'PUBLIC_SLUG_TAKEN',
        'EXTERNAL_RECORD_LINKED',
        'EXTERNAL_DATA_UNAVAILABLE',
      ].find((code) => isCode(error, code));
      toast.show(known ? t(`admin.external.errors.${known}`) : t(errorKey(error)));
    },
  });
  const bad = invalidFields(create.error);
  const duplicates =
    create.error instanceof ApiError && create.error.code === 'ORGANISATION_POSSIBLE_DUPLICATE'
      ? create.error.duplicates
      : [];
  const pick = (record: ExternalRecord) => {
    setPicked(record);
    setDraft({ ...draft, slug: slugify(record.name), publicSlug: slugify(record.name) });
    create.reset();
  };
  const complete = picked !== null && draft.slug !== '' && draft.publicSlug !== '' && draft.ownerEmail.includes('@');
  const results = search.data?.items ?? [];
  return (
    <div className="edcard setcard" aria-label={t('admin.external.title')}>
      <div className="edbar">
        <span className="saved">{t('admin.external.title')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onDone}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{picked?.name ?? t('admin.external.title')}</h2>
        <p className="meta">{t('admin.external.meta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('admin.external.searchTitle')}</h3>
          <form
            className="admsearch"
            onSubmit={(e) => {
              e.preventDefault();
              if (query.trim().length >= 2) search.mutate(query.trim());
            }}
          >
            <TextInput label={t('admin.external.search')} maxLength={100} value={query} onChange={setQuery} />
            <button type="submit" className="btn-secondary" disabled={query.trim().length < 2 || search.isPending}>
              <Icon name="search" /> {t('admin.external.searchAction')}
            </button>
          </form>
          {search.error ? (
            <p className="t-sm ink2" role="alert">
              {isCode(search.error, 'EXTERNAL_DATA_UNAVAILABLE')
                ? t('admin.external.errors.EXTERNAL_DATA_UNAVAILABLE')
                : t(errorKey(search.error))}
            </p>
          ) : null}
          {search.isSuccess && results.length === 0 ? <p className="t-sm ink3">{t('admin.external.none')}</p> : null}
          {results.length > 0 ? (
            <ul className="admrecords" aria-label={t('admin.external.results')}>
              {results.map((record) => (
                <li key={record.externalId}>
                  <button
                    type="button"
                    className={`admrecord${picked?.externalId === record.externalId ? ' on' : ''}`}
                    aria-pressed={picked?.externalId === record.externalId}
                    disabled={record.linkedLocationId !== null}
                    onClick={() => pick(record)}
                  >
                    <b>{record.name}</b>
                    <span>
                      {[record.street, record.postcode, record.town].filter(Boolean).join(', ')} ·{' '}
                      <span className="mono">{record.externalId}</span>
                    </span>
                    {record.linkedLocationId ? <span className="pill neu">{t('admin.external.linked')}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        {picked ? (
          <>
            <div className="edsec">
              <h3>{t('admin.external.fromRecord')}</h3>
              <p className="sub">{t('admin.external.fromRecordSub')}</p>
              <dl className="admrecorddl">
                <dt>{t('admin.links.name')}</dt>
                <dd>{picked.name}</dd>
                <dt>{t('admin.links.address')}</dt>
                <dd>{[picked.street, picked.postcode].filter(Boolean).join(', ') || '—'}</dd>
                <dt>{t('admin.links.town')}</dt>
                <dd>
                  {picked.town} ({picked.country})
                </dd>
                <dt>{t('admin.external.phone')}</dt>
                <dd>{picked.phone ?? '—'}</dd>
                <dt>{t('admin.external.vat')}</dt>
                <dd className="mono">{picked.vatNumber ?? '—'}</dd>
                <dt>{t('admin.external.coc')}</dt>
                <dd className="mono">{picked.cocNumber ?? '—'}</dd>
              </dl>
            </div>
            <div className="edsec">
              <h3>{t('admin.external.guestitTitle')}</h3>
              <div className="setgrid">
                <TextInput
                  label={t('admin.orgs.slug')}
                  required
                  maxLength={63}
                  value={draft.slug}
                  invalid={bad.has('slug') || isCode(create.error, 'ORGANISATION_SLUG_TAKEN')}
                  onChange={(v) => setDraft({ ...draft, slug: v.toLowerCase() })}
                />
                <TextInput
                  label={t('admin.orgs.publicSlug')}
                  required
                  maxLength={63}
                  value={draft.publicSlug}
                  invalid={bad.has('publicSlug') || isCode(create.error, 'PUBLIC_SLUG_TAKEN')}
                  onChange={(v) => setDraft({ ...draft, publicSlug: v.toLowerCase() })}
                />
                <div className="field">
                  <label htmlFor={`${id}-zone`}>{t('admin.orgs.timezone')}</label>
                  <select
                    id={`${id}-zone`}
                    value={draft.timezone}
                    onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}
                  >
                    {ZONES.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ))}
                  </select>
                </div>
                <TextInput
                  label={t('admin.external.locationEmail')}
                  type="email"
                  maxLength={254}
                  value={draft.email}
                  invalid={bad.has('email')}
                  onChange={(v) => setDraft({ ...draft, email: v })}
                />
              </div>
              <TextInput
                label={t('admin.orgs.ownerEmail')}
                type="email"
                required
                maxLength={254}
                value={draft.ownerEmail}
                invalid={bad.has('ownerEmail')}
                onChange={(v) => setDraft({ ...draft, ownerEmail: v })}
              />
            </div>
          </>
        ) : null}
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
              <label htmlFor={`${id}-reason`}>
                {t('admin.orgs.duplicateReason')}
                <span className="req">*</span>
              </label>
              <textarea
                id={`${id}-reason`}
                rows={3}
                maxLength={500}
                value={reason}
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
            {t('admin.external.create')}
          </button>
        )}
      </div>
    </div>
  );
}
