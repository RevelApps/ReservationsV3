import type { ImportAiUsage, ImportJob, ImportJobStatus } from '@guestit/contracts';
import { pickLocale } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatBusinessDate } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { useSettingsKey } from '../settings/queries';

/**
 * FEAT-027 part 6: the parts of the import screen around the existing
 * mapping, dry run and commit — the stages, the files of one upload, the
 * permission to read a document with AI, cancelling, what the file held and
 * what was left out, the overbooking of the preview and the AI cost.
 */

const STAGES = ['upload', 'analyse', 'map', 'check', 'import'] as const;
type Stage = (typeof STAGES)[number];

function stageOf(status: ImportJobStatus): Stage {
  switch (status) {
    case 'uploaded':
      return 'upload';
    case 'analyzing':
    case 'awaiting_consent':
    case 'failed':
    case 'cancelled':
      return 'analyse';
    case 'analyzed':
    case 'mapped':
      return 'map';
    case 'validating':
    case 'validated':
      return 'check';
    default:
      return 'import';
  }
}

export function Stages({ status }: { status: ImportJobStatus }) {
  const { t } = useTranslation();
  const current = STAGES.indexOf(stageOf(status));
  const done = status === 'committed';
  return (
    <ol className="impstages" data-testid="import-stages" aria-label={t('settings.import.stages.label')}>
      {STAGES.map((stage, i) => (
        <li
          key={stage}
          className={i < current || done ? 'done' : i === current ? 'now' : undefined}
          aria-current={i === current && !done ? 'step' : undefined}
        >
          <span className="num">{i + 1}</span>
          {t(`settings.import.stages.${stage}`)}
        </li>
      ))}
    </ol>
  );
}

/** The files, sheets or tables of one upload; each is its own import. */
export function BatchList({ job, onOpen }: { job: ImportJob; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  if (!job.batch || job.batch.jobs.length < 2) return null;
  return (
    <div className="impbatch" data-testid="import-batch">
      <p className="t-sm ink2">{t('settings.import.batch.title', { count: job.batch.jobs.length })}</p>
      <ul>
        {job.batch.jobs.map((part) => (
          <li key={part.id}>
            <button
              type="button"
              className={part.id === job.id ? 'chip on' : 'chip'}
              aria-pressed={part.id === job.id}
              onClick={() => onOpen(part.id)}
            >
              {part.part ?? t('settings.import.noName')}
              <span className="ink3"> · {t(`settings.import.status.${part.status}`)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="t-sm ink3">{t('settings.import.batch.note')}</p>
    </div>
  );
}

/** DR-178 b: a document without a table is read by the AI layer only after this explicit permission. */
export function ConsentCard({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const scope = useScope();
  const queryClient = useQueryClient();
  const listKey = useSettingsKey('imports');
  const toast = useToast();
  const submit = useSubmitKey();
  const [agreed, setAgreed] = useState(false);
  const extract = useMutation({
    mutationFn: () => api.extractImport(scope, job.id, job.version, { idempotencyKey: submit.current() }),
    onSuccess: async () => {
      submit.renew();
      await queryClient.invalidateQueries({ queryKey: listKey });
    },
    onError: (error) => {
      submit.renew();
      toast.show(isCode(error, 'STALE_VERSION') ? t('settings.import.errors.STALE_VERSION') : t(errorKey(error)));
    },
  });
  return (
    <div className="impconsent" role="region" aria-labelledby="import-consent" data-testid="import-consent">
      <h3 id="import-consent">{t('settings.import.consent.title')}</h3>
      <p className="t-sm">{t('settings.import.consent.body')}</p>
      <ul className="t-sm ink2">
        <li>{t('settings.import.consent.what')}</li>
        <li>{t('settings.import.consent.once')}</li>
        <li>{t('settings.import.consent.review')}</li>
      </ul>
      <label className="t-sm">
        <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />{' '}
        {t('settings.import.consent.agree')}
      </label>
      <div className="impactions">
        <button
          type="button"
          className="btn-primary"
          disabled={!agreed || extract.isPending}
          data-testid="import-consent-allow"
          onClick={() => extract.mutate()}
        >
          {t('settings.import.consent.allow')}
        </button>
      </div>
    </div>
  );
}

const CANCELLABLE = new Set<ImportJobStatus>([
  'uploaded',
  'analyzing',
  'analyzed',
  'mapped',
  'validating',
  'validated',
  'awaiting_consent',
  'failed',
]);

export function CancelButton({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const scope = useScope();
  const queryClient = useQueryClient();
  const listKey = useSettingsKey('imports');
  const toast = useToast();
  const submit = useSubmitKey();
  const [asking, setAsking] = useState(false);
  const cancel = useMutation({
    mutationFn: () => api.cancelImport(scope, job.id, job.version, { idempotencyKey: submit.current() }),
    onSuccess: async () => {
      submit.renew();
      setAsking(false);
      toast.show(t('settings.import.cancel.done'));
      await queryClient.invalidateQueries({ queryKey: listKey });
    },
    onError: (error) => {
      submit.renew();
      toast.show(t(errorKey(error)));
    },
  });
  if (!CANCELLABLE.has(job.status)) return null;
  if (!asking) {
    return (
      <button type="button" className="btn-secondary" data-testid="import-cancel" onClick={() => setAsking(true)}>
        {t('settings.import.cancel.button')}
      </button>
    );
  }
  return (
    <div className="vmsg waar" role="alertdialog" aria-labelledby="import-cancel-q">
      <span id="import-cancel-q">{t('settings.import.cancel.confirm')}</span>
      <button
        type="button"
        className="btn-danger"
        disabled={cancel.isPending}
        data-testid="import-cancel-confirm"
        onClick={() => cancel.mutate()}
      >
        {t('settings.import.cancel.yes')}
      </button>
      <button type="button" className="btn-secondary" onClick={() => setAsking(false)}>
        {t('settings.import.cancel.no')}
      </button>
    </div>
  );
}

/** What was skipped, what an extraction found and what the file holds that is not imported. */
export function Findings({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const notImported = job.categories?.notImported ?? [];
  const unsupported = job.extraction?.unsupported ?? [];
  if (job.notes.length === 0 && notImported.length === 0 && unsupported.length === 0 && !job.extraction?.records) {
    return null;
  }
  return (
    <div className="impfindings t-sm" data-testid="import-findings">
      {job.extraction?.records ? (
        <p>{t('settings.import.findings.extracted', { count: job.extraction.records })}</p>
      ) : null}
      {job.notes.map((note) => (
        <p key={note.code} className="ink2">
          {t(`settings.import.notes.${note.code}`, { count: note.count })}
        </p>
      ))}
      {unsupported.length > 0 ? (
        <p className="ink2">{t('settings.import.findings.unsupported', { list: unsupported.join(', ') })}</p>
      ) : null}
      {notImported.length > 0 ? (
        <div className="vmsg waar" role="status">
          <Icon name="help" />
          <span>
            {t('settings.import.findings.configuration', {
              list: notImported.map((category) => t(`settings.import.categories.${category}`)).join(', '),
            })}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** DR-178 d: informational; the import still goes ahead (imported reservations bypass capacity, DR-103). */
export function Overbooking({ job }: { job: ImportJob }) {
  const { t, i18n } = useTranslation();
  const scope = useScope();
  const locale = pickLocale([i18n.language]) ?? 'nl';
  const report = useQuery({
    queryKey: [...useSettingsKey('imports'), job.id, 'overbooking', job.preview?.run ?? 0],
    queryFn: () => api.importOverbooking(scope, job.id),
    enabled: job.status === 'validated',
  });
  if (!report.data || report.data.overbookedServices === 0) return null;
  return (
    <div className="impover" data-testid="import-overbooking">
      <div className="vmsg waar" role="status">
        <Icon name="help" />
        <span>
          {t('settings.import.overbooking.summary', {
            count: report.data.overbookedServices,
            guests: report.data.guestsInOverbookedServices,
          })}
        </span>
      </div>
      <ul className="t-sm">
        {report.data.services.slice(0, 10).map((service) => (
          <li key={`${service.businessDate}-${service.serviceId}`}>
            {t('settings.import.overbooking.line', {
              date: formatBusinessDate(service.businessDate, locale),
              service: service.serviceName,
              total: service.existing + service.imported,
              limit: service.limit,
              over: service.over,
            })}
          </li>
        ))}
      </ul>
      <p className="t-sm ink3">{t('settings.import.overbooking.note')}</p>
    </div>
  );
}

/** Tokens and the estimated cost of the AI layer for one import. */
export function aiCost(usage: ImportAiUsage | null | undefined, t: TFunction) {
  if (!usage || usage.calls === 0) return null;
  const tokens = usage.inputTokens + usage.outputTokens;
  return usage.costUsd === null
    ? t('settings.import.usage.tokens', { tokens })
    : t('settings.import.usage.cost', { tokens, cost: usage.costUsd.toFixed(usage.costUsd < 0.1 ? 3 : 2) });
}
