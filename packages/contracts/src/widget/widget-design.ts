import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { translationsOf } from '../common/translations.ts';
import { RewardBasis } from '../experiences/experiences.ts';
import { HexColour } from '../settings/settings.ts';

/**
 * The booking widget's design (FEAT-021; register DR-146, DR-157): one
 * document per location, kept as a draft that the widget editor saves
 * automatically and a published version that guests see. Colours left null
 * follow the booking page's own theme, so the default design looks exactly
 * like the page before FEAT-021. Images (logo, top photo, package photos)
 * are widget assets (part (b); DR-158): uploaded, scanned, and referenced by
 * id; fields added in part (b) have defaults, so a part (a) design still reads.
 */

const Instant = z.iso.datetime({ offset: true });
const DEFAULT_TOP = { variant: 'logo', photo: null, height: 200, zoom: 100, x: 50, y: 50 } as const;
const defaultEmail = () => ({
  logo: { height: 36, background: null, bar: false, centred: false, image: null },
  heading: {},
  intro: {},
  promotion: { enabled: false, photo: null, title: {}, text: {}, button: {}, url: null },
});

export const WidgetLayout = z.enum(['compact', 'cards', 'banner']);
export type WidgetLayout = z.infer<typeof WidgetLayout>;
// FEAT-024 (DR-161 ao): 'rounded' is the prototype's Rond.
export const WidgetFont = z.enum(['sans', 'rounded', 'classic_serif', 'modern_serif', 'geometric']);
export type WidgetFont = z.infer<typeof WidgetFont>;
export const WidgetButtonText = z.enum(['white', 'black', 'auto']);
export type WidgetButtonText = z.infer<typeof WidgetButtonText>;
export const WidgetPlacement = z.enum(['floating', 'own_button', 'embedded']);
export type WidgetPlacement = z.infer<typeof WidgetPlacement>;
export const WidgetPackagePhoto = z.enum(['left', 'top', 'none']);
export type WidgetPackagePhoto = z.infer<typeof WidgetPackagePhoto>;
/** What the top of the widget shows (FEAT-021 behaviour 4). */
export const WidgetTopVariant = z.enum(['logo', 'logo_above_photo', 'photo', 'photo_above_logo', 'logo_on_edge']);
export type WidgetTopVariant = z.infer<typeof WidgetTopVariant>;
/** A widget image: the id of a widget asset of the same location. */
const AssetRef = z.uuid().nullable();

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
/** ZC item 10: the welcome text's length per language. */
export const WIDGET_WELCOME_MAX = 500;

/** B37 (owner, 2026-12-24): at most this many pages where the panel never opens by itself. */
export const WIDGET_AUTO_OPEN_MAX_PATHS = 10;
/**
 * B37 (owner, 2026-12-24; DR-204): the floating button's panel opens by itself, once per visit; a wide
 * screen and a phone (the width where the panel becomes a sheet, 560 px) are switched apart.
 */
export const WidgetAutoOpen = z.strictObject({
  desktop: z.boolean(),
  mobile: z.boolean(),
  /** The start of the address of pages where it stays closed, such as /menu; "/" is the home page only. */
  exceptPaths: z
    .array(
      z
        .string()
        .max(120)
        .regex(/^\/[^\s?#]*$/, 'a path'),
    )
    .max(WIDGET_AUTO_OPEN_MAX_PATHS),
});
export type WidgetAutoOpen = z.infer<typeof WidgetAutoOpen>;

/** A package as the guest sees it: an active reservation type of the location, with its description and price. */
export const WidgetPackage = z.strictObject({
  /** Per language; an empty one shows nothing. */
  description: z.partialRecord(Locale, z.string().trim().max(200)),
  /** In cents of the location's currency; null shows no price. */
  priceCents: z.int().min(0).max(10_000_000).nullable(),
  /**
   * ZC item 9: what the price is for — per person ("€ 65,00 p.p.") or per
   * reservation. Absent (or null) shows the amount alone, as before.
   * Informational only: nothing is charged. Optional and without a default: a
   * package without a basis is stored without the key (see
   * storableWidgetDesign), so the release before item 9, whose strict schema
   * refuses unknown keys, still reads it.
   */
  priceBasis: RewardBasis.nullable().optional(),
  /** Part (b): the package photo. */
  photo: AssetRef.default(null),
});
export type WidgetPackage = z.infer<typeof WidgetPackage>;

export const WidgetDesign = z.strictObject({
  layout: WidgetLayout,
  logo: z.strictObject({
    // FEAT-024 (DR-161 ao): up to 200 px, as the prototype's logo size slider.
    height: z.int().min(24).max(200),
    /** The badge (part (b): the logo) background; null = the button colour. */
    background: HexColour.nullable(),
    /** The name and logo on a bar of their own above the card. */
    bar: z.boolean(),
    centred: z.boolean(),
    /** Part (b): the logo image; null shows the restaurant's initial. */
    image: AssetRef.default(null),
  }),
  /** Part (b): the top of the widget — logo and/or a photo, its height, zoom and focus point. */
  top: z
    .strictObject({
      variant: WidgetTopVariant,
      photo: AssetRef,
      /** The photo band's height in px. */
      height: z.int().min(80).max(480),
      /** 100 = the photo just covers the band. */
      zoom: z.int().min(100).max(300),
      /** The focus point in %, 0–100 from the left and from the top. */
      x: z.int().min(0).max(100),
      y: z.int().min(0).max(100),
    })
    .default(() => ({ ...DEFAULT_TOP })),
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
    /** FEAT-024 (DR-161 ao): the prototype's Kopbalk — the bar behind the logo when the bar is on. */
    bar: HexColour.nullable().default(null),
  }),
  buttonText: WidgetButtonText,
  corners: z.int().min(0).max(24),
  font: WidgetFont,
  texts: WidgetTexts,
  /**
   * ZC item 10: a free welcome text at the top of the booking page, per
   * language; plain text (line breaks kept, no HTML). Empty or missing in the
   * guest's language shows nothing. Optional and without a default: a design
   * without welcome text is stored without the key (see storableWidgetDesign),
   * so the release before item 10, whose strict schema refuses unknown keys,
   * still reads it.
   */
  welcome: z.partialRecord(Locale, z.string().trim().max(WIDGET_WELCOME_MAX)).optional(),
  placement: WidgetPlacement,
  /** FEAT-024 (DR-161 ao): the floating button's corner (prototype `zweef.kant`). */
  floatingCorner: z.enum(['right', 'left']).default('right'),
  /** B37: optional and without a default, as `welcome`; stored only when it says something (storableWidgetDesign). */
  autoOpen: WidgetAutoOpen.optional(),
  /**
   * FEAT-024 (DR-161 ao): the name and the line under it as the widget shows them (prototype `naam`, `sub`);
   * empty follows the location's name and town.
   */
  identity: z
    .strictObject({
      name: z.string().trim().max(60).nullable(),
      sub: z.string().trim().max(60).nullable(),
    })
    .default(() => ({ name: null, sub: null })),
  /**
   * FEAT-022: the confirmation e-mail's own logo settings, heading and
   * promotion card; colours and font are the widget's. Published with it.
   */
  email: z
    .strictObject({
      logo: z.strictObject({
        height: z.int().min(24).max(200),
        background: HexColour.nullable(),
        bar: z.boolean(),
        centred: z.boolean(),
        image: AssetRef,
      }),
      /** Per language; an empty one shows the standard heading. */
      heading: z.partialRecord(Locale, text),
      /** FEAT-024 (DR-161 ao): the opening line under the heading (prototype `mail.intro`); empty = the standard one. */
      intro: z.partialRecord(Locale, z.string().trim().max(280)).default({}),
      promotion: z.strictObject({
        enabled: z.boolean(),
        photo: AssetRef,
        title: z.partialRecord(Locale, text),
        text: z.partialRecord(Locale, z.string().trim().max(300)),
        button: z.partialRecord(Locale, z.string().trim().max(40)),
        /** Only an https address. */
        url: z
          .string()
          .trim()
          .max(500)
          .regex(/^https:\/\/[^\s"'<>]+$/, 'an https address')
          .nullable(),
      }),
    })
    .default(defaultEmail),
});
export type WidgetDesign = z.infer<typeof WidgetDesign>;
export type WidgetEmailDesign = WidgetDesign['email'];

/**
 * ZC items 10 and 9: the design as it is stored, so it stays readable by the
 * previous release during a rolling deploy or a rollback. Both filters apply:
 * - item 10 (Codex finding 1): welcome entries that are empty are left out,
 *   and the welcome key itself when no text is left;
 * - item 9: a package without a price basis (absent or null) is stored
 *   without the key;
 * - B37: autoOpen with both switches off and no pages is left out.
 */
export function storableWidgetDesign(design: WidgetDesign): WidgetDesign {
  const { welcome, autoOpen, ...rest } = design;
  const kept = Object.fromEntries(
    Object.entries(welcome ?? {}).filter(([, value]) => typeof value === 'string' && value.trim() !== ''),
  ) as NonNullable<WidgetDesign['welcome']>;
  const items = Object.fromEntries(
    Object.entries(rest.packages.items).map(([id, { priceBasis, ...item }]) => [
      id,
      priceBasis ? { ...item, priceBasis } : item,
    ]),
  );
  const stored = {
    ...rest,
    packages: { ...rest.packages, items },
    ...(autoOpen && (autoOpen.desktop || autoOpen.mobile || autoOpen.exceptPaths.length > 0) ? { autoOpen } : {}),
  };
  return Object.keys(kept).length > 0 ? { ...stored, welcome: kept } : stored;
}

/**
 * The value with every field WidgetDesign does not know left out, at any
 * depth (ZC tolerant read): the strict schema reports each unknown field as an
 * `unrecognized_keys` issue with its path, and those fields are deleted from a
 * copy. Anything else is left as it is, for WidgetDesign to accept or refuse;
 * the value passed in is never changed.
 */
function withoutUnknownWidgetFields(value: unknown): unknown {
  let candidate = value;
  let copied = false;
  // One pass finds the unknown fields at every depth; a few more only guard odd input.
  for (let pass = 0; pass < 5; pass += 1) {
    const parsed = WidgetDesign.safeParse(candidate);
    if (parsed.success) return candidate;
    const issues = parsed.error.issues;
    if (issues.some((issue) => issue.code !== 'unrecognized_keys')) return candidate;
    if (!copied) {
      candidate = structuredClone(candidate);
      copied = true;
    }
    for (const issue of issues) {
      if (issue.code !== 'unrecognized_keys') continue;
      let target: unknown = candidate;
      for (const key of issue.path) target = (target as Record<PropertyKey, unknown> | undefined)?.[key];
      if (target === null || typeof target !== 'object' || Array.isArray(target)) return candidate;
      for (const key of issue.keys) delete (target as Record<string, unknown>)[key];
    }
  }
  return candidate;
}

/**
 * The reader for stored designs (ZC tolerant read). The rules are those of
 * WidgetDesign, but a field this release does not know — at any depth: the
 * design itself, a language's texts, a package, the e-mail and so on — is
 * dropped instead of making the whole design unreadable (it would otherwise
 * fall back to the starting design, and e-mails would go out without it).
 * Every known value is kept; an invalid known value still refuses the design
 * (null), exactly as the strict schema does. The stored value is not changed.
 * Requests stay strict (SaveWidgetDraftRequest).
 */
export function parseStoredWidgetDesign(value: unknown): WidgetDesign | null {
  const parsed = WidgetDesign.safeParse(withoutUnknownWidgetFields(value));
  return parsed.success ? parsed.data : null;
}

/**
 * A design in an API response, as the web app reads it (ZC tolerant read):
 * the same tolerance as parseStoredWidgetDesign, so a page loaded before a
 * release that adds a design field still shows the design from the new api
 * instead of an error. An invalid known value is still refused. Only for
 * responses; requests stay strict. Not part of the OpenAPI document (the api
 * describes its answers with WidgetDesign).
 */
export const WidgetDesignResponse = z.preprocess(withoutUnknownWidgetFields, WidgetDesign);

/**
 * The promotion card as a guest in `locale` sees it, or null: it shows only
 * when switched on and complete — an address, and a title and button text in
 * the guest's language or else in Dutch (FEAT-022 AC-4). The text is optional.
 */
export function emailPromotion(
  email: WidgetEmailDesign,
  locale: Locale,
): { title: string; text: string; button: string; url: string; photo: string | null } | null {
  const promotion = email.promotion;
  const pick = (values: Partial<Record<Locale, string>>) => values[locale]?.trim() || values.nl?.trim() || '';
  const title = pick(promotion.title);
  const button = pick(promotion.button);
  if (!promotion.enabled || !promotion.url || !title || !button) return null;
  return { title, text: pick(promotion.text), button, url: promotion.url, photo: promotion.photo };
}

/** The images a design uses (logo, top photo, package photos; the e-mail's logo and promotion photo). */
export function designAssetIds(design: WidgetDesign): string[] {
  const ids = [
    design.logo.image,
    design.top.photo,
    ...Object.values(design.packages.items).map((item) => item.photo),
    design.email.logo.image,
    design.email.promotion.photo,
  ];
  return [...new Set(ids.filter((id): id is string => typeof id === 'string'))];
}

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
/** WidgetDesignState as the web app reads it: both designs tolerant (ZC tolerant read). */
export const WidgetDesignStateResponse = WidgetDesignState.extend({
  draft: WidgetDesignResponse,
  published: WidgetDesignResponse,
});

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
    logo: { height: 36, background: null, bar: false, centred: false, image: null },
    top: { ...DEFAULT_TOP },
    packages: { columns: 1, photo: 'none', items: {} },
    palette: { button: accent, accent, page: null, card: null, text: null, heading: null, bar: null },
    buttonText: 'white',
    corners: Math.min(24, Math.max(0, Math.round(look.corners))),
    font: look.headings === 'serif' ? 'classic_serif' : 'sans',
    texts: {},
    placement: 'floating',
    floatingCorner: 'right',
    identity: { name: null, sub: null },
    email: defaultEmail(),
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

// ---- Part (b): images and embedding (DR-146, DR-158) ----

/** Widget images follow the attachment rules (FEAT-021 AC-4): JPEG, PNG, WebP by content, at most 10 MB. */
export const WIDGET_ASSET_LIMITS = {
  fileBytes: 10 * 1024 * 1024,
  /** Images per location (all ever uploaded; the same bytes count once). */
  perLocation: 200,
  types: ['image/jpeg', 'image/png', 'image/webp'],
} as const;

export const WidgetAssetType = z.enum(['image/jpeg', 'image/png', 'image/webp']);
export const WidgetAsset = z.object({
  id: z.uuid(),
  contentType: WidgetAssetType,
  sizeBytes: z.int().min(1),
  /** Only a clean image shows; quarantined = still being checked; infected or failed = refused. */
  scanStatus: z.enum(['quarantined', 'clean', 'infected', 'failed']),
  createdAt: Instant,
});
export type WidgetAsset = z.infer<typeof WidgetAsset>;
export const WidgetAssetList = z.object({ items: z.array(WidgetAsset) });
export type WidgetAssetList = z.infer<typeof WidgetAssetList>;
/** 201 for a new image; 200 with the existing one when the location already has these bytes. */
export const WidgetAssetUploadResult = z.object({ asset: WidgetAsset, duplicate: z.boolean() });
export type WidgetAssetUploadResult = z.infer<typeof WidgetAssetUploadResult>;

/**
 * A host that may embed the widget: `restaurant.nl`, `www.restaurant.nl` or
 * `*.restaurant.nl` (every subdomain), lower case, no scheme, path or port.
 */
export const EmbedDomain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, 'a host name such as restaurant.nl');
export const WIDGET_EMBED_MAX_DOMAINS = 20;
export const WidgetEmbed = z.object({
  domains: z.array(z.string()),
  /** The version for the next save; 0 before the first. */
  version: z.int().min(0),
  /** The location's public booking slug, for the embed code. */
  slug: z.string(),
  /** The public pages' address (PUBLIC_BOOKING_BASE_URL, e.g. https://book.guestit.nl); empty = not configured. */
  baseUrl: z.string(),
});
export type WidgetEmbed = z.infer<typeof WidgetEmbed>;
export const SaveWidgetEmbedRequest = z.strictObject({
  version: z.int().min(0),
  domains: z
    .array(EmbedDomain)
    .max(WIDGET_EMBED_MAX_DOMAINS)
    .refine((list) => new Set(list).size === list.length, 'each host once'),
});
export type SaveWidgetEmbedRequest = z.infer<typeof SaveWidgetEmbedRequest>;

/** FEAT-022: the confirmation e-mail of the saved draft, as the real renderer makes it, with sample booking details. */
export const WidgetEmailPreviewQuery = z.strictObject({ language: Locale });
export type WidgetEmailPreviewQuery = z.infer<typeof WidgetEmailPreviewQuery>;
export const WidgetEmailPreview = z.object({ subject: z.string(), html: z.string() });
export type WidgetEmailPreview = z.infer<typeof WidgetEmailPreview>;
