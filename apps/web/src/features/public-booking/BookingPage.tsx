import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api/client';
import { guestLanguage } from '../../public/language';
import { LoadingState } from '../../ui/States';
import { publicApi } from './api';
import { BookingFlow, type FlowStart } from './BookingFlow';
import { LocationInfo } from './LocationInfo';
import { PublicShell } from './PublicShell';
import { publicImageUrl, WidgetImages } from './widget-images';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REF = /^[a-z0-9_.-]{1,50}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The optional query of a booking link (ADR 0012): ?ref=google, ?date=YYYY-MM-DD, ?pax=4; and
 * FEAT-026: ?ref=campaign&cid=<campaign id> from a campaign e-mail's button.
 */
export function startFrom(search: URLSearchParams): FlowStart {
  const pax = Number(search.get('pax'));
  const date = search.get('date');
  const ref = search.get('ref');
  const cid = search.get('cid')?.toLowerCase();
  return {
    pax: Number.isInteger(pax) && pax >= 1 && pax <= 1000 ? pax : 2,
    date: date && DATE.test(date) ? date : null,
    ref: ref && REF.test(ref) ? ref : undefined,
    ...(ref === 'campaign' && cid && UUID.test(cid) ? { campaignId: cid } : {}),
  };
}

/**
 * The public booking page of one location, /book/<slug> (block B37; RES-002,
 * RES-014, HQ-007, CAP-009; decisions B7, B10, B17, T11). An unknown slug
 * shows a neutral page and never another restaurant; a location closed for
 * online booking shows a closed message and offers nothing to book.
 *
 * FEAT-021 part (b): the same page at /embed/<slug> (`embed`) is what the
 * restaurant's own site frames — only its allowed hosts may (DR-158); the
 * widget images come from the public image route (DR-146).
 */
export function BookingPage({ embed = false }: { embed?: boolean }) {
  const { slug = '' } = useParams();
  const images = useMemo(() => ({ url: publicImageUrl(slug) }), [slug]);
  return (
    <WidgetImages value={images}>
      <BookingPageBody slug={slug} embed={embed} />
    </WidgetImages>
  );
}

function BookingPageBody({ slug, embed }: { slug: string; embed: boolean }) {
  const { t, i18n } = useTranslation();
  const [search] = useSearchParams();
  const location = useQuery({
    queryKey: ['pub', 'location', slug],
    queryFn: () => publicApi.location(slug),
    retry: false,
  });
  const name = location.data?.name;
  const defaultLanguage = location.data?.defaultLanguage;
  // FEAT-019 item 2: with no language from the link, this browser or the browser settings, use the location's.
  // Applied once: after that the guest's own choice in the language switch stands.
  useEffect(() => {
    if (!defaultLanguage || guestLanguage.source() !== 'location') return;
    guestLanguage.set('memory');
    if (i18n.resolvedLanguage !== defaultLanguage) void i18n.changeLanguage(defaultLanguage);
  }, [defaultLanguage, i18n]);

  useEffect(() => {
    document.title = name ? t('pub.documentTitle', { name }) : t('app.documentTitle');
  }, [t, name]);

  if (location.isPending) {
    return (
      <PublicShell embed={embed}>
        <LoadingState label={t('pub.loading')} />
      </PublicShell>
    );
  }
  if (location.isError) {
    if (location.error instanceof ApiError && location.error.status === 404) return <PublicNotFound />;
    return (
      <PublicShell embed={embed}>
        <div role="alert" className="pub-state">
          <h1>{t('pub.loadFailed')}</h1>
          <button type="button" className="pub-cta" onClick={() => void location.refetch()}>
            {t('pub.retry')}
          </button>
        </div>
      </PublicShell>
    );
  }
  const loc = location.data;
  // Block B28b (DR-83 a): a restaurant whose trial ended takes no online bookings; the same closed page.
  if (loc.publicBooking === 'closed' || loc.bookingClosed) {
    return (
      <PublicShell location={loc} embed={embed}>
        <div className="pub-state">
          <h1>{t('pub.closed.title')}</h1>
          <p>{t('pub.closed.body', { name: loc.name })}</p>
          {loc.phone ? <p>{t('pub.closed.phone', { phone: loc.phone })}</p> : null}
        </div>
      </PublicShell>
    );
  }
  const start = startFrom(search);
  // Block B33 (FEAT-009 P4): Google paused or off — a visitor from Google gets the phone number; the plain link books.
  if (start.ref === 'google' && loc.google === 'paused') {
    return (
      <PublicShell location={loc} embed={embed}>
        <div className="pub-state">
          <h1>{t('pub.googlePaused.title')}</h1>
          <p>{t('pub.googlePaused.body', { name: loc.name })}</p>
          {loc.phone ? <p>{t('pub.closed.phone', { phone: loc.phone })}</p> : null}
        </div>
      </PublicShell>
    );
  }
  return (
    <PublicShell location={loc} embed={embed}>
      <BookingFlow slug={slug} location={loc} start={start} />
      <LocationInfo openingHours={loc.openingHours} />
    </PublicShell>
  );
}

/** Unknown, archived or malformed slug, and any other path of the public entry (ADR 0012). */
export function PublicNotFound() {
  const { t } = useTranslation();
  useEffect(() => {
    document.title = t('pub.notFound.title');
  }, [t]);
  return (
    <PublicShell>
      <div className="pub-state">
        <h1>{t('pub.notFound.title')}</h1>
        <p>{t('pub.notFound.body')}</p>
      </div>
    </PublicShell>
  );
}
