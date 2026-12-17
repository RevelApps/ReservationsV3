import type { ImportAiSetting } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { useMe } from '../../lib/session/session';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { consoleRights } from './model';
import {
  ADMIN_KEY,
  useAdminFailedImports,
  useAdminImportTemplates,
  useAdminImportUsage,
  useImportAiSetting,
} from './queries';

const PERIODS = [7, 30, 90, 365] as const;

/**
 * Guestit Admin → AI import (FEAT-027 part 7; DR-178; ADR 0021): the AI
 * import kill switch, AI usage and estimated cost per organisation, the
 * latest failed imports and the learned templates. Counts, codes and
 * structure only — never a file name or a guest. import.execute on a Guestit
 * role (platform_admin); the server decides.
 */
export function ImportsPage() {
  const { t } = useTranslation();
  const me = useMe();
  const rights = consoleRights(me.data);
  if (!rights.imports) return <EmptyState title={t('admin.imports.noAccess')} />;
  return (
    <div className="resscreen admpage">
      <div className="screenhead">
        <div>
          <h1>{t('admin.imports.title')}</h1>
          <p className="sub">{t('admin.imports.sub')}</p>
        </div>
      </div>
      <div className="setstack">
        <AiSwitch />
        <Usage />
        <Failed />
        <Templates />
      </div>
    </div>
  );
}

function AiSwitch() {
  const { t, i18n } = useTranslation();
  const setting = useImportAiSetting(true);
  const queryClient = useQueryClient();
  const toast = useToast();
  const submit = useSubmitKey();
  const { guard, panel } = useStepUp();
  const change = useMutation({
    mutationFn: (current: ImportAiSetting) =>
      guard(() => api.updateImportAiSetting(!current.aiEnabled, current.version, { idempotencyKey: submit.current() })),
    onSuccess: async (next) => {
      submit.renew();
      queryClient.setQueryData([...ADMIN_KEY, 'imports', 'setting'], next);
      toast.show(t(next.aiEnabled ? 'admin.imports.switch.turnedOn' : 'admin.imports.switch.turnedOff'));
    },
    onError: async (error) => {
      submit.renew();
      if (error instanceof StepUpCancelled) return;
      if (isCode(error, 'STALE_VERSION')) {
        toast.show(t('admin.imports.switch.stale'));
        await queryClient.invalidateQueries({ queryKey: [...ADMIN_KEY, 'imports', 'setting'] });
        return;
      }
      toast.show(t(errorKey(error)));
    },
  });
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="edcard setcard" data-testid="import-ai-switch">
      <div className="edtitle">
        <h2>{t('admin.imports.switch.title')}</h2>
        <p className="meta">{t('admin.imports.switch.meta')}</p>
      </div>
      <div className="pbody">
        {setting.isPending ? (
          <LoadingState />
        ) : setting.error || !setting.data ? (
          <ErrorState error={setting.error} onRetry={() => void setting.refetch()} />
        ) : (
          <div className="admswitch">
            <span className={`pill ${setting.data.aiEnabled ? 'pos' : 'neg'}`} data-testid="import-ai-state">
              {t(setting.data.aiEnabled ? 'admin.imports.switch.on' : 'admin.imports.switch.off')}
            </span>
            <span className="t-sm ink3">
              {t('admin.imports.switch.changed', { at: date.format(new Date(setting.data.updatedAt)) })}
            </span>
            <button
              type="button"
              className={setting.data.aiEnabled ? 'btn-danger' : 'btn-primary'}
              disabled={change.isPending}
              data-testid="import-ai-toggle"
              onClick={() => change.mutate(setting.data)}
            >
              {t(setting.data.aiEnabled ? 'admin.imports.switch.turnOff' : 'admin.imports.switch.turnOn')}
            </button>
          </div>
        )}
        <p className="t-sm ink2">{t('admin.imports.switch.note')}</p>
        {panel}
      </div>
    </div>
  );
}

function Usage() {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [days, setDays] = useState<number>(30);
  const usage = useAdminImportUsage(days, true);
  const number = new Intl.NumberFormat(i18n.language);
  const money = new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 4,
  });
  return (
    <div className="edcard setcard admscroll">
      <div className="edtitle">
        <h2>{t('admin.imports.usage.title')}</h2>
        <p className="meta">{t('admin.imports.usage.meta')}</p>
      </div>
      <div className="pbody">
        <div className="field">
          <label htmlFor={`${id}-days`}>{t('admin.imports.usage.period')}</label>
          <select id={`${id}-days`} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {t('admin.imports.usage.days', { count: p })}
              </option>
            ))}
          </select>
        </div>
        {usage.isPending ? (
          <LoadingState />
        ) : usage.error || !usage.data ? (
          <ErrorState error={usage.error} onRetry={() => void usage.refetch()} />
        ) : usage.data.items.length === 0 ? (
          <EmptyState title={t('admin.imports.usage.empty')} />
        ) : (
          <table className="tbl" aria-label={t('admin.imports.usage.title')} data-testid="import-usage">
            <thead>
              <tr>
                <th>{t('admin.imports.organisation')}</th>
                <th className="num">{t('admin.imports.usage.imports')}</th>
                <th className="num">{t('admin.imports.usage.failed')}</th>
                <th className="num">{t('admin.imports.usage.calls')}</th>
                <th className="num admhide">{t('admin.imports.usage.tokens')}</th>
                <th className="num">{t('admin.imports.usage.cost')}</th>
              </tr>
            </thead>
            <tbody>
              {usage.data.items.map((line) => (
                <tr key={line.organisationId}>
                  <td>
                    <b>{line.organisationName}</b>
                  </td>
                  <td className="num">{number.format(line.imports)}</td>
                  <td className="num">{number.format(line.failed)}</td>
                  <td className="num">{number.format(line.aiCalls)}</td>
                  <td className="num admhide">{number.format(line.inputTokens + line.outputTokens)}</td>
                  <td className="num">
                    {money.format(line.costUsd)}
                    {line.unpricedCalls > 0 ? (
                      <small className="ink3">
                        {' '}
                        {t('admin.imports.usage.unpriced', { count: line.unpricedCalls })}
                      </small>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>{t('admin.imports.usage.total')}</th>
                <th className="num">{number.format(usage.data.totals.imports)}</th>
                <th />
                <th className="num">{number.format(usage.data.totals.aiCalls)}</th>
                <th className="num admhide">
                  {number.format(usage.data.totals.inputTokens + usage.data.totals.outputTokens)}
                </th>
                <th className="num">{money.format(usage.data.totals.costUsd)}</th>
              </tr>
            </tfoot>
          </table>
        )}
        <p className="t-sm ink3">{t('admin.imports.usage.estimate')}</p>
      </div>
    </div>
  );
}

function Failed() {
  const { t, i18n } = useTranslation();
  const failed = useAdminFailedImports(true);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="edcard setcard admscroll">
      <div className="edtitle">
        <h2>{t('admin.imports.failed.title')}</h2>
        <p className="meta">{t('admin.imports.failed.meta')}</p>
      </div>
      <div className="pbody">
        {failed.isPending ? (
          <LoadingState />
        ) : failed.error || !failed.data ? (
          <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
        ) : failed.data.items.length === 0 ? (
          <EmptyState title={t('admin.imports.failed.empty')} />
        ) : (
          <table className="tbl" aria-label={t('admin.imports.failed.title')} data-testid="import-failed">
            <thead>
              <tr>
                <th>{t('admin.imports.restaurant')}</th>
                <th>{t('admin.imports.failed.type')}</th>
                <th>{t('admin.imports.failed.reason')}</th>
                <th className="admhide">{t('admin.imports.failed.at')}</th>
              </tr>
            </thead>
            <tbody>
              {failed.data.items.map((line) => (
                <tr key={line.id}>
                  <td>
                    <b>{line.organisationName}</b>
                    <br />
                    <small className="ink3">{line.locationName}</small>
                  </td>
                  <td>{line.sourceType.toUpperCase()}</td>
                  <td>
                    {line.failure ? t(`settings.import.failure.${line.failure}`) : t('admin.imports.failed.unknown')}
                  </td>
                  <td className="admhide">{date.format(new Date(line.createdAt))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function Templates() {
  const { t, i18n } = useTranslation();
  const templates = useAdminImportTemplates(true);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' });
  return (
    <div className="edcard setcard admscroll">
      <div className="edtitle">
        <h2>{t('admin.imports.templates.title')}</h2>
        <p className="meta">{t('admin.imports.templates.meta')}</p>
      </div>
      <div className="pbody">
        {templates.isPending ? (
          <LoadingState />
        ) : templates.error || !templates.data ? (
          <ErrorState error={templates.error} onRetry={() => void templates.refetch()} />
        ) : templates.data.items.length === 0 ? (
          <EmptyState title={t('admin.imports.templates.empty')} />
        ) : (
          <table className="tbl" aria-label={t('admin.imports.templates.title')} data-testid="import-templates">
            <thead>
              <tr>
                <th>{t('admin.imports.organisation')}</th>
                <th>{t('admin.imports.templates.platform')}</th>
                <th className="num">{t('admin.imports.templates.columns')}</th>
                <th className="num">{t('admin.imports.templates.uses')}</th>
                <th>{t('admin.imports.templates.status')}</th>
                <th className="admhide">{t('admin.imports.templates.lastUsed')}</th>
              </tr>
            </thead>
            <tbody>
              {templates.data.items.map((line) => (
                <tr key={line.id}>
                  <td>
                    <b>{line.organisationName}</b>
                    <br />
                    <small className="ink3">{t('admin.imports.templates.version', { version: line.version })}</small>
                  </td>
                  <td>{line.platform ?? t('admin.imports.templates.noPlatform')}</td>
                  <td className="num">
                    {t('admin.imports.templates.mapped', { mapped: line.mappedColumns, total: line.columns })}
                  </td>
                  <td className="num">{line.uses}</td>
                  <td>
                    <span className={`pill ${line.status === 'active' ? 'pos' : 'neu'}`}>
                      {t(`admin.imports.templates.${line.status}`)}
                    </span>
                  </td>
                  <td className="admhide">{line.lastUsedAt ? date.format(new Date(line.lastUsedAt)) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
