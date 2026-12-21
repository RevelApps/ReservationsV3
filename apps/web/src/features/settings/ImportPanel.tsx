import {
  IMPORT_LIMITS,
  type ImportJob,
  type ImportJobStatus,
  type ImportJobSummary,
  type MappingEntry,
  type MappingLevel,
  missingFields,
  MULTI_COLUMN_FIELDS,
  TARGET_FIELD_KEYS,
  type TargetField,
  VALUE_TARGETS,
  type ValueMappedField,
  pickLocale,
} from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatDateTime } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { stackTable } from '../../ui/stackTable';
import { useScope } from '../reservations/queries';
import { COMMIT_STATUSES, CommitSection } from '../import/Commit';
import { DryRunSection } from '../import/DryRun';
import { aiCost, BatchList, CancelButton, ConsentCard, Findings, Overbooking, Stages } from '../import/Wizard';
import { useSettingsKey } from './queries';

const MB = 1024 * 1024;
const ACCEPT = '.csv,.tsv,.txt,.xlsx,.xls,.ods,.json,.xml,.html,.htm,.docx,.sql,.pdf,.png,.jpg,.jpeg,.webp,.gif,.zip';

const STATUS_TONE: Record<ImportJobStatus, string> = {
  uploaded: 'neu',
  analyzing: 'neu',
  analyzed: 'cau',
  mapped: 'pos',
  validating: 'neu',
  validated: 'pos',
  committing: 'neu',
  committed: 'pos',
  interrupted: 'cau',
  rolling_back: 'neu',
  rolled_back: 'neu',
  rollback_incomplete: 'neg',
  failed: 'neg',
  awaiting_consent: 'cau',
  cancelled: 'neu',
};
/** Work running in the background (block B23–B25): the job is fetched again every second until it is done. */
const BUSY = new Set<ImportJobStatus>(['analyzing', 'validating', 'committing', 'rolling_back']);
const LEVEL_TONE: Record<MappingLevel, string> = { high: 'pos', medium: 'cau', low: 'neg' };

const UPLOAD_ERRORS = [
  'IMPORT_DOC',
  'IMPORT_TYPE',
  'IMPORT_TOO_LARGE',
  'IMPORT_EMPTY',
  'IMPORT_UNAVAILABLE',
  'IMPORT_ZIP',
  'IMPORT_ZIP_EMPTY',
  'IMPORT_BATCH',
] as const;
const MAP_ERRORS = [
  'STALE_VERSION',
  'IMPORT_DUPLICATE_TARGET',
  'IMPORT_UNKNOWN_COLUMN',
  'IMPORT_VALUE_MAPPING',
  'IMPORT_OTHER_LOCATION_COLUMN',
  'IMPORT_NOT_ANALYZED',
  'IMPORT_FILE_MISSING',
  'IMPORT_BUSY',
  'IMPORT_FAILED',
  'IMPORT_BATCH_COMMITTING',
] as const;

const GUEST_FIELDS = TARGET_FIELD_KEYS.filter((field) => field.startsWith('guest.'));
const RESERVATION_FIELDS = TARGET_FIELD_KEYS.filter((field) => field.startsWith('reservation.'));
const fieldKey = (field: TargetField) => field.replace('.', '_');

function useImportError(codes: readonly string[]) {
  const { t } = useTranslation();
  const toast = useToast();
  return (error: unknown) => {
    const known = codes.find((code) => isCode(error, code));
    toast.show(known ? t(`settings.import.errors.${known}`) : t(errorKey(error)));
  };
}

/**
 * Settings → Data → Import (block B23; AIMIG-001..004, IMPORT-001,
 * IMPORT-002; DR-101): upload an export file, see what was found in it and
 * map its columns onto Guestit's fields — the AI proposal when one is
 * configured, otherwise by hand; then the dry run with its preview and the
 * exception review (block B24, features/import), and the import itself with
 * its progress, result, report and rollback (block B25). The server checks
 * every choice against the allowlist and the file's sample.
 */
export function ImportPanel() {
  const { t } = useTranslation();
  const scope = useScope();
  const listKey = useSettingsKey('imports');
  const list = useQuery({ queryKey: listKey, queryFn: () => api.imports(scope) });
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className="setstack imppage">
      <div className="screenhead">
        <div>
          <h1>{t('settings.import.title')}</h1>
          <p className="sub">{t('settings.import.sub')}</p>
        </div>
      </div>
      <div className="secguide" role="note">
        {t('settings.import.note')}
      </div>
      <UploadCard onAnalyzing={setSelected} />
      {selected ? <JobDetail id={selected} onClose={() => setSelected(null)} onOpen={setSelected} /> : null}
      <section className="edcard setcard" aria-labelledby="import-history">
        <div className="edtitle">
          <h2 id="import-history">{t('settings.import.history')}</h2>
        </div>
        <div className="pbody">
          {list.isPending ? (
            <LoadingState />
          ) : list.error || !list.data ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : list.data.items.length === 0 ? (
            <EmptyState title={t('settings.import.empty')} />
          ) : (
            <HistoryTable jobs={list.data.items} selected={selected} onOpen={setSelected} />
          )}
        </div>
      </section>
    </div>
  );
}

/**
 * The files of a drop, or null when the drop holds a folder: a folder arrives
 * as a file without content, so it is refused instead of uploaded.
 */
function droppedFiles(data: DataTransfer): File[] | null {
  const items = Array.from(data.items ?? []);
  if (items.some((item) => item.webkitGetAsEntry?.()?.isDirectory)) return null;
  return Array.from(data.files);
}

function UploadCard({ onAnalyzing }: { onAnalyzing: (id: string) => void }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  // A file dropped beside the box must not open in the tab: the browser would
  // show the whole export (every guest in it) and leave the import screen.
  // Only file drags are stopped, and only while this screen is open.
  useEffect(() => {
    const keep = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    window.addEventListener('dragover', keep);
    window.addEventListener('drop', keep);
    return () => {
      window.removeEventListener('dragover', keep);
      window.removeEventListener('drop', keep);
    };
  }, []);
  const queryClient = useQueryClient();
  const listKey = useSettingsKey('imports');
  const inputId = useId();
  const onError = useImportError(UPLOAD_ERRORS);
  const submit = useSubmitKey();
  const [dragging, setDragging] = useState(false);
  const upload = useMutation({
    // FEAT-027: several files at once are one upload (a batch); a ZIP file, a workbook's sheets and
    // a file's tables become parts too. Every part is analysed; the first one opens.
    mutationFn: async (files: File[]) => {
      const jobs: ImportJob[] = [];
      let batchId: string | undefined;
      for (const file of files) {
        const job = await api.uploadImport(scope, file, file.name, batchId ? { batchId } : { group: files.length > 1 });
        batchId ??= job.batch?.id;
        const parts = job.batch && !jobs.some((j) => j.batch?.id === job.batch!.id) ? job.batch.jobs : [job];
        for (const part of parts) {
          if (jobs.some((j) => j.id === part.id)) continue;
          jobs.push(part.id === job.id ? job : await api.importJob(scope, part.id));
        }
      }
      const analysed: ImportJob[] = [];
      for (const job of jobs) {
        if (job.status !== 'uploaded') continue;
        analysed.push(
          await api.analyzeImport(scope, job.id, job.version, { idempotencyKey: `${submit.current()}-${job.id}` }),
        );
      }
      return analysed[0] ?? jobs[0]!;
    },
    onSuccess: async (job) => {
      submit.renew();
      onAnalyzing(job.id);
      await queryClient.invalidateQueries({ queryKey: listKey });
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  return (
    <section className="edcard setcard" aria-labelledby="import-upload">
      <div className="edtitle">
        <h2 id="import-upload">{t('settings.import.upload')}</h2>
        <p className="meta">{t('settings.import.formats', { mb: IMPORT_LIMITS.fileBytes / MB })}</p>
      </div>
      <div className="pbody">
        <label
          htmlFor={inputId}
          className={dragging ? 'impdrop drag' : 'impdrop'}
          data-testid="import-drop"
          onDragOver={(event) => {
            event.preventDefault();
            if (!upload.isPending) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            if (upload.isPending) return;
            const files = droppedFiles(event.dataTransfer);
            if (!files) toast.show(t('settings.import.noFolder'));
            else if (files.length > 0) upload.mutate(files);
          }}
        >
          <Icon name="file" />
          <span>{upload.isPending ? t('settings.import.uploading') : t('settings.import.choose')}</span>
          <span className="hint">{t('settings.import.docHint')}</span>
        </label>
        <input
          id={inputId}
          type="file"
          className="sr-only"
          accept={ACCEPT}
          multiple
          disabled={upload.isPending}
          data-testid="import-file"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            if (files.length > 0) upload.mutate(files);
          }}
        />
      </div>
    </section>
  );
}

function HistoryTable({
  jobs,
  selected,
  onOpen,
}: {
  jobs: ImportJobSummary[];
  selected: string | null;
  onOpen: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const locale = pickLocale([i18n.language]) ?? 'nl';
  return (
    <table className="tbl rowcards" ref={stackTable} aria-label={t('settings.import.history')}>
      <thead>
        <tr>
          <th>{t('settings.import.col.file')}</th>
          <th>{t('settings.import.col.when')}</th>
          <th>{t('settings.import.col.status')}</th>
          <th>{t('settings.import.col.ai')}</th>
          <th aria-label={t('settings.import.open')} />
        </tr>
      </thead>
      <tbody>
        {jobs.map((job) => (
          <tr key={job.id} data-testid="import-row" className={job.id === selected ? 'impsel' : undefined}>
            <td>
              <b>{job.filename ?? t('settings.import.noName')}</b>
              <div className="t-sm ink3">
                {job.sourceType.toUpperCase()}
                {job.batch?.part ? ` · ${job.batch.part}` : ''}
              </div>
            </td>
            <td className="t-sm">{formatDateTime(job.createdAt, locale, location.timezone)}</td>
            <td>
              <span className={`pill ${STATUS_TONE[job.status]}`}>{t(`settings.import.status.${job.status}`)}</span>
            </td>
            <td className="t-sm" data-testid="import-row-ai">
              {aiCost(job.ai.usage, t) ?? '—'}
            </td>
            <td>
              <button type="button" className="btn-secondary" onClick={() => onOpen(job.id)}>
                {t('settings.import.open')}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function JobDetail({ id, onClose, onOpen }: { id: string; onClose: () => void; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const scope = useScope();
  const queryClient = useQueryClient();
  const listKey = useSettingsKey('imports');
  const key = [...useSettingsKey('imports'), id];
  const job = useQuery({
    queryKey: key,
    queryFn: () => api.importJob(scope, id),
    // The analysis, the dry run, the commit and the rollback run in the background: look again every second.
    refetchInterval: (query) => (query.state.data && BUSY.has(query.state.data.status) ? 1000 : false),
  });
  const status = job.data?.status;
  useEffect(() => {
    if (status && !BUSY.has(status)) void queryClient.invalidateQueries({ queryKey: listKey, exact: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  if (job.isPending) return <LoadingState />;
  if (job.error || !job.data) return <ErrorState error={job.error} onRetry={() => void job.refetch()} />;
  const data = job.data;
  return (
    <section className="edcard setcard" aria-labelledby="import-detail" data-testid="import-detail">
      <div className="edtitle impdetailhead">
        <div>
          <h2 id="import-detail">{data.filename ?? t('settings.import.noName')}</h2>
          <p className="meta">
            {data.schema
              ? t('settings.import.found', {
                  count: data.schema.recordCount,
                  columns: data.schema.columns.length,
                  type: data.sourceType.toUpperCase(),
                })
              : data.sourceType.toUpperCase()}
          </p>
        </div>
        <span className={`pill ${STATUS_TONE[data.status]}`}>{t(`settings.import.status.${data.status}`)}</span>
        <CancelButton job={data} />
        <button type="button" className="btn-secondary" onClick={onClose}>
          {t('settings.import.close')}
        </button>
      </div>
      <div className="pbody">
        <Stages status={data.status} />
        <BatchList job={data} onOpen={onOpen} />
        {data.sameFileAs ? (
          <div className="vmsg waar" role="status">
            <Icon name="help" />
            <span>{t('settings.import.sameFile')}</span>
          </div>
        ) : null}
        {data.status === 'analyzing' || data.status === 'uploaded' ? (
          <p className="t-sm ink3" role="status">
            {t('settings.import.analyzing')}
          </p>
        ) : data.status === 'awaiting_consent' ? (
          <ConsentCard job={data} />
        ) : data.status === 'cancelled' ? (
          <p className="t-sm ink2" role="status" data-testid="import-cancelled">
            {t('settings.import.cancelledNote')}
          </p>
        ) : data.status === 'failed' ? (
          <div className="vmsg fout" role="alert">
            <Icon name="x" />
            <span>{t(`settings.import.failure.${data.failure ?? 'unreadable'}`)}</span>
          </div>
        ) : COMMIT_STATUSES.has(data.status) ? (
          // Block B25: once committed, the mapping and the dry run are fixed; the import and its rollback remain.
          <CommitSection job={data} />
        ) : (
          <>
            <p className="t-sm ink2" data-testid="import-ai">
              {t(`settings.import.ai.${data.ai.outcome}`)}
              {aiCost(data.ai.usage, t) ? <span className="ink3"> · {aiCost(data.ai.usage, t)}</span> : null}
            </p>
            <SourceAndTemplate job={data} />
            <Findings job={data} />
            <MappingEditor key={`${data.id}-${data.version}`} job={data} />
            {data.status === 'mapped' || data.status === 'validating' || data.status === 'validated' ? (
              <DryRunSection job={data} />
            ) : null}
            {data.status === 'validated' ? <Overbooking job={data} /> : null}
            {data.status === 'validated' ? <CommitSection job={data} /> : null}
          </>
        )}
      </div>
    </section>
  );
}

/** DR-194 (l): the standard Zenchef guest export was mapped by the built-in template, without AI. */
function isBuiltinTemplate(job: ImportJob): boolean {
  return !job.template && job.ai.outcome === 'template' && job.source?.recognised === 'Zenchef';
}

/** FEAT-027: the recognised source system and the learned template the analysis used. */
function SourceAndTemplate({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const { source, template } = job;
  if (!source && !template) return null;
  return (
    <div className="t-sm ink3" data-testid="import-source">
      {isBuiltinTemplate(job) ? (
        <p data-testid="import-template-builtin">
          {t('settings.import.template.builtin', { total: job.schema?.columns.length ?? 0 })}
        </p>
      ) : null}
      {template ? (
        <p data-testid="import-template">
          {t(`settings.import.template.${template.match}`, {
            version: template.version,
            matched: template.matchedColumns,
            total: template.totalColumns,
          })}
        </p>
      ) : null}
      {source ? (
        <p>
          {source.recognised
            ? t('settings.import.source.recognised', {
                platform: source.recognised,
                confidence: Math.round(source.confidence * 100),
              })
            : t('settings.import.source.unknown')}{' '}
          {source.recognised ? t('settings.import.source.note') : null}
        </p>
      ) : null}
    </div>
  );
}

function MappingEditor({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const scope = useScope();
  const queryClient = useQueryClient();
  const toast = useToast();
  const listKey = useSettingsKey('imports');
  const submit = useSubmitKey();
  const onError = useImportError(MAP_ERRORS);
  const columns = job.schema?.columns ?? [];
  const saved = new Map<string, MappingEntry>((job.mapping?.entries ?? []).map((entry) => [entry.sourceColumn, entry]));
  const [draft, setDraft] = useState<Record<string, TargetField | null>>(() =>
    Object.fromEntries(
      columns.map((column) => [
        column.name,
        column.otherLocation ? null : (saved.get(column.name)?.targetField ?? null),
      ]),
    ),
  );
  const chosen = Object.values(draft).filter((field): field is TargetField => field !== null);
  const missing = missingFields(chosen);
  const save = useMutation({
    mutationFn: () => {
      // Value mappings stay for columns still mapped to their field (they are edited in the validation step, B24).
      const valueMappings = (job.mapping?.valueMappings ?? []).filter((mapping) => {
        const field = draft[mapping.sourceColumn];
        const allowed: readonly string[] =
          field && field in VALUE_TARGETS ? VALUE_TARGETS[field as ValueMappedField] : [];
        return allowed.includes(mapping.targetValue);
      });
      return api.mapImport(
        scope,
        job.id,
        {
          version: job.version,
          mappings: columns.map((column) => ({ sourceColumn: column.name, targetField: draft[column.name] ?? null })),
          valueMappings,
        },
        { idempotencyKey: submit.current() },
      );
    },
    onSuccess: async (updated) => {
      submit.renew();
      queryClient.setQueryData([...listKey, job.id], updated);
      await queryClient.invalidateQueries({ queryKey: listKey, exact: true });
      toast.show(t('settings.import.saved'));
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  const option = (field: TargetField, column: string) => (
    <option
      key={field}
      value={field}
      disabled={chosen.includes(field) && draft[column] !== field && !MULTI_COLUMN_FIELDS.includes(field)}
    >
      {t(`settings.import.fields.${fieldKey(field)}`)}
    </option>
  );
  return (
    <>
      <div className="impscroll">
        <table className="tbl impmap" aria-label={t('settings.import.mapping')}>
          <thead>
            <tr>
              <th>{t('settings.import.col.column')}</th>
              <th>{t('settings.import.col.field')}</th>
              <th>{t('settings.import.col.confidence')}</th>
              <th>{t('settings.import.col.check')}</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column) => {
              const entry = saved.get(column.name);
              const changed = (entry?.targetField ?? null) !== (draft[column.name] ?? null);
              return (
                <tr key={column.name} data-testid="import-column">
                  <td>
                    <b>{column.name}</b>
                    <div className="t-sm ink3">
                      {t(`settings.import.type.${column.inferredType}`)}
                      {column.samples.length > 0 ? ` · ${column.samples.slice(0, 3).join(' · ')}` : ''}
                    </div>
                  </td>
                  <td>
                    {/* DR-194 (D1): a bookings column of another location can only be ignored (the API refuses
                        any field for it). */}
                    {column.otherLocation ? (
                      <>
                        <select
                          className="selin"
                          aria-label={t('settings.import.fieldFor', { column: column.name })}
                          value=""
                          disabled
                        >
                          <option value="">{t('settings.import.skip')}</option>
                        </select>
                        <div className="t-sm ink3">{t('settings.import.otherLocation')}</div>
                      </>
                    ) : (
                      <select
                        className="selin"
                        aria-label={t('settings.import.fieldFor', { column: column.name })}
                        value={draft[column.name] ?? ''}
                        onChange={(event) =>
                          setDraft({ ...draft, [column.name]: (event.target.value || null) as TargetField | null })
                        }
                      >
                        <option value="">{t('settings.import.skip')}</option>
                        <optgroup label={t('settings.import.guestFields')}>
                          {GUEST_FIELDS.map((field) => option(field, column.name))}
                        </optgroup>
                        <optgroup label={t('settings.import.reservationFields')}>
                          {RESERVATION_FIELDS.map((field) => option(field, column.name))}
                        </optgroup>
                      </select>
                    )}
                  </td>
                  <td className="num">
                    {entry?.confidence != null && !changed ? `${Math.round(entry.confidence * 100)}%` : '–'}
                  </td>
                  <td>
                    {changed ? (
                      <span className="pill neu">{t('settings.import.changed')}</span>
                    ) : entry && entry.targetField ? (
                      <>
                        <span className={`pill ${LEVEL_TONE[entry.level]}`}>
                          {t(`settings.import.level.${entry.level}`)}
                        </span>
                        {entry.origin === 'template' ? (
                          <div className="t-sm ink3">
                            {t(
                              isBuiltinTemplate(job)
                                ? 'settings.import.template.builtinOrigin'
                                : 'settings.import.template.origin',
                            )}
                          </div>
                        ) : null}
                        {entry.issues.length > 0 ? (
                          <div className="t-sm ink3">
                            {entry.issues.map((issue) => t(`settings.import.issue.${issue}`)).join(' · ')}
                          </div>
                        ) : null}
                      </>
                    ) : entry && entry.level === 'low' ? (
                      <span className="pill cau">{t('settings.import.review')}</span>
                    ) : (
                      <span className="t-sm ink3">–</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {missing.length > 0 ? (
        <div className="vmsg waar" role="status" data-testid="import-missing">
          <Icon name="help" />
          <span>
            {t('settings.import.missing', {
              fields: missing.map((field) => t(`settings.import.fields.${fieldKey(field)}`)).join(', '),
            })}
          </span>
        </div>
      ) : null}
      <div className="rowflex impactions">
        <button type="button" className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
          {t('settings.import.save')}
        </button>
        <span className="t-sm ink3">{t('settings.import.nextStep')}</span>
      </div>
    </>
  );
}
