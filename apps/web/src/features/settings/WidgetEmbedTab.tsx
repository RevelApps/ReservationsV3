import {
  buttonTextColour,
  EmbedDomain,
  WIDGET_EMBED_MAX_DOMAINS,
  type Locale,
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

const PLACEMENTS: WidgetPlacement[] = ['floating', 'own_button', 'embedded'];

const attr = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The code to paste on the restaurant's site for one placement (FEAT-021 item 7, AC-7). */
export function embedSnippet(options: {
  base: string;
  slug: string;
  placement: WidgetPlacement;
  label: string;
  design: Pick<WidgetDesign, 'palette' | 'buttonText'>;
  language: Locale;
}): string {
  const { base, slug, placement, label, design, language } = options;
  const common = `src="${attr(base)}/embed.js" data-guestit="${attr(slug)}" data-placement="${placement}" data-lang="${language}"`;
  if (placement === 'floating') {
    const ink = buttonTextColour(design);
    return `<script ${common} data-label="${attr(label)}" data-colour="${design.palette.button}" data-ink="${ink}" async></script>`;
  }
  if (placement === 'own_button') {
    return `<script ${common} async></script>\n<button type="button" data-guestit-open>${attr(label)}</button>`;
  }
  return `<script ${common}></script>`;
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
          <div className="wde-thumbs" role="group" aria-label={t('settings.widgetEditor.embed.placement')}>
            {PLACEMENTS.map((placement) => (
              <button
                key={placement}
                type="button"
                className="wde-thumb"
                aria-pressed={design.placement === placement}
                onClick={() => set({ placement })}
              >
                <span className={`wde-pic wde-place-${placement}`} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>{t(`settings.widgetEditor.embed.${placement}`)}</span>
              </button>
            ))}
          </div>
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
