import type { Locale, WidgetDesign } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { Icon, type IconName } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { publicApi } from '../public-booking/api';
import { BookingFlow } from '../public-booking/BookingFlow';
import { PublicShell } from '../public-booking/PublicShell';
import { type EditSlot, type ImageUrl, WidgetImages } from '../public-booking/widget-images';

export type Device = 'mobile' | 'tablet' | 'desktop';
const WIDTHS: Record<Device, number> = { mobile: 390, tablet: 768, desktop: 1280 };
const ICONS: Record<Device, IconName> = { mobile: 'mobile', tablet: 'tablet', desktop: 'monitor' };

/**
 * The widget editor's preview (FEAT-021 item 3): the real booking page of
 * this location — its real offer, fully clickable — drawn with the draft
 * design, at the width of a phone, tablet or desktop (scaled to fit). It
 * holds, books and counts nothing (BookingFlow `preview`). Its language is
 * its own: switching it never changes the staff screen.
 */
export function WidgetPreview({
  design,
  language,
  images,
}: {
  design: WidgetDesign;
  language: Locale;
  /** Part (b): the draft's images as the editor may see them, and what a click on the logo or photo opens. */
  images: { url: ImageUrl; edit?: (slot: EditSlot) => void };
}) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const slug = location.publicSlug;
  const page = useQuery({
    queryKey: ['pub', 'location', slug],
    queryFn: () => publicApi.location(slug),
    retry: false,
  });
  const [device, setDevice] = useState<Device>('mobile');
  const previewI18n = useMemo(() => i18n.cloneInstance({ lng: language }), [i18n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (previewI18n.resolvedLanguage !== language) void previewI18n.changeLanguage(language);
  }, [previewI18n, language]);

  // Scale the device to the space there is; the page inside keeps its real width.
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    // The room inside the padding, so the device's bottom edge is not cut off.
    const measure = () => {
      const style = getComputedStyle(element);
      const px = (value: string) => Number.parseFloat(value) || 0;
      setRoom({
        width: element.clientWidth - px(style.paddingLeft) - px(style.paddingRight),
        height: element.clientHeight - px(style.paddingTop) - px(style.paddingBottom),
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const width = WIDTHS[device];
  const scale = room.width ? Math.min(1, room.width / width) : 1;

  return (
    <section className="wde-preview" aria-label={t('settings.widgetEditor.preview')}>
      <div className="wde-previewbar">
        <h2>{t('settings.widgetEditor.preview')}</h2>
        <span className="seg" role="group" aria-label={t('settings.widgetEditor.device.label')}>
          {(Object.keys(WIDTHS) as Device[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={device === key}
              aria-label={t(`settings.widgetEditor.device.${key}`)}
              title={t(`settings.widgetEditor.device.${key}`)}
              onClick={() => setDevice(key)}
            >
              <Icon name={ICONS[key]} />
            </button>
          ))}
        </span>
      </div>
      <div className="wde-stage" ref={stage}>
        {page.isPending ? (
          <LoadingState />
        ) : page.isError ? (
          <ErrorState error={page.error} onRetry={() => void page.refetch()} />
        ) : (
          <div className="wde-devicebox" style={{ width: width * scale, height: room.height || undefined }}>
            <div
              className="wde-device"
              data-device={device}
              style={{
                width,
                height: room.height ? room.height / scale : undefined,
                transform: scale < 1 ? `scale(${scale})` : undefined,
              }}
            >
              <I18nextProvider i18n={previewI18n}>
                <WidgetImages value={images}>
                  <PublicShell location={{ ...page.data, design }} preview>
                    <BookingFlow slug={slug} location={{ ...page.data, design }} start={START} preview />
                  </PublicShell>
                </WidgetImages>
              </I18nextProvider>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

const START = { pax: 2, date: null, ref: undefined };
