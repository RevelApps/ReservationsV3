import { WIDGET_ASSET_LIMITS, type WidgetAsset } from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { API_BASE } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import type { ImageUrl } from '../public-booking/widget-images';
import { useScope } from '../reservations/queries';

/** Why an image could not be uploaded, as a locale key under settings.widgetEditor.image. */
export type UploadProblem = 'type' | 'size' | 'damaged' | 'limit' | 'failed';

/**
 * Which routes reach the images: the widget editor's (`settings.modify`) or
 * the gift card product editor's (`giftcard.manage`; FEAT-025, DR-174 a).
 * Both are the same store of the location.
 */
export type ImageRoutes = 'widget' | 'giftCard';
const PATH: Record<ImageRoutes, string> = { widget: 'widget-assets', giftCard: 'gift-card-images' };

/**
 * The location's widget images (FEAT-021 part (b); DR-146, DR-158). While an
 * image is still being checked for viruses the list is asked again every two
 * seconds, so it appears in the preview as soon as it is clean.
 */
export function useWidgetAssets(routes: ImageRoutes = 'widget') {
  const scope = useScope();
  const queryClient = useQueryClient();
  const key = useMemo(() => [PATH[routes], scope.locationId], [routes, scope.locationId]);
  const query = useQuery({
    queryKey: key,
    queryFn: () => (routes === 'giftCard' ? api.giftCardImages(scope) : api.widgetAssets(scope)),
    refetchInterval: (q) => (q.state.data?.items.some((item) => item.scanStatus === 'quarantined') ? 2000 : false),
  });
  const byId = useMemo(() => new Map((query.data?.items ?? []).map((item) => [item.id, item])), [query.data]);
  const base = `${API_BASE}/orgs/${encodeURIComponent(scope.organisationId)}/locations/${encodeURIComponent(scope.locationId)}`;
  /** The editor sees a clean image, published or not. */
  const url: ImageUrl = useCallback(
    (id) => (id && byId.get(id)?.scanStatus === 'clean' ? `${base}/${PATH[routes]}/${id}/content` : null),
    [byId, base, routes],
  );

  /** Uploads a file; resolves the new (or existing) image, or the reason it was refused. */
  const upload = async (file: File): Promise<{ asset: WidgetAsset } | { problem: UploadProblem }> => {
    if (!(WIDGET_ASSET_LIMITS.types as readonly string[]).includes(file.type)) return { problem: 'type' };
    if (file.size > WIDGET_ASSET_LIMITS.fileBytes) return { problem: 'size' };
    try {
      const result =
        routes === 'giftCard' ? await api.uploadGiftCardImage(scope, file) : await api.uploadWidgetAsset(scope, file);
      queryClient.setQueryData(key, (old: { items: WidgetAsset[] } | undefined) => ({
        items: [result.asset, ...(old?.items ?? []).filter((item) => item.id !== result.asset.id)],
      }));
      return { asset: result.asset };
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'WIDGET_IMAGE_TYPE' || code === 'ATTACHMENT_TYPE') return { problem: 'type' };
      if (code === 'ATTACHMENT_TOO_LARGE') return { problem: 'size' };
      if (code === 'ATTACHMENT_MALFORMED' || code === 'ATTACHMENT_EMPTY') return { problem: 'damaged' };
      if (code === 'WIDGET_IMAGE_LIMIT') return { problem: 'limit' };
      return { problem: 'failed' };
    }
  };

  return { query, byId, url, upload };
}
