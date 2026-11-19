import type { AdminPosConnection } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { useMe } from '../../lib/session/session';
import { Icon } from '../../ui/Icon';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { invalidFields, TextInput } from '../settings/controls';
import { consoleRights } from './model';
import { ADMIN_KEY, useAdminLocations, useAdminPosConnections } from './queries';

const POS_CONFLICTS = ['POS_CONNECTION_EXISTS', 'POS_CONNECTION_REMOVED'];

function usePosError() {
  const { t } = useTranslation();
  const toast = useToast();
  return (error: unknown) => {
    if (error instanceof StepUpCancelled || isCode(error, 'VALIDATION_FAILED')) return;
    const known = POS_CONFLICTS.find((code) => isCode(error, code));
    toast.show(known ? t(`admin.pos.errors.${known}`) : t(errorKey(error)));
  };
}

/**
 * Guestit Admin → POS connections (block B27b; ADM-003; decision T9; register
 * DR-79 c, DR-03): every restaurant's POS connection records, and a new one
 * for a restaurant whose POS provider has no self-service. A record holds the
 * provider's name and status only — no credentials, no connection to the POS
 * yet. Since block B35 the restaurant issues a signing secret in Settings →
 * Integrations → POS, which makes the connection active (DR-99 b); the
 * console shows the status only, never a secret. Every change asks for the
 * password and is audited.
 */
export function PosPage() {
  const { t, i18n } = useTranslation();
  const me = useMe();
  const rights = consoleRights(me.data);
  const list = useAdminPosConnections(rights.integrations);
  const locations = useAdminLocations(rights.integrations && rights.read);
  if (!rights.integrations) return <EmptyState title={t('admin.pos.noAccess')} />;
  if (list.isPending || locations.isPending) return <LoadingState />;
  if (list.error || !list.data) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (locations.error || !locations.data) {
    return <ErrorState error={locations.error} onRetry={() => void locations.refetch()} />;
  }
  const items = list.data.items;
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' });
  return (
    <div className="resscreen admpage">
      <div className="screenhead">
        <div>
          <h1>{t('admin.pos.title')}</h1>
          <p className="sub">{t('admin.pos.sub')}</p>
        </div>
      </div>
      <div className="setstack">
        <div className="secguide" role="note">
          {t('admin.pos.pending')}
        </div>
        <CreateForm locations={locations.data.items.filter((l) => !l.archived)} />
        <div className="edcard setcard admscroll">
          {items.length === 0 ? (
            <EmptyState title={t('admin.pos.empty')} />
          ) : (
            <table className="tbl" aria-label={t('admin.pos.title')}>
              <thead>
                <tr>
                  <th>{t('admin.pos.restaurant')}</th>
                  <th>{t('admin.pos.provider')}</th>
                  <th className="admhide">{t('admin.pos.mode')}</th>
                  <th>{t('admin.pos.state')}</th>
                  <th className="admhide">{t('admin.pos.created')}</th>
                  <th aria-label={t('admin.orgs.actions')} />
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <PosRow key={c.id} connection={c} date={date} />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function PosRow({ connection: c, date }: { connection: AdminPosConnection; date: Intl.DateTimeFormat }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const onError = usePosError();
  const { guard, panel } = useStepUp();
  const remove = useMutation({
    mutationFn: () => guard(() => api.removePosConnection(c, c.id)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
      toast.show(t('admin.pos.removedDone', { provider: c.provider }));
    },
    onError,
  });
  return (
    <tr>
      <td>
        <b>{c.organisationName}</b>
        <div className="t-sm ink3">{c.locationName}</div>
        {panel}
      </td>
      <td>{c.provider}</td>
      <td className="t-sm admhide">{t(`admin.pos.modes.${c.mode}`)}</td>
      <td>
        <span className={`pill ${c.status === 'removed' ? 'neu' : c.status === 'active' ? 'pos' : 'cau'}`}>
          {t(`admin.pos.status.${c.status}`)}
        </span>
      </td>
      <td className="t-sm admhide">{date.format(new Date(c.createdAt))}</td>
      <td>
        {c.status === 'removed' ? null : (
          <button
            type="button"
            className="btn-secondary"
            disabled={remove.isPending}
            aria-label={t('admin.pos.removeLabel', { provider: c.provider, location: c.locationName })}
            onClick={() => remove.mutate()}
          >
            <Icon name="trash" /> {t('admin.pos.remove')}
          </button>
        )}
      </td>
    </tr>
  );
}

function CreateForm({
  locations,
}: {
  locations: { id: string; organisationId: string; name: string; organisationName: string; town: string }[];
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const id = useId();
  const queryClient = useQueryClient();
  const submit = useSubmitKey();
  const onError = usePosError();
  const { guard, panel } = useStepUp();
  const [locationId, setLocationId] = useState('');
  const [provider, setProvider] = useState('');
  const location = locations.find((l) => l.id === locationId);
  const create = useMutation({
    mutationFn: () =>
      guard(() =>
        api.createPosConnection(
          { organisationId: location!.organisationId, locationId: location!.id },
          { provider: provider.trim() },
          { idempotencyKey: submit.current() },
        ),
      ),
    onSuccess: async () => {
      submit.renew();
      await queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
      toast.show(t('admin.pos.createdDone', { provider: provider.trim() }));
      setProvider('');
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  const bad = invalidFields(create.error);
  return (
    <div className="edcard setcard">
      <div className="edtitle">
        <h2>{t('admin.pos.new')}</h2>
        <p className="meta">{t('admin.pos.newMeta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <div className="setgrid">
            <div className="field">
              <label htmlFor={`${id}-location`}>
                {t('admin.links.location')}
                <span className="req">*</span>
              </label>
              <select id={`${id}-location`} value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">{t('admin.links.chooseLocation')}</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.organisationName} · {l.name} ({l.town})
                  </option>
                ))}
              </select>
            </div>
            <TextInput
              label={t('admin.pos.provider')}
              required
              maxLength={60}
              value={provider}
              invalid={bad.has('provider') || isCode(create.error, 'POS_CONNECTION_EXISTS')}
              onChange={setProvider}
            />
          </div>
        </div>
        {panel}
      </div>
      <div className="pfoot">
        <span />
        <button
          type="button"
          className="btn-primary"
          disabled={create.isPending || !location || provider.trim().length < 2}
          onClick={() => submit.once(() => create.mutateAsync())}
        >
          {t('admin.pos.create')}
        </button>
      </div>
    </div>
  );
}
