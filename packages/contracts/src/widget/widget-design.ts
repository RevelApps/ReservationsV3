import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { translationsOf } from '../common/translations.ts';
import { HexColour } from '../settings/settings.ts';

/**
 * The booking widget's design (FEAT-021; register DR-146, DR-157): one
 * document per location, kept as a draft that the widget editor saves
 * automatically and a published version that guests see. Colours left null
 * follow the booking page's own theme, so the default design looks exactly
 * like the page before FEAT-021. Images (logo, top photo, package photos)
 * follow in part (b).
 */

const Instant = z.iso.datetime({ offset: true });

export const WidgetLayout = z.enum(['compact', 'cards', 'banner']);
export type WidgetLayout = z.infer<typeof WidgetLayout>;
export const WidgetFont = z.enum(['sans', 'classic_serif', 'modern_serif', 'geometric']);
export type WidgetFont = z.infer<typeof WidgetFont>;
export const WidgetButtonText = z.enum(['white', 'black', 'auto']);
export type WidgetButtonText = z.infer<typeof WidgetButtonText>;
export const WidgetPlacement = z.enum(['floating', 'own_button', 'embedded']);
export type WidgetPlacement = z.infer<typeof WidgetPlacement>;
export const WidgetPackagePhoto = z.enum(['left', 'top', 'none']);
export type WidgetPackagePhoto = z.infer<typeof WidgetPackagePhoto>;

/** The texts a restaurant may replace, per language; an empty one shows the standard text. */
export const WIDGET_TEXT_KEYS = ['title', 'packageQuestion', 'timesHeading', 'button', 'floatingButton'] as const;
export type WidgetTextKey = (typeof WIDGET_TEXT_KEYS)[number];
const text = z.string().trim().max(80);
export const WidgetTexts = translationsOf({
  title: text,
  packageQuestion: text,
  timesHeading: text,
  button: text,
  floatingButton: text,
});
export type WidgetTexts = z.infer<typeof WidgetTexts>;

/** A package as the guest sees it: an active reservation type of the location, with its description and price. */
export const WidgetPackage = z.strictObject({
  /** Per language; an empty one shows nothing. */
  description: z.partialRecord(Locale, z.string().trim().max(200)),
  /** In cents of the location's currency; null shows no price. */
  priceCents: z.int().min(0).max(10_000_000).nullable(),
});
export type WidgetPackage = z.infer<typeof WidgetPackage>;

export const WidgetDesign = z.strictObject({
  layout: WidgetLayout,
  logo: z.strictObject({
    height: z.int().min(24).max(96),
    /** The badge (part (b): the logo) background; null = the button colour. */
    background: HexColour.nullable(),
    /** The name and logo on a bar of their own above the card. */
    bar: z.boolean(),
    centred: z.boolean(),
  }),
  packages: z.strictObject({
    columns: z.union([z.literal(1), z.literal(2)]),
    photo: WidgetPackagePhoto,
    /** Keyed by reservation type id; types without an entry show their name only. */
    items: z.record(z.uuid(), WidgetPackage).refine((items) => Object.keys(items).length <= 100, 'at most 100'),
  }),
  palette: z.strictObject({
    button: HexColour,
    accent: HexColour,
    page: HexColour.nullable(),
    card: HexColour.nullable(),
    text: HexColour.nullable(),
    heading: HexColour.nullable(),
  }),
  buttonText: WidgetButtonText,
  corners: z.int().min(0).max(24),
  font: WidgetFont,
  texts: WidgetTexts,
  placement: WidgetPlacement,
});
export type WidgetDesign = z.infer<typeof WidgetDesign>;

/** The editor's view: the draft being worked on and what guests see now. */
export const WidgetDesignState = z.object({
  draft: WidgetDesign,
  published: WidgetDesign,
  /** False until the first Publish: guests then see the default design. */
  everPublished: z.boolean(),
  /** The draft differs from the published design. */
  changed: z.boolean(),
  /** The draft's version for the next save, publish or restore; 0 before the first save. */
  version: z.int().min(0),
  draftSavedAt: Instant.nullable(),
  publishedAt: Instant.nullable(),
  publishedBy: z.string().nullable(),
});
export type WidgetDesignState = z.infer<typeof WidgetDesignState>;

export const SaveWidgetDraftRequest = z.strictObject({ version: z.int().min(0), design: WidgetDesign });
export type SaveWidgetDraftRequest = z.infer<typeof SaveWidgetDraftRequest>;
export const WidgetDesignActionRequest = z.strictObject({ version: z.int().min(0) });
export type WidgetDesignActionRequest = z.infer<typeof WidgetDesignActionRequest>;

/**
 * The design a location starts from: its widget look settings (block B22a,
 * inherited from HQ) carried over, every other colour from the page's theme.
 */
export function defaultWidgetDesign(look: {
  accent: string;
  headings: 'serif' | 'sans';
  corners: number;
}): WidgetDesign {
  const accent = HexColour.safeParse(look.accent).success ? look.accent.toUpperCase() : '#7D7B57';
  return {
    layout: 'compact',
    logo: { height: 36, background: null, bar: false, centred: false },
    packages: { columns: 1, photo: 'none', items: {} },
    palette: { button: accent, accent, page: null, card: null, text: null, heading: null },
    buttonText: 'white',
    corners: Math.min(24, Math.max(0, Math.round(look.corners))),
    font: look.headings === 'serif' ? 'classic_serif' : 'sans',
    texts: {},
    placement: 'floating',
  };
}

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
/** WCAG relative luminance of #RRGGBB. */
export function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
/** WCAG contrast ratio of two colours, 1–21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
/**
 * The button text colour (FEAT-021 AC-5): white or black as chosen, or for
 * "auto" the one with the higher contrast — for any background that is at
 * least 4.58:1.
 */
export function buttonTextColour(design: Pick<WidgetDesign, 'buttonText' | 'palette'>): '#FFFFFF' | '#000000' {
  if (design.buttonText === 'white') return '#FFFFFF';
  if (design.buttonText === 'black') return '#000000';
  return contrastRatio(design.palette.button, '#FFFFFF') >= contrastRatio(design.palette.button, '#000000')
    ? '#FFFFFF'
    : '#000000';
}
