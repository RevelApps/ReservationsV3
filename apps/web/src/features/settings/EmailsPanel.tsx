import {
  type LocationSettings,
  type NotificationLocale,
  type NotificationTemplate,
  type NotificationTemplateKey,
  SUPPORTED_LOCALES,
  missingPlaceholders,
  unknownPlaceholders,
} from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { DockedLayout } from '../../ui/Docked';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { NotificationList } from '../notifications/NotificationList';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Problems, SavedState, Switch } from './controls';
import { NotYet, useLocationAutosave } from './parts';
import { useSettingsKey } from './queries';
import type { TFunction } from 'i18next';

/** ZC item 4: 0 = always, only the hours window counts. */
const REMINDER_DAYS = [0, 1, 2, 3, 7] as const;
/** ZC item 4: the reminder's lead in hours (Zenchef: 4 hours before). */
const REMINDER_HOURS: readonly number[] = [2, 4, 24, 48];

/** ZC item 4: the lead's buttons; a lead set otherwise (the API allows 1 to 168) shows as one more. */
function reminderHourOptions(current: number): readonly number[] {
  return REMINDER_HOURS.includes(current) ? REMINDER_HOURS : [...REMINDER_HOURS, current].sort((a, b) => a - b);
}

/** ZC item 4: the moment's words; the reminder names the location's lead (default 24 hours). */
function whenText(t: TFunction, key: string, reminderHours: number | undefined): string {
  return key === 'reminder'
    ? t('settings.templates.when.reminder', { count: reminderHours ?? 24 })
    : t(`settings.templates.when.${key}`);
}

type Toggle =
  | 'reminderEnabled'
  | 'cancellationEmailEnabled'
  | 'waitlistOfferEmailEnabled'
  | 'changeEmailEnabled'
  | 'reviewRequestEnabled';

/** The automatic messages in the prototype's order; `toggle` null = always sent (SYS-001). */
const MESSAGES: { key: NotificationTemplateKey; toggle: Toggle | null }[] = [
  { key: 'confirmation', toggle: null },
  { key: 'request_received', toggle: null },
  { key: 'request_confirmed', toggle: null },
  { key: 'time_proposal', toggle: null },
  { key: 'reminder', toggle: 'reminderEnabled' },
  { key: 'review_request', toggle: 'reviewRequestEnabled' },
  { key: 'waitlist_offer', toggle: 'waitlistOfferEmailEnabled' },
  { key: 'cancellation', toggle: 'cancellationEmailEnabled' },
  { key: 'change', toggle: 'changeEmailEnabled' },
];

type Store = ReturnType<typeof useLocationAutosave>['store'];

/**
 * Settings → E-mails as in the prototype v48 (FEAT-024 P9, `SCR.emails`):
 * the messages Guestit sends by itself in one list — when, channel and a
 * switch — and a docked editor per message: subject, text with fields and a
 * preview, and the sending (moment, channel, on). Everything saves on its
 * own (DR-161 b): a switch at once, a text when you leave the field, each
 * with its version. The confirmation always goes (SYS-001); SMS is never
 * sent before block B36. Own templates and the no-show e-mail are not built
 * (DR-161 aa): shown honestly, never as working.
 */
export function EmailsPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const loc = useLocationAutosave();
  const templates = useQuery({
    queryKey: useSettingsKey('templates'),
    queryFn: () => api.notificationTemplates(scope),
  });
  const [selected, setSelected] = useState<NotificationTemplateKey | null>(null);
  if (loc.query.isPending || templates.isPending) return <LoadingState />;
  if (loc.query.error || !loc.settings)
    return <ErrorState error={loc.query.error} onRetry={() => void loc.query.refetch()} />;
  if (templates.error || !templates.data)
    return <ErrorState error={templates.error} onRetry={() => void templates.refetch()} />;
  const settings = loc.settings;
  const current = MESSAGES.find((m) => m.key === selected) ?? null;
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.emails.screen')}</h1>
          <p className="sub">{t('settings.emails.counts', { auto: MESSAGES.length, own: 0 })}</p>
        </div>
      </div>
      <DockedLayout
        id="set-emails"
        empty={{ title: t('settings.emails.emptyTitle'), body: t('settings.emails.emptyBody') }}
      >
        <div className="modegrid">
          <div className="card flush listscroll">
            <Problems messages={loc.problem} />
            <table className="tbl">
              <caption className="sr-only">{t('settings.emails.screen')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('settings.emails.col.message')}</th>
                  <th scope="col">{t('settings.emails.col.when')}</th>
                  <th scope="col">{t('settings.emails.col.channel')}</th>
                  <th scope="col">{t('settings.emails.col.on')}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td colSpan={4} className="grouprow">
                    {t('settings.emails.groupAuto')}
                  </td>
                </tr>
                {MESSAGES.map((m) => (
                  <tr key={m.key} className={selected === m.key ? 'on' : undefined} onClick={() => setSelected(m.key)}>
                    <td>
                      <button
                        type="button"
                        className="rowlink"
                        aria-current={selected === m.key ? 'true' : undefined}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(m.key);
                        }}
                      >
                        <b>{t(`settings.templates.key.${m.key}`)}</b>
                      </button>
                    </td>
                    <td className="ink2 t-sm">{whenText(t, m.key, settings.reminderHours)}</td>
                    <td className="ink2 t-sm">{t('settings.emails.channelMail')}</td>
                    <td style={{ width: 66 }} onClick={(e) => e.stopPropagation()}>
                      <ActiveSwitch message={m} settings={settings} store={loc.store} readOnly={readOnly} />
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <b>{t('settings.emails.noShow')}</b>
                  </td>
                  <td className="ink2 t-sm">{t('settings.emails.noShowWhen')}</td>
                  <td className="ink2 t-sm">{t('settings.emails.channelMail')}</td>
                  <td>
                    <NotYet />
                  </td>
                </tr>
                <tr>
                  <td colSpan={4} className="grouprow">
                    {t('settings.emails.groupOwn')}
                  </td>
                </tr>
                <tr>
                  <td colSpan={4}>
                    <div className="empty">
                      <b>{t('settings.emails.ownEmpty')}</b>
                      {t('settings.emails.ownNotYet')}
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        {current ? (
          <SlideOver label={t(`settings.templates.key.${current.key}`)} onClose={() => setSelected(null)}>
            <MessageEditor
              key={current.key}
              message={current}
              templates={templates.data.items.filter((x) => x.key === current.key)}
              settings={settings}
              store={loc.store}
              saving={loc.saving}
              readOnly={readOnly}
              onClose={() => setSelected(null)}
            />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

/** The message's switch: always on for the confirmation and requests; otherwise saved at once. */
function ActiveSwitch({
  message,
  settings,
  store,
  readOnly,
}: {
  message: (typeof MESSAGES)[number];
  settings: LocationSettings;
  store: Store;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const name = t(`settings.templates.key.${message.key}`);
  const toggle = message.toggle;
  if (!toggle) return <Switch label={t('settings.emails.always', { name })} checked disabled onChange={() => {}} />;
  // The review request needs a link first (FEAT-019, DR-148); the server refuses it too.
  const blocked = toggle === 'reviewRequestEnabled' && !settings.reviewLink && !settings.reviewRequestEnabled;
  return (
    <Switch
      label={t('settings.emails.active', { name })}
      checked={settings[toggle]}
      disabled={readOnly || blocked}
      onChange={(v) =>
        void store(() => ({ [toggle]: v })).then((saved) => {
          if (saved) toast.show(t(v ? 'settings.tags.nowOn' : 'settings.tags.nowOff', { name }));
        })
      }
    />
  );
}

function MessageEditor({
  message,
  templates,
  settings,
  store,
  saving,
  readOnly,
  onClose,
}: {
  message: (typeof MESSAGES)[number];
  templates: NotificationTemplate[];
  settings: LocationSettings;
  store: Store;
  saving: boolean;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [locale, setLocale] = useState<NotificationLocale>('nl');
  const item = templates.find((x) => x.locale === locale);
  const name = t(`settings.templates.key.${message.key}`);
  const [link, setLink] = useState(settings.reviewLink ?? '');
  const linkBad = link.trim() !== '' && !/^https:\/\/\S+$/.test(link.trim());
  return (
    <div className="edcard">
      <div className="edbar">
        <SavedState saving={saving} error={null} creating={false} />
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
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2>{name}</h2>
            <p className="meta">
              {whenText(t, message.key, settings.reminderHours)} · {t('settings.emails.channelMail')}
            </p>
          </div>
          <span className="pill sig">{t('settings.emails.automatic')}</span>
        </div>
      </div>
      <div className="pbody">
        <span className="seg" role="group" aria-label={t('settings.templates.language')}>
          {SUPPORTED_LOCALES.map((l) => (
            <button key={l} type="button" aria-pressed={locale === l} onClick={() => setLocale(l)}>
              {t(`settings.templates.lang.${l}`)}
            </button>
          ))}
        </span>
        {item ? <TextEditor key={`${item.locale}/${item.source}`} item={item} readOnly={readOnly} /> : null}
        <div className="edsec">
          <h3>{t('settings.emails.sending')}</h3>
          <p className="sub">{t('settings.emails.sendingSub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.emails.moment')}</b>
              <span>
                {whenText(t, message.key, settings.reminderHours)}
                {message.key === 'reminder' ? ` · ${t('settings.emails.reminderDays.hint')}` : ''}
              </span>
            </span>
            {message.key === 'reminder' ? (
              <span className="seg" role="group" aria-label={t('settings.emails.reminderDays.title')}>
                {REMINDER_DAYS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={settings.reminderMinDays === n}
                    disabled={readOnly || !settings.reminderEnabled}
                    onClick={() => void store(() => ({ reminderMinDays: n }))}
                  >
                    {n === 0 ? t('settings.emails.reminderDays.always') : t('settings.emails.days', { count: n })}
                  </button>
                ))}
              </span>
            ) : null}
          </div>
          {message.key === 'reminder' ? (
            <div className="linkrow">
              <span className="tx">
                <b>{t('settings.emails.reminderHours.title')}</b>
                <span>{t('settings.emails.reminderHours.hint')}</span>
              </span>
              <span className="seg" role="group" aria-label={t('settings.emails.reminderHours.title')}>
                {reminderHourOptions(settings.reminderHours ?? 24).map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={(settings.reminderHours ?? 24) === n}
                    disabled={readOnly || !settings.reminderEnabled}
                    onClick={() => void store(() => ({ reminderHours: n }))}
                  >
                    {t('settings.emails.hours', { count: n })}
                  </button>
                ))}
              </span>
            </div>
          ) : null}
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.emails.channel')}</b>
              <span>
                {message.key === 'confirmation' || message.key === 'reminder'
                  ? t('settings.emails.smsSub')
                  : t('settings.emails.channelMail')}
              </span>
            </span>
            {message.key === 'confirmation' || message.key === 'reminder' ? (
              <Switch
                label={t('settings.emails.smsEnabled.title')}
                checked={settings.smsEnabled}
                disabled={readOnly}
                onChange={(v) => void store(() => ({ smsEnabled: v }))}
              />
            ) : null}
          </div>
          {message.key === 'review_request' ? (
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="review-link">{t('settings.emails.reviewLink')}</label>
              <input
                id="review-link"
                type="url"
                maxLength={500}
                value={link}
                disabled={readOnly}
                className={linkBad ? 'bad' : undefined}
                aria-invalid={linkBad || undefined}
                onChange={(e) => setLink(e.target.value)}
                onBlur={() => {
                  const v = link.trim() === '' ? null : link.trim();
                  if (linkBad || v === settings.reviewLink) return;
                  void store(() => ({ reviewLink: v, ...(v ? {} : { reviewRequestEnabled: false }) }));
                }}
              />
              {linkBad || (!settings.reviewLink && !link.trim()) ? (
                <p className={linkBad ? 'field-error' : 'hint'}>{t('settings.emails.reviewLinkNeeded')}</p>
              ) : null}
            </div>
          ) : null}
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.emails.activeRow')}</b>
              <span>{message.toggle ? t('settings.emails.activeHint') : t('settings.emails.alwaysHint')}</span>
            </span>
            <ActiveSwitch message={message} settings={settings} store={store} readOnly={readOnly} />
          </div>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.emails.foot')}</span>
      </div>
    </div>
  );
}

/**
 * Subject and text of one language: plain text with fields (DR-74 c — the
 * server puts it in Guestit's layout; no user HTML). Saved when the field is
 * left, with the version; "Remove own text" goes back to HQ's or the standard.
 */
function TextEditor({ item, readOnly }: { item: NotificationTemplate; readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { location } = useCurrent();
  const auto = useAutosave(item);
  const [subject, setSubject] = useState(item.subject);
  const [body, setBody] = useState(item.body);
  const [reverting, setReverting] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const unknown = {
    subject: unknownPlaceholders(item.key, subject, 'subject'),
    body: unknownPlaceholders(item.key, body, 'body'),
  };
  // ZC item 6: the time proposal keeps its {link}.
  const missing = missingPlaceholders(item.key, body);
  const own = item.source === 'location';
  const commit = (next: { subject: string; body: string }) => {
    const s = next.subject.trim();
    const b = next.body.trim();
    if (!s || !b) return;
    if (unknownPlaceholders(item.key, s, 'subject').length || unknownPlaceholders(item.key, b, 'body').length) return;
    if (missingPlaceholders(item.key, b).length) return;
    const stored = auto.latest.current ?? item;
    if (s === stored.subject && b === stored.body) return;
    void auto
      .save((current) =>
        api.saveNotificationTemplate(scope, item.key, item.locale, { subject: s, body: b, version: current.version }),
      )
      .then((saved) => {
        if (saved) toast.show(t('settings.templates.saved'));
      });
  };
  const insert = (name: string) => {
    const el = area.current;
    const token = `{${name}}`;
    const at = el ? el.selectionStart : body.length;
    const end = el ? el.selectionEnd : body.length;
    const next = body.slice(0, at) + token + body.slice(end);
    setBody(next);
    commit({ subject, body: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };
  const revert = async () => {
    setReverting(true);
    try {
      await api.revertNotificationTemplate(scope, item.key, item.locale);
      await queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] });
      toast.show(t('settings.templates.reverted'));
    } finally {
      setReverting(false);
    }
  };
  const sample: Record<string, string> = {
    name: t('settings.templates.sample.name', { lng: item.locale }),
    party: '4',
    date: t('settings.templates.sample.date', { lng: item.locale }),
    time: '19:30',
    restaurant: location.name,
    link: 'https://…/manage/…',
    minutes: '15',
    review: 'https://g.page/…',
  };
  const fill = (text: string) => text.replace(/\{([a-z]+)\}/g, (m, name: string) => sample[name] ?? m);
  return (
    <div className="tpledit">
      <Problems messages={auto.problem} />
      <div className="edsec">
        <h3>
          {t('settings.emails.subjectSec')} <span className="pill sig">{t('settings.emails.required')}</span>
        </h3>
        <p className="sub">{t('settings.emails.subjectSub')}</p>
        <div className="field">
          <label htmlFor={`tpl-subj-${item.key}-${item.locale}`}>{t('settings.templates.subject')}</label>
          <input
            id={`tpl-subj-${item.key}-${item.locale}`}
            type="text"
            maxLength={200}
            value={subject}
            disabled={readOnly}
            className={unknown.subject.length || !subject.trim() ? 'bad' : undefined}
            aria-invalid={unknown.subject.length > 0 || undefined}
            onChange={(e) => setSubject(e.target.value.replace(/[\r\n]/g, ' '))}
            onBlur={() => commit({ subject, body })}
          />
        </div>
        {unknown.subject.length ? (
          <p className="field-error" role="alert">
            {t('settings.templates.unknown', { fields: unknown.subject.map((f) => `{${f}}`).join(', ') })}
          </p>
        ) : null}
      </div>
      <div className="edsec">
        <h3>
          {t('settings.emails.bodySec')} <span className="pill sig">{t('settings.emails.required')}</span>
        </h3>
        <div className="field">
          <label htmlFor={`tpl-body-${item.key}-${item.locale}`}>{t('settings.templates.body')}</label>
          <textarea
            id={`tpl-body-${item.key}-${item.locale}`}
            ref={area}
            rows={10}
            maxLength={5000}
            value={body}
            disabled={readOnly}
            className={unknown.body.length || missing.length || !body.trim() ? 'bad' : undefined}
            aria-invalid={unknown.body.length > 0 || missing.length > 0 || undefined}
            onChange={(e) => setBody(e.target.value)}
            onBlur={() => commit({ subject, body })}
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
              <button
                key={p}
                type="button"
                className="token"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(p)}
              >
                {t(`settings.templates.ph.${p}`)}
              </button>
            ))}
          </div>
        )}
        <section className="tplprev" aria-label={t('settings.templates.preview')}>
          <h3>{t('settings.templates.preview')}</h3>
          <div className="tplmail">
            <b className="tplmail-subj">{fill(subject)}</b>
            <div className="tplmail-body">{fill(body)}</div>
          </div>
        </section>
        <div className="spread" style={{ marginTop: 10 }}>
          <span className={`pill ${own ? 'vio' : 'neu'}`}>{t(`settings.templates.source.${item.source}`)}</span>
          {own && !readOnly ? (
            <button type="button" className="btn-secondary" disabled={reverting} onClick={() => void revert()}>
              {t('settings.templates.revertOwn')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The message log of the location (block B22b; DR-74 f): readable with reservation.read. */
export function MessagesPanel() {
  const { t } = useTranslation();
  return (
    <div className="edcard setcard">
      <div className="edtitle">
        <h2>{t('notify.log.title')}</h2>
        <p className="meta">{t('notify.log.meta')}</p>
      </div>
      <div className="pbody">
        <NotificationList />
      </div>
    </div>
  );
}
