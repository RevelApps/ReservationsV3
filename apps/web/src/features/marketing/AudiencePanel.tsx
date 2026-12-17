import {
  type Locale,
  MARKETING_LIMITS,
  type MarketingAudience,
  type MarketingAudienceFilters,
  SUPPORTED_LOCALES,
} from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { useScope } from '../reservations/queries';
import { marketingProblem } from './problem';
import { useAudienceCount, useRefreshMarketing } from './queries';

const NUMBER_FIELDS = [
  ['minVisits', 'mkt.audience.minVisits'],
  ['maxVisits', 'mkt.audience.maxVisits'],
  ['lastVisitWithinDays', 'mkt.audience.lastVisitWithinDays'],
  ['noVisitForDays', 'mkt.audience.noVisitForDays'],
] as const;

/**
 * An audience (FEAT-026 § 3): a name and filters on visits, last visit,
 * language and tags. Consent is never a filter — it always applies on top —
 * and the live count shows how many matching guests may actually be mailed,
 * with why the others are left out. A guest without consent is never counted
 * as reachable.
 */
export function AudiencePanel({ audience, onClose }: { audience: MarketingAudience | null; onClose: () => void }) {
  const { t } = useTranslation();
  const scope = useScope();
  const can = useCan();
  const refresh = useRefreshMarketing();
  const key = useSubmitKey();
  const id = useId();
  const readOnly = !can('marketing.edit');
  const [name, setName] = useState(audience?.name ?? '');
  const [filters, setFilters] = useState<MarketingAudienceFilters>(audience?.filters ?? {});
  const [problem, setProblem] = useState<string | null>(null);
  const counted = useDeferredValue(filters);
  const count = useAudienceCount(counted);
  const tags = useQuery({
    queryKey: ['marketing', scope.locationId, 'tags'],
    queryFn: () => api.tags(scope, 'guest'),
    retry: false,
  });
  const save = useMutation({
    mutationFn: () =>
      audience
        ? api.updateMarketingAudience(
            scope,
            audience.id,
            { name: name.trim(), filters, version: audience.version },
            { idempotencyKey: key.current() },
          )
        : api.createMarketingAudience(scope, { name: name.trim(), filters }, { idempotencyKey: key.current() }),
    onSuccess: () => {
      key.renew();
      onClose();
    },
    onError: (error) => {
      key.renew();
      setProblem(marketingProblem(error, t));
    },
    onSettled: refresh,
  });
  const archive = useMutation({
    mutationFn: () => api.archiveMarketingAudience(scope, audience?.id ?? '', audience?.version ?? 1),
    onSuccess: onClose,
    onError: (error) => setProblem(marketingProblem(error, t)),
    onSettled: refresh,
  });
  const setNumber = (field: (typeof NUMBER_FIELDS)[number][0], value: string) =>
    setFilters((f) => {
      const next = { ...f };
      const n = Number.parseInt(value, 10);
      if (value.trim() === '' || Number.isNaN(n)) delete next[field];
      else next[field] = n;
      return next;
    });
  const toggle = <K extends 'languages' | 'tags'>(field: K, value: string) =>
    setFilters((f) => {
      const list = (f[field] ?? []) as string[];
      const nextList = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
      const next = { ...f, [field]: nextList };
      if (nextList.length === 0) delete next[field];
      return next;
    });
  const rangeBad =
    filters.minVisits !== undefined && filters.maxVisits !== undefined && filters.minVisits > filters.maxVisits;
  const c = count.data;
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{audience ? audience.name : t('mkt.audience.new')}</span>
        <button
          type="button"
          className="icbtn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{audience ? audience.name : t('mkt.audience.new')}</h2>
        <p className="meta">{t('mkt.audience.sub')}</p>
      </div>
      <form
        style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!readOnly && name.trim() && !rangeBad) key.once(() => save.mutateAsync());
        }}
      >
        <div className="pbody">
          <div className="card tile" data-testid="mkt-audience-count" role="status" aria-live="polite">
            <div className="tl">{t('mkt.count.reachable')}</div>
            <div className="tv mono">{c ? c.reachable : '…'}</div>
            <div className="t-sm ink3">
              {c ? t('mkt.count.line', { reachable: c.reachable, matched: c.matched }) : t('mkt.count.loading')}
            </div>
            {c ? (
              <ul className="mkt-leftout t-sm ink2">
                <li>{t('mkt.count.noConsent', { count: c.leftOut.noConsent })}</li>
                <li>{t('mkt.count.unsubscribed', { count: c.leftOut.unsubscribed })}</li>
                <li>{t('mkt.count.noAddress', { count: c.leftOut.noAddress })}</li>
                {c.leftOut.blocked ? <li>{t('mkt.count.blocked', { count: c.leftOut.blocked })}</li> : null}
              </ul>
            ) : null}
            <p className="hint">{t('mkt.count.consentAlways')}</p>
          </div>
          <div className="edsec">
            <div className="field">
              <label htmlFor={`${id}-name`}>
                {t('mkt.audience.name')}
                <span className="req">*</span>
              </label>
              <input
                id={`${id}-name`}
                maxLength={MARKETING_LIMITS.name}
                value={name}
                disabled={readOnly}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {NUMBER_FIELDS.map(([field, label]) => (
              <div className="field" key={field}>
                <label htmlFor={`${id}-${field}`}>{t(label)}</label>
                <input
                  id={`${id}-${field}`}
                  type="number"
                  inputMode="numeric"
                  min={field.endsWith('Days') ? 1 : 0}
                  value={filters[field] ?? ''}
                  disabled={readOnly}
                  className={field === 'maxVisits' && rangeBad ? 'bad' : undefined}
                  onChange={(e) => setNumber(field, e.target.value)}
                />
              </div>
            ))}
            {rangeBad ? (
              <p className="field-error" role="alert">
                {t('mkt.audience.rangeBad')}
              </p>
            ) : null}
          </div>
          <div className="edsec">
            <h3>{t('mkt.audience.languages')}</h3>
            <div
              className="rowflex"
              role="group"
              aria-label={t('mkt.audience.languages')}
              style={{ gap: 6, flexWrap: 'wrap' }}
            >
              {SUPPORTED_LOCALES.map((l: Locale) => (
                <button
                  key={l}
                  type="button"
                  disabled={readOnly}
                  className={`chip${filters.languages?.includes(l) ? ' on' : ''}`}
                  aria-pressed={filters.languages?.includes(l) ?? false}
                  onClick={() => toggle('languages', l)}
                >
                  {t(`language.${l}`)}
                </button>
              ))}
            </div>
          </div>
          {tags.data?.items.length ? (
            <div className="edsec">
              <h3>{t('mkt.audience.tags')}</h3>
              <div
                className="rowflex"
                role="group"
                aria-label={t('mkt.audience.tags')}
                style={{ gap: 6, flexWrap: 'wrap' }}
              >
                {tags.data.items.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    disabled={readOnly}
                    className={`chip${filters.tags?.includes(tag.name) ? ' on' : ''}`}
                    aria-pressed={filters.tags?.includes(tag.name) ?? false}
                    onClick={() => toggle('tags', tag.name)}
                  >
                    {tag.name}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {problem ? (
            <p className="field-error" role="alert">
              {problem}
            </p>
          ) : null}
        </div>
        {readOnly ? null : (
          <div className="pfoot">
            {audience ? (
              <button type="button" className="btn-text" disabled={archive.isPending} onClick={() => archive.mutate()}>
                {t('mkt.audience.archive')}
              </button>
            ) : null}
            <button type="submit" className="btn-primary" disabled={!name.trim() || rangeBad || save.isPending}>
              {t('mkt.audience.save')}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
