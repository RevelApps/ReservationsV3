import type { Locale } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { Problems, Switch } from './controls';
import { NotYet, useLocationAutosave } from './parts';
import { useReservationTypes } from './queries';
import { useWidgetAssets } from './useWidgetAssets';
import { useWidgetDesign } from './useWidgetDesign';
import { embedSnippet } from './WidgetEmbedTab';
import { REQUIRE_TEXT } from './WidgetPanel';
import { WidgetPreview } from './WidgetPreview';

type Ask = 'widgetAskPhone' | 'widgetAskOccasion' | 'widgetAskReservationType' | 'widgetAskNote' | 'widgetAskMarketing';

/**
 * Settings → Booking widget as in the prototype v48 (FEAT-024 P9,
 * `SCR.widget`): the overview — the code for the site, the design at a
 * glance with "Change design" (the visual editor is its own entry, `wed`),
 * what the guest is asked, how the page steers, and the published page as a
 * live preview. Each switch saves at once with the version (DR-161 b).
 */
export function WidgetOverview({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const w = useWidgetDesign();
  const assets = useWidgetAssets();
  // One save queue for every switch on this screen, so each change carries the version the last one returned.
  const loc = useLocationAutosave();
  const [again, setAgain] = useState(0);
  const go = (path: string) => navigate(`/l/${location.id}/${path}`);
  if (w.query.isPending) return <LoadingState />;
  if (w.query.isError || !w.server) return <ErrorState error={w.query.error} onRetry={() => void w.query.refetch()} />;
  const server = w.server;
  const language = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const canPublish = !readOnly && !w.acting && w.status !== 'stale' && (server.changed || !server.everPublished);
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.widgetOverview.title')}</h1>
          <p className="sub">{t('settings.widgetOverview.sub')}</p>
        </div>
        {readOnly ? null : (
          <button type="button" className="btn-primary" disabled={!canPublish} onClick={() => void w.publish()}>
            <Icon name="check" /> {t('settings.widgetEditor.publish')}
          </button>
        )}
      </div>
      <div className="modegrid">
        <div className="stack">
          <EmbedCard design={server.published} language={language} onGoogle={() => go('settings/google')} />
          <div className="card">
            <div className="spread" style={{ gap: 12, flexWrap: 'wrap' }}>
              <div>
                <h3 className="t-h3">{t('settings.widgetOverview.design')}</h3>
                <p className="t-sm ink3" style={{ margin: '3px 0 0' }}>
                  {t('settings.widgetOverview.designSub')}
                </p>
              </div>
              <button type="button" className="btn-primary" onClick={() => go('settings/wed')}>
                <Icon name="palette" /> {t('settings.widgetOverview.changeDesign')}
              </button>
            </div>
            <div className="rowflex" style={{ gap: 14, flexWrap: 'wrap', marginTop: 12 }}>
              <span className="pill neu">
                {t('settings.widgetOverview.layout', {
                  name: t(`settings.widgetEditor.layout.${server.published.layout}`),
                })}
              </span>
              <span className="pill neu">
                {t(server.published.logo.image ? 'settings.widgetOverview.logo' : 'settings.widgetOverview.noLogo')}
              </span>
              <span className={`pill ${server.everPublished && !server.changed ? 'pos' : 'cau'}`}>
                {t(
                  !server.everPublished
                    ? 'settings.widgetOverview.never'
                    : server.changed
                      ? 'settings.widgetOverview.draftWaiting'
                      : 'settings.widgetOverview.published',
                )}
              </span>
              <span className="bw-kl" role="img" aria-label={t('settings.widgetOverview.colours')}>
                {[
                  server.published.palette.button,
                  server.published.palette.accent,
                  server.published.palette.page,
                  server.published.palette.text,
                ].map((c, i) => (
                  <i key={i} style={{ background: c ?? 'var(--surface-1)' }} />
                ))}
              </span>
            </div>
          </div>
          <QuestionsCard loc={loc} readOnly={readOnly} onTypes={() => go('settings/rtypes')} />
          <SteerCard loc={loc} readOnly={readOnly} go={go} />
        </div>
        <div className="hmside">
          <div className="spread" style={{ marginBottom: 10 }}>
            <b className="t-label">{t('settings.widgetOverview.live')}</b>
            <button
              type="button"
              className="btn-text"
              style={{ padding: 0, minHeight: 44 }}
              onClick={() => setAgain((n) => n + 1)}
            >
              {t('settings.widgetOverview.again')}
            </button>
          </div>
          <WidgetPreview
            key={again}
            design={server.published}
            language={language}
            images={{ url: assets.url }}
            device="mobile"
          />
          <p className="t-sm ink3" style={{ textAlign: 'center', marginTop: 8 }}>
            {`${window.location.host}/book/${location.publicSlug}`}
          </p>
        </div>
      </div>
    </>
  );
}

function EmbedCard({
  design,
  language,
  onGoogle,
}: {
  design: Parameters<typeof embedSnippet>[0]['design'] & { placement: Parameters<typeof embedSnippet>[0]['placement'] };
  language: Locale;
  onGoogle: () => void;
}) {
  const { t, i18n } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const embed = useQuery({ queryKey: ['widget-embed', scope.locationId], queryFn: () => api.widgetEmbed(scope) });
  if (embed.isPending) return <LoadingState />;
  if (embed.isError) return <ErrorState error={embed.error} onRetry={() => void embed.refetch()} />;
  const base = embed.data.baseUrl || window.location.origin;
  const link = `${base}/book/${embed.data.slug}`;
  const label = i18n.getFixedT(language)('pub.date.choose');
  const code = embedSnippet({ base, slug: embed.data.slug, placement: design.placement, label, design, language });
  const copy = (text: string, done: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => toast.show(done),
      () => toast.show(t('settings.widgetOverview.copyFailed')),
    );
  return (
    <div className="card">
      <h3 className="t-h3">{t('settings.widgetOverview.embed')}</h3>
      <p className="t-sm ink3" style={{ margin: '3px 0 12px' }}>
        {t('settings.widgetOverview.embedSub')}
      </p>
      <div className="codebox rowflex">
        <code style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'auto' }}>{code}</code>
        <button
          type="button"
          className="btn-text"
          style={{ padding: 0 }}
          onClick={() => copy(code, t('settings.widgetOverview.copied'))}
        >
          <Icon name="copy" /> {t('settings.widgetOverview.copy')}
        </button>
      </div>
      <div className="rowflex" style={{ marginTop: 10, flexWrap: 'wrap' }}>
        <span className="pill neu">{link.replace(/^https?:\/\//, '')}</span>
        <button type="button" className="btn-text" onClick={() => copy(link, t('settings.widgetOverview.linkCopied'))}>
          {t('settings.widgetOverview.copyLink')}
        </button>
        <button type="button" className="btn-text" onClick={onGoogle}>
          {t('settings.widgetOverview.google')} <Icon name="arrow" />
        </button>
      </div>
    </div>
  );
}

function Row({ title, hint, children }: { title: string; hint: ReactNode; children: ReactNode }) {
  return (
    <div className="linkrow">
      <span className="tx" style={{ maxWidth: '42ch' }}>
        <b>{title}</b>
        <span>{hint}</span>
      </span>
      <span className="rowflex">{children}</span>
    </div>
  );
}

/** What the guest is asked (prototype "Wat je aan de gast vraagt"). */
type Loc = ReturnType<typeof useLocationAutosave>;

function QuestionsCard({ loc, readOnly, onTypes }: { loc: Loc; readOnly: boolean; onTypes: () => void }) {
  const { t } = useTranslation();
  const { settings, store, problem } = loc;
  const types = useReservationTypes();
  if (!settings) return <LoadingState />;
  const active = (types.data?.items ?? []).filter((x) => x.active);
  const sw = (key: Ask) => (
    <Switch
      label={t(`settings.widget.${key}.title`)}
      checked={settings[key]}
      disabled={readOnly}
      onChange={(v) => store(() => ({ [key]: v }))}
    />
  );
  // ZC item 11: an asked occasion or note can also be required online.
  const required = (key: 'widgetRequireOccasion' | 'widgetRequireNote') => (
    <Row title={t(REQUIRE_TEXT[key].title)} hint={t(REQUIRE_TEXT[key].hint)}>
      <Switch
        label={t(REQUIRE_TEXT[key].title)}
        checked={settings[key] ?? false}
        disabled={readOnly}
        onChange={(v) => store(() => ({ [key]: v }))}
      />
    </Row>
  );
  return (
    <div className="card">
      <h3 className="t-h3">{t('settings.widgetOverview.questions')}</h3>
      <p className="t-sm ink3" style={{ margin: '3px 0 0' }}>
        {t('settings.widgetOverview.questionsSub')}
      </p>
      <Problems messages={problem} />
      <Row title={t('settings.widget.widgetAskPhone.title')} hint={t('settings.widget.widgetAskPhone.hint')}>
        {sw('widgetAskPhone')}
      </Row>
      <Row
        title={t('settings.widget.widgetAskOccasion.title')}
        hint={`${t('settings.widget.widgetAskOccasion.hint')}${
          settings.widgetAskReservationType ? ` ${t('settings.widgetOverview.occasionHidden')}` : ''
        }`}
      >
        {sw('widgetAskOccasion')}
      </Row>
      {settings.widgetAskOccasion ? required('widgetRequireOccasion') : null}
      <Row
        title={t('settings.widget.widgetAskReservationType.title')}
        hint={
          active.length
            ? t('settings.widgetOverview.typesActive', { names: active.map((x) => x.name).join(', ') })
            : t('settings.widgetOverview.noTypes')
        }
      >
        {sw('widgetAskReservationType')}
      </Row>
      <div className="rowflex" style={{ margin: '2px 0 4px' }}>
        <button type="button" className="btn-text" style={{ paddingLeft: 0 }} onClick={onTypes}>
          <Icon name="palette" /> {t('settings.widgetOverview.manageTypes')} <Icon name="arrow" />
        </button>
      </div>
      <Row title={t('settings.widget.widgetAskNote.title')} hint={t('settings.widget.widgetAskNote.hint')}>
        {sw('widgetAskNote')}
      </Row>
      {settings.widgetAskNote ? required('widgetRequireNote') : null}
      <Row title={t('settings.widget.widgetAskMarketing.title')} hint={t('settings.widget.widgetAskMarketing.hint')}>
        {sw('widgetAskMarketing')}
      </Row>
    </div>
  );
}

/** How the page steers (prototype "Sturen zonder te duwen"). */
function SteerCard({ loc, readOnly, go }: { loc: Loc; readOnly: boolean; go: (path: string) => void }) {
  const { t } = useTranslation();
  const { settings, store } = loc;
  if (!settings) return null;
  return (
    <div className="card">
      <h3 className="t-h3">{t('settings.widgetOverview.steer')}</h3>
      {/* The booking page does not show the hint yet (DR-111 b): shown as not available, never as a working switch. */}
      <Row title={t('settings.widgetOverview.nudge')} hint={t('settings.widgetOverview.nudgeHint')}>
        <NotYet />
      </Row>
      <Row title={t('settings.widget.widgetShowOffers.title')} hint={t('settings.widget.widgetShowOffers.hint')}>
        <Switch
          label={t('settings.widget.widgetShowOffers.title')}
          checked={settings.widgetShowOffers}
          disabled={readOnly}
          onChange={(v) => store(() => ({ widgetShowOffers: v }))}
        />
      </Row>
      <Row title={t('settings.bx.title')} hint={t('settings.widgetOverview.bxHint')}>
        <Switch
          label={t('settings.bx.title')}
          checked={settings.widgetBookingExperiences}
          disabled={readOnly}
          onChange={(v) => store(() => ({ widgetBookingExperiences: v }))}
        />
      </Row>
      <div className="rowflex" style={{ marginTop: 12, gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn-secondary" onClick={() => go('settings/offers')}>
          <Icon name="pct" /> {t('settings.widgetOverview.manageOffers')} <Icon name="arrow" />
        </button>
        <button type="button" className="btn-secondary" onClick={() => go('settings/bx')}>
          <Icon name="gift" /> {t('settings.widgetOverview.manageBx')} <Icon name="arrow" />
        </button>
      </div>
    </div>
  );
}
