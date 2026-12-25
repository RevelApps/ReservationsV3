import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { ACCESS_RULE, type AccessRule } from './access';

// Route scan (blocks B04, B05; extended by block B06): every route of the
// application declares an access rule; every permission-protected route sits
// under /orgs/:orgId, so the guard always has a scope to authorize before the
// handler looks anything up; the public, trusted-device and sensitive
// (step-up) routes are pinned one by one, so a new open route fails here.

interface Route {
  route: string;
  rule: AccessRule | undefined;
}

async function routes(): Promise<Route[]> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule], providers: [DiscoveryService] }).compile();
  const discovery = moduleRef.get(DiscoveryService);
  const scanner = new MetadataScanner();
  const found: Route[] = [];
  for (const wrapper of discovery.getControllers()) {
    const type = wrapper.metatype as (new (...args: never[]) => object) | undefined;
    if (!type) continue;
    const base = String(Reflect.getMetadata(PATH_METADATA, type) ?? '');
    const classRule = Reflect.getMetadata(ACCESS_RULE, type) as AccessRule | undefined;
    for (const name of scanner.getAllMethodNames(type.prototype)) {
      const handler = (type.prototype as Record<string, unknown>)[name] as object;
      const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
      if (path === undefined) continue;
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
      const rule = (Reflect.getMetadata(ACCESS_RULE, handler) as AccessRule | undefined) ?? classRule;
      found.push({ route: `${method} /${[base, path].filter((p) => p && p !== '/').join('/')}`, rule });
    }
  }
  await moduleRef.close();
  return found;
}

describe('route scan (blocks B04–B16)', () => {
  it('finds the application routes', async () => {
    const all = (await routes()).map((r) => r.route).sort();
    expect(all).toEqual([
      'DELETE /auth/devices/:deviceId',
      'DELETE /auth/sessions',
      'DELETE /auth/sessions/:sessionId',
      'DELETE /memberships/:membershipId',
      'DELETE /orgs/:orgId/locations/:locationId/attachments/:attachmentId',
      'DELETE /orgs/:orgId/locations/:locationId/booking-experiences/:experienceId',
      'DELETE /orgs/:orgId/locations/:locationId/holds/:holdId',
      'DELETE /orgs/:orgId/locations/:locationId/menus/:menuId',
      'DELETE /orgs/:orgId/locations/:locationId/notification-templates/:key/:locale',
      'DELETE /orgs/:orgId/locations/:locationId/offers/:offerId',
      'DELETE /orgs/:orgId/locations/:locationId/phases/:phaseId',
      'DELETE /orgs/:orgId/locations/:locationId/pos-connections/:posConnectionId',
      'DELETE /orgs/:orgId/locations/:locationId/reservation-types/:reservationTypeId',
      'DELETE /orgs/:orgId/locations/:locationId/table-blocks/:blockId',
      'DELETE /orgs/:orgId/locations/:locationId/table-combinations/:combinationId',
      'DELETE /orgs/:orgId/locations/:locationId/tables/:tableId',
      'DELETE /orgs/:orgId/locations/:locationId/tags/:tagId',
      'DELETE /orgs/:orgId/locations/:locationId/zones/:zoneId',
      'DELETE /orgs/:orgId/notification-templates/:key/:locale',
      'DELETE /orgs/:orgId/offers/:offerId',
      'GET /admin/external-links',
      'GET /admin/external-records',
      'GET /admin/imports/failed',
      'GET /admin/imports/settings',
      'GET /admin/imports/templates',
      'GET /admin/imports/usage',
      'GET /admin/locations',
      'GET /admin/locations/:locationId/payment-settings',
      'GET /admin/organisations',
      'GET /admin/pos-connections',
      'GET /admin/sms-usage',
      'GET /admin/support-access',
      'GET /admin/support-access/mine',
      'GET /auth/devices/:deviceId/staff',
      'GET /auth/sessions',
      'GET /client-config',
      'GET /health',
      'GET /health/ready',
      'GET /manage/:token',
      'GET /manage/:token/availability',
      'GET /manage/:token/availability/month',
      'GET /manage/:token/review',
      'GET /me',
      'GET /onboarding/settings',
      'GET /orgs/:orgId/audit',
      'GET /orgs/:orgId/export',
      'GET /orgs/:orgId/gift-card-products',
      'GET /orgs/:orgId/guests',
      'GET /orgs/:orgId/guests/:guestId',
      'GET /orgs/:orgId/locations',
      'GET /orgs/:orgId/locations/:locationId',
      'GET /orgs/:orgId/locations/:locationId/activity',
      'GET /orgs/:orgId/locations/:locationId/activity/people',
      'GET /orgs/:orgId/locations/:locationId/assignments/:assignmentId/explain',
      'GET /orgs/:orgId/locations/:locationId/assignments/recommendations',
      'GET /orgs/:orgId/locations/:locationId/attachments/:attachmentId/content',
      'GET /orgs/:orgId/locations/:locationId/attachments/:attachmentId/link',
      'GET /orgs/:orgId/locations/:locationId/availability',
      'GET /orgs/:orgId/locations/:locationId/availability/month',
      'GET /orgs/:orgId/locations/:locationId/booking-experiences',
      'GET /orgs/:orgId/locations/:locationId/booking-experiences/:experienceId',
      'GET /orgs/:orgId/locations/:locationId/capacity-settings',
      'GET /orgs/:orgId/locations/:locationId/day-strip',
      'GET /orgs/:orgId/locations/:locationId/day-summary',
      'GET /orgs/:orgId/locations/:locationId/floor',
      'GET /orgs/:orgId/locations/:locationId/floor-plan',
      'GET /orgs/:orgId/locations/:locationId/gift-card-images',
      'GET /orgs/:orgId/locations/:locationId/gift-card-images/:assetId/content',
      'GET /orgs/:orgId/locations/:locationId/gift-card-products',
      'GET /orgs/:orgId/locations/:locationId/gift-card-products/:productId/reservation-type',
      'GET /orgs/:orgId/locations/:locationId/gift-card-shop',
      'GET /orgs/:orgId/locations/:locationId/gift-cards',
      'GET /orgs/:orgId/locations/:locationId/gift-cards/:giftCardId',
      'GET /orgs/:orgId/locations/:locationId/gift-cards/:giftCardId/voucher.pdf',
      'GET /orgs/:orgId/locations/:locationId/imports',
      'GET /orgs/:orgId/locations/:locationId/imports/:importId',
      'GET /orgs/:orgId/locations/:locationId/imports/:importId/exceptions',
      'GET /orgs/:orgId/locations/:locationId/imports/:importId/overbooking',
      'GET /orgs/:orgId/locations/:locationId/imports/:importId/report',
      'GET /orgs/:orgId/locations/:locationId/imports/templates',
      'GET /orgs/:orgId/locations/:locationId/integrations/google',
      'GET /orgs/:orgId/locations/:locationId/marketing/audiences',
      'GET /orgs/:orgId/locations/:locationId/marketing/automations',
      'GET /orgs/:orgId/locations/:locationId/marketing/automations/:kind/preview',
      'GET /orgs/:orgId/locations/:locationId/marketing/automations/:kind/results',
      'GET /orgs/:orgId/locations/:locationId/marketing/campaigns',
      'GET /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId',
      'GET /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId/image',
      'GET /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId/preview',
      'GET /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId/preview/page',
      'GET /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId/results',
      'GET /orgs/:orgId/locations/:locationId/marketing/images',
      'GET /orgs/:orgId/locations/:locationId/marketing/images/:assetId/content',
      'GET /orgs/:orgId/locations/:locationId/marketing/settings',
      'GET /orgs/:orgId/locations/:locationId/marketing/sms',
      'GET /orgs/:orgId/locations/:locationId/menus',
      'GET /orgs/:orgId/locations/:locationId/menus/:menuId/file',
      'GET /orgs/:orgId/locations/:locationId/messages',
      'GET /orgs/:orgId/locations/:locationId/messages/:guestId',
      'GET /orgs/:orgId/locations/:locationId/notification-templates',
      'GET /orgs/:orgId/locations/:locationId/notifications',
      'GET /orgs/:orgId/locations/:locationId/offers',
      'GET /orgs/:orgId/locations/:locationId/operational-day',
      'GET /orgs/:orgId/locations/:locationId/optimizer/config',
      'GET /orgs/:orgId/locations/:locationId/optimizer/decisions',
      'GET /orgs/:orgId/locations/:locationId/phases',
      'GET /orgs/:orgId/locations/:locationId/pos-connections',
      'GET /orgs/:orgId/locations/:locationId/pos-events',
      'GET /orgs/:orgId/locations/:locationId/predictions',
      'GET /orgs/:orgId/locations/:locationId/reports/advice',
      'GET /orgs/:orgId/locations/:locationId/reports/advice/summary',
      'GET /orgs/:orgId/locations/:locationId/reports/booking-analysis',
      'GET /orgs/:orgId/locations/:locationId/reports/booking-experiences',
      'GET /orgs/:orgId/locations/:locationId/reports/channels',
      'GET /orgs/:orgId/locations/:locationId/reports/gift-cards',
      'GET /orgs/:orgId/locations/:locationId/reports/optimizer',
      'GET /orgs/:orgId/locations/:locationId/reports/reservation-types',
      'GET /orgs/:orgId/locations/:locationId/reports/summary',
      'GET /orgs/:orgId/locations/:locationId/reservation-types',
      'GET /orgs/:orgId/locations/:locationId/reservations',
      'GET /orgs/:orgId/locations/:locationId/reservations/:reservationId',
      'GET /orgs/:orgId/locations/:locationId/reservations/:reservationId/agreements',
      'GET /orgs/:orgId/locations/:locationId/reservations/:reservationId/attachments',
      'GET /orgs/:orgId/locations/:locationId/reservations/:reservationId/gift-card',
      'GET /orgs/:orgId/locations/:locationId/reservations/:reservationId/reminder',
      'GET /orgs/:orgId/locations/:locationId/reservations/guest/:guestId',
      'GET /orgs/:orgId/locations/:locationId/reviews',
      'GET /orgs/:orgId/locations/:locationId/service-exceptions',
      'GET /orgs/:orgId/locations/:locationId/service-settings',
      'GET /orgs/:orgId/locations/:locationId/services',
      'GET /orgs/:orgId/locations/:locationId/settings',
      'GET /orgs/:orgId/locations/:locationId/setup-steps',
      'GET /orgs/:orgId/locations/:locationId/staff',
      'GET /orgs/:orgId/locations/:locationId/table-blocks',
      'GET /orgs/:orgId/locations/:locationId/table-combinations',
      'GET /orgs/:orgId/locations/:locationId/tables',
      'GET /orgs/:orgId/locations/:locationId/tags',
      'GET /orgs/:orgId/locations/:locationId/today',
      'GET /orgs/:orgId/locations/:locationId/waitlist',
      'GET /orgs/:orgId/locations/:locationId/walk-ins/options',
      'GET /orgs/:orgId/locations/:locationId/widget-assets',
      'GET /orgs/:orgId/locations/:locationId/widget-assets/:assetId/content',
      'GET /orgs/:orgId/locations/:locationId/widget-design',
      'GET /orgs/:orgId/locations/:locationId/widget-design/email-preview',
      'GET /orgs/:orgId/locations/:locationId/widget-design/email-preview/page',
      'GET /orgs/:orgId/locations/:locationId/widget-embed',
      'GET /orgs/:orgId/locations/:locationId/zones',
      'GET /orgs/:orgId/locations/:locationId/zones/:zoneId/removal',
      'GET /orgs/:orgId/marketing/settings',
      'GET /orgs/:orgId/notification-templates',
      'GET /orgs/:orgId/offers',
      'GET /orgs/:orgId/optimizer/config',
      'GET /orgs/:orgId/reports/gift-cards',
      'GET /orgs/:orgId/reports/summary',
      'GET /orgs/:orgId/reservations',
      'GET /orgs/:orgId/reservations/week',
      'GET /orgs/:orgId/settings',
      'GET /orgs/:orgId/sibling-links',
      'GET /public/book/:slug',
      'GET /public/book/:slug/availability',
      'GET /public/book/:slug/availability/month',
      'GET /public/book/:slug/experiences',
      'GET /public/book/:slug/images/:assetId',
      'GET /public/book/:slug/menus/:menuId',
      'GET /public/frame-policy/:slug',
      'GET /public/marketing/campaigns/:campaignId/image',
      'GET /public/marketing/click/:token',
      'GET /public/shop/:slug',
      'GET /public/shop/:slug/orders/:orderToken',
      'GET /public/unsubscribe/:token',
      'GET /public/vouchers/:token',
      'GET /public/vouchers/:token/image',
      'GET /public/vouchers/:token/qr.png',
      'PATCH /orgs/:orgId/locations/:locationId/integrations/google',
      'PATCH /orgs/:orgId/locations/:locationId/reservations/:reservationId',
      'PATCH /orgs/:orgId/locations/:locationId/waitlist/:entryId',
      'POST /admin/external-links',
      'POST /admin/external-links/:externalLinkId/reject',
      'POST /admin/external-links/:externalLinkId/unlink',
      'POST /admin/external-links/:externalLinkId/verify',
      'POST /admin/organisations',
      'POST /admin/organisations/:orgId/convert',
      'POST /admin/organisations/from-external',
      'POST /admin/support-access',
      'POST /admin/support-access/:supportAccessId/end',
      'POST /admin/support-access/:supportAccessId/revoke',
      'POST /auth/devices',
      'POST /auth/email-code/request',
      'POST /auth/email-code/verify',
      'POST /auth/email-only/sign-in',
      'POST /auth/email/verify',
      'POST /auth/invitations/accept',
      'POST /auth/login',
      'POST /auth/logout',
      'POST /auth/password/forgot',
      'POST /auth/password/reset',
      'POST /auth/pin-switch',
      'POST /auth/step-up',
      'POST /auth/step-up/email-code/request',
      'POST /auth/step-up/email-code/verify',
      'POST /integrations/cm/:token/inbound',
      'POST /integrations/cm/:token/status',
      'POST /integrations/messaging/:provider/webhook',
      'POST /integrations/pos/:connectionId/events',
      'POST /manage/:token/cancel',
      'POST /manage/:token/change',
      'POST /manage/:token/proposal/accept',
      'POST /manage/:token/review',
      'POST /monitoring/envelope',
      'POST /onboarding/registrations',
      'POST /onboarding/registrations/:registrationId/access-request',
      'POST /onboarding/registrations/:registrationId/provision',
      'POST /onboarding/registrations/:registrationId/verify',
      'POST /orgs/:orgId/gift-card-products',
      'POST /orgs/:orgId/gift-card-products/:productId/archive',
      'POST /orgs/:orgId/guest-merges/:mergeId/undo',
      'POST /orgs/:orgId/guests',
      'POST /orgs/:orgId/guests/:guestId/anonymise',
      'POST /orgs/:orgId/guests/:guestId/consent-events',
      'POST /orgs/:orgId/guests/:guestId/export',
      'POST /orgs/:orgId/guests/:guestId/merge',
      'POST /orgs/:orgId/locations',
      'POST /orgs/:orgId/locations/:locationId/assignments/:assignmentId/lock',
      'POST /orgs/:orgId/locations/:locationId/assignments/:assignmentId/unlock',
      'POST /orgs/:orgId/locations/:locationId/assignments/feasible',
      'POST /orgs/:orgId/locations/:locationId/assignments/feasible-draft',
      'POST /orgs/:orgId/locations/:locationId/assignments/plan',
      'POST /orgs/:orgId/locations/:locationId/assignments/plan/apply',
      'POST /orgs/:orgId/locations/:locationId/assignments/recommendations/ignore',
      'POST /orgs/:orgId/locations/:locationId/booking-experiences',
      'POST /orgs/:orgId/locations/:locationId/booking-experiences/:experienceId/activate',
      'POST /orgs/:orgId/locations/:locationId/booking-experiences/:experienceId/pause',
      'POST /orgs/:orgId/locations/:locationId/floor-plan/import/preview',
      'POST /orgs/:orgId/locations/:locationId/gift-card-images',
      'POST /orgs/:orgId/locations/:locationId/gift-card-products',
      'POST /orgs/:orgId/locations/:locationId/gift-card-products/:productId/archive',
      'POST /orgs/:orgId/locations/:locationId/gift-cards',
      'POST /orgs/:orgId/locations/:locationId/gift-cards/:giftCardId/cancel',
      'POST /orgs/:orgId/locations/:locationId/gift-cards/:giftCardId/claims/:claimId/release',
      'POST /orgs/:orgId/locations/:locationId/gift-cards/:giftCardId/extend',
      'POST /orgs/:orgId/locations/:locationId/gift-cards/:giftCardId/redemptions',
      'POST /orgs/:orgId/locations/:locationId/gift-cards/:giftCardId/refund',
      'POST /orgs/:orgId/locations/:locationId/gift-cards/:giftCardId/reversals',
      'POST /orgs/:orgId/locations/:locationId/gift-cards/:giftCardId/voucher-email',
      'POST /orgs/:orgId/locations/:locationId/gift-cards/lookup',
      'POST /orgs/:orgId/locations/:locationId/holds',
      'POST /orgs/:orgId/locations/:locationId/imports',
      'POST /orgs/:orgId/locations/:locationId/imports/:importId/analyze',
      'POST /orgs/:orgId/locations/:locationId/imports/:importId/cancel',
      'POST /orgs/:orgId/locations/:locationId/imports/:importId/commit',
      'POST /orgs/:orgId/locations/:locationId/imports/:importId/dry-run',
      'POST /orgs/:orgId/locations/:locationId/imports/:importId/extract',
      'POST /orgs/:orgId/locations/:locationId/imports/:importId/map',
      'POST /orgs/:orgId/locations/:locationId/imports/:importId/resolve',
      'POST /orgs/:orgId/locations/:locationId/imports/:importId/resume',
      'POST /orgs/:orgId/locations/:locationId/imports/:importId/rollback',
      'POST /orgs/:orgId/locations/:locationId/imports/templates/:templateId/retire',
      'POST /orgs/:orgId/locations/:locationId/integrations/google/reachability',
      'POST /orgs/:orgId/locations/:locationId/marketing/audiences',
      'POST /orgs/:orgId/locations/:locationId/marketing/audiences/:audienceId/archive',
      'POST /orgs/:orgId/locations/:locationId/marketing/audiences/preview',
      'POST /orgs/:orgId/locations/:locationId/marketing/automations/:kind/approve',
      'POST /orgs/:orgId/locations/:locationId/marketing/automations/:kind/disable',
      'POST /orgs/:orgId/locations/:locationId/marketing/automations/:kind/enable',
      'POST /orgs/:orgId/locations/:locationId/marketing/campaigns',
      'POST /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId/approve',
      'POST /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId/cancel',
      'POST /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId/schedule',
      'POST /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId/test',
      'POST /orgs/:orgId/locations/:locationId/marketing/images',
      'POST /orgs/:orgId/locations/:locationId/menus',
      'POST /orgs/:orgId/locations/:locationId/menus/:menuId/file',
      'POST /orgs/:orgId/locations/:locationId/messages/:guestId/archive',
      'POST /orgs/:orgId/locations/:locationId/messages/:guestId/read',
      'POST /orgs/:orgId/locations/:locationId/messages/:guestId/reply',
      'POST /orgs/:orgId/locations/:locationId/offers',
      'POST /orgs/:orgId/locations/:locationId/phases',
      'POST /orgs/:orgId/locations/:locationId/pos-connections',
      'POST /orgs/:orgId/locations/:locationId/pos-connections/:posConnectionId/secret',
      'POST /orgs/:orgId/locations/:locationId/reservation-types',
      'POST /orgs/:orgId/locations/:locationId/reservations',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/agreements',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/agreements/:agreementId/remove',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/agreements/:agreementId/use',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/attachments',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/cancel',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/confirm',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/delete',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/no-show',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/option',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/phase',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/proposal',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/redemptions',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/redemptions/:redemptionId/reverse',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/resend-confirmation',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/restore',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/swap',
      'POST /orgs/:orgId/locations/:locationId/reservations/:reservationId/visit',
      'POST /orgs/:orgId/locations/:locationId/service-exceptions',
      'POST /orgs/:orgId/locations/:locationId/services',
      'POST /orgs/:orgId/locations/:locationId/setup-steps/:step/done',
      'POST /orgs/:orgId/locations/:locationId/staff/:membershipId/pin',
      'POST /orgs/:orgId/locations/:locationId/table-blocks',
      'POST /orgs/:orgId/locations/:locationId/table-combinations',
      'POST /orgs/:orgId/locations/:locationId/tables',
      'POST /orgs/:orgId/locations/:locationId/tags',
      'POST /orgs/:orgId/locations/:locationId/waitlist',
      'POST /orgs/:orgId/locations/:locationId/waitlist/:entryId/answer',
      'POST /orgs/:orgId/locations/:locationId/waitlist/:entryId/convert',
      'POST /orgs/:orgId/locations/:locationId/waitlist/:entryId/offer',
      'POST /orgs/:orgId/locations/:locationId/waitlist/:entryId/remove',
      'POST /orgs/:orgId/locations/:locationId/walk-ins',
      'POST /orgs/:orgId/locations/:locationId/widget-assets',
      'POST /orgs/:orgId/locations/:locationId/widget-design/publish',
      'POST /orgs/:orgId/locations/:locationId/widget-design/restore',
      'POST /orgs/:orgId/locations/:locationId/zone-removals/:removalId/undo',
      'POST /orgs/:orgId/locations/:locationId/zones',
      'POST /orgs/:orgId/locations/:locationId/zones/:zoneId/removal',
      'POST /orgs/:orgId/marketing/settings/verify',
      'POST /orgs/:orgId/offers',
      'POST /orgs/:orgId/users/invite',
      'POST /public/book/:slug/attempt-events',
      'POST /public/book/:slug/experience-events',
      'POST /public/book/:slug/gift-card-check',
      'POST /public/book/:slug/holds',
      'POST /public/book/:slug/reservations',
      'POST /public/payments/paynl/exchange',
      'POST /public/shop/:slug/orders',
      'POST /public/shop/:slug/orders/:orderToken/simulate',
      'POST /public/unsubscribe/:token',
      'PUT /admin/imports/settings',
      'PUT /admin/locations/:locationId/payment-settings',
      'PUT /auth/locale',
      'PUT /auth/password',
      'PUT /auth/pin',
      'PUT /orgs/:orgId/gift-card-products/:productId',
      'PUT /orgs/:orgId/guests/:guestId',
      'PUT /orgs/:orgId/guests/:guestId/invoice-details',
      'PUT /orgs/:orgId/locations/:locationId',
      'PUT /orgs/:orgId/locations/:locationId/booking-experiences/:experienceId',
      'PUT /orgs/:orgId/locations/:locationId/capacity-settings',
      'PUT /orgs/:orgId/locations/:locationId/floor-plan',
      'PUT /orgs/:orgId/locations/:locationId/gift-card-products/:productId',
      'PUT /orgs/:orgId/locations/:locationId/gift-card-products/:productId/reservation-type',
      'PUT /orgs/:orgId/locations/:locationId/gift-card-shop',
      'PUT /orgs/:orgId/locations/:locationId/marketing/audiences/:audienceId',
      'PUT /orgs/:orgId/locations/:locationId/marketing/automations/:kind',
      'PUT /orgs/:orgId/locations/:locationId/marketing/campaigns/:campaignId',
      'PUT /orgs/:orgId/locations/:locationId/marketing/sms',
      'PUT /orgs/:orgId/locations/:locationId/marketing/sms/test-number',
      'PUT /orgs/:orgId/locations/:locationId/menus/:menuId',
      'PUT /orgs/:orgId/locations/:locationId/menus/order',
      'PUT /orgs/:orgId/locations/:locationId/notification-templates/:key/:locale',
      'PUT /orgs/:orgId/locations/:locationId/offers/:offerId',
      'PUT /orgs/:orgId/locations/:locationId/offers/:offerId/state',
      'PUT /orgs/:orgId/locations/:locationId/optimizer/config',
      'PUT /orgs/:orgId/locations/:locationId/phases/:phaseId',
      'PUT /orgs/:orgId/locations/:locationId/phases/order',
      'PUT /orgs/:orgId/locations/:locationId/reservation-types/:reservationTypeId',
      'PUT /orgs/:orgId/locations/:locationId/reservation-types/order',
      'PUT /orgs/:orgId/locations/:locationId/reviews/:reviewId/reply',
      'PUT /orgs/:orgId/locations/:locationId/service-exceptions/:exceptionId',
      'PUT /orgs/:orgId/locations/:locationId/service-settings',
      'PUT /orgs/:orgId/locations/:locationId/services/:serviceId',
      'PUT /orgs/:orgId/locations/:locationId/settings',
      'PUT /orgs/:orgId/locations/:locationId/staff/:membershipId/active',
      'PUT /orgs/:orgId/locations/:locationId/staff/:membershipId/permissions',
      'PUT /orgs/:orgId/locations/:locationId/staff/:membershipId/role',
      'PUT /orgs/:orgId/locations/:locationId/table-blocks/:blockId',
      'PUT /orgs/:orgId/locations/:locationId/table-combinations/:combinationId',
      'PUT /orgs/:orgId/locations/:locationId/tables/:tableId',
      'PUT /orgs/:orgId/locations/:locationId/tags/:tagId',
      'PUT /orgs/:orgId/locations/:locationId/widget-design/draft',
      'PUT /orgs/:orgId/locations/:locationId/widget-embed',
      'PUT /orgs/:orgId/locations/:locationId/zones/:zoneId',
      'PUT /orgs/:orgId/locations/:locationId/zones/:zoneId/overbooking',
      'PUT /orgs/:orgId/locations/:locationId/zones/order',
      'PUT /orgs/:orgId/marketing/settings',
      'PUT /orgs/:orgId/notification-templates/:key/:locale',
      'PUT /orgs/:orgId/offers/:offerId',
      'PUT /orgs/:orgId/optimizer/config',
      'PUT /orgs/:orgId/settings',
      'PUT /orgs/:orgId/sibling-links',
    ]);
  });

  it('every route declares an access rule', async () => {
    const undeclared = (await routes()).filter((r) => !r.rule).map((r) => r.route);
    expect(undeclared).toEqual([]);
  });

  it('only health checks, the browser configuration and error relay (block B26), the sign-in routes that precede a session, the public booking and manage routes (with the widget images and the embed frame policy, FEAT-021, and the guest change, FEAT-022; the menu files, FEAT-024; the gift card shop and the payment provider’s exchange call, FEAT-025 P2; the unsubscribe page, campaign button and image, FEAT-026) and the sign-up routes are public', async () => {
    const open = (await routes()).filter((r) => r.rule?.kind === 'public').map((r) => r.route);
    expect(open.sort()).toEqual([
      'GET /client-config',
      'GET /health',
      'GET /health/ready',
      'GET /manage/:token',
      'GET /manage/:token/availability',
      'GET /manage/:token/availability/month',
      'GET /manage/:token/review',
      'GET /onboarding/settings',
      'GET /public/book/:slug',
      'GET /public/book/:slug/availability',
      'GET /public/book/:slug/availability/month',
      'GET /public/book/:slug/experiences',
      'GET /public/book/:slug/images/:assetId',
      'GET /public/book/:slug/menus/:menuId',
      'GET /public/frame-policy/:slug',
      'GET /public/marketing/campaigns/:campaignId/image',
      'GET /public/marketing/click/:token',
      'GET /public/shop/:slug',
      'GET /public/shop/:slug/orders/:orderToken',
      'GET /public/unsubscribe/:token',
      'GET /public/vouchers/:token',
      'GET /public/vouchers/:token/image',
      'GET /public/vouchers/:token/qr.png',
      'POST /auth/email-code/request',
      'POST /auth/email-code/verify',
      'POST /auth/email-only/sign-in',
      'POST /auth/email/verify',
      'POST /auth/invitations/accept',
      'POST /auth/login',
      'POST /auth/password/forgot',
      'POST /auth/password/reset',
      'POST /integrations/cm/:token/inbound',
      'POST /integrations/cm/:token/status',
      'POST /integrations/messaging/:provider/webhook',
      'POST /integrations/pos/:connectionId/events',
      'POST /manage/:token/cancel',
      'POST /manage/:token/change',
      'POST /manage/:token/proposal/accept',
      'POST /manage/:token/review',
      'POST /monitoring/envelope',
      'POST /onboarding/registrations',
      'POST /onboarding/registrations/:registrationId/access-request',
      'POST /onboarding/registrations/:registrationId/provision',
      'POST /onboarding/registrations/:registrationId/verify',
      'POST /public/book/:slug/attempt-events',
      'POST /public/book/:slug/experience-events',
      'POST /public/book/:slug/gift-card-check',
      'POST /public/book/:slug/holds',
      'POST /public/book/:slug/reservations',
      'POST /public/payments/paynl/exchange',
      'POST /public/shop/:slug/orders',
      'POST /public/shop/:slug/orders/:orderToken/simulate',
      'POST /public/unsubscribe/:token',
    ]);
  });

  it('only the PIN-switch routes are reached with a trusted-device cookie', async () => {
    const device = (await routes()).filter((r) => r.rule?.kind === 'trusted_device').map((r) => r.route);
    expect(device.sort()).toEqual(['GET /auth/devices/:deviceId/staff', 'POST /auth/pin-switch']);
  });

  it('sensitive actions demand a step-up; setting the PIN demands a password session', async () => {
    const byRoute = new Map((await routes()).map((r) => [r.route, r.rule]));
    for (const route of ['PUT /auth/password', 'POST /auth/devices', 'DELETE /auth/devices/:deviceId']) {
      expect(byRoute.get(route), route).toMatchObject({ kind: 'session', stepUp: true });
    }
    expect(byRoute.get('PUT /auth/pin')).toMatchObject({ kind: 'session', passwordOnly: true });
  });

  it('session routes without a tenant scope stay under /auth and /me', async () => {
    for (const r of (await routes()).filter((x) => x.rule?.kind === 'session')) {
      expect(r.route, r.route).toMatch(/^[A-Z]+ \/(auth\/|me$)/);
    }
  });

  it('every permission-protected route is scoped by /orgs/:orgId, names a record whose scope is looked up, or is a console route', async () => {
    const protectedRoutes = (await routes()).filter((r) => r.rule?.kind === 'permission');
    expect(protectedRoutes.length).toBeGreaterThan(0);
    for (const r of protectedRoutes) {
      const rule = r.rule as Extract<AccessRule, { kind: 'permission' }>;
      if (rule.scopeFrom === 'membership') expect(r.route, r.route).toMatch(/\/:membershipId$/);
      else if (rule.platform) expect(r.route, r.route).toMatch(/^[A-Z]+ \/admin\//);
      else expect(r.route, r.route).toMatch(/^[A-Z]+ \/orgs\/:orgId(\/|$)/);
    }
  });

  it('console routes (blocks B27a, B27b, B28a, B34, B36; FEAT-025 DR-171 j) are platform routes under /admin; every write demands a step-up', async () => {
    const admin = (await routes()).filter((r) => r.route.includes(' /admin/'));
    // FEAT-025 (DR-171 j) adds the two payment-settings routes, FEAT-027 part 7 the five AI import routes.
    expect(admin.length).toBe(25);
    for (const r of admin) {
      expect(r.rule, r.route).toMatchObject({ kind: 'permission', platform: true });
      if (!r.route.startsWith('GET ')) expect(r.rule, r.route).toMatchObject({ stepUp: true });
    }
    for (const r of (await routes()).filter(
      (x) => x.rule?.kind === 'permission' && 'platform' in x.rule && x.rule.platform,
    )) {
      expect(r.route, r.route).toMatch(/^[A-Z]+ \/admin\//);
    }
  });

  it('the AI import console (FEAT-027) needs import.execute on a Guestit role; the switch needs step-up', async () => {
    const byRoute = new Map((await routes()).map((r) => [r.route, r.rule]));
    for (const route of ['usage', 'failed', 'templates', 'settings']) {
      expect(byRoute.get(`GET /admin/imports/${route}`)).toEqual({
        kind: 'permission',
        permission: 'import.execute',
        platform: true,
      });
    }
    expect(byRoute.get('PUT /admin/imports/settings')).toEqual({
      kind: 'permission',
      permission: 'import.execute',
      platform: true,
      stepUp: true,
    });
  });

  it('the SMS usage report (block B36) is a platform read with trial.convert, held only by platform_admin', async () => {
    const byRoute = new Map((await routes()).map((r) => [r.route, r.rule]));
    expect(byRoute.get('GET /admin/sms-usage')).toEqual({
      kind: 'permission',
      permission: 'trial.convert',
      platform: true,
    });
  });

  it('a location’s PAY. sales location routes money: only trial.convert on a platform role, the write with step-up (DR-171 j)', async () => {
    const byRoute = new Map((await routes()).map((r) => [r.route, r.rule]));
    expect(byRoute.get('GET /admin/locations/:locationId/payment-settings')).toEqual({
      kind: 'permission',
      permission: 'trial.convert',
      platform: true,
    });
    expect(byRoute.get('PUT /admin/locations/:locationId/payment-settings')).toEqual({
      kind: 'permission',
      permission: 'trial.convert',
      platform: true,
      stepUp: true,
    });
    // The restaurant's own shop switch stays giftcard.manage and cannot reach the sales location (strict body).
    expect(byRoute.get('PUT /orgs/:orgId/locations/:locationId/gift-card-shop')).toMatchObject({
      kind: 'permission',
      permission: 'giftcard.manage',
    });
  });

  it('only trial.convert converts a trial (block B28a)', async () => {
    const byRoute = new Map((await routes()).map((r) => [r.route, r.rule]));
    expect(byRoute.get('POST /admin/organisations/:orgId/convert')).toEqual({
      kind: 'permission',
      permission: 'trial.convert',
      platform: true,
      stepUp: true,
    });
  });

  it('in a read-only trial only the exports stay open; the organisation export needs guest.export and a step-up (block B28b)', async () => {
    const all = await routes();
    const open = all
      .filter((r) => r.rule?.kind === 'permission' && 'allowReadOnly' in r.rule && r.rule.allowReadOnly)
      .map((r) => r.route);
    expect(open).toEqual(['POST /orgs/:orgId/guests/:guestId/export']);
    expect(new Map(all.map((r) => [r.route, r.rule])).get('GET /orgs/:orgId/export')).toEqual({
      kind: 'permission',
      permission: 'guest.export',
      stepUp: true,
    });
  });

  it('POS connection routes (blocks B27b, B35) need integration.manage; changes demand a step-up', async () => {
    const pos = (await routes()).filter((r) => r.route.includes('/pos-connections') || r.route.includes('/pos-events'));
    expect(pos.map((r) => r.route.split(' ')[0]).sort()).toEqual(['DELETE', 'GET', 'GET', 'GET', 'POST', 'POST']);
    for (const r of pos) {
      expect(r.rule, r.route).toMatchObject({ kind: 'permission', permission: 'integration.manage' });
      if (!r.route.startsWith('GET ')) expect(r.rule, r.route).toMatchObject({ stepUp: true });
    }
  });

  it('every protected route declares a permission; the rest are public, device or own-session routes (block B06)', async () => {
    for (const r of await routes()) {
      expect(['public', 'trusted_device', 'session', 'permission'], r.route).toContain(r.rule?.kind);
      if (r.rule?.kind === 'permission') expect(r.rule.permission, r.route).toMatch(/^[a-z_]+\.[a-z_]+$/);
    }
  });

  it('mutations require location.manage, reads location.read; the list serves location grants', async () => {
    const byRoute = new Map((await routes()).map((r) => [r.route, r.rule]));
    expect(byRoute.get('GET /orgs/:orgId/locations')).toEqual({
      kind: 'permission',
      permission: 'location.read',
      perLocation: true,
    });
    expect(byRoute.get('GET /orgs/:orgId/locations/:locationId')).toEqual({
      kind: 'permission',
      permission: 'location.read',
    });
    for (const route of ['POST /orgs/:orgId/locations', 'PUT /orgs/:orgId/locations/:locationId']) {
      expect(byRoute.get(route), route).toEqual({ kind: 'permission', permission: 'location.manage' });
    }
  });

  it('shared gift card products (FEAT-025, DR-171 d) need giftcard.manage held for the whole organisation, not at a location', async () => {
    const shared = (await routes()).filter((r) => r.route.split(' ')[1]!.startsWith('/orgs/:orgId/gift-card-products'));
    expect(shared.map((r) => r.route).sort()).toEqual([
      'GET /orgs/:orgId/gift-card-products',
      'POST /orgs/:orgId/gift-card-products',
      'POST /orgs/:orgId/gift-card-products/:productId/archive',
      'PUT /orgs/:orgId/gift-card-products/:productId',
    ]);
    // No perLocation: a location grant does not reach an organisation route.
    for (const r of shared) expect(r.rule, r.route).toEqual({ kind: 'permission', permission: 'giftcard.manage' });
  });

  it('a location links its own reservation type to a shared package (FEAT-025, DR-174 h) with giftcard.manage at the location', async () => {
    const links = (await routes()).filter((r) => r.route.endsWith('/gift-card-products/:productId/reservation-type'));
    expect(links.map((r) => r.route).sort()).toEqual([
      'GET /orgs/:orgId/locations/:locationId/gift-card-products/:productId/reservation-type',
      'PUT /orgs/:orgId/locations/:locationId/gift-card-products/:productId/reservation-type',
    ]);
    for (const r of links) expect(r.rule, r.route).toEqual({ kind: 'permission', permission: 'giftcard.manage' });
  });

  it('gift card images (FEAT-025, DR-174 a) need giftcard.manage; the widget images and design keep settings.modify', async () => {
    const all = await routes();
    const images = all.filter((r) =>
      r.route.split(' ')[1]!.startsWith('/orgs/:orgId/locations/:locationId/gift-card-images'),
    );
    expect(images.map((r) => r.route).sort()).toEqual([
      'GET /orgs/:orgId/locations/:locationId/gift-card-images',
      'GET /orgs/:orgId/locations/:locationId/gift-card-images/:assetId/content',
      'POST /orgs/:orgId/locations/:locationId/gift-card-images',
    ]);
    for (const r of images) expect(r.rule, r.route).toEqual({ kind: 'permission', permission: 'giftcard.manage' });
    // settings.modify is not widened: the widget's own routes still need it, and nothing else.
    const widget = all.filter((r) => /^\/orgs\/:orgId\/locations\/:locationId\/widget-/.test(r.route.split(' ')[1]!));
    expect(widget.length).toBeGreaterThan(0);
    for (const r of widget)
      expect(r.rule, r.route).toMatchObject({ kind: 'permission', permission: 'settings.modify' });
  });

  it('marketing (FEAT-026; DR-165, DR-175): reading needs marketing.read, writing marketing.edit, approving and cancelling marketing.send, the organisation settings marketing.settings', async () => {
    const all = await routes();
    const rule = (route: string) => all.find((r) => r.route === route)?.rule;
    const L = '/orgs/:orgId/locations/:locationId/marketing';
    const expected: Record<string, string> = {
      [`GET ${L}/audiences`]: 'marketing.read',
      [`POST ${L}/audiences/preview`]: 'marketing.read',
      [`GET ${L}/campaigns`]: 'marketing.read',
      [`GET ${L}/campaigns/:campaignId`]: 'marketing.read',
      [`GET ${L}/campaigns/:campaignId/image`]: 'marketing.read',
      [`GET ${L}/campaigns/:campaignId/preview`]: 'marketing.read',
      [`GET ${L}/campaigns/:campaignId/preview/page`]: 'marketing.read',
      [`GET ${L}/campaigns/:campaignId/results`]: 'marketing.read',
      // P3 (DR-177): automations — read, edit (switching on asks marketing.send inside), approve with send.
      [`GET ${L}/automations`]: 'marketing.read',
      [`GET ${L}/automations/:kind/preview`]: 'marketing.read',
      [`GET ${L}/automations/:kind/results`]: 'marketing.read',
      [`PUT ${L}/automations/:kind`]: 'marketing.edit',
      [`POST ${L}/automations/:kind/enable`]: 'marketing.edit',
      [`POST ${L}/automations/:kind/disable`]: 'marketing.edit',
      [`POST ${L}/automations/:kind/approve`]: 'marketing.send',
      [`GET ${L}/settings`]: 'marketing.read',
      // FEAT-026 P2 (DR-176): the SMS budget is a setting; the test number is the staff member's own.
      [`GET ${L}/sms`]: 'marketing.read',
      [`PUT ${L}/sms`]: 'marketing.settings',
      [`PUT ${L}/sms/test-number`]: 'marketing.edit',
      [`POST ${L}/audiences`]: 'marketing.edit',
      [`PUT ${L}/audiences/:audienceId`]: 'marketing.edit',
      [`POST ${L}/audiences/:audienceId/archive`]: 'marketing.edit',
      [`POST ${L}/campaigns`]: 'marketing.edit',
      [`PUT ${L}/campaigns/:campaignId`]: 'marketing.edit',
      [`POST ${L}/campaigns/:campaignId/test`]: 'marketing.edit',
      // marketing.edit at the door; the service schedules with marketing.send or submits for approval.
      [`POST ${L}/campaigns/:campaignId/schedule`]: 'marketing.edit',
      [`GET ${L}/images`]: 'marketing.edit',
      [`GET ${L}/images/:assetId/content`]: 'marketing.edit',
      [`POST ${L}/images`]: 'marketing.edit',
      [`POST ${L}/campaigns/:campaignId/approve`]: 'marketing.send',
      [`POST ${L}/campaigns/:campaignId/cancel`]: 'marketing.send',
      'GET /orgs/:orgId/marketing/settings': 'marketing.settings',
      'PUT /orgs/:orgId/marketing/settings': 'marketing.settings',
      'POST /orgs/:orgId/marketing/settings/verify': 'marketing.settings',
    };
    const marketing = all.filter((r) => /\/marketing(\/|$)/.test(r.route.split(' ')[1]!) && r.rule?.kind !== 'public');
    expect(marketing.map((r) => r.route).sort()).toEqual(Object.keys(expected).sort());
    for (const [route, permission] of Object.entries(expected)) {
      expect(rule(route), route).toEqual({ kind: 'permission', permission });
    }
  });

  it('inviting and revoking need user.manage and a step-up (block B06)', async () => {
    const byRoute = new Map((await routes()).map((r) => [r.route, r.rule]));
    expect(byRoute.get('POST /orgs/:orgId/users/invite')).toEqual({
      kind: 'permission',
      permission: 'user.manage',
      stepUp: true,
      perLocation: true,
    });
    expect(byRoute.get('DELETE /memberships/:membershipId')).toEqual({
      kind: 'permission',
      permission: 'user.manage',
      stepUp: true,
      scopeFrom: 'membership',
    });
  });
});
