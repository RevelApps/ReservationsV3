import {
  buttonTextColour,
  EmbedDomain,
  WIDGET_AUTO_OPEN_MAX_PATHS,
  WIDGET_EMBED_MAX_DOMAINS,
  type Locale,
  type WidgetAutoOpen,
  type WidgetDesign,
  type WidgetEmbed,
  type WidgetPlacement,
} from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { SettingRow, Switch } from './controls';

const PLACEMENTS: WidgetPlacement[] = ['floating', 'own_button', 'embedded'];
const PICTURES: Record<WidgetPlacement, string> = {
  floating:
    '<rect x="1" y="1" width="38" height="30" rx="4" fill="none" stroke="currentColor"/><rect x="22" y="21" width="14" height="7" rx="3.5" fill="currentColor"/>',
  own_button:
    '<rect x="1" y="1" width="38" height="30" rx="4" fill="none" stroke="currentColor"/><rect x="6" y="12" width="16" height="7" rx="3.5" fill="none" stroke="currentColor"/>',
  embedded:
    '<rect x="1" y="1" width="38" height="30" rx="4" fill="none" stroke="currentColor"/><rect x="12" y="6" width="16" height="20" rx="2" fill="currentColor"/>',
};

const attr = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The code to paste on the restaurant's site for one placement (FEAT-021 item 7, AC-7). */
export function embedSnippet(options: {
  base: string;
  slug: string;
  placement: WidgetPlacement;
  label: string;
  design: Pick<WidgetDesign, 'palette' | 'buttonText'> & Partial<Pick<WidgetDesign, 'floatingCorner'>>;
  language: Locale;
}): string {
  const { base, slug, placement, label, design, language } = options;
  const common = `src="${attr(base)}/embed.js" data-guestit="${attr(slug)}" data-placement="${placement}" data-lang="${language}"`;
  if (placement === 'floating') {
    const ink = buttonTextColour(design);
    const corner = design.floatingCorner === 'left' ? ' data-position="left"' : '';
    return `<script ${common} data-label="${attr(label)}" data-colour="${design.palette.button}" data-ink="${ink}"${corner} async></script>`;
  }
  if (placement === 'own_button') {
    return `<script ${common} async></script>\n<button type="button" data-guestit-open>${attr(label)}</button>`;
  }
  return `<script ${common}></script>`;
}

/** The pages as typed ("menukaart, https://restaurant.nl/kaart?x=1") as paths ("/menukaart", "/kaart"). */
export function pathsOf(typed: string): string[] {
  const paths = typed
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((entry) => {
      try {
        return new URL(/^https?:\/\//i.test(entry) ? entry : `/${entry.replace(/^\/+/, '')}`, 'https://site.invalid')
          .pathname;
      } catch {
        return '';
      }
    })
    .filter((path) => path !== '' && path.length <= 120);
  return [...new Set(paths)].slice(0, WIDGET_AUTO_OPEN_MAX_PATHS);
}

/** Opening by itself (DR-204): a switch for a computer, one for a phone, and the pages where it stays closed. */
function AutoOpen({
  value,
  onChange,
  disabled,
}: {
  value: WidgetAutoOpen | undefined;
  onChange: (next: WidgetAutoOpen) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const now = value ?? { desktop: false, mobile: false, exceptPaths: [] };
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <div role="group" aria-label={t('settings.wed.place.auto.title')}>
      <SettingRow title={t('settings.wed.place.auto.title')} hint={t('settings.wed.place.auto.hint')} first>
        {null}
      </SettingRow>
      {(['desktop', 'mobile'] as const).map((screen) => (
        <SettingRow key={screen} title={t(`settings.wed.place.auto.${screen}`)}>
          <Switch
            label={`${t('settings.wed.place.auto.title')}: ${t(`settings.wed.place.auto.${screen}`)}`}
            checked={now[screen]}
            disabled={disabled}
            onChange={(on) => onChange({ ...now, [screen]: on })}
          />
        </SettingRow>
      ))}
      {now.desktop || now.mobile ? (
        <label className="field">
          <span>{t('settings.wed.place.auto.except')}</span>
          <input
            value={typed ?? now.exceptPaths.join(', ')}
            placeholder="/menukaart"
            spellCheck={false}
            autoCapitalize="none"
            onChange={(e) => {
              setTyped(e.target.value);
              onChange({ ...now, exceptPaths: pathsOf(e.target.value) });
            }}
            onBlur={() => setTyped(null)}
          />
        </label>
      ) : null}
    </div>
  );
}

/**
 * Embedding (FEAT-021 part (b); register DR-146, DR-158): where the widget
 * sits on the restaurant's site (part of the design: it follows Publish), the
 * hosts that may show it (a setting of its own, saved at once), and the code
 * to paste.
 */
export function WidgetEmbedTab({
  design,
  set,
  language,
  readOnly,
}: {
  design: WidgetDesign;
  set: (patch: Partial<WidgetDesign>) => void;
  language: Locale;
  readOnly: boolean;
}) {
  const { t, i18n } = useTranslation();
  const scope = useScope();
  const queryClient = useQueryClient();
  const id = useId();
  const key = ['widget-embed', scope.locationId];
  const embed = useQuery({ queryKey: key, queryFn: () => api.widgetEmbed(scope) });
  const [draft, setDraft] = useState<string[] | null>(null);
  const [entry, setEntry] = useState('');
  const [entryBad, setEntryBad] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<'stale' | 'failed' | null>(null);
  const [copied, setCopied] = useState(false);

  if (embed.isPending) return <LoadingState />;
  if (embed.isError) return <ErrorState error={embed.error} onRetry={() => void embed.refetch()} />;
  const server: WidgetEmbed = embed.data;
  const domains = draft ?? server.domains;
  const dirty = draft !== null && draft.join(' ') !== server.domains.join(' ');

  const add = () => {
    const parsed = EmbedDomain.safeParse(entry);
    if (!parsed.success) {
      setEntryBad(true);
      return;
    }
    setEntryBad(false);
    if (!domains.includes(parsed.data)) setDraft([...domains, parsed.data]);
    setEntry('');
  };
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveWidgetEmbed(scope, { version: server.version, domains });
      queryClient.setQueryData(key, saved);
      setDraft(null);
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'STALE_VERSION' ? 'stale' : 'failed');
    } finally {
      setSaving(false);
    }
  };

  const base = server.baseUrl || window.location.origin;
  const standard = i18n.getFixedT(language);
  const label = design.texts[language]?.floatingButton?.trim() || standard('pub.date.choose');
  const code = embedSnippet({ base, slug: server.slug, placement: design.placement, label, design, language });

  return (
    <>
      <div className="edsec">
        <h3>{t('settings.widgetEditor.embed.placement')}</h3>
        <p className="sub">{t('settings.widgetEditor.embed.placementSub')}</p>
        <fieldset className="wde-fields" disabled={readOnly}>
          <div className="wed-opt" role="group" aria-label={t('settings.widgetEditor.embed.placement')}>
            {PLACEMENTS.map((placement) => (
              <button
                key={placement}
                type="button"
                className={design.placement === placement ? 'on' : ''}
                aria-pressed={design.placement === placement}
                onClick={() => set({ placement })}
              >
                {/* A fixed drawing from this file (prototype `wedPlaats`), never user input. */}
                <svg viewBox="0 0 40 32" aria-hidden="true" dangerouslySetInnerHTML={{ __html: PICTURES[placement] }} />
                <span>
                  <b>{t(`settings.wed.place.${placement}`)}</b>
                  <span>{t(`settings.wed.place.about.${placement}`)}</span>
                </span>
              </button>
            ))}
          </div>
          {design.placement === 'floating' ? (
            <>
              <label className="field">
                <span>{t('settings.wed.texts.floatingButton')}</span>
                <input
                  lang={language}
                  value={design.texts[language]?.floatingButton ?? ''}
                  maxLength={24}
                  placeholder={standard('pub.date.choose')}
                  onChange={(e) =>
                    set({
                      texts: {
                        ...design.texts,
                        [language]: { ...design.texts[language], floatingButton: e.target.value },
                      },
                    })
                  }
                />
              </label>
              <div className="wed-f">
                <span className="l" id={`${id}-corner`}>
                  {t('settings.wed.place.corner')}
                </span>
                <span className="seg wed-seg" role="group" aria-labelledby={`${id}-corner`}>
                  {(['right', 'left'] as const).map((corner) => (
                    <button
                      key={corner}
                      type="button"
                      aria-pressed={design.floatingCorner === corner}
                      onClick={() => set({ floatingCorner: corner })}
                    >
                      {t(`settings.wed.place.${corner}`)}
                    </button>
                  ))}
                </span>
              </div>
              <AutoOpen value={design.autoOpen} onChange={(autoOpen) => set({ autoOpen })} disabled={readOnly} />
            </>
          ) : null}
        </fieldset>
      </div>
      <div className="edsec">
        <h3 id={`${id}-domains`}>{t('settings.widgetEditor.embed.domains')}</h3>
        <p className="sub">{t('settings.widgetEditor.embed.domainsSub')}</p>
        <fieldset className="wde-fields" disabled={readOnly || saving}>
          <ul className="wde-domains" aria-labelledby={`${id}-domains`}>
            {domains.map((domain) => (
              <li key={domain}>
                <code>{domain}</code>
                <button
                  type="button"
                  className="btn-quiet"
                  aria-label={t('settings.widgetEditor.embed.removeDomain', { domain })}
                  onClick={() => setDraft(domains.filter((d) => d !== domain))}
                >
                  {t('settings.widgetEditor.image.remove')}
                </button>
              </li>
            ))}
            {domains.length === 0 ? <li className="sub">{t('settings.widgetEditor.embed.noDomains')}</li> : null}
          </ul>
          <div className={`field wde-domain-add${entryBad ? ' field-invalid' : ''}`}>
            <label htmlFor={`${id}-entry`}>{t('settings.widgetEditor.embed.addDomain')}</label>
            <span className="wde-domain-row">
              <input
                id={`${id}-entry`}
                value={entry}
                placeholder="restaurant.nl"
                spellCheck={false}
                autoCapitalize="none"
                aria-invalid={entryBad || undefined}
                aria-describedby={entryBad ? `${id}-entry-error` : undefined}
                disabled={domains.length >= WIDGET_EMBED_MAX_DOMAINS}
                onChange={(e) => {
                  setEntry(e.target.value);
                  if (entryBad) setEntryBad(!EmbedDomain.safeParse(e.target.value).success);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    add();
                  }
                }}
              />
              <button type="button" className="btn-secondary" onClick={add} disabled={!entry.trim()}>
                {t('settings.widgetEditor.embed.add')}
              </button>
            </span>
            {entryBad ? (
              <p id={`${id}-entry-error`} className="field-error">
                {t('settings.widgetEditor.embed.domainInvalid')}
              </p>
            ) : null}
          </div>
          {dirty || error ? (
            <div className="wde-domain-save">
              {error ? (
                <p className="field-error" role="alert">
                  {t(`settings.widgetEditor.embed.${error}`)}
                </p>
              ) : null}
              <button type="button" className="btn-primary" disabled={!dirty} onClick={() => void save()}>
                {t('settings.widgetEditor.embed.saveDomains')}
              </button>
              <button
                type="button"
                className="btn-quiet"
                onClick={() => {
                  setDraft(null);
                  setError(null);
                  if (error === 'stale') void embed.refetch();
                }}
              >
                {t('common.cancel')}
              </button>
            </div>
          ) : null}
        </fieldset>
      </div>
      <div className="edsec">
        <h3>{t('settings.widgetEditor.embed.code')}</h3>
        <p className="sub">{t(`settings.widgetEditor.embed.codeSub.${design.placement}`)}</p>
        {server.domains.length === 0 ? (
          <p className="wde-warn" role="note">
            {t('settings.widgetEditor.embed.codeNoDomains')}
          </p>
        ) : null}
        <pre className="wde-code">
          <code>{code}</code>
        </pre>
        <span className="wde-copy">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              void navigator.clipboard?.writeText(code).then(() => setCopied(true));
            }}
          >
            {t('settings.widgetEditor.embed.copy')}
          </button>
          {copied ? <span role="status">{t('settings.widgetEditor.embed.copied')}</span> : null}
        </span>
        <p className="sub">
          {t('settings.widgetEditor.embed.link')} <code>{`${base}/book/${server.slug}`}</code>
        </p>
      </div>
    </>
  );
}
