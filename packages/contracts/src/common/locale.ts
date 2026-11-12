import { z } from 'zod';

/** Supported UI and message languages (decisions B7, T17). Dutch is the default. */
export const SUPPORTED_LOCALES = ['nl', 'en'] as const;
export const Locale = z.enum(SUPPORTED_LOCALES);
export type Locale = z.infer<typeof Locale>;
export const DEFAULT_LOCALE: Locale = 'nl';
