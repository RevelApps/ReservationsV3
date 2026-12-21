import {
  buttonTextColour,
  designAssetIds,
  emailPromotion,
  type NotificationLocale,
  type NotificationTemplateKey,
  parseStoredWidgetDesign,
  type WidgetDesign,
  type WidgetFont,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';
import { type EmailLayout, NOTIFICATION_LOCALES } from './render.ts';

/**
 * FEAT-022 (register DR-147, DR-159): the guest e-mail designed with the
 * widget. The published widget design gives the colours and font (shared),
 * the e-mail's own logo settings, the confirmation's heading and the
 * promotion card; the Change and Cancel buttons belong to the message kind.
 */

/** FEAT-025: the voucher e-mail and (slice 3) the expiry reminder; their subject is a gift card. */
export type GiftCardTemplate = 'gift_card_voucher' | 'gift_card_expiry_reminder';

/** FEAT-026: a campaign e-mail of the marketing stream; its subject is a campaign recipient. */
export type MarketingTemplate = 'marketing_campaign';

/** The messages with the two self-service buttons: every one that has a manage link and a booking to change. */
export const MESSAGES_WITH_ACTIONS: readonly NotificationTemplateKey[] = [
  'confirmation',
  'request_confirmed',
  'change',
  'reminder',
];

/** E-mail-safe font stacks for the widget fonts (no web fonts in e-mail). */
const FONTS: Record<WidgetFont, string> = {
  sans: 'Helvetica,Arial,sans-serif',
  rounded: "'Trebuchet MS','Segoe UI',Arial,sans-serif",
  classic_serif: "Georgia,'Times New Roman',serif",
  modern_serif: "'Palatino Linotype',Palatino,Georgia,serif",
  geometric: "'Trebuchet MS',Verdana,sans-serif",
};

export interface EmailLayoutInput {
  /** The design to show: the published one (or the draft, in the editor's preview); null = the standard look. */
  design: WidgetDesign | null;
  locale: NotificationLocale;
  /** FEAT-025: the voucher e-mail has the design's look and logo, no heading or buttons. */
  template: NotificationTemplateKey | GiftCardTemplate | MarketingTemplate;
  /** The address of an image of the design. */
  imageUrl: (assetId: string) => string;
  /** The message's manage link; null when it has none. */
  manageLink: string | null;
}

export function emailLayout(input: EmailLayoutInput): EmailLayout {
  const { design, locale, template } = input;
  const actions =
    input.manageLink && (MESSAGES_WITH_ACTIONS as readonly string[]).includes(template)
      ? { change: `${input.manageLink}#change`, cancel: `${input.manageLink}#cancel` }
      : null;
  // FEAT-024 P10 (DR-161 af): the review request leads to the guest's own review page.
  const rate = input.manageLink && template === 'review_request' ? `${input.manageLink}/review` : null;
  if (!design) {
    // Before the first Publish: the standard look, still with the heading and both buttons.
    const heading = template === 'confirmation' ? NOTIFICATION_LOCALES[locale].layout.confirmationHeading : null;
    return { look: null, logo: null, heading, promotion: null, actions, rate };
  }
  const palette = design.palette;
  const email = design.email;
  const look = {
    page: palette.page ?? '#f4f2ee',
    card: palette.card ?? '#ffffff',
    text: palette.text ?? '#1d1d1b',
    heading: palette.heading ?? palette.text ?? '#1d1d1b',
    accent: palette.accent,
    button: palette.button,
    buttonInk: buttonTextColour(design),
    font: FONTS[design.font],
    corners: design.corners,
  };
  const logo = email.logo.image
    ? {
        url: input.imageUrl(email.logo.image),
        height: email.logo.height,
        // FEAT-024 (DR-161 ao): a bar without its own colour takes the Kopbalk colour, as in the prototype.
        background: email.logo.background ?? (email.logo.bar ? palette.bar : null),
        bar: email.logo.bar,
        centred: email.logo.centred,
      }
    : null;
  if (template !== 'confirmation') return { look, logo, heading: null, promotion: null, actions };
  const promotion = emailPromotion(email, locale);
  return {
    look,
    logo,
    // AC-3: an empty own heading shows the standard one, in the guest's language.
    heading: email.heading[locale]?.trim() || NOTIFICATION_LOCALES[locale].layout.confirmationHeading,
    // FEAT-024 (DR-161 ao): the restaurant's own opening line, when it wrote one.
    intro: email.intro[locale]?.trim() || null,
    promotion: promotion ? { ...promotion, photoUrl: promotion.photo ? input.imageUrl(promotion.photo) : null } : null,
    actions,
    rate,
  };
}

/**
 * The published design of a location for its e-mails, with the images the
 * virus check has not cleared left out, and the public address of its
 * images; null design before the first Publish.
 */
export async function publishedEmailDesign(
  trx: Transaction<DB>,
  locationId: string,
): Promise<{ design: WidgetDesign | null; slug: string }> {
  const row = await trx
    .selectFrom('location as l')
    .leftJoin('widget_design as w', (join) => join.onRef('w.location_id', '=', 'l.id').on('w.status', '=', 'published'))
    .select(['l.public_slug', 'w.design'])
    .where('l.id', '=', locationId)
    .executeTakeFirstOrThrow();
  // ZC tolerant read: the api's reader, so a field of a later release does not drop the design.
  const design = row.design ? parseStoredWidgetDesign(row.design) : null;
  if (!design) return { design: null, slug: row.public_slug };
  const ids = designAssetIds(design);
  const clean = new Set(
    ids.length === 0
      ? []
      : (
          await sql<{ id: string }>`
            SELECT id FROM widget_asset
             WHERE location_id = ${locationId}::uuid AND scan_status = 'clean'
               AND id = ANY(${ids}::uuid[])`.execute(trx)
        ).rows.map((r) => r.id),
  );
  const keep = (id: string | null) => (id && clean.has(id) ? id : null);
  return {
    slug: row.public_slug,
    design: {
      ...design,
      email: {
        ...design.email,
        logo: { ...design.email.logo, image: keep(design.email.logo.image) },
        promotion: { ...design.email.promotion, photo: keep(design.email.promotion.photo) },
      },
    },
  };
}

/** The public address of a published image (the route serves only clean images the published design uses). */
export function publicImageUrl(publicBaseUrl: string, slug: string, assetId: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/api/public/book/${encodeURIComponent(slug)}/images/${assetId}`;
}
