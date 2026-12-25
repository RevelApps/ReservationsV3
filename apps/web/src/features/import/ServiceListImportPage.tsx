import type { ImportJob, ImportReportRow, ImportTypeChoice, ReservationType } from '@guestit/contracts';
import { blockingIssues, pickLocale } from '@guestit/contracts';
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
 *
 * DR-213: no reservation falls away in silence. A status word that is not
 * known is asked once for all days before anything is imported, and the screen
 * names every reservation that is not loaded and every one an undo leaves.
 */

type DayState =
  'waiting' | 'reading' | 'ready' | 'importing' | 'choice' | 'done' | 'undone' | 'partly' | 'refused' | 'error';

interface Day {
  key: string;
  filename: string;
  state: DayState;
  job: ImportJob | null;
  /** The last part of the message key. */
  problem: string | null;
  /** The reservations that are not loaded, or that an undo left; null when they could not be read. */
  rows: ImportReportRow[] | null;
}

/** What staff answer for a status word that is not known: load as this, or leave out. */
type StatusAnswer = 'confirmed' | 'request' | 'leave';
type StatusAnswers = Readonly<Record<string, StatusAnswer>>;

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
const REFUSED = [
  'IMPORT_NOT_SERVICE_LIST',
  'IMPORT_SERVICE_LIST_TOTALS',
  'IMPORT_SERVICE_LIST_LAYOUT',
  'IMPORT_EMPTY',
  'IMPORT_TOO_LARGE',
] as const;
/** More names than this under one day are folded away; their number stays in view. */
const NAMES_SHOWN = 5;

const listOf = (day: Day) => day.job?.schema?.serviceList ?? null;
/** The status words of the day that are not known, each with its number of reservations. */
const wordsOf = (job: ImportJob | null) =>
  (job?.preview?.unmappedValues ?? []).filter(({ field }) => field === 'reservation.status');
/** The reservations a day that is ready brings, with the answers given so far. */
const bringsOf = (day: Day, answers: StatusAnswers) =>
  wordsOf(day.job)
    .filter(({ value }) => answers[value] && answers[value] !== 'leave')
    .reduce((sum, { count }) => sum + count, listOf(day)!.reservations - (day.job?.preview?.invalid ?? 0));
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
  const [answers, setAnswers] = useState<StatusAnswers>({});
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

  /** The reservations to name. When they cannot be read, the day itself is still loaded or undone. */
  const rowsOf = (job: ImportJob): Promise<ImportReportRow[] | null> =>
    api.importReport(scope, job.id).then(
      (report) => report.rows,
      () => null,
    );
  /** The reservations the dry run leaves out. */
  const leftOutOf = async (job: ImportJob) => (job.preview?.invalid ? rowsOf(job) : []);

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
      change(day.key, {
        state: ok ? 'ready' : 'error',
        job,
        problem: ok ? null : 'failed',
        rows: await leftOutOf(job),
      });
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
        rows: [],
      },
    }));
    const undone = (day: Day) => day.state === 'undone' || day.state === 'partly';
    const dates = new Set(days.filter((day) => !undone(day)).flatMap((day) => listOf(day)?.date ?? []));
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
    const all = (done.commit?.reservations.created ?? 0) >= listOf(day)!.reservations;
    change(day.key, {
      job: done,
      state: done.status === 'committed' ? 'done' : 'error',
      problem: done.status === 'committed' ? null : 'interrupted',
      rows: all ? [] : await rowsOf(done),
    });
  }

  /** The answers for the status words of the day, saved with its mapping; the next dry run uses them. */
  async function answered(job: ImportJob): Promise<ImportJob> {
    const mapping = job.mapping!;
    const column = mapping.entries.find((entry) => entry.targetField === 'reservation.status')?.sourceColumn;
    const known = mapping.valueMappings;
    const told = wordsOf(job).flatMap(({ value }) => {
      const answer = answers[value];
      const saved = known.some((entry) => entry.sourceColumn === column && entry.sourceValue === value);
      return column && answer && answer !== 'leave' && !saved
        ? [{ sourceColumn: column, sourceValue: value, targetValue: answer }]
        : [];
    });
    if (told.length === 0) return job;
    return api.mapImport(
      scope,
      job.id,
      {
        version: job.version,
        mappings: mapping.entries.map(({ sourceColumn, targetField }) => ({ sourceColumn, targetField })),
        valueMappings: [...known, ...told],
      },
      { idempotencyKey: `${job.id}-map-${job.version}` },
    );
  }

  async function importDay(day: Day): Promise<void> {
    change(day.key, { state: 'importing', problem: null });
    try {
      const fresh = await answered(await api.importJob(scope, day.job!.id));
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
      else if (!checked.preview?.ready)
        change(day.key, { job: checked, state: 'choice', rows: await leftOutOf(checked) });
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
      // What staff changed since the import stays as it is, so the screen must say which ones.
      const rows = await rowsOf(job);
      const whole = job.status === 'rolled_back';
      const clean = whole && (rows ? !rows.some((row) => row.kept) : job.rollback?.skipped === 0);
      const problem = clean ? null : whole ? 'undo' : 'undoStopped';
      change(day.key, { job, state: clean ? 'undone' : 'partly', problem, rows });
    } catch {
      change(day.key, { state: 'error', problem: 'undoStopped' });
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
  const readyCount = ready.reduce((sum, day) => sum + bringsOf(day, answers), 0);
  const words = new Map<string, number>();
  for (const { value, count } of ready.flatMap((day) => wordsOf(day.job))) {
    words.set(value, (words.get(value) ?? 0) + count);
  }
  const unanswered = [...words.keys()].some((word) => !answers[word]);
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
                      <td className="t-sm">{shown ? <Notes day={day} answers={answers} /> : null}</td>
                      <td>
                        <DayStatus
                          day={day}
                          unanswered={wordsOf(day.job).some(({ value }) => !answers[value])}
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
            {[...words].map(([word, count]) => (
              <label key={word} className="inlaadwoord">
                <span>{t('res.import.status.ask', { word, count })}</span>
                <select
                  className="selin"
                  value={answers[word] ?? ''}
                  disabled={busy !== null}
                  onChange={(event) => setAnswers((now) => ({ ...now, [word]: event.target.value as StatusAnswer }))}
                >
                  <option value="" disabled>
                    {t('res.import.status.choose')}
                  </option>
                  <option value="confirmed">{t('res.import.status.confirmed')}</option>
                  <option value="request">{t('res.import.status.request')}</option>
                  <option value="leave">{t('res.import.status.leave')}</option>
                </select>
              </label>
            ))}
            <div className="inlaadactie">
              <button
                type="button"
                className="btn-primary"
                disabled={busy !== null || ready.length === 0 || unanswered}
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

/** Why a reservation is not loaded. */
function whyOf(row: ImportReportRow): 'status' | 'name' | 'erased' | 'skipped' | 'other' {
  if (row.code === 'guest_anonymised') return 'erased';
  if (row.code === 'guest_skipped' || row.code === 'no_change') return 'skipped';
  const field = blockingIssues(row.issues)[0]?.field;
  return field === 'reservation.status' ? 'status' : field === 'guest.name' ? 'name' : 'other';
}

/** The reservations of the day that are not loaded, or that the undo left, one line each. */
function useNames(day: Day, answers: StatusAnswers): string[] {
  const { t } = useTranslation();
  const before = day.state === 'ready' || day.state === 'importing' || day.state === 'choice';
  if (!before && day.state !== 'done' && day.state !== 'partly') return [];
  const given = wordsOf(day.job).map(({ value }) => answers[value]);
  return (day.rows ?? []).flatMap((row) => {
    const { time, name, partySize } = row.booking ?? {};
    const who = row.booking
      ? t('res.import.who', { time: time ?? '', name: name ?? t('res.import.noName'), count: partySize ?? 0 })
      : t('res.import.whoErased');
    if (day.state === 'partly') return row.kept ? [t('res.import.stays', { who })] : [];
    // It is in the planner already: counted under "Status", not named.
    if (row.code === 'already_imported') return [];
    const why = whyOf(row);
    const reason = t(`res.import.why.${why}`);
    if (!before) return [t('res.import.notLoaded', { who, reason })];
    // The question above the button is about these.
    if (why === 'status' && given.length > 0) {
      if (given.every((answer) => answer && answer !== 'leave')) return [];
      if (given.some((answer) => answer !== 'leave')) return [t('res.import.otherStatus', { who, reason })];
    }
    return [t('res.import.willNotLoad', { who, reason })];
  });
}

/** What staff must know about the day: what is not imported as it was, by name. */
function Notes({ day, answers }: { day: Day; answers: StatusAnswers }) {
  const { t } = useTranslation();
  const names = useNames(day, answers);
  const list = listOf(day)!;
  const preview = day.job?.preview;
  const phones = preview?.notices?.find(({ field, code }) => field === 'guest.phone' && code === 'ignored_value');
  // The dry run counts the tables that are unknown or taken; a party at several tables has none to match.
  const withoutTable = (preview?.reservations.withoutTable ?? 0) + list.severalTables;
  const lines = [
    ...list.blockers.map((blocker) => t('res.import.note.blocker', { time: blocker.time, count: blocker.tables })),
    ...(withoutTable > 0 ? [t('res.import.note.withoutTable', { count: withoutTable })] : []),
    ...(list.checkRemarks > 0 ? [t('res.import.note.remarks', { count: list.checkRemarks })] : []),
    ...(phones ? [t('res.import.note.phone', { count: phones.count })] : []),
    ...(preview?.invalid && day.rows === null && day.state === 'ready'
      ? [t('res.import.note.invalid', { count: preview.invalid })]
      : []),
    ...(day.job?.sameFileAs && day.state === 'ready' ? [t('res.import.note.again')] : []),
    ...(names.length <= NAMES_SHOWN ? names : []),
  ];
  if (lines.length === 0 && names.length === 0) return <span className="ink3">{t('res.import.note.none')}</span>;
  return (
    <>
      {lines.length > 0 ? <Lines of={lines} /> : null}
      {names.length > NAMES_SHOWN ? (
        <details>
          <summary>
            {day.state === 'partly'
              ? t('res.import.manyStay', { count: names.length })
              : t('res.import.manyLeftOut', { count: names.length })}
          </summary>
          <Lines of={names} />
        </details>
      ) : null}
    </>
  );
}

function Lines({ of }: { of: string[] }) {
  return (
    <ul className="inlaadnotes">
      {of.map((line, i) => (
        <li key={`${i} ${line}`}>{line}</li>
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
  partly: 'cau',
  refused: 'neg',
  error: 'neg',
};

function DayStatus({
  day,
  unanswered,
  busy,
  onUndo,
  onRetry,
}: {
  day: Day;
  /** A status word of the day still has its question open. */
  unanswered: boolean;
  busy: boolean;
  onUndo: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const made = day.job?.commit?.reservations.created ?? 0;
  // Who is not loaded stands by name under "Let op"; what was there already is only counted.
  const already = day.rows?.filter((row) => row.code === 'already_imported').length ?? 0;
  const skipped = day.rows ? 0 : Math.max(0, (listOf(day)?.reservations ?? 0) - made);
  const kept = day.rows?.filter((row) => row.kept).length ?? 0;
  const shown = day.state === 'ready' && unanswered ? 'choice' : day.state;
  return (
    <div className="inlaadstatus">
      <span className={`pill ${TONE[shown]}`}>{t(`res.import.state.${shown}`)}</span>
      {day.problem ? <span className="t-sm">{t(`res.import.error.${day.problem}`)}</span> : null}
      {day.state === 'done' ? (
        <span className="t-sm ink2">
          {t('res.import.result', { count: made })}
          {already > 0 ? ` ${t('res.import.resultAlready', { count: already })}` : ''}
          {skipped > 0 ? ` ${t('res.import.resultSkipped', { count: skipped })}` : ''}
        </span>
      ) : null}
      {day.state === 'undone' || (day.state === 'partly' && day.rows) ? (
        <span className="t-sm ink2">{t('res.import.resultUndone', { count: made - kept })}</span>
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
