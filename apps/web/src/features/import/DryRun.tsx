import {
  type ExceptionCause,
  type ExceptionItem,
  type ImportJob,
  type ImportPreview,
  type LawfulBasis,
  type OccupancyChoice,
  type ResolveDecision,
  type TargetField,
  VALUE_TARGETS,
  type ValueMappedField,
  localeTag,
  pickLocale,
} from '@guestit/contracts';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { useSettingsKey } from '../settings/queries';

/**
 * The dry run of an import (block B24; AIMIG-005..009, IMPORT-003..005;
 * DR-102): run it with the choices it needs, see the figures and
 * consequences, decide the exceptions grouped by cause, and map values the
 * file uses that Guestit does not know yet. Nothing is written: every figure
 * is the count of the plans the server stored, and the import itself follows
 * in block B25. The server checks every choice; this screen only offers what
 * the user may choose.
 */

const DRY_RUN_ERRORS = [
  'STALE_VERSION',
  'IMPORT_BUSY',
  'IMPORT_FAILED',
  'IMPORT_NOT_MAPPED',
  'IMPORT_MAPPING_INCOMPLETE',
  'IMPORT_SOURCE_ERASED',
  'FORBIDDEN',
] as const;
const RESOLVE_ERRORS = [
  'STALE_VERSION',
  'IMPORT_BUSY',
  'IMPORT_NO_DRY_RUN',
  'IMPORT_INVALID_DECISION',
  'IMPORT_UNKNOWN_GROUP',
  'IMPORT_UNKNOWN_ROW',
  'IMPORT_SOURCE_ERASED',
  'FORBIDDEN',
] as const;
const MAP_ERRORS = [
  'STALE_VERSION',
  'IMPORT_VALUE_MAPPING',
  'IMPORT_BUSY',
  'IMPORT_FILE_MISSING',
  'IMPORT_BATCH_COMMITTING',
] as const;
const IDENTITY: readonly ExceptionCause[] = ['identity_conflict', 'identity_ambiguous'];
const fieldKey = (field: TargetField) => field.replace('.', '_');
/** An unreadable block or consent says what it means for the guest: not blocked, no consent. */
const IGNORED_MEANS: Partial<Record<TargetField, 'ignored_blocked' | 'ignored_consent'>> = {
  'guest.blocked': 'ignored_blocked',
  'guest.marketingConsent': 'ignored_consent',
  'guest.smsConsent': 'ignored_consent',
};
const noticeKey = (notice: { field: TargetField; code: string }) =>
  (notice.code === 'ignored_value' ? IGNORED_MEANS[notice.field] : undefined) ?? notice.code;

/** The label of an allowed value of a value-mapped field (DR-189: salutation and guest status too). */
const valueLabelKey = (field: ValueMappedField, value: string): string =>
  ({
    'reservation.status': `res.booking.${value}`,
    'guest.language': `settings.templates.lang.${value}`,
    'guest.salutation': value === 'none' ? 'guests.editor.noSalutation' : `res.salutation.${value}`,
    'guest.status': `settings.import.rating.${value}`,
  })[field];

function useDryError(codes: readonly string[]) {
  const { t } = useTranslation();
  const toast = useToast();
  return (error: unknown) => {
    const known = codes.find((code) => isCode(error, code));
    toast.show(known ? t(`settings.import.dry.errors.${known}`) : t(errorKey(error)));
  };
}

function useJobCache(job: ImportJob) {
  const queryClient = useQueryClient();
  const listKey = useSettingsKey('imports');
  return async (updated: ImportJob) => {
    queryClient.setQueryData([...listKey, job.id], updated);
    await queryClient.invalidateQueries({ queryKey: listKey, exact: true });
    await queryClient.invalidateQueries({ queryKey: [...listKey, job.id, 'exceptions'] });
  };
}

export function DryRunSection({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const [cause, setCause] = useState<ExceptionCause | null>(null);
  const preview = job.status === 'validated' ? job.preview : null;
  return (
    <section className="impdry" aria-labelledby="import-dry" data-testid="import-dryrun">
      <h3 id="import-dry">{t('settings.import.dry.title')}</h3>
      <p className="t-sm ink2">{t('settings.import.dry.intro')}</p>
      <DryRunOptions key={`${job.id}-${job.version}`} job={job} />
      {job.status === 'validating' ? (
        <p className="t-sm ink3" role="status">
          {t('settings.import.dry.running')}
        </p>
      ) : null}
      {preview ? (
        <>
          <PreviewSummary preview={preview} cause={cause} onCause={setCause} />
          {preview.unmappedValues.length > 0 ? (
            <ValueMappingEditor key={`${job.id}-${job.version}-values`} job={job} preview={preview} />
          ) : null}
          {preview.causes.length > 0 ? (
            <ExceptionsReview key={`${job.id}-${preview.run}`} job={job} cause={cause} onCause={setCause} />
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function DryRunOptions({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const can = useCan();
  const scope = useScope();
  const submit = useSubmitKey();
  const toCache = useJobCache(job);
  const onError = useDryError(DRY_RUN_ERRORS);
  const id = useId();
  const previous = job.preview;
  const [occupancy, setOccupancy] = useState<OccupancyChoice>(previous?.occupancy ?? 'without_table');
  // The choices of the last run stay chosen, so running again never withdraws a permission unnoticed.
  const [dietary, setDietary] = useState(previous?.dietary.included ?? false);
  const [basis, setBasis] = useState<LawfulBasis>(previous?.dietary.lawfulBasis ?? 'consent');
  const [note, setNote] = useState(previous?.dietary.note ?? '');
  // DR-194: allergy columns need the same permission as the dietary column.
  const hasDietary = (job.mapping?.entries ?? []).some((entry) =>
    ['guest.dietary', 'guest.allergens', 'guest.allergyText'].includes(entry.targetField ?? ''),
  );
  const mayDietary = can('import.dietary');
  const noteMissing = dietary && basis === 'other' && note.trim() === '';
  const run = useMutation({
    mutationFn: () =>
      api.dryRunImport(
        scope,
        job.id,
        {
          version: job.version,
          occupancy,
          dietary: dietary ? { lawfulBasis: basis, note: note.trim() || null } : null,
        },
        { idempotencyKey: submit.current() },
      ),
    onSuccess: async (updated) => {
      submit.renew();
      await toCache(updated);
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  if (job.status !== 'mapped' && job.status !== 'validated') return null;
  return (
    <div className="impopts">
      <fieldset>
        <legend>{t('settings.import.dry.occupancy')}</legend>
        {(['without_table', 'skip'] as const).map((choice) => (
          <label key={choice} className="radio">
            <input
              type="radio"
              name={`${id}-occupancy`}
              checked={occupancy === choice}
              onChange={() => setOccupancy(choice)}
            />{' '}
            {t(`settings.import.dry.occupancyChoice.${choice}`)}
          </label>
        ))}
      </fieldset>
      {hasDietary ? (
        mayDietary ? (
          <fieldset data-testid="import-dietary">
            <legend>{t('settings.import.dry.dietary')}</legend>
            <label className="radio">
              <input type="checkbox" checked={dietary} onChange={(event) => setDietary(event.target.checked)} />{' '}
              {t('settings.import.dry.dietaryInclude')}
            </label>
            {dietary ? (
              <>
                <p className="t-sm ink2">{t('settings.import.dry.dietaryHint')}</p>
                {(['consent', 'other'] as const).map((choice) => (
                  <label key={choice} className="radio">
                    <input
                      type="radio"
                      name={`${id}-basis`}
                      checked={basis === choice}
                      onChange={() => setBasis(choice)}
                    />{' '}
                    {t(`settings.import.dry.basis.${choice}`)}
                  </label>
                ))}
                <div className="field">
                  <label htmlFor={`${id}-note`}>
                    {t('settings.import.dry.basisNote')}
                    {basis === 'other' ? <span className="req">*</span> : null}
                  </label>
                  <input
                    id={`${id}-note`}
                    value={note}
                    maxLength={500}
                    aria-invalid={noteMissing || undefined}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
              </>
            ) : null}
          </fieldset>
        ) : (
          <div className="vmsg waar" role="note" data-testid="import-dietary-locked">
            <Icon name="help" />
            <span>{t('settings.import.dry.dietaryLocked')}</span>
          </div>
        )
      ) : null}
      <div className="rowflex impactions">
        <button
          type="button"
          className="btn-primary"
          disabled={run.isPending || noteMissing}
          onClick={() => run.mutate()}
        >
          {job.status === 'validated' ? t('settings.import.dry.again') : t('settings.import.dry.run')}
        </button>
        <span className="t-sm ink3">{t('settings.import.dry.nothingWritten')}</span>
      </div>
    </div>
  );
}

function PreviewSummary({
  preview,
  cause,
  onCause,
}: {
  preview: ImportPreview;
  cause: ExceptionCause | null;
  onCause: (cause: ExceptionCause | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = pickLocale([i18n.language]) ?? 'nl';
  const n = (value: number) => value.toLocaleString(localeTag(locale));
  const groups: [string, [string, number][]][] = [
    [
      'rows',
      [
        ['records', preview.records],
        ['invalid', preview.invalid],
        ['pending', preview.pending],
      ],
    ],
    [
      'guests',
      [
        ['new', preview.guests.new],
        ['existing', preview.guests.existing],
        ['updated', preview.guests.updated],
        ['merged', preview.guests.merged],
        ['contactOnly', preview.guests.contactOnly],
        ['possibleDuplicates', preview.guests.possibleDuplicates],
        // DR-194 (l): shown only when the dry run counted them (a Zenchef guest export).
        ...(
          [
            ['withoutContact', preview.guests.withoutContact],
            ['nameFromCompany', preview.guests.nameFromCompany],
            ['nameUnknown', preview.guests.nameUnknown],
          ] as const
        ).flatMap(([key, value]): [string, number][] => (value ? [[key, value]] : [])),
      ],
    ],
    [
      'reservations',
      [
        ['importable', preview.reservations.importable],
        ['withoutTable', preview.reservations.withoutTable],
        ['history', preview.reservations.history],
        ['duplicate', preview.reservations.duplicate],
        ['skipped', preview.reservations.skipped],
      ],
    ],
    // DR-194 (l): one outcome per input row; the figures add up to the rows in the file.
    ...(preview.rowOutcomes
      ? [
          [
            'outcome',
            (
              [
                ['newProfile', preview.rowOutcomes.newProfile],
                ['sameGuest', preview.rowOutcomes.sameGuest],
                ['existing', preview.rowOutcomes.existing],
                ['contactOnly', preview.rowOutcomes.contactOnly],
                ['pending', preview.rowOutcomes.pending],
                ['skipped', preview.rowOutcomes.skipped],
                ['noGuest', preview.rowOutcomes.noGuest],
              ] as [string, number][]
            ).filter(([, value]) => value > 0),
          ] as [string, [string, number][]],
        ]
      : []),
  ];
  return (
    <div className="imppreview" data-testid="import-preview">
      <h4>{t('settings.import.dry.preview', { run: preview.run })}</h4>
      {preview.ready ? (
        <div className="vmsg goed" role="status" data-testid="import-ready">
          <Icon name="check" />
          <span>{t('settings.import.dry.ready')}</span>
        </div>
      ) : (
        <div className="vmsg waar" role="status" data-testid="import-not-ready">
          <Icon name="help" />
          <span>{t('settings.import.dry.notReady', { count: preview.pending })}</span>
        </div>
      )}
      {preview.invalid > 0 ? (
        <div className="vmsg waar" role="status" data-testid="import-invalid">
          <Icon name="x" />
          <span>{t('settings.import.dry.invalidRows', { count: preview.invalid })}</span>
        </div>
      ) : null}
      {(preview.guests.beyondRetention ?? 0) > 0 ? (
        <div className="vmsg waar" role="status" data-testid="import-beyond-retention">
          <Icon name="help" />
          <span>{t('settings.import.dry.beyondRetention', { count: preview.guests.beyondRetention })}</span>
        </div>
      ) : null}
      {(preview.notices ?? []).map((notice) => (
        <div
          key={`${notice.field}-${notice.code}`}
          className="vmsg waar"
          role="status"
          data-testid={`import-notice-${notice.code}`}
        >
          <Icon name="help" />
          <span>
            {t(`settings.import.dry.notice.${noticeKey(notice)}`, {
              count: notice.count,
              field: t(`settings.import.fields.${fieldKey(notice.field)}`),
            })}
          </span>
        </div>
      ))}
      {(preview.newGuestTags ?? []).length > 0 ? (
        <div className="vmsg waar" role="status" data-testid="import-new-tags">
          <Icon name="help" />
          <span>
            {t('settings.import.dry.newGuestTags', {
              count: preview.newGuestTags!.length,
              names: preview.newGuestTags!.join(', '),
            })}
          </span>
        </div>
      ) : null}
      <div className="impfigs">
        {groups.map(([group, figures]) => (
          <div key={group} className="impfiggroup">
            <h5>{t(`settings.import.dry.group.${group}`)}</h5>
            <dl>
              {figures.map(([name, value]) => (
                <div key={name} className="impfig" data-testid={`fig-${group}-${name}`}>
                  <dt>{t(`settings.import.dry.fig.${group}.${name}`)}</dt>
                  <dd>{n(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      <p className="t-sm ink2" data-testid="import-dietary-state">
        {preview.dietary.included
          ? t('settings.import.dry.dietaryIncluded', {
              basis: t(`settings.import.dry.basis.${preview.dietary.lawfulBasis ?? 'consent'}`),
            })
          : t('settings.import.dry.dietaryExcluded')}
      </p>
      {preview.mappedAutomatically > 0 ? (
        <p className="t-sm ink2">
          {t('settings.import.dry.automatic', { percent: Math.round(preview.mappedAutomatically * 100) })}
        </p>
      ) : null}
      {preview.statusConversions.length > 0 ? (
        <div className="impconv">
          <h5>{t('settings.import.dry.conversions')}</h5>
          <ul>
            {preview.statusConversions.map((conversion) => (
              <li key={`${conversion.from}-${conversion.to}`}>
                {t('settings.import.dry.conversion', {
                  from: conversion.from,
                  to: t(`res.booking.${conversion.to}`),
                  count: conversion.count,
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {preview.causes.length > 0 ? (
        <div className="impcauses" role="group" aria-label={t('settings.import.dry.causes')}>
          <h5>{t('settings.import.dry.causes')}</h5>
          <div className="rowflex">
            <button
              type="button"
              className={`chip${cause === null ? ' on' : ''}`}
              aria-pressed={cause === null}
              onClick={() => onCause(null)}
            >
              {t('settings.import.dry.allCauses')}
            </button>
            {preview.causes.map((item) => (
              <button
                key={item.cause}
                type="button"
                className={`chip${cause === item.cause ? ' on' : ''}`}
                aria-pressed={cause === item.cause}
                data-testid={`cause-${item.cause}`}
                onClick={() => onCause(item.cause)}
              >
                {t(`settings.import.dry.cause.${item.cause}`)} · {n(item.count)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Status and language values the file uses that have no mapping yet: map them, then run again. */
function ValueMappingEditor({ job, preview }: { job: ImportJob; preview: ImportPreview }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const submit = useSubmitKey();
  const toCache = useJobCache(job);
  const onError = useDryError(MAP_ERRORS);
  const entries = job.mapping?.entries ?? [];
  const columnOf = (field: string) => entries.find((entry) => entry.targetField === field)?.sourceColumn ?? null;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const keyOf = (field: string, value: string) => `${field}\u0000${value}`;
  const chosen = preview.unmappedValues.filter((item) => draft[keyOf(item.field, item.value)]);
  const save = useMutation({
    mutationFn: () =>
      api.mapImport(
        scope,
        job.id,
        {
          version: job.version,
          mappings: entries.map((entry) => ({ sourceColumn: entry.sourceColumn, targetField: entry.targetField })),
          valueMappings: [
            ...(job.mapping?.valueMappings ?? []),
            ...chosen.flatMap((item) => {
              const sourceColumn = columnOf(item.field);
              return sourceColumn
                ? [{ sourceColumn, sourceValue: item.value, targetValue: draft[keyOf(item.field, item.value)]! }]
                : [];
            }),
          ],
        },
        { idempotencyKey: submit.current() },
      ),
    onSuccess: async (updated) => {
      submit.renew();
      await toCache(updated);
      toast.show(t('settings.import.dry.valuesSaved'));
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  return (
    <div className="impvalues" data-testid="import-values">
      <h5>{t('settings.import.dry.unmapped')}</h5>
      <p className="t-sm ink2">{t('settings.import.dry.unmappedHint')}</p>
      <ul>
        {preview.unmappedValues.map((item) => {
          const options = VALUE_TARGETS[item.field];
          const key = keyOf(item.field, item.value);
          return (
            <li key={key} className="rowflex">
              <span>
                <b>{item.value}</b>{' '}
                <span className="t-sm ink3">
                  {t(`settings.import.fields.${fieldKey(item.field)}`)} ·{' '}
                  {t('settings.import.dry.rows', { count: item.count })}
                </span>
              </span>
              <select
                className="selin"
                aria-label={t('settings.import.dry.valueFor', { value: item.value })}
                value={draft[key] ?? ''}
                onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
              >
                <option value="">{t('settings.import.dry.choose')}</option>
                {options.map((option) => (
                  <option key={option} value={option}>
                    {t(valueLabelKey(item.field, option))}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className="btn-secondary"
        disabled={save.isPending || chosen.length === 0}
        onClick={() => save.mutate()}
      >
        {t('settings.import.dry.saveValues')}
      </button>
    </div>
  );
}

type IdentityChoice = { resolution: 'link' | 'new' | 'skip' | 'merge'; guestId?: string; mergeGuestId?: string };
const choiceKey = (choice: IdentityChoice | undefined) =>
  choice ? [choice.resolution, choice.guestId ?? '', choice.mergeGuestId ?? ''].join(':') : '';

function ExceptionsReview({
  job,
  cause,
  onCause,
}: {
  job: ImportJob;
  cause: ExceptionCause | null;
  onCause: (cause: ExceptionCause | null) => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const listKey = useSettingsKey('imports');
  const submit = useSubmitKey();
  const toCache = useJobCache(job);
  const onError = useDryError(RESOLVE_ERRORS);
  const [identity, setIdentity] = useState<Record<string, IdentityChoice>>({});
  const [times, setTimes] = useState<Record<string, 'first' | 'second'>>({});
  const pages = useInfiniteQuery({
    queryKey: [...listKey, job.id, 'exceptions', job.preview?.run, cause],
    queryFn: ({ pageParam }) =>
      api.importExceptions(scope, job.id, { ...(cause ? { cause } : {}), ...(pageParam ? { after: pageParam } : {}) }),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const decisions: ResolveDecision[] = [
    ...Object.entries(identity).map(([group, choice]) => ({
      kind: 'identity' as const,
      group,
      resolution: choice.resolution,
      guestId: choice.guestId ?? null,
      mergeGuestId: choice.mergeGuestId ?? null,
    })),
    ...Object.entries(times).map(([recordId, occurrence]) => ({ kind: 'time' as const, recordId, occurrence })),
  ];
  const resolve = useMutation({
    mutationFn: () =>
      api.resolveImport(scope, job.id, { version: job.version, decisions }, { idempotencyKey: submit.current() }),
    onSuccess: async (updated) => {
      submit.renew();
      setIdentity({});
      setTimes({});
      await toCache(updated);
      toast.show(t('settings.import.dry.decided'));
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  // A guest group is decided once: the first of its rows carries the choice.
  const firstOfGroup = new Map<string, number>();
  for (const item of items) {
    if (item.group && IDENTITY.includes(item.cause) && !firstOfGroup.has(item.group)) {
      firstOfGroup.set(item.group, item.rowNumber);
    }
  }
  return (
    <div className="impexc" data-testid="import-exceptions">
      <div className="rowflex impexchead">
        <h4>{cause ? t(`settings.import.dry.cause.${cause}`) : t('settings.import.dry.exceptions')}</h4>
        {cause ? (
          <button type="button" className="btn-secondary" onClick={() => onCause(null)}>
            {t('settings.import.dry.allCauses')}
          </button>
        ) : null}
      </div>
      {cause ? <p className="t-sm ink2">{t(`settings.import.dry.causeHelp.${cause}`)}</p> : null}
      {pages.isPending ? (
        <LoadingState />
      ) : pages.error ? (
        <ErrorState error={pages.error} onRetry={() => void pages.refetch()} />
      ) : (
        <ul className="impexclist">
          {items.map((item) => (
            <ExceptionRow
              key={item.recordId}
              item={item}
              leadRow={item.group ? firstOfGroup.get(item.group) : undefined}
              identity={item.group ? identity[item.group] : undefined}
              onIdentity={(choice) => item.group && setIdentity({ ...identity, [item.group]: choice })}
              time={times[item.recordId]}
              onTime={(occurrence) => setTimes({ ...times, [item.recordId]: occurrence })}
            />
          ))}
        </ul>
      )}
      {pages.hasNextPage ? (
        <button
          type="button"
          className="btn-secondary"
          disabled={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {t('settings.import.dry.more')}
        </button>
      ) : null}
      <div className="rowflex impactions">
        <button
          type="button"
          className="btn-primary"
          disabled={resolve.isPending || decisions.length === 0}
          onClick={() => resolve.mutate()}
        >
          {t('settings.import.dry.saveDecisions', { count: decisions.length })}
        </button>
      </div>
    </div>
  );
}

function ExceptionRow({
  item,
  leadRow,
  identity,
  onIdentity,
  time,
  onTime,
}: {
  item: ExceptionItem;
  leadRow: number | undefined;
  identity: IdentityChoice | undefined;
  onIdentity: (choice: IdentityChoice) => void;
  time: 'first' | 'second' | undefined;
  onTime: (occurrence: 'first' | 'second') => void;
}) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const { location } = useCurrent();
  const id = useId();
  const locale = localeTag(i18n.language);
  const contact = item.contact;
  const reservation = item.reservation;
  const isIdentity = IDENTITY.includes(item.cause);
  const decides = isIdentity && leadRow === item.rowNumber;
  const merges =
    can('guest.merge') && item.candidates.length >= 2
      ? item.candidates.flatMap((keep) =>
          item.candidates.filter((other) => other.guestId !== keep.guestId).map((drop) => ({ keep, drop })),
        )
      : [];
  const options: [IdentityChoice, string][] = decides
    ? [
        ...item.candidates.map((candidate): [IdentityChoice, string] => [
          { resolution: 'link', guestId: candidate.guestId },
          t('settings.import.dry.link', {
            name: candidate.name ?? '–',
            contact: [candidate.email, candidate.phone].filter(Boolean).join(' · ') || '–',
            signals: candidate.signals.map((signal) => t(`settings.import.dry.signal.${signal}`)).join(', '),
          }),
        ]),
        [{ resolution: 'new' }, t('settings.import.dry.newGuest')],
        [{ resolution: 'skip' }, t('settings.import.dry.skipGuest')],
        ...merges.map(({ keep, drop }): [IdentityChoice, string] => [
          { resolution: 'merge', guestId: keep.guestId, mergeGuestId: drop.guestId },
          t('settings.import.dry.merge', { keep: keep.name ?? '–', drop: drop.name ?? '–' }),
        ]),
      ]
    : [];
  const clock = (at: string) =>
    new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: location.timezone,
      timeZoneName: 'shortOffset',
    }).format(new Date(at));
  return (
    <li className="impexcitem" data-testid="import-exception" data-row={item.rowNumber}>
      <div className="impexcmeta">
        <b>{t('settings.import.dry.row', { row: item.rowNumber })}</b>
        <span className={`pill ${item.cause === 'invalid' || isIdentity ? 'cau' : 'neu'}`}>
          {t(`settings.import.dry.cause.${item.cause}`)}
        </span>
        {item.resolution ? (
          <span className="pill pos">{t(`settings.import.dry.resolution.${item.resolution}`)}</span>
        ) : null}
        {item.occurrence ? <span className="pill pos">{t('settings.import.dry.timeChosen')}</span> : null}
      </div>
      <div className="t-sm ink2">
        {contact ? [contact.name, contact.email, contact.phone].filter(Boolean).join(' · ') : null}
        {reservation
          ? ` — ${[
              reservation.date,
              reservation.time,
              reservation.partySize ? t('settings.import.dry.party', { count: reservation.partySize }) : null,
              reservation.areaOrTable,
            ]
              .filter(Boolean)
              .join(' · ')}`
          : null}
      </div>
      {item.issues.length > 0 ? (
        <ul className="t-sm impissues">
          {item.issues.map((issue) => (
            <li key={`${issue.field}-${issue.code}`}>
              {issue.field ? `${t(`settings.import.fields.${fieldKey(issue.field)}`)}: ` : ''}
              {t(`settings.import.dry.issue.${issue.code}`)}
            </li>
          ))}
        </ul>
      ) : null}
      {isIdentity && !decides && leadRow ? (
        <p className="t-sm ink3">{t('settings.import.dry.sameGuest', { row: leadRow })}</p>
      ) : null}
      {decides ? (
        <fieldset className="impdecide">
          <legend className="t-sm">{t('settings.import.dry.whichGuest')}</legend>
          {options.map(([choice, label]) => (
            <label key={choiceKey(choice)} className="radio">
              <input
                type="radio"
                name={`${id}-identity`}
                checked={choiceKey(identity) === choiceKey(choice)}
                onChange={() => onIdentity(choice)}
              />{' '}
              {label}
            </label>
          ))}
          {item.candidates.length >= 2 && !can('guest.merge') ? (
            <p className="t-sm ink3">{t('settings.import.dry.mergeLocked')}</p>
          ) : null}
        </fieldset>
      ) : null}
      {item.occurrences.length === 2 ? (
        <fieldset className="impdecide">
          <legend className="t-sm">{t('settings.import.dry.whichTime')}</legend>
          {item.occurrences.map((reading) => (
            <label key={reading.occurrence} className="radio">
              <input
                type="radio"
                name={`${id}-time`}
                checked={(time ?? item.occurrence) === reading.occurrence}
                onChange={() => onTime(reading.occurrence)}
              />{' '}
              {t(`settings.import.dry.occurrence.${reading.occurrence}`, { time: clock(reading.at) })}
            </label>
          ))}
        </fieldset>
      ) : null}
    </li>
  );
}
