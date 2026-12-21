import { SUPPORTED_LOCALES } from '@guestit/contracts';
import {
  type NotificationLocale,
  type NotificationTemplate,
  type NotificationTemplateKey,
  type NotificationTemplateList,
  missingPlaceholders,
  unknownPlaceholders,
} from '@guestit/contracts';
import type { UseQueryResult } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { ErrorState, LoadingState } from '../../ui/States';
import { invalidFields, TextInput } from './controls';
import { useSettingsMutation } from './queries';

const KEYS: NotificationTemplateKey[] = [
  'confirmation',
  'request_received',
  'request_confirmed',
  'reminder',
  'cancellation',
  'waitlist_offer',
  // FEAT-024 P1: the change and review e-mails (FEAT-019 item 7) were missing here.
  'change',
  'review_request',
  // ZC item 6: another time proposed for a request.
  'time_proposal',
];
const LOCALES: readonly NotificationLocale[] = SUPPORTED_LOCALES;

interface Draft {
  subject: string;
  body: string;
}

/**
 * The e-mail texts (block B22b; SET-005; register DR-74 c, g): every message
 * in Dutch and English, plain text with fields; the server renders it into
 * Guestit's fixed layout, so the preview here shows the words, not HTML. At a
 * location an own text comes before HQ's; at HQ a text reaches every
 * location without its own. Reverting removes this level's text.
 */
export function TemplatesCard({
  level,
  query,
  save,
  revert,
  readOnly,
}: {
  level: 'location' | 'organisation';
  query: UseQueryResult<NotificationTemplateList>;
  save: (
    key: NotificationTemplateKey,
    locale: NotificationLocale,
    body: Draft & { version: number },
  ) => Promise<unknown>;
  revert: (key: NotificationTemplateKey, locale: NotificationLocale) => Promise<unknown>;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const [key, setKey] = useState<NotificationTemplateKey>('confirmation');
  const [locale, setLocale] = useState<NotificationLocale>('nl');
  const saveMutation = useSettingsMutation((body: Draft & { version: number }) => save(key, locale, body), {
    saved: t('settings.templates.saved'),
  });
  const revertMutation = useSettingsMutation(() => revert(key, locale), { saved: t('settings.templates.reverted') });
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const items = query.data.items;
  const item = items.find((i) => i.key === key && i.locale === locale)!;
  return (
    <div className="edcard setcard">
      <div className="edtitle">
        <h2>{t('settings.templates.title')}</h2>
        <p className="meta">{t(level === 'location' ? 'settings.templates.meta' : 'settings.templates.metaHq')}</p>
      </div>
      <div className="pbody tplgrid">
        <nav className="tpllist" aria-label={t('settings.templates.message')}>
          {KEYS.map((k) => {
            const own = items.filter(
              (i) => i.key === k && i.source === (level === 'location' ? 'location' : 'organisation'),
            );
            return (
              <button
                key={k}
                type="button"
                className="tplitem"
                aria-current={k === key ? 'true' : undefined}
                onClick={() => setKey(k)}
              >
                <b>{t(`settings.templates.key.${k}`)}</b>
                <span className="ink3 t-sm">
                  {/* ZC item 4: HQ has no lead of its own; each location sets its own. */}
                  {k === 'reminder' ? t('settings.templates.whenReminderHq') : t(`settings.templates.when.${k}`)}
                </span>
                {own.length ? (
                  <span className="pill vio">
                    {t(`settings.templates.source.${level === 'location' ? 'location' : 'organisation'}`)} ·{' '}
                    {own.map((i) => i.locale.toUpperCase()).join(', ')}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
        <TemplateEditor
          key={`${item.key}/${item.locale}/${item.version}/${item.source}`}
          item={item}
          level={level}
          locale={locale}
          onLocale={setLocale}
          readOnly={readOnly}
          saving={saveMutation.isPending || revertMutation.isPending}
          error={saveMutation.error}
          onSave={(draft) => saveMutation.mutate({ ...draft, version: item.version })}
          onRevert={() => revertMutation.mutate(undefined)}
        />
      </div>
    </div>
  );
}

function TemplateEditor({
  item,
  level,
  locale,
  onLocale,
  readOnly,
  saving,
  error,
  onSave,
  onRevert,
}: {
  item: NotificationTemplate;
  level: 'location' | 'organisation';
  locale: NotificationLocale;
  onLocale: (locale: NotificationLocale) => void;
  readOnly: boolean;
  saving: boolean;
  error: unknown;
  onSave: (draft: Draft) => void;
  onRevert: () => void;
}) {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const [draft, setDraft] = useState<Draft>({ subject: item.subject, body: item.body });
  const body = useRef<HTMLTextAreaElement>(null);
  const dirty = draft.subject !== item.subject || draft.body !== item.body;
  const ownLevel = level === 'location' ? 'location' : 'organisation';
  const own = item.source === ownLevel;
  const unknown = {
    subject: unknownPlaceholders(item.key, draft.subject, 'subject'),
    body: unknownPlaceholders(item.key, draft.body, 'body'),
  };
  // ZC item 6: the time proposal keeps its {link}.
  const missing = missingPlaceholders(item.key, draft.body);
  const bad = invalidFields(error);
  const insert = (name: string) => {
    const el = body.current;
    const token = `{${name}}`;
    const at = el ? el.selectionStart : draft.body.length;
    const end = el ? el.selectionEnd : draft.body.length;
    setDraft((d) => ({ ...d, body: d.body.slice(0, at) + token + d.body.slice(end) }));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };
  const sample: Record<string, string> = {
    name: t('settings.templates.sample.name', { lng: locale }),
    party: '4',
    date: t('settings.templates.sample.date', { lng: locale }),
    time: '19:30',
    restaurant: location.name,
    link: 'https://…/manage/…',
    minutes: '15',
    review: 'https://g.page/…',
  };
  const fill = (text: string) => text.replace(/\{([a-z]+)\}/g, (m, name: string) => sample[name] ?? m);
  const invalid =
    unknown.subject.length > 0 ||
    unknown.body.length > 0 ||
    missing.length > 0 ||
    !draft.subject.trim() ||
    !draft.body.trim();
  return (
    <div className="tpledit">
      <div className="spread">
        <span className="seg" role="group" aria-label={t('settings.templates.language')}>
          {LOCALES.map((l) => (
            <button key={l} type="button" aria-pressed={locale === l} onClick={() => onLocale(l)}>
              {t(`settings.templates.lang.${l}`)}
            </button>
          ))}
        </span>
        <span className={`pill ${own ? 'vio' : 'neu'}`}>{t(`settings.templates.source.${item.source}`)}</span>
      </div>
      <TextInput
        label={t('settings.templates.subject')}
        value={draft.subject}
        maxLength={200}
        disabled={readOnly}
        invalid={unknown.subject.length > 0 || bad.has('subject')}
        onChange={(subject) => setDraft((d) => ({ ...d, subject: subject.replace(/[\r\n]/g, ' ') }))}
      />
      {unknown.subject.length ? (
        <p className="field-error" role="alert">
          {t('settings.templates.unknown', { fields: unknown.subject.map((f) => `{${f}}`).join(', ') })}
        </p>
      ) : null}
      <div className="field">
        <label htmlFor={`tpl-body-${item.key}-${item.locale}`}>{t('settings.templates.body')}</label>
        <textarea
          id={`tpl-body-${item.key}-${item.locale}`}
          ref={body}
          rows={10}
          maxLength={5000}
          value={draft.body}
          disabled={readOnly}
          className={unknown.body.length || missing.length || bad.has('body') ? 'bad' : undefined}
          aria-invalid={unknown.body.length > 0 || missing.length > 0 || undefined}
          onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
        />
        <p className="hint">{t('settings.templates.bodyHint')}</p>
      </div>
      {unknown.body.length ? (
        <p className="field-error" role="alert">
          {t('settings.templates.unknown', { fields: unknown.body.map((f) => `{${f}}`).join(', ') })}
        </p>
      ) : null}
      {missing.length ? (
        <p className="field-error" role="alert">
          {t('settings.templates.missing', { fields: missing.map((f) => `{${f}}`).join(', ') })}
        </p>
      ) : null}
      {readOnly ? null : (
        <div className="tplchips" role="group" aria-label={t('settings.templates.insert')}>
          <span className="ink3 t-sm">{t('settings.templates.insert')}</span>
          {item.placeholders.map((p) => (
            <button key={p} type="button" className="chip" onClick={() => insert(p)}>
              {t(`settings.templates.ph.${p}`)}
            </button>
          ))}
        </div>
      )}
      <section className="tplprev" aria-label={t('settings.templates.preview')}>
        <h3>{t('settings.templates.preview')}</h3>
        <div className="tplmail">
          <b className="tplmail-subj">{fill(draft.subject)}</b>
          <div className="tplmail-body">{fill(draft.body)}</div>
        </div>
      </section>
      {readOnly ? null : (
        <div className="tplfoot">
          {own ? (
            <button type="button" className="btn-secondary" disabled={saving} onClick={onRevert}>
              {t(level === 'location' ? 'settings.templates.revertOwn' : 'settings.templates.revertDefault')}
            </button>
          ) : (
            <span />
          )}
          <span className="rowflex">
            <button
              type="button"
              className="btn-secondary"
              disabled={!dirty || saving}
              onClick={() => setDraft({ subject: item.subject, body: item.body })}
            >
              {t('settings.discard')}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!dirty || invalid || saving}
              onClick={() => onSave({ subject: draft.subject.trim(), body: draft.body.trim() })}
            >
              {saving ? t('settings.saving') : t('settings.save')}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
