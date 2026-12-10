import { createContext, useContext } from 'react';
import { API_BASE } from '../../lib/api/client';

/** A widget image's address, or null when it cannot be shown (FEAT-021 part (b)). */
export type ImageUrl = (id: string | null | undefined) => string | null;
/**
 * The parts a click in the editor's preview opens for editing (FEAT-021 behaviour 5): the logo, the top photo,
 * and (FEAT-024, DR-161 ao) a package's photo by its reservation type.
 */
export type EditSlot = 'logo' | 'top' | `package:${string}`;

interface WidgetImagesValue {
  url: ImageUrl;
  /** Only in the editor's preview: opens upload / replace / remove for that part. */
  edit?: (slot: EditSlot) => void;
}

const WidgetImagesContext = createContext<WidgetImagesValue>({ url: () => null });

export const WidgetImages = WidgetImagesContext.Provider;
export const useWidgetImages = () => useContext(WidgetImagesContext);

/** Guests: the published, scanned image through the public route (DR-146). */
export function publicImageUrl(slug: string): ImageUrl {
  return (id) => (id ? `${API_BASE}/public/book/${encodeURIComponent(slug)}/images/${id}` : null);
}
