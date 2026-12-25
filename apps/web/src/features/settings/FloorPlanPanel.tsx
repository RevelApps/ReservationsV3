import type { FloorPlanMismatch, FloorPlanPreview, Locale, TillLayout } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { formatDateTime } from '../../lib/i18n';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { floorPlanKey, useFloorPlan } from '../assignments/floor-plan-queries';
import { useScope } from '../reservations/queries';
import { readTillFile } from './till-file';

const REASONS: FloorPlanMismatch[] = ['not_in_book', 'twice_in_till', 'twice_in_book', 'no_name'];

/**
 * Taking the drawn floor plan over from a file of the till (FEAT-041; register
 * DR-208): choose the file, check which tables are linked, save. Guestit makes
 * the file; this screen never says where it comes from in the till, because
 * reading it there frees the table locks of whoever asks.
 */
export function FloorPlanPanel({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const drawing = useFloorPlan();
  const input = useRef<HTMLInputElement>(null);
  const [checked, setChecked] = useState<{ layout: TillLayout; preview: FloorPlanPreview } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const check = useMutation({
    mutationFn: async (layout: TillLayout) => ({ layout, preview: await api.previewFloorPlan(scope, { layout }) }),
    onSuccess: setChecked,
    onError: (error) => setMessage(t(errorKey(error))),
  });
  const save = useMutation({
    mutationFn: ({ layout, preview }: { layout: TillLayout; preview: FloorPlanPreview }) =>
      api.replaceFloorPlan(scope, { layout, fingerprint: preview.fingerprint }),
    onSuccess: (saved) => {
      queryClient.setQueryData(floorPlanKey(scope), saved);
      setChecked(null);
      toast.show(t('settings.floorPlan.saved'));
    },
    onError: (error, { layout }) => {
      if (isCode(error, 'FLOOR_PLAN_CHANGED')) {
        setMessage(t('settings.floorPlan.changed'));
        check.mutate(layout);
      } else setMessage(t(errorKey(error)));
    },
  });

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setMessage(null);
    setChecked(null);
    const read = readTillFile(await file.text());
    if ('problem' in read) setMessage(t(`settings.floorPlan.problem.${read.problem}`));
    else check.mutate(read.layout);
  };

  if (drawing.isPending) return <LoadingState />;
  if (drawing.error || !drawing.data) {
    return <ErrorState error={drawing.error} onRetry={() => void drawing.refetch()} />;
  }
  const { plans, unplacedTableIds, importedAt } = drawing.data;
  const busy = check.isPending || save.isPending;

  return (
    <section className="edcard setcard fpi" aria-labelledby="floor-plan-title">
      <div className="edtitle">
        <h2 id="floor-plan-title">{t('settings.floorPlan.title')}</h2>
        <p className="meta">{t('settings.floorPlan.intro')}</p>
      </div>
      <div className="pbody">
        {plans.length ? (
          <dl className="fpi-now">
            {plans.map((plan) => (
              <div key={plan.id}>
                <dt>{plan.name}</dt>
                <dd>{t('settings.floorPlan.tables', { count: plan.tables.length })}</dd>
              </div>
            ))}
            {unplacedTableIds.length ? (
              <div>
                <dt>{t('floorPlan.notDrawn')}</dt>
                <dd>{t('settings.floorPlan.tables', { count: unplacedTableIds.length })}</dd>
              </div>
            ) : null}
          </dl>
        ) : (
          <p>
            <b>{t('settings.floorPlan.none')}</b> {t('settings.floorPlan.noneBody')}
          </p>
        )}
        {importedAt ? (
          <p className="ink2">
            {t('settings.floorPlan.importedAt', { date: formatDateTime(importedAt, locale, location.timezone) })}
          </p>
        ) : null}
        {/* One fixed line, so a message never pushes the screen down. */}
        <p className="fpi-message" role="alert">
          {message}
        </p>
        {readOnly || checked ? null : (
          <>
            <input
              ref={input}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              tabIndex={-1}
              aria-label={t('settings.floorPlan.choose')}
              onChange={(event) => {
                void choose(event.target.files?.[0]);
                // The same file can be chosen again after it was corrected.
                event.target.value = '';
              }}
            />
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}>
              {t(busy ? 'common.loading' : plans.length ? 'settings.floorPlan.chooseNew' : 'settings.floorPlan.choose')}
            </button>
          </>
        )}
        {checked ? (
          <FloorPlanCheck
            preview={checked.preview}
            busy={busy}
            onCancel={() => {
              setChecked(null);
              setMessage(null);
            }}
            onSave={() => {
              setMessage(null);
              save.mutate(checked);
            }}
          />
        ) : null}
      </div>
    </section>
  );
}

/** What saving will do, before anything is written. */
function FloorPlanCheck({
  preview,
  busy,
  onCancel,
  onSave,
}: {
  preview: FloorPlanPreview;
  busy: boolean;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const none = preview.linked.length === 0;
  return (
    <div className="fpi-check" role="group" aria-label={t('settings.floorPlan.check')}>
      <h3>{t('settings.floorPlan.check')}</h3>
      <dl className="fpi-now">
        {preview.plans.map((plan, i) => (
          <div key={i}>
            <dt>{plan.name}</dt>
            <dd>
              {t('settings.floorPlan.linked', { count: plan.linked })}
              {plan.pictureLeftOut ? <span>{t('settings.floorPlan.picture')}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      {REASONS.map((reason) => {
        const tables = preview.tillOnly.filter((x) => x.reason === reason);
        return tables.length ? (
          <div key={reason} className="fpi-left">
            <b>{t(`settings.floorPlan.reason.${reason}`)}</b>
            <p>{tables.map((x) => x.label || x.plan).join(', ')}</p>
          </div>
        ) : null;
      })}
      {preview.bookOnly.length ? (
        <div className="fpi-left">
          <b>{t('settings.floorPlan.bookOnly')}</b>
          <p>{preview.bookOnly.map((x) => x.label).join(', ')}</p>
        </div>
      ) : null}
      <p>{none ? t('settings.floorPlan.noneLinked') : preview.replaces ? t('settings.floorPlan.replaces') : null}</p>
      <div className="rowflex">
        <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button type="button" className="btn-primary" disabled={busy || none} onClick={onSave}>
          {t('settings.floorPlan.save')}
        </button>
      </div>
    </div>
  );
}
