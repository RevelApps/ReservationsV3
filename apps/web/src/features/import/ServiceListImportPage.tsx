import type { ImportJob, ImportTypeChoice, ReservationType } from '@guestit/contracts';
import { pickLocale } from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { formatBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { stackTable } from '../../ui/stackTable';
import { useScope } from '../reservations/queries';
import { useReservationTypes, useSettingsKey } from '../settings/queries';
import { DryRunSection } from './DryRun';

/**
 * FEAT-040 (DR-200): Reservations → "Reserveringen inladen". The printed day
 * lists of another reservation system, many days at once: every PDF is read
 * without the AI layer and checked against its own totals by the server, one
 * row per day shows what was found, and one button imports the days one after
 * the other. Every day is an ordinary import (blocks B23–B25): duplicates are
 * skipped, nothing is sent to guests, and a day can be undone.
 *
 * The days are imported in turn, each with a new dry run first, so a guest or
 * a table of an earlier day is known when the next one is checked.
 */

type DayState = 'waiting' | 'reading' | 'ready' | 'importing' | 'choice' | 'done' | 'undone' | 'refused' | 'error';

interface Day {
  key: string;
  filename: string;
  state: DayState;
  job: ImportJob | null;
  /** The last part of the message key. */
  problem: string | null;
}

interface TypeForm {
  /** '' = none, 'split' = two types, otherwise a type's id. */
  mode: string;
  splitAt: string;
  before: string;
  from: string;
}

const NO_TYPE: TypeForm = { mode: '', splitAt: '15:00', before: '', from: '' };
const MAX_FILES = 60;
/** Lists read side by side: each waits a few seconds for the worker, so one by one a month takes minutes. */
const READERS = 6;
const BUSY = new Set(['analyzing', 'validating', 'committing', 'rolling_back']);
const REFUSED = ['IMPORT_NOT_SERVICE_LIST', 'IMPORT_SERVICE_LIST_TOTALS', 'IMPORT_EMPTY', 'IMPORT_TOO_LARGE'] as const;

const listOf = (day: Day) => day.job?.schema?.serviceList ?? null;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function choiceOf(form: TypeForm): ImportTypeChoice | null {
  if (form.mode === '') return null;
  if (form.mode !== 'split') return { splitAt: '00:00', beforeTypeId: null, fromTypeId: form.mode };
  return { splitAt: form.splitAt, beforeTypeId: form.before || null, fromTypeId: form.from || null };
}

/** The active types that can be booked on the date; those made for only that period first. */
function typesOn(types: readonly ReservationType[], date: string): ReservationType[] {
  const live = types.filter((type) => {
    const { validFrom, validUntil } = type.availability;
    return type.active && (!validFrom || validFrom <= date) && (!validUntil || validUntil >= date);
  });
  const special = (type: ReservationType) => (type.availability.validFrom && type.availability.validUntil ? 0 : 1);
  return [...live].sort((a, b) => special(a) - special(b));
}

export function ServiceListImportPage() {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const scope = useScope();
  const queryClient = useQueryClient();
  const importsKey = useSettingsKey('imports');
  const locale = pickLocale([i18n.language]) ?? 'nl';
  const inputId = useId();
  const providerId = useId();
  const [provider, setProvider] = useState<'zenchef' | 'other'>('zenchef');
  const [days, setDays] = useState<Day[]>([]);
  const [forms, setForms] = useState<Record<string, TypeForm>>({});
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null);
  const [dragging, setDragging] = useState(false);
  const [tooMany, setTooMany] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const alive = useRef(true);
  const allowed = can('import.execute');
  const types = useReservationTypes(allowed);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The days are imported by this screen in turn: leaving would stop after the current one.
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  // A file dropped beside the box must not open in the tab (as in Settings → Import).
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

  const change = (key: string, patch: Partial<Day>) =>
    setDays((now) => now.map((day) => (day.key === key ? { ...day, ...patch } : day)));

  /** Waits for the background work of a job. */
  async function settled(job: ImportJob): Promise<ImportJob> {
    let current = job;
    while (BUSY.has(current.status) && alive.current) {
      await pause(600);
      current = await api.importJob(scope, job.id);
    }
    return current;
  }

  function problemOf(error: unknown): string {
    return REFUSED.find((code) => isCode(error, code)) ?? 'failed';
  }

  async function read(day: Day, file: File, dates: Set<string>): Promise<void> {
    change(day.key, { state: 'reading' });
    try {
      let job = await api.uploadImport(scope, file, file.name, { serviceList: 'zenchef' });
      job = await settled(await api.analyzeImport(scope, job.id, job.version, { idempotencyKey: `${job.id}-analyze` }));
      const date = job.schema?.serviceList?.date;
      if (job.status !== 'analyzed' || !job.mapping || !date) {
        change(day.key, { state: 'error', job, problem: 'failed' });
        return;
      }
      if (dates.has(date)) {
        await api.cancelImport(scope, job.id, job.version, { idempotencyKey: `${job.id}-cancel` });
        change(day.key, { state: 'refused', job, problem: 'sameDay' });
        return;
      }
      dates.add(date);
      job = await api.mapImport(
        scope,
        job.id,
        {
          version: job.version,
          mappings: job.mapping.entries.map(({ sourceColumn, targetField }) => ({ sourceColumn, targetField })),
          valueMappings: job.mapping.valueMappings,
        },
        { idempotencyKey: `${job.id}-map` },
      );
      job = await settled(
        await api.dryRunImport(scope, job.id, { version: job.version }, { idempotencyKey: `${job.id}-check` }),
      );
      const ok = job.status === 'validated';
      change(day.key, { state: ok ? 'ready' : 'error', job, problem: ok ? null : 'failed' });
    } catch (error) {
      const problem = problemOf(error);
      change(day.key, { state: problem === 'failed' ? 'error' : 'refused', problem });
    }
  }

  async function choose(files: File[]) {
    if (busy || files.length === 0) return;
    setTooMany(files.length > MAX_FILES);
    const batch = files.slice(0, MAX_FILES).map((file) => ({
      file,
      day: {
        key: crypto.randomUUID(),
        filename: file.name,
        state: 'waiting' as const,
        job: null,
        problem: null,
      },
    }));
    const dates = new Set(days.filter((day) => day.state !== 'undone').flatMap((day) => listOf(day)?.date ?? []));
    setDays((now) => [...now, ...batch.map(({ day }) => day)]);
    setBusy('reading');
    const queue = [...batch];
    const reader = async () => {
      for (let next = queue.shift(); next && alive.current; next = queue.shift()) {
        await read(next.day, next.file, dates);
      }
    };
    await Promise.all(Array.from({ length: READERS }, reader));
    if (!alive.current) return;
    setBusy(null);
    await queryClient.invalidateQueries({ queryKey: importsKey, exact: true });
  }

  /** The import itself. A file imported before is confirmed: its reservations are skipped one by one. */
  async function commit(day: Day, job: ImportJob): Promise<void> {
    const done = await settled(
      await api.commitImport(
        scope,
        job.id,
        { version: job.version, confirmDuplicate: true },
        { idempotencyKey: `${job.id}-commit-${job.version}` },
      ),
    );
    change(day.key, {
      job: done,
      state: done.status === 'committed' ? 'done' : 'error',
      problem: done.status === 'committed' ? null : 'interrupted',
    });
  }

  async function importDay(day: Day): Promise<void> {
    change(day.key, { state: 'importing', problem: null });
    try {
      const fresh = await api.importJob(scope, day.job!.id);
      const list = listOf(day)!;
      const checked = await settled(
        await api.dryRunImport(
          scope,
          fresh.id,
          { version: fresh.version, types: choiceOf(forms[list.date] ?? NO_TYPE) },
          { idempotencyKey: `${fresh.id}-check-${fresh.version}` },
        ),
      );
      if (checked.status !== 'validated') change(day.key, { job: checked, state: 'error', problem: 'failed' });
      else if (!checked.preview?.ready) change(day.key, { job: checked, state: 'choice' });
      else await commit(day, checked);
    } catch {
      change(day.key, { state: 'error', problem: 'interrupted' });
    }
  }

  async function finish() {
    setBusy(null);
    await queryClient.invalidateQueries({ queryKey: ['reservations'] });
    await queryClient.invalidateQueries({ queryKey: importsKey, exact: true });
  }

  async function importAll() {
    const ready = days
      .filter((day) => day.state === 'ready')
      .sort((a, b) => listOf(a)!.date.localeCompare(listOf(b)!.date));
    setBusy('importing');
    for (const [done, day] of ready.entries()) {
      if (!alive.current) return;
      setProgress({ done, total: ready.length });
      await importDay(day);
    }
    await finish();
  }

  /** After the choices: the same dry run, so they are kept. */
  async function importChosen(day: Day) {
    setProgress({ done: 0, total: 1 });
    setBusy('importing');
    change(day.key, { state: 'importing' });
    try {
      await commit(day, await api.importJob(scope, day.job!.id));
    } catch {
      change(day.key, { state: 'error', problem: 'interrupted' });
    }
    await finish();
  }

  async function undo(day: Day) {
    setProgress({ done: 0, total: 1 });
    setBusy('importing');
    change(day.key, { state: 'importing' });
    try {
      const current = await api.importJob(scope, day.job!.id);
      const job = await settled(
        await api.rollbackImport(
          scope,
          current.id,
          { version: current.version, reason: t('res.import.undoReason') },
          { idempotencyKey: `${current.id}-undo-${current.version}` },
        ),
      );
      const clean = job.status === 'rolled_back';
      change(day.key, { job, state: clean ? 'undone' : 'error', problem: clean ? null : 'undo' });
    } catch {
      change(day.key, { state: 'error', problem: 'undo' });
    }
    await finish();
  }

  if (!allowed) {
    return (
      <div className="setstack imppage">
        <p role="alert">{t(errorKey(null))}</p>
      </div>
    );
  }

  const sorted = [...days].sort((a, b) => (listOf(a)?.date ?? '9').localeCompare(listOf(b)?.date ?? '9'));
  const ready = days.filter((day) => day.state === 'ready');
  const readyCount = ready.reduce((sum, day) => sum + listOf(day)!.reservations, 0);
  const finished = days.filter((day) => day.state === 'done').length;

  return (
    <div className="setstack imppage inlaad">
      <div className="screenhead">
        <div>
          <Link to="../reservations" className="inlaadback">
            <Icon name="left" /> {t('res.import.back')}
          </Link>
          <h1>{t('res.import.title')}</h1>
          <p className="sub">{t('res.import.sub')}</p>
        </div>
      </div>

      <section className="edcard setcard" aria-label={t('res.import.source')}>
        <div className="pbody inlaadbron">
          <div className="field">
            <label htmlFor={providerId}>{t('res.import.provider')}</label>
            <select
              id={providerId}
              className="selin"
              value={provider}
              disabled={busy !== null || days.length > 0}
              onChange={(event) => setProvider(event.target.value as 'zenchef' | 'other')}
            >
              <option value="zenchef">Zenchef</option>
              <option value="other">{t('res.import.other')}</option>
            </select>
          </div>
          {provider === 'other' ? (
            <p className="t-sm">
              {t('res.import.otherNote')} <Link to="../settings/import">{t('res.import.otherLink')}</Link>
            </p>
          ) : (
            <>
              <p className="t-sm ink2">{t('res.import.how')}</p>
              <div>
                <input
                  id={inputId}
                  type="file"
                  className="sr-only"
                  accept=".pdf,application/pdf"
                  multiple
                  disabled={busy !== null}
                  data-testid="service-list-files"
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])];
                    event.target.value = '';
                    void choose(files);
                  }}
                />
                <label
                  htmlFor={inputId}
                  className={dragging ? 'impdrop drag' : 'impdrop'}
                  aria-disabled={busy !== null}
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (!busy) setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    void choose([...event.dataTransfer.files]);
                  }}
                >
                  <Icon name="upload" />
                  <span>{t('res.import.choose')}</span>
                  <span className="hint">{t('res.import.chooseHint', { max: MAX_FILES })}</span>
                </label>
              </div>
              {tooMany ? (
                <p className="t-sm" role="alert">
                  {t('res.import.tooMany', { max: MAX_FILES })}
                </p>
              ) : null}
            </>
          )}
        </div>
      </section>

      {days.length > 0 ? (
        <section className="edcard setcard" aria-labelledby="inlaad-dagen">
          <div className="edtitle">
            <h2 id="inlaad-dagen">{t('res.import.days')}</h2>
            <p className="meta" role="status">
              {busy === 'reading'
                ? t('res.import.readingStatus', {
                    done: days.filter((day) => day.state !== 'waiting' && day.state !== 'reading').length,
                    total: days.length,
                  })
                : busy === 'importing'
                  ? t('res.import.importingStatus', progress)
                  : finished > 0
                    ? t('res.import.doneStatus', { count: finished })
                    : t('res.import.checkedStatus')}
            </p>
          </div>
          <div className="pbody">
            <table className="tbl rowcards inlaadtbl" ref={stackTable} aria-label={t('res.import.days')}>
              <thead>
                <tr>
                  <th>{t('res.import.col.day')}</th>
                  <th>{t('res.import.col.reservations')}</th>
                  <th>{t('res.import.col.guests')}</th>
                  <th>{t('res.import.col.type')}</th>
                  <th>{t('res.import.col.notes')}</th>
                  <th>{t('res.import.col.status')}</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((day) => {
                  const list = listOf(day);
                  const shown = list && day.problem !== 'sameDay' ? list : null;
                  return (
                    <tr key={day.key} data-testid="service-list-day">
                      <td>
                        <b>{list ? formatBusinessDate(list.date, locale) : day.filename}</b>
                        {list ? <div className="t-sm ink3 inlaadfile">{day.filename}</div> : null}
                      </td>
                      <td className="num">{shown?.reservations ?? ''}</td>
                      <td className="num">{shown?.guests ?? ''}</td>
                      <td>
                        {shown ? (
                          <TypeSelect
                            date={shown.date}
                            types={typesOn(types.data?.items ?? [], shown.date)}
                            form={forms[shown.date] ?? NO_TYPE}
                            disabled={busy !== null || day.state !== 'ready'}
                            onChange={(form) => setForms((now) => ({ ...now, [shown.date]: form }))}
                          />
                        ) : null}
                      </td>
                      <td className="t-sm">{shown ? <Notes day={day} /> : null}</td>
                      <td>
                        <DayStatus
                          day={day}
                          busy={busy !== null}
                          onUndo={() => void undo(day)}
                          onRetry={() => change(day.key, { state: 'ready', problem: null })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {sorted
              .filter((day) => day.state === 'choice')
              .map((day) => (
                <Choices key={day.key} day={day} busy={busy !== null} onImport={() => void importChosen(day)} />
              ))}
            <div className="inlaadactie">
              <button
                type="button"
                className="btn-primary"
                disabled={busy !== null || ready.length === 0}
                data-testid="service-list-import"
                onClick={() => void importAll()}
              >
                {t('res.import.start', { count: readyCount })}
              </button>
              <p className="t-sm ink2">{t('res.import.safe')}</p>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function TypeSelect({
  date,
  types,
  form,
  disabled,
  onChange,
}: {
  date: string;
  types: ReservationType[];
  form: TypeForm;
  disabled: boolean;
  onChange: (form: TypeForm) => void;
}) {
  const { t } = useTranslation();
  if (types.length === 0) return <span className="ink3">{t('res.import.type.none')}</span>;
  const options = types.map((type) => (
    <option key={type.id} value={type.id}>
      {type.name}
    </option>
  ));
  return (
    <div className="inlaadtype">
      <select
        className="selin"
        aria-label={t('res.import.type.label', { date })}
        value={form.mode}
        disabled={disabled}
        onChange={(event) => onChange({ ...form, mode: event.target.value })}
      >
        <option value="">{t('res.import.type.none')}</option>
        {options}
        {types.length > 1 ? <option value="split">{t('res.import.type.split')}</option> : null}
      </select>
      {form.mode === 'split' ? (
        <>
          <label>
            {t('res.import.type.until')}
            <input
              type="time"
              className="selin"
              value={form.splitAt}
              disabled={disabled}
              onChange={(event) => {
                if (event.target.value) onChange({ ...form, splitAt: event.target.value });
              }}
            />
          </label>
          <select
            className="selin"
            aria-label={t('res.import.type.before', { time: form.splitAt })}
            value={form.before}
            disabled={disabled}
            onChange={(event) => onChange({ ...form, before: event.target.value })}
          >
            <option value="">{t('res.import.type.none')}</option>
            {options}
          </select>
          <span>{t('res.import.type.after')}</span>
          <select
            className="selin"
            aria-label={t('res.import.type.from', { time: form.splitAt })}
            value={form.from}
            disabled={disabled}
            onChange={(event) => onChange({ ...form, from: event.target.value })}
          >
            <option value="">{t('res.import.type.none')}</option>
            {options}
          </select>
        </>
      ) : null}
    </div>
  );
}

/** What staff must know about the day: what is not imported as it was. */
function Notes({ day }: { day: Day }) {
  const { t } = useTranslation();
  const list = listOf(day)!;
  const preview = day.job?.preview;
  // The dry run counts the tables that are unknown or taken; a party at several tables has none to match.
  const withoutTable = (preview?.reservations.withoutTable ?? 0) + list.severalTables;
  const lines = [
    ...list.blockers.map((blocker) => t('res.import.note.blocker', { time: blocker.time, count: blocker.tables })),
    ...(withoutTable > 0 ? [t('res.import.note.withoutTable', { count: withoutTable })] : []),
    ...(list.checkRemarks > 0 ? [t('res.import.note.remarks', { count: list.checkRemarks })] : []),
    ...(preview && preview.invalid > 0 ? [t('res.import.note.invalid', { count: preview.invalid })] : []),
    ...(day.job?.sameFileAs && day.state === 'ready' ? [t('res.import.note.again')] : []),
  ];
  if (lines.length === 0) return <span className="ink3">{t('res.import.note.none')}</span>;
  return (
    <ul className="inlaadnotes">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

const TONE: Record<DayState, string> = {
  waiting: 'neu',
  reading: 'neu',
  ready: 'pos',
  importing: 'neu',
  choice: 'cau',
  done: 'pos',
  undone: 'neu',
  refused: 'neg',
  error: 'neg',
};

function DayStatus({
  day,
  busy,
  onUndo,
  onRetry,
}: {
  day: Day;
  busy: boolean;
  onUndo: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const made = day.job?.commit?.reservations.created ?? 0;
  const skipped = Math.max(0, (listOf(day)?.reservations ?? 0) - made);
  return (
    <div className="inlaadstatus">
      <span className={`pill ${TONE[day.state]}`}>{t(`res.import.state.${day.state}`)}</span>
      {day.problem ? <span className="t-sm">{t(`res.import.error.${day.problem}`)}</span> : null}
      {day.state === 'done' ? (
        <span className="t-sm ink2">
          {t('res.import.result', { count: made })}
          {skipped > 0 ? ` ${t('res.import.resultSkipped', { count: skipped })}` : ''}
        </span>
      ) : null}
      {day.state === 'error' && day.problem === 'interrupted' && day.job?.status === 'validated' ? (
        <button type="button" className="btn-secondary" disabled={busy} onClick={onRetry}>
          {t('res.import.retry')}
        </button>
      ) : null}
      {day.state === 'done' && made > 0 && !asking ? (
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAsking(true)}>
          {t('res.import.undo')}
        </button>
      ) : null}
      {day.state === 'done' && asking ? (
        <div className="inlaadvraag" role="alertdialog" aria-label={t('res.import.undoAsk', { count: made })}>
          <span className="t-sm">{t('res.import.undoAsk', { count: made })}</span>
          <button
            type="button"
            className="btn-danger"
            disabled={busy}
            onClick={() => {
              setAsking(false);
              onUndo();
            }}
          >
            {t('res.import.undoYes')}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setAsking(false)}>
            {t('res.import.undoNo')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** A day with guests who may already be known: the same review as in Settings → Import. */
function Choices({ day, busy, onImport }: { day: Day; busy: boolean; onImport: () => void }) {
  const { t, i18n } = useTranslation();
  const scope = useScope();
  const id = day.job!.id;
  const job = useQuery({
    queryKey: [...useSettingsKey('imports'), id],
    queryFn: () => api.importJob(scope, id),
    refetchInterval: (query) => (query.state.data && BUSY.has(query.state.data.status) ? 1000 : false),
  });
  const date = formatBusinessDate(listOf(day)!.date, pickLocale([i18n.language]) ?? 'nl');
  if (!job.data) return null;
  return (
    <section className="inlaadkeuze" aria-label={t('res.import.choiceTitle', { date })}>
      <h3>{t('res.import.choiceTitle', { date })}</h3>
      <p className="t-sm ink2">{t('res.import.choiceNote')}</p>
      <DryRunSection job={job.data} />
      <button
        type="button"
        className="btn-primary"
        disabled={busy || job.data.status !== 'validated' || !job.data.preview?.ready}
        onClick={onImport}
      >
        {t('res.import.choiceImport', { date })}
      </button>
    </section>
  );
}
