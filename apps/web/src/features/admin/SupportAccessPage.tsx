import type { SupportAccess } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { ME_KEY, useMe } from '../../lib/session/session';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { consoleRights, minutesLeft, reasonOk, SUPPORT_DURATIONS } from './model';
import { ADMIN_KEY, useAdminOrganisations, useAllSupportAccess, useMySupportAccess } from './queries';

/**
 * Guestit Admin → Support access (block B27a; decision B5; register DR-79 b):
 * a support user opens access to one organisation with a reason for at most
 * 8 hours, works in its workspace, and ends it — or it ends by itself. A
 * platform_admin sees every access and can revoke one early. Every change
 * asks for the password (step-up) and is audited.
 */
export function SupportAccessPage() {
  const { t } = useTranslation();
  const me = useMe();
  const rights = consoleRights(me.data);
  return (
    <div className="resscreen admpage">
      <div className="screenhead">
        <div>
          <h1>{t('admin.support.title')}</h1>
          <p className="sub">{t('admin.support.sub')}</p>
        </div>
      </div>
      <div className="setstack">
        {rights.access ? <OpenForm /> : null}
        {rights.access ? <MyAccess /> : null}
        {rights.manage ? <AllAccess /> : null}
        {!rights.access && !rights.manage ? <EmptyState title={t('admin.support.noAccess')} /> : null}
      </div>
    </div>
  );
}

function useRefresh() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
    // A live access changes the user's memberships: the workspace lists the organisation.
    await queryClient.invalidateQueries({ queryKey: ME_KEY });
    await queryClient.invalidateQueries({ queryKey: ['locations'] });
  };
}

function OpenForm() {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh();
  const id = useId();
  const [params] = useSearchParams();
  const organisations = useAdminOrganisations();
  const submit = useSubmitKey();
  const { guard, panel } = useStepUp();
  const [organisationId, setOrganisationId] = useState(params.get('organisation') ?? '');
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState<number>(60);
  const open = useMutation({
    mutationFn: () =>
      guard(() =>
        api.openSupportAccess({ organisationId, reason: reason.trim(), minutes }, { idempotencyKey: submit.current() }),
      ),
    onSuccess: async (access) => {
      submit.renew();
      setReason('');
      await refresh();
      toast.show(t('admin.support.opened', { name: access.organisationName }));
    },
    onError: (error) => {
      submit.renew();
      if (error instanceof StepUpCancelled || isCode(error, 'VALIDATION_FAILED')) return;
      toast.show(isCode(error, 'SUPPORT_ACCESS_LIVE') ? t('admin.support.errors.live') : t(errorKey(error)));
    },
  });
  const choices = (organisations.data?.items ?? []).filter((o) => !o.archived);
  return (
    <div className="edcard setcard">
      <div className="edtitle">
        <h2>{t('admin.support.openTitle')}</h2>
        <p className="meta">{t('admin.support.openMeta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <div className="setgrid">
            <div className="field">
              <label htmlFor={`${id}-org`}>
                {t('admin.support.organisation')}
                <span className="req">*</span>
              </label>
              <select id={`${id}-org`} value={organisationId} onChange={(e) => setOrganisationId(e.target.value)}>
                <option value="">{t('admin.support.choose')}</option>
                {choices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.town ? `${o.name} · ${o.town}` : o.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`${id}-min`}>{t('admin.support.duration')}</label>
              <select id={`${id}-min`} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {SUPPORT_DURATIONS.map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? t('admin.support.minutes', { count: m }) : t('admin.support.hours', { count: m / 60 })}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor={`${id}-reason`}>
              {t('admin.support.reason')}
              <span className="req">*</span>
            </label>
            <textarea
              id={`${id}-reason`}
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <p className="t-sm ink3">{t('admin.support.reasonHint')}</p>
          </div>
        </div>
        {panel}
      </div>
      <div className="pfoot">
        <span />
        <button
          type="button"
          className="btn-primary"
          disabled={open.isPending || organisationId === '' || !reasonOk(reason)}
          onClick={() => submit.once(() => open.mutateAsync())}
        >
          {t('admin.support.open')}
        </button>
      </div>
    </div>
  );
}

function MyAccess() {
  const { t } = useTranslation();
  const query = useMySupportAccess(true);
  return (
    <AccessTable
      title={t('admin.support.mineTitle')}
      query={query}
      action="end"
      empty={t('admin.support.mineEmpty')}
      showUser={false}
    />
  );
}

function AllAccess() {
  const { t } = useTranslation();
  const query = useAllSupportAccess(true);
  return (
    <AccessTable
      title={t('admin.support.allTitle')}
      query={query}
      action="revoke"
      empty={t('admin.support.allEmpty')}
      showUser
    />
  );
}

function AccessTable({
  title,
  query,
  action,
  empty,
  showUser,
}: {
  title: string;
  query: ReturnType<typeof useMySupportAccess>;
  action: 'end' | 'revoke';
  empty: string;
  showUser: boolean;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh();
  const { guard, panel } = useStepUp();
  const finish = useMutation({
    mutationFn: (access: SupportAccess) =>
      guard(() => (action === 'end' ? api.endSupportAccess(access.id) : api.revokeSupportAccess(access.id))),
    onSuccess: async (access) => {
      await refresh();
      toast.show(
        t(action === 'end' ? 'admin.support.ended' : 'admin.support.revoked', { name: access.organisationName }),
      );
    },
    onError: async (error) => {
      if (error instanceof StepUpCancelled) return;
      await refresh();
      toast.show(isCode(error, 'SUPPORT_ACCESS_ENDED') ? t('admin.support.errors.ended') : t(errorKey(error)));
    },
  });
  const time = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' });
  const now = new Date();
  return (
    <div className="edcard setcard admscroll">
      <div className="edtitle">
        <h2>{title}</h2>
      </div>
      {panel}
      {query.isPending ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data.items.length === 0 ? (
        <EmptyState title={empty} />
      ) : (
        <table className="tbl" aria-label={title}>
          <thead>
            <tr>
              <th>{t('admin.support.organisation')}</th>
              {showUser ? <th>{t('admin.support.user')}</th> : null}
              <th className="admhide">{t('admin.support.reason')}</th>
              <th>{t('admin.support.status')}</th>
              <th aria-label={t('admin.orgs.actions')} />
            </tr>
          </thead>
          <tbody>
            {query.data.items.map((g) => (
              <tr key={g.id}>
                <td>
                  <b>{g.organisationName}</b>
                  <div className="t-sm ink3">{time.format(new Date(g.grantedAt))}</div>
                </td>
                {showUser ? (
                  <td>
                    {g.user.name}
                    <div className="t-sm ink3">{g.user.email}</div>
                  </td>
                ) : null}
                <td className="t-sm admhide">{g.reason}</td>
                <td>
                  <span className={`pill ${g.status === 'live' ? 'pos' : 'neu'}`}>
                    {t(`admin.support.statuses.${g.status}`)}
                  </span>
                  <div className="t-sm ink3">
                    {g.status === 'live'
                      ? t('admin.support.left', { count: minutesLeft(g.expiresAt, now) })
                      : time.format(new Date(g.revokedAt ?? g.expiresAt))}
                  </div>
                </td>
                <td>
                  {g.status === 'live' ? (
                    <span className="rowflex">
                      {action === 'end' ? (
                        <Link className="btn-secondary" to="/select-location">
                          {t('admin.support.toWorkspace')}
                        </Link>
                      ) : null}
                      <button
                        type="button"
                        className="btn-danger"
                        disabled={finish.isPending}
                        onClick={() => finish.mutate(g)}
                      >
                        {t(action === 'end' ? 'admin.support.end' : 'admin.support.revoke')}
                      </button>
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
