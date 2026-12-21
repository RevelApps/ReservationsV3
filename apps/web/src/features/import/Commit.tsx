import { type ImportJob, type ImportProgress, RECONCILIATION_ITEMS, localeTag, pickLocale } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatDateTime } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { useSettingsKey } from '../settings/queries';

/**
 * The import itself (block B25; AIMIG-010..013, IMPORT-006..009; ADR 0006;
 * DR-103): start the commit of the previewed dry run, follow its progress,
 * resume it when it was interrupted, see the result and the reconciliation,
 * download the report, and roll the import back with a reason. The server
 * writes through the guest and reservation services and sends no guest
 * messages; this screen only shows what it did and offers the next step.
 */

const COMMIT_ERRORS = [
  'STALE_VERSION',
  'IMPORT_NOT_READY',
  'IMPORT_COMMITTED',
  'IMPORT_BUSY',
  'IMPORT_NOT_INTERRUPTED',
  'IMPORT_DRY_RUN_STALE',
  'IMPORT_SOURCE_ERASED',
  'IMPORT_NOT_COMMITTED',
  'IMPORT_ROLLED_BACK',
  'FORBIDDEN',
] as const;

/** The statuses in which this section replaces the mapping and the dry run. */
export const COMMIT_STATUSES = new Set([
  'committing',
  'committed',
  'interrupted',
  'rolling_back',
  'rolled_back',
  'rollback_incomplete',
]);

function useCommitError() {
  const { t } = useTranslation();
  const toast = useToast();
  return (error: unknown) => {
    const known = COMMIT_ERRORS.find((code) => isCode(error, code));
    toast.show(known ? t(`settings.import.commit.errors.${known}`) : t(errorKey(error)));
  };
}

function useJobUpdate(job: ImportJob) {
  const queryClient = useQueryClient();
  const listKey = useSettingsKey('imports');
  return async (updated: ImportJob) => {
    queryClient.setQueryData([...listKey, job.id], updated);
    await queryClient.invalidateQueries({ queryKey: listKey, exact: true });
  };
}

export function CommitSection({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  return (
    <section className="impcommit" aria-labelledby="import-commit" data-testid="import-commit">
      <h3 id="import-commit">{t('settings.import.commit.title')}</h3>
      {job.status === 'validated' ? <StartCommit job={job} /> : null}
      {job.status === 'committing' && job.commit ? <Progress progress={job.commit} /> : null}
      {job.status === 'interrupted' && job.commit ? <Interrupted job={job} progress={job.commit} /> : null}
      {job.commit && job.status !== 'committing' && job.status !== 'interrupted' ? <Result job={job} /> : null}
    </section>
  );
}

function StartCommit({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const scope = useScope();
  const submit = useSubmitKey();
  const update = useJobUpdate(job);
  const onError = useCommitError();
  const [duplicate, setDuplicate] = useState(false);
  const ready = job.preview?.ready === true;
  const commit = useMutation({
    mutationFn: (confirmDuplicate: boolean) =>
      api.commitImport(scope, job.id, { version: job.version, confirmDuplicate }, { idempotencyKey: submit.current() }),
    onSuccess: async (updated) => {
      submit.renew();
      setDuplicate(false);
      await update(updated);
    },
    onError: (error) => {
      submit.renew();
      if (isCode(error, 'DUPLICATE_IMPORT')) setDuplicate(true);
      else onError(error);
    },
  });
  return (
    <>
      <p className="t-sm ink2">{t('settings.import.commit.intro')}</p>
      {!ready ? (
        <div className="vmsg waar" role="note" data-testid="import-commit-blocked">
          <Icon name="help" />
          <span>{t('settings.import.commit.notReady')}</span>
        </div>
      ) : null}
      {duplicate ? (
        <div className="vmsg waar impdup" role="alert" data-testid="import-duplicate">
          <Icon name="help" />
          <span>{t('settings.import.commit.duplicate')}</span>
          <button
            type="button"
            className="btn-secondary"
            disabled={commit.isPending}
            onClick={() => commit.mutate(true)}
          >
            {t('settings.import.commit.confirmDuplicate')}
          </button>
        </div>
      ) : null}
      <div className="rowflex impactions">
        <button
          type="button"
          className="btn"
          disabled={!ready || commit.isPending}
          onClick={() => commit.mutate(false)}
        >
          {t('settings.import.commit.start')}
        </button>
      </div>
    </>
  );
}

function ProgressBar({ progress }: { progress: ImportProgress }) {
  const { t } = useTranslation();
  const share = progress.total === 0 ? 1 : progress.done / progress.total;
  return (
    <div
      className="impbar"
      role="progressbar"
      aria-label={t('settings.import.commit.progress')}
      aria-valuemin={0}
      aria-valuemax={progress.total}
      aria-valuenow={progress.done}
    >
      <span style={{ width: `${Math.round(share * 100)}%` }} />
    </div>
  );
}

function Progress({ progress }: { progress: ImportProgress }) {
  const { t } = useTranslation();
  return (
    <div data-testid="import-progress">
      <p className="t-sm ink2" role="status">
        {t('settings.import.commit.running', { done: progress.done, total: progress.total })}
      </p>
      <ProgressBar progress={progress} />
    </div>
  );
}

function Interrupted({ job, progress }: { job: ImportJob; progress: ImportProgress }) {
  const { t } = useTranslation();
  const scope = useScope();
  const submit = useSubmitKey();
  const update = useJobUpdate(job);
  const onError = useCommitError();
  const resume = useMutation({
    mutationFn: () => api.resumeImport(scope, job.id, job.version, { idempotencyKey: submit.current() }),
    onSuccess: async (updated) => {
      submit.renew();
      await update(updated);
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  return (
    <div data-testid="import-interrupted">
      <div className="vmsg waar" role="alert">
        <Icon name="help" />
        <span>
          {progress.resumable
            ? t('settings.import.commit.interrupted', { done: progress.done, total: progress.total })
            : t('settings.import.commit.notResumable', { done: progress.done, total: progress.total })}
        </span>
      </div>
      <ProgressBar progress={progress} />
      <div className="rowflex impactions">
        {progress.resumable && (
          <button type="button" className="btn" disabled={resume.isPending} onClick={() => resume.mutate()}>
            {t('settings.import.commit.resume')}
          </button>
        )}
        {/* DR-194 (D1): an import that cannot be resumed can only be rolled back, so that is the action. */}
        <RollbackForm job={job} prominent={!progress.resumable} />
      </div>
    </div>
  );
}

function Result({ job }: { job: ImportJob }) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const locale = pickLocale([i18n.language]) ?? 'nl';
  const n = (value: number) => value.toLocaleString(localeTag(locale));
  const commit = job.commit!;
  const figures: [string, number][] = [
    ['guestsCreated', commit.guests.created],
    ['guestsUpdated', commit.guests.updated],
    ['guestsMerged', commit.guests.merged],
    ['reservations', commit.reservations.created],
    ['skipped', commit.skipped],
    ['failed', commit.failed],
  ];
  const reconciliation = job.reconciliation;
  const rollback = job.rollback;
  return (
    <div data-testid="import-result">
      {job.status === 'committed' ? (
        <div className="vmsg goed" role="status">
          <Icon name="check" />
          <span>
            {t('settings.import.commit.done', {
              when: commit.finishedAt ? formatDateTime(commit.finishedAt, locale, location.timezone) : '',
            })}
          </span>
        </div>
      ) : null}
      <dl className="impfigs impresult">
        {figures.map(([name, value]) => (
          <div key={name} className="impfig" data-testid={`result-${name}`}>
            <dt>{t(`settings.import.commit.fig.${name}`)}</dt>
            <dd>{n(value)}</dd>
          </div>
        ))}
      </dl>
      {reconciliation ? (
        <div className="imprecon" data-testid="import-reconciliation">
          <h4>{t('settings.import.commit.reconciliation')}</h4>
          {reconciliation.differences === 0 ? (
            <p className="t-sm ink2">{t('settings.import.commit.reconOk')}</p>
          ) : (
            <div className="vmsg waar" role="status">
              <Icon name="help" />
              <span>{t('settings.import.commit.reconDiff', { count: reconciliation.differences })}</span>
            </div>
          )}
          <div className="impscroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('settings.import.commit.reconItem')}</th>
                  <th className="num">{t('settings.import.commit.expected')}</th>
                  <th className="num">{t('settings.import.commit.actual')}</th>
                </tr>
              </thead>
              <tbody>
                {RECONCILIATION_ITEMS.map((item) => {
                  const row = reconciliation.items.find((x) => x.item === item);
                  if (!row) return null;
                  return (
                    <tr key={item} className={row.expected !== row.actual ? 'impdiff' : undefined}>
                      <td>{t(`settings.import.commit.recon.${item}`)}</td>
                      <td className="num">{n(row.expected)}</td>
                      <td className="num">{n(row.actual)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {rollback ? (
        <div className="improllback" data-testid="import-rollback-result">
          <h4>{t('settings.import.commit.rollbackTitle')}</h4>
          {job.status === 'rolling_back' ? (
            <p className="t-sm ink2" role="status">
              {t('settings.import.commit.rollingBack')}
            </p>
          ) : (
            <>
              {job.status === 'rollback_incomplete' ? (
                <div className="vmsg fout" role="alert">
                  <Icon name="x" />
                  <span>{t('settings.import.commit.rollbackIncomplete')}</span>
                </div>
              ) : (
                <div className="vmsg goed" role="status">
                  <Icon name="check" />
                  <span>
                    {t('settings.import.commit.rolledBack', {
                      when: rollback.finishedAt ? formatDateTime(rollback.finishedAt, locale, location.timezone) : '',
                    })}
                  </span>
                </div>
              )}
              <p className="t-sm ink2 impreason">
                {t('settings.import.commit.reasonWas', { reason: rollback.reason })}
              </p>
              <dl className="impfigs impresult">
                {(
                  [
                    ['reverted', rollback.reverted],
                    ['skipped', rollback.skipped],
                    ['unchanged', rollback.unchanged],
                    ['failed', rollback.failed],
                  ] as const
                ).map(([name, value]) => (
                  <div key={name} className="impfig" data-testid={`rollback-${name}`}>
                    <dt>{t(`settings.import.commit.rollbackFig.${name}`)}</dt>
                    <dd>{n(value)}</dd>
                  </div>
                ))}
              </dl>
              {rollback.skipped > 0 ? (
                <div className="vmsg waar" role="status" data-testid="import-rollback-skipped">
                  <Icon name="help" />
                  <span>{t('settings.import.commit.skippedRows', { count: rollback.skipped })}</span>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      <div className="rowflex impactions">
        <ReportDownload job={job} />
        {job.status === 'committed' || job.status === 'rollback_incomplete' ? <RollbackForm job={job} /> : null}
      </div>
    </div>
  );
}

function ReportDownload({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const download = useMutation({
    mutationFn: () => api.importReportCsv(scope, job.id),
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    },
    onError: (error) => toast.show(t(errorKey(error))),
  });
  return (
    <button type="button" className="btn-secondary" disabled={download.isPending} onClick={() => download.mutate()}>
      <Icon name="file" /> {t('settings.import.commit.report')}
    </button>
  );
}

function RollbackForm({ job, prominent = false }: { job: ImportJob; prominent?: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const submit = useSubmitKey();
  const update = useJobUpdate(job);
  const onError = useCommitError();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const rollback = useMutation({
    mutationFn: () =>
      api.rollbackImport(
        scope,
        job.id,
        { version: job.version, reason: reason.trim() },
        { idempotencyKey: submit.current() },
      ),
    onSuccess: async (updated) => {
      submit.renew();
      setOpen(false);
      await update(updated);
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  const label =
    job.status === 'rollback_incomplete'
      ? t('settings.import.commit.retryRollback')
      : t('settings.import.commit.rollback');
  if (!open) {
    return (
      <button type="button" className={prominent ? 'btn' : 'btn-secondary'} onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="imprbform" data-testid="import-rollback-form">
      <p className="t-sm ink2">{t('settings.import.commit.rollbackIntro')}</p>
      <div className="field">
        <label htmlFor={`${id}-reason`}>
          {t('settings.import.commit.reason')}
          <span className="req">*</span>
        </label>
        <textarea
          id={`${id}-reason`}
          value={reason}
          maxLength={500}
          rows={2}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <div className="rowflex">
        <button
          type="button"
          className="btn-danger"
          disabled={reason.trim() === '' || rollback.isPending}
          onClick={() => rollback.mutate()}
        >
          {t('settings.import.commit.confirmRollback')}
        </button>
        <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
          {t('settings.import.commit.cancel')}
        </button>
      </div>
    </div>
  );
}
