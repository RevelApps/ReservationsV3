import { describe, expect, it } from 'vitest';
import {
  AvailabilityMonthQuery,
  AvailabilityQuery,
  CreateGiftCardProductRequest,
  CreateLocationRequest,
  CreateReservationRequest,
  DayAvailability,
  ErrorEnvelope,
  GIFT_CARD_LIMITS,
  GiftCardListQuery,
  GiftCardReport,
  HealthResponse,
  IanaTimeZone,
  IdempotencyKey,
  JobScope,
  LoginRequest,
  LookupGiftCardRequest,
  PinSwitchRequest,
  PublicReservationRequest,
  PublicVoucher,
  ReadinessResponse,
  RequestId,
  SetPinRequest,
  TrustDeviceRequest,
  UpdateGiftCardProductRequest,
  UpdateLocationRequest,
  UpdateReservationRequest,
  voucherTokenFromInput,
} from './index.ts';
import {
  GiftCardPaidWith,
  GiftCardPaymentMethod,
  GiftCardProductTypeLink,
  UpdateGiftCardProductTypeLinkRequest,
} from './gift-cards/gift-cards.ts';
import {
  CreateGiftCardOrderRequest,
  GIFT_CARD_ORDER_TOKEN_PATTERN,
  GIFT_CARD_SHOP,
  GiftCardShopSettings,
  LocationPaymentSettings,
  PAYNL_SERVICE_ID_PATTERN,
  PublicGiftCardOrder,
  PublicGiftCardOrderStatus,
  RefundGiftCardRequest,
  SimulateGiftCardPaymentRequest,
  UpdateGiftCardShopRequest,
  UpdateLocationPaymentSettingsRequest,
} from './gift-cards/shop.ts';
import { buildOpenApiDocument } from './openapi/registry.ts';
import { ChangeHours, LocationSettings, UpdateLocationSettingsRequest } from './settings/settings.ts';
import { ManageView, PublicLocation } from './public/public-booking.ts';
import { ReservationQuery } from './reservations/reservation.ts';
import { ReservationTypeCountsQuery } from './reservations/reservation-types.ts';

describe('contracts smoke', () => {
  it('accepts a valid health response and rejects an empty commit SHA', () => {
    expect(HealthResponse.safeParse({ status: 'ok', version: '0.1.0', commitSha: 'abc1234' }).success).toBe(true);
    expect(HealthResponse.safeParse({ status: 'ok', version: '0.1.0', commitSha: '' }).success).toBe(false);
  });

  it('only knows the documented readiness states', () => {
    expect(ReadinessResponse.safeParse({ status: 'ready', checks: { database: 'up' } }).success).toBe(true);
    expect(ReadinessResponse.safeParse({ status: 'degraded', checks: { database: 'up' } }).success).toBe(false);
  });

  it('enforces the error envelope types from API-CONTRACT.md', () => {
    const ok = { error: { type: 'conflict', code: 'CAPACITY_CHANGED', message: 'x' } };
    expect(ErrorEnvelope.safeParse(ok).success).toBe(true);
    expect(ErrorEnvelope.safeParse({ error: { ...ok.error, type: 'teapot' } }).success).toBe(false);
  });

  it('generates an OpenAPI 3.1 document with the health, auth, location, membership, guest, service and floor routes', () => {
    const doc = buildOpenApiDocument('0.0.0-test');
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths ?? {}).sort()).toEqual([
      '/admin/external-links',
      '/admin/external-links/{externalLinkId}/reject',
      '/admin/external-links/{externalLinkId}/unlink',
      '/admin/external-links/{externalLinkId}/verify',
      '/admin/external-records',
      '/admin/imports/failed',
      '/admin/imports/settings',
      '/admin/imports/templates',
      '/admin/imports/usage',
      '/admin/locations',
      '/admin/locations/{locationId}/payment-settings',
      '/admin/organisations',
      '/admin/organisations/from-external',
      '/admin/organisations/{orgId}/convert',
      '/admin/pos-connections',
      '/admin/sms-usage',
      '/admin/support-access',
      '/admin/support-access/mine',
      '/admin/support-access/{supportAccessId}/end',
      '/admin/support-access/{supportAccessId}/revoke',
      '/auth/devices',
      '/auth/devices/{deviceId}',
      '/auth/devices/{deviceId}/staff',
      '/auth/email-code/request',
      '/auth/email-code/verify',
      '/auth/email-only/sign-in',
      '/auth/email/verify',
      '/auth/invitations/accept',
      '/auth/locale',
      '/auth/login',
      '/auth/logout',
      '/auth/password',
      '/auth/password/forgot',
      '/auth/password/reset',
      '/auth/pin',
      '/auth/pin-switch',
      '/auth/sessions',
      '/auth/sessions/{sessionId}',
      '/auth/step-up',
      '/auth/step-up/email-code/request',
      '/auth/step-up/email-code/verify',
      '/client-config',
      '/health',
      '/health/ready',
      '/integrations/cm/{token}/inbound',
      '/integrations/cm/{token}/status',
      '/integrations/messaging/{provider}/webhook',
      '/integrations/pos/{posConnectionId}/events',
      '/manage/{token}',
      '/manage/{token}/availability',
      '/manage/{token}/availability/month',
      '/manage/{token}/cancel',
      '/manage/{token}/change',
      '/manage/{token}/proposal/accept',
      '/manage/{token}/review',
      '/me',
      '/memberships/{membershipId}',
      '/monitoring/envelope',
      '/onboarding/registrations',
      '/onboarding/registrations/{registrationId}/access-request',
      '/onboarding/registrations/{registrationId}/provision',
      '/onboarding/registrations/{registrationId}/verify',
      '/onboarding/settings',
      '/orgs/{orgId}/audit',
      '/orgs/{orgId}/export',
      '/orgs/{orgId}/gift-card-products',
      '/orgs/{orgId}/gift-card-products/{productId}',
      '/orgs/{orgId}/gift-card-products/{productId}/archive',
      '/orgs/{orgId}/guest-merges/{mergeId}/undo',
      '/orgs/{orgId}/guests',
      '/orgs/{orgId}/guests/{guestId}',
      '/orgs/{orgId}/guests/{guestId}/anonymise',
      '/orgs/{orgId}/guests/{guestId}/consent-events',
      '/orgs/{orgId}/guests/{guestId}/export',
      '/orgs/{orgId}/guests/{guestId}/invoice-details',
      '/orgs/{orgId}/guests/{guestId}/merge',
      '/orgs/{orgId}/locations',
      '/orgs/{orgId}/locations/{locationId}',
      '/orgs/{orgId}/locations/{locationId}/activity',
      '/orgs/{orgId}/locations/{locationId}/activity/people',
      '/orgs/{orgId}/locations/{locationId}/assignments/feasible',
      '/orgs/{orgId}/locations/{locationId}/assignments/feasible-draft',
      '/orgs/{orgId}/locations/{locationId}/assignments/plan',
      '/orgs/{orgId}/locations/{locationId}/assignments/plan/apply',
      '/orgs/{orgId}/locations/{locationId}/assignments/recommendations',
      '/orgs/{orgId}/locations/{locationId}/assignments/recommendations/ignore',
      '/orgs/{orgId}/locations/{locationId}/assignments/{assignmentId}/explain',
      '/orgs/{orgId}/locations/{locationId}/assignments/{assignmentId}/lock',
      '/orgs/{orgId}/locations/{locationId}/assignments/{assignmentId}/unlock',
      '/orgs/{orgId}/locations/{locationId}/attachments/{attachmentId}',
      '/orgs/{orgId}/locations/{locationId}/attachments/{attachmentId}/content',
      '/orgs/{orgId}/locations/{locationId}/attachments/{attachmentId}/link',
      '/orgs/{orgId}/locations/{locationId}/availability',
      '/orgs/{orgId}/locations/{locationId}/availability/month',
      '/orgs/{orgId}/locations/{locationId}/booking-experiences',
      '/orgs/{orgId}/locations/{locationId}/booking-experiences/{experienceId}',
      '/orgs/{orgId}/locations/{locationId}/booking-experiences/{experienceId}/activate',
      '/orgs/{orgId}/locations/{locationId}/booking-experiences/{experienceId}/pause',
      '/orgs/{orgId}/locations/{locationId}/capacity-settings',
      '/orgs/{orgId}/locations/{locationId}/day-strip',
      '/orgs/{orgId}/locations/{locationId}/day-summary',
      '/orgs/{orgId}/locations/{locationId}/floor',
      '/orgs/{orgId}/locations/{locationId}/floor-plan',
      '/orgs/{orgId}/locations/{locationId}/floor-plan/import/preview',
      '/orgs/{orgId}/locations/{locationId}/gift-card-images',
      '/orgs/{orgId}/locations/{locationId}/gift-card-images/{assetId}/content',
      '/orgs/{orgId}/locations/{locationId}/gift-card-products',
      '/orgs/{orgId}/locations/{locationId}/gift-card-products/{productId}',
      '/orgs/{orgId}/locations/{locationId}/gift-card-products/{productId}/archive',
      '/orgs/{orgId}/locations/{locationId}/gift-card-products/{productId}/reservation-type',
      '/orgs/{orgId}/locations/{locationId}/gift-card-shop',
      '/orgs/{orgId}/locations/{locationId}/gift-cards',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/lookup',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}/cancel',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}/claims/{claimId}/release',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}/extend',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}/redemptions',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}/refund',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}/reversals',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}/voucher-email',
      '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}/voucher.pdf',
      '/orgs/{orgId}/locations/{locationId}/holds',
      '/orgs/{orgId}/locations/{locationId}/holds/{holdId}',
      '/orgs/{orgId}/locations/{locationId}/imports',
      '/orgs/{orgId}/locations/{locationId}/imports/templates',
      '/orgs/{orgId}/locations/{locationId}/imports/templates/{templateId}/retire',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/analyze',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/cancel',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/commit',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/dry-run',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/exceptions',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/extract',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/map',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/overbooking',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/report',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/resolve',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/resume',
      '/orgs/{orgId}/locations/{locationId}/imports/{importId}/rollback',
      '/orgs/{orgId}/locations/{locationId}/integrations/google',
      '/orgs/{orgId}/locations/{locationId}/integrations/google/reachability',
      '/orgs/{orgId}/locations/{locationId}/marketing/audiences',
      '/orgs/{orgId}/locations/{locationId}/marketing/audiences/preview',
      '/orgs/{orgId}/locations/{locationId}/marketing/audiences/{audienceId}',
      '/orgs/{orgId}/locations/{locationId}/marketing/audiences/{audienceId}/archive',
      '/orgs/{orgId}/locations/{locationId}/marketing/automations',
      '/orgs/{orgId}/locations/{locationId}/marketing/automations/{kind}',
      '/orgs/{orgId}/locations/{locationId}/marketing/automations/{kind}/approve',
      '/orgs/{orgId}/locations/{locationId}/marketing/automations/{kind}/disable',
      '/orgs/{orgId}/locations/{locationId}/marketing/automations/{kind}/enable',
      '/orgs/{orgId}/locations/{locationId}/marketing/automations/{kind}/preview',
      '/orgs/{orgId}/locations/{locationId}/marketing/automations/{kind}/results',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns/{campaignId}',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns/{campaignId}/approve',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns/{campaignId}/cancel',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns/{campaignId}/image',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns/{campaignId}/preview',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns/{campaignId}/preview/page',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns/{campaignId}/results',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns/{campaignId}/schedule',
      '/orgs/{orgId}/locations/{locationId}/marketing/campaigns/{campaignId}/test',
      '/orgs/{orgId}/locations/{locationId}/marketing/images',
      '/orgs/{orgId}/locations/{locationId}/marketing/images/{assetId}/content',
      '/orgs/{orgId}/locations/{locationId}/marketing/settings',
      '/orgs/{orgId}/locations/{locationId}/marketing/sms',
      '/orgs/{orgId}/locations/{locationId}/marketing/sms/test-number',
      '/orgs/{orgId}/locations/{locationId}/menus',
      '/orgs/{orgId}/locations/{locationId}/menus/order',
      '/orgs/{orgId}/locations/{locationId}/menus/{menuId}',
      '/orgs/{orgId}/locations/{locationId}/menus/{menuId}/file',
      '/orgs/{orgId}/locations/{locationId}/messages',
      '/orgs/{orgId}/locations/{locationId}/messages/{guestId}',
      '/orgs/{orgId}/locations/{locationId}/messages/{guestId}/archive',
      '/orgs/{orgId}/locations/{locationId}/messages/{guestId}/read',
      '/orgs/{orgId}/locations/{locationId}/messages/{guestId}/reply',
      '/orgs/{orgId}/locations/{locationId}/notification-templates',
      '/orgs/{orgId}/locations/{locationId}/notification-templates/{key}/{locale}',
      '/orgs/{orgId}/locations/{locationId}/notifications',
      '/orgs/{orgId}/locations/{locationId}/offers',
      '/orgs/{orgId}/locations/{locationId}/offers/{offerId}',
      '/orgs/{orgId}/locations/{locationId}/offers/{offerId}/state',
      '/orgs/{orgId}/locations/{locationId}/operational-day',
      '/orgs/{orgId}/locations/{locationId}/optimizer/config',
      '/orgs/{orgId}/locations/{locationId}/optimizer/decisions',
      '/orgs/{orgId}/locations/{locationId}/phases',
      '/orgs/{orgId}/locations/{locationId}/phases/order',
      '/orgs/{orgId}/locations/{locationId}/phases/{phaseId}',
      '/orgs/{orgId}/locations/{locationId}/pos-connections',
      '/orgs/{orgId}/locations/{locationId}/pos-connections/{posConnectionId}',
      '/orgs/{orgId}/locations/{locationId}/pos-connections/{posConnectionId}/secret',
      '/orgs/{orgId}/locations/{locationId}/pos-events',
      '/orgs/{orgId}/locations/{locationId}/predictions',
      '/orgs/{orgId}/locations/{locationId}/reports/advice',
      '/orgs/{orgId}/locations/{locationId}/reports/advice/summary',
      '/orgs/{orgId}/locations/{locationId}/reports/booking-analysis',
      '/orgs/{orgId}/locations/{locationId}/reports/booking-experiences',
      '/orgs/{orgId}/locations/{locationId}/reports/channels',
      '/orgs/{orgId}/locations/{locationId}/reports/gift-cards',
      '/orgs/{orgId}/locations/{locationId}/reports/optimizer',
      '/orgs/{orgId}/locations/{locationId}/reports/reservation-types',
      '/orgs/{orgId}/locations/{locationId}/reports/summary',
      '/orgs/{orgId}/locations/{locationId}/reservation-types',
      '/orgs/{orgId}/locations/{locationId}/reservation-types/order',
      '/orgs/{orgId}/locations/{locationId}/reservation-types/{reservationTypeId}',
      '/orgs/{orgId}/locations/{locationId}/reservations',
      '/orgs/{orgId}/locations/{locationId}/reservations/guest/{guestId}',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/agreements',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/agreements/{agreementId}/remove',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/agreements/{agreementId}/use',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/attachments',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/cancel',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/confirm',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/delete',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/gift-card',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/no-show',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/option',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/phase',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/proposal',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/redemptions',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/redemptions/{redemptionId}/reverse',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/reminder',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/resend-confirmation',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/restore',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/swap',
      '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/visit',
      '/orgs/{orgId}/locations/{locationId}/reviews',
      '/orgs/{orgId}/locations/{locationId}/reviews/{reviewId}/reply',
      '/orgs/{orgId}/locations/{locationId}/service-exceptions',
      '/orgs/{orgId}/locations/{locationId}/service-exceptions/{exceptionId}',
      '/orgs/{orgId}/locations/{locationId}/service-settings',
      '/orgs/{orgId}/locations/{locationId}/services',
      '/orgs/{orgId}/locations/{locationId}/services/{serviceId}',
      '/orgs/{orgId}/locations/{locationId}/settings',
      '/orgs/{orgId}/locations/{locationId}/setup-steps',
      '/orgs/{orgId}/locations/{locationId}/setup-steps/{step}/done',
      '/orgs/{orgId}/locations/{locationId}/staff',
      '/orgs/{orgId}/locations/{locationId}/staff/{membershipId}/active',
      '/orgs/{orgId}/locations/{locationId}/staff/{membershipId}/permissions',
      '/orgs/{orgId}/locations/{locationId}/staff/{membershipId}/pin',
      '/orgs/{orgId}/locations/{locationId}/staff/{membershipId}/role',
      '/orgs/{orgId}/locations/{locationId}/table-blocks',
      '/orgs/{orgId}/locations/{locationId}/table-blocks/{blockId}',
      '/orgs/{orgId}/locations/{locationId}/table-combinations',
      '/orgs/{orgId}/locations/{locationId}/table-combinations/{combinationId}',
      '/orgs/{orgId}/locations/{locationId}/tables',
      '/orgs/{orgId}/locations/{locationId}/tables/{tableId}',
      '/orgs/{orgId}/locations/{locationId}/tags',
      '/orgs/{orgId}/locations/{locationId}/tags/{tagId}',
      '/orgs/{orgId}/locations/{locationId}/today',
      '/orgs/{orgId}/locations/{locationId}/waitlist',
      '/orgs/{orgId}/locations/{locationId}/waitlist/{entryId}',
      '/orgs/{orgId}/locations/{locationId}/waitlist/{entryId}/answer',
      '/orgs/{orgId}/locations/{locationId}/waitlist/{entryId}/convert',
      '/orgs/{orgId}/locations/{locationId}/waitlist/{entryId}/offer',
      '/orgs/{orgId}/locations/{locationId}/waitlist/{entryId}/remove',
      '/orgs/{orgId}/locations/{locationId}/walk-ins',
      '/orgs/{orgId}/locations/{locationId}/walk-ins/options',
      '/orgs/{orgId}/locations/{locationId}/widget-assets',
      '/orgs/{orgId}/locations/{locationId}/widget-assets/{assetId}/content',
      '/orgs/{orgId}/locations/{locationId}/widget-design',
      '/orgs/{orgId}/locations/{locationId}/widget-design/draft',
      '/orgs/{orgId}/locations/{locationId}/widget-design/email-preview',
      '/orgs/{orgId}/locations/{locationId}/widget-design/email-preview/page',
      '/orgs/{orgId}/locations/{locationId}/widget-design/publish',
      '/orgs/{orgId}/locations/{locationId}/widget-design/restore',
      '/orgs/{orgId}/locations/{locationId}/widget-embed',
      '/orgs/{orgId}/locations/{locationId}/zone-removals/{removalId}/undo',
      '/orgs/{orgId}/locations/{locationId}/zones',
      '/orgs/{orgId}/locations/{locationId}/zones/order',
      '/orgs/{orgId}/locations/{locationId}/zones/{zoneId}',
      '/orgs/{orgId}/locations/{locationId}/zones/{zoneId}/overbooking',
      '/orgs/{orgId}/locations/{locationId}/zones/{zoneId}/removal',
      '/orgs/{orgId}/marketing/settings',
      '/orgs/{orgId}/marketing/settings/verify',
      '/orgs/{orgId}/notification-templates',
      '/orgs/{orgId}/notification-templates/{key}/{locale}',
      '/orgs/{orgId}/offers',
      '/orgs/{orgId}/offers/{offerId}',
      '/orgs/{orgId}/optimizer/config',
      '/orgs/{orgId}/reports/gift-cards',
      '/orgs/{orgId}/reports/summary',
      '/orgs/{orgId}/reservations',
      '/orgs/{orgId}/reservations/week',
      '/orgs/{orgId}/settings',
      '/orgs/{orgId}/sibling-links',
      '/orgs/{orgId}/users/invite',
      '/public/book/{slug}',
      '/public/book/{slug}/attempt-events',
      '/public/book/{slug}/availability',
      '/public/book/{slug}/availability/month',
      '/public/book/{slug}/experience-events',
      '/public/book/{slug}/experiences',
      '/public/book/{slug}/gift-card-check',
      '/public/book/{slug}/holds',
      '/public/book/{slug}/images/{assetId}',
      '/public/book/{slug}/menus/{menuId}',
      '/public/book/{slug}/reservations',
      '/public/frame-policy/{slug}',
      '/public/marketing/campaigns/{campaignId}/image',
      '/public/marketing/click/{token}',
      '/public/payments/paynl/exchange',
      '/public/shop/{slug}',
      '/public/shop/{slug}/orders',
      '/public/shop/{slug}/orders/{orderToken}',
      '/public/shop/{slug}/orders/{orderToken}/simulate',
      '/public/unsubscribe/{token}',
      '/public/vouchers/{token}',
      '/public/vouchers/{token}/image',
      '/public/vouchers/{token}/qr.png',
    ]);
    expect(doc.paths?.['/health/ready']?.get?.responses).toHaveProperty('503');
  });

  it('declares X-Request-Id on every response of every operation', () => {
    const doc = buildOpenApiDocument('0.0.0-test');
    type Operation = { responses: Record<string, { headers?: object }> };
    const responses = Object.values(doc.paths ?? {}).flatMap((item) =>
      Object.values(item as Record<string, Operation>).flatMap((operation) => Object.values(operation.responses)),
    );
    expect(responses.length).toBeGreaterThan(60);
    for (const response of responses) expect(response.headers).toHaveProperty('X-Request-Id');
    expect(doc.components?.headers).toHaveProperty('RequestId');
  });

  it('accepts safe request ids and rejects unsafe ones', () => {
    for (const id of ['0f8fad5b-d9cb-469f-a165-70867728950e', '01J9ZQ4X7C8V5N2M3K4J5H6G7F', 'trace.abc:123_x']) {
      expect(RequestId.safeParse(id).success, id).toBe(true);
    }
    for (const id of [
      '',
      'short',
      'a'.repeat(129),
      'has space here',
      'line\nbreak-injected',
      '<script>alert</script>',
    ]) {
      expect(RequestId.safeParse(id).success, id).toBe(false);
    }
  });

  it('requires an Idempotency-Key on every tenant mutation and declares 404 on every scoped operation (block B04)', () => {
    const doc = buildOpenApiDocument('0.0.0-test');
    for (const [path, item] of Object.entries(doc.paths ?? {})) {
      for (const [method, operation] of Object.entries(item as Record<string, Record<string, unknown>>)) {
        const params = JSON.stringify(operation.parameters ?? []);
        const responses = operation.responses as Record<string, unknown>;
        // Auth routes take no Idempotency-Key (register DR-42), nor do the sign-up routes (block B28a; ADR 0017).
        // Nor the signed intakes (blocks B35, B36): the event id makes a repeated delivery harmless.
        // Nor the browser's error relay (block B26, DR-108 c): it changes no data.
        // Nor the payment provider's exchange call (FEAT-025 P2; ADR 0020): the status is asked from the provider
        // and the order's state makes a repeat harmless.
        // Nor the one-click unsubscribe (FEAT-026; RFC 8058): mail clients send none, and a repeat records nothing.
        if (
          method !== 'get' &&
          !path.startsWith('/auth/') &&
          !path.startsWith('/onboarding/') &&
          !path.startsWith('/integrations/') &&
          path !== '/monitoring/envelope' &&
          path !== '/public/payments/paynl/exchange' &&
          path !== '/public/unsubscribe/{token}'
        )
          expect(params, `${method} ${path}`).toContain('IdempotencyKey');
        else expect(params, `${method} ${path}`).not.toContain('IdempotencyKey');
        if (path.startsWith('/orgs/')) {
          expect(Object.keys(responses), `${method} ${path}`).toEqual(expect.arrayContaining(['401', '403', '404']));
        }
      }
    }
  });

  it('every signed-in mutation declares the CSRF header; the pre-session and public routes do not (blocks B05, B06, B15)', () => {
    const doc = buildOpenApiDocument('0.0.0-test');
    // No session at all: the public booking and manage routes (block B15).
    const preSession = [
      '/public/book/{slug}/holds',
      '/public/book/{slug}/reservations',
      '/public/book/{slug}/experience-events',
      '/public/book/{slug}/attempt-events',
      '/public/book/{slug}/gift-card-check',
      '/manage/{token}/cancel',
      '/manage/{token}/change',
      '/manage/{token}/proposal/accept',
      '/manage/{token}/review',
      '/auth/login',
      '/auth/email-code/request',
      '/auth/email-code/verify',
      // Demo switch (DR-195): a pre-session sign-in like the code's.
      '/auth/email-only/sign-in',
      '/auth/password/forgot',
      '/auth/password/reset',
      '/auth/email/verify',
      '/auth/pin-switch',
      '/auth/invitations/accept',
      // Self-registration (block B28a).
      '/onboarding/registrations',
      '/onboarding/registrations/{registrationId}/verify',
      '/onboarding/registrations/{registrationId}/access-request',
      '/onboarding/registrations/{registrationId}/provision',
      // The signed intakes (blocks B35, B36).
      '/integrations/pos/{posConnectionId}/events',
      '/integrations/cm/{token}/inbound',
      '/integrations/cm/{token}/status',
      '/integrations/messaging/{provider}/webhook',
      // The browser's error relay (block B26, DR-108 c): public, changes no data.
      '/monitoring/envelope',
      // The online shop and the payment provider's exchange call (FEAT-025 P2; ADR 0020).
      '/public/shop/{slug}/orders',
      '/public/shop/{slug}/orders/{orderToken}/simulate',
      '/public/payments/paynl/exchange',
      // The one-click unsubscribe (FEAT-026; RFC 8058).
      '/public/unsubscribe/{token}',
    ];
    for (const [path, item] of Object.entries(doc.paths ?? {})) {
      for (const [method, operation] of Object.entries(item as Record<string, Record<string, unknown>>)) {
        if (method === 'get') continue;
        const params = JSON.stringify(operation.parameters ?? []);
        if (preSession.includes(path)) expect(params, `${method} ${path}`).not.toContain('CsrfToken');
        else expect(params, `${method} ${path}`).toContain('CsrfToken');
      }
    }
    expect(doc.components?.securitySchemes).toHaveProperty('session');
  });

  it('auth bodies are strict; a PIN is exactly six digits (block B05)', () => {
    expect(LoginRequest.safeParse({ email: 'a@b.nl', password: 'x' }).success).toBe(true);
    expect(LoginRequest.safeParse({ email: 'a@b.nl', password: 'x', remember: true }).success).toBe(false);
    for (const pin of ['123456', '000000']) expect(SetPinRequest.safeParse({ pin }).success, pin).toBe(true);
    for (const pin of ['12345', '1234567', '12345a', ' 123456', '١٢٣٤٥٦']) {
      expect(SetPinRequest.safeParse({ pin }).success, pin).toBe(false);
    }
    const userId = '0192f0a0-0000-7000-8000-00000000000a';
    expect(PinSwitchRequest.safeParse({ userId, pin: '123456' }).success).toBe(true);
    expect(PinSwitchRequest.safeParse({ userId, pin: '123456', deviceId: userId }).success).toBe(false);
    const trust = { organisationId: userId, locationId: userId, label: 'Host stand' };
    expect(TrustDeviceRequest.safeParse(trust).success).toBe(true);
    expect(TrustDeviceRequest.safeParse({ ...trust, trustedBy: userId }).success).toBe(false);
  });

  it('location bodies refuse fields the client may not set (block B04)', () => {
    const body = {
      name: 'De Haven',
      slug: 'haarlem',
      publicSlug: 'de-haven',
      timezone: 'Europe/Amsterdam',
      address: { town: 'Haarlem', country: 'NL' },
    };
    expect(CreateLocationRequest.safeParse(body).success).toBe(true);
    for (const extra of [{ organisationId: 'x' }, { id: 'x' }, { version: 2 }]) {
      expect(CreateLocationRequest.safeParse({ ...body, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(UpdateLocationRequest.safeParse(body).success).toBe(false);
    expect(UpdateLocationRequest.safeParse({ ...body, version: 1 }).success).toBe(true);
  });

  it('knows IANA zones, idempotency keys and job scopes (block B04)', () => {
    for (const zone of ['Europe/Amsterdam', 'UTC', 'America/Argentina/Buenos_Aires']) {
      expect(IanaTimeZone.safeParse(zone).success, zone).toBe(true);
    }
    for (const zone of ['Mars/Base', 'CET', '+01:00', '', 'Europe/Amsterdam ']) {
      expect(IanaTimeZone.safeParse(zone).success, zone).toBe(false);
    }
    expect(IdempotencyKey.safeParse('order-1234').success).toBe(true);
    expect(IdempotencyKey.safeParse('short').success).toBe(false);
    expect(JobScope.safeParse({ organisationId: '0192f0a0-0000-7000-8000-00000000000a' }).success).toBe(true);
    expect(JobScope.safeParse({}).success).toBe(false);
    expect(JobScope.safeParse({ organisationId: '0192f0a0-0000-7000-8000-00000000000a', all: true }).success).toBe(
      false,
    );
  });

  it('availability is indicative by contract; its queries are strict (block B14, acceptance 5)', () => {
    expect(AvailabilityQuery.parse({ date: '2026-09-22', pax: '4', channel: 'online' })).toEqual({
      date: '2026-09-22',
      pax: 4,
      channel: 'online',
    });
    expect(AvailabilityQuery.safeParse({ date: '2026-09-22', pax: '0', channel: 'online' }).success).toBe(false);
    expect(AvailabilityQuery.safeParse({ date: '2026-09-22', pax: '2', channel: 'online', guest: 'x' }).success).toBe(
      false,
    );
    expect(AvailabilityMonthQuery.safeParse({ month: '2026-13', pax: '2', channel: 'online' }).success).toBe(false);
    const day = {
      locationId: '0192f0a0-0000-7000-8000-00000000000a',
      date: '2026-09-22',
      partySize: 2,
      channel: 'online',
      status: 'bookable',
      partyRoute: 'book',
      slots: [],
      indicative: true,
      computedAt: '2026-09-20T10:00:00.000Z',
    };
    expect(DayAvailability.safeParse(day).success).toBe(true);
    expect(DayAvailability.safeParse({ ...day, indicative: false }).success).toBe(false);
  });

  it('reservation bodies are strict: no mass assignment of server-owned fields (block B15)', () => {
    const seat = { type: 'table', id: '0192f0a0-0000-7000-8000-00000000000a' };
    const body = { date: '2026-12-01', time: '19:00', partySize: 2, seat, channel: 'counter' };
    expect(CreateReservationRequest.safeParse(body).success).toBe(true);
    for (const extra of [
      { id: seat.id },
      { organisationId: seat.id },
      { locationId: seat.id },
      { version: 3 },
      { visitStatus: 'seated' },
      { manageTokenHash: 'x' },
      { phaseId: seat.id },
    ]) {
      expect(CreateReservationRequest.safeParse({ ...body, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(CreateReservationRequest.safeParse({ ...body, seat: { type: 'sofa', id: seat.id } }).success).toBe(false);
    // Block B22a: an offer is a client choice (validated by the server), the phase only goes through its own route.
    expect(CreateReservationRequest.safeParse({ ...body, offerId: seat.id }).success).toBe(true);
    expect(CreateReservationRequest.safeParse({ ...body, offerId: 'o1' }).success).toBe(false);
    // Block B29: the type is a client choice too (validated by the server against the location's types).
    expect(CreateReservationRequest.safeParse({ ...body, reservationTypeId: seat.id }).success).toBe(true);
    expect(CreateReservationRequest.safeParse({ ...body, reservationTypeId: null }).success).toBe(true);
    expect(CreateReservationRequest.safeParse({ ...body, reservationTypeId: 'lunch' }).success).toBe(false);
    expect(UpdateReservationRequest.safeParse({ patch: { partySize: 3 } }).success).toBe(false);
    expect(UpdateReservationRequest.safeParse({ version: 1, patch: { partySize: 3 } }).success).toBe(true);
    expect(UpdateReservationRequest.safeParse({ version: 1, patch: { bookingStatus: 'confirmed' } }).success).toBe(
      false,
    );
    const guest = { name: 'An', email: 'an@example.nl' };
    const booking = { date: '2026-12-01', time: '19:00', partySize: 2, language: 'nl', guest };
    expect(PublicReservationRequest.safeParse(booking).success).toBe(true);
    for (const extra of [{ channel: 'counter' }, { seatId: seat.id }, { source: 'phone' }, { override: {} }]) {
      expect(PublicReservationRequest.safeParse({ ...booking, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(PublicReservationRequest.safeParse({ ...booking, guest: { name: 'An' } }).success).toBe(false);
  });
  it('ZC item 1: the guest sees only the late-cancel warning, never the mark or the counter', () => {
    expect(Object.keys(ManageView.shape)).toContain('lateCancel');
    const manage = JSON.stringify(buildOpenApiDocument('0.0.0-test').components?.schemas?.ManageView);
    expect(manage).not.toMatch(/cancelledLate|lateCancellations/);
    expect(Object.keys(ManageView.shape.reservation.shape)).not.toContain('cancelledLate');
  });

  it('ZC item 6: the guest sees only the proposed date and time, nothing of the staff side', () => {
    const proposal = ManageView.shape.proposal.unwrap().unwrap();
    expect(Object.keys(proposal.shape).sort()).toEqual(['date', 'time']);
    expect(ManageView.shape.proposal.isOptional()).toBe(true);
  });
  it('guest payloads carry the name of a type and never its colour (block B29; FEAT-003 C6, decision B13)', () => {
    const offered = PublicLocation.shape.reservationTypes.unwrap().element;
    // FEAT-019 item 4: plus the name per language; FEAT-020: plus the weekdays it is offered on;
    // DR-191 (K): plus its period (never its visibility: staff-only types are not listed); still no colour.
    expect(Object.keys(offered.shape).sort()).toEqual([
      'id',
      'name',
      'translations',
      'validFrom',
      'validUntil',
      'weekdays',
    ]);
    expect(PublicLocation.shape.reservationTypes.isOptional()).toBe(true);
    expect(Object.keys(ManageView.shape.reservation.shape)).toContain('reservationType');
    expect(JSON.stringify(buildOpenApiDocument('0.0.0-test').components?.schemas?.PublicLocation)).not.toMatch(
      /colou?r/i,
    );
    expect(JSON.stringify(buildOpenApiDocument('0.0.0-test').components?.schemas?.ManageView)).not.toMatch(/colou?r/i);
    const body = {
      date: '2026-12-01',
      time: '19:00',
      partySize: 2,
      language: 'nl',
      guest: { name: 'A', email: 'a@b.nl' },
    };
    expect(
      PublicReservationRequest.safeParse({ ...body, reservationTypeId: '0192f0a0-0000-7000-8000-00000000000a' })
        .success,
    ).toBe(true);
    expect(PublicReservationRequest.safeParse({ ...body, reservationTypeId: null }).success).toBe(false);
  });

  it('the list filters by type or "none"; the type report covers at most 90 days (block B29)', () => {
    const day = { businessDate: '2026-12-01' };
    expect(ReservationQuery.safeParse({ ...day, type: 'none' }).success).toBe(true);
    expect(ReservationQuery.safeParse({ ...day, type: '0192f0a0-0000-7000-8000-00000000000a' }).success).toBe(true);
    expect(ReservationQuery.safeParse({ ...day, type: 'lunch' }).success).toBe(false);
    expect(ReservationTypeCountsQuery.safeParse({ from: '2026-12-01', to: '2027-02-28' }).success).toBe(true);
    expect(ReservationTypeCountsQuery.safeParse({ from: '2026-12-01', to: '2027-03-01' }).success).toBe(false);
    expect(ReservationTypeCountsQuery.safeParse({ from: '2026-12-02', to: '2026-12-01' }).success).toBe(false);
  });

  it('gift cards: the list filters by kind and product; HQ shares products at organisation level (FEAT-025, DR-171 d)', () => {
    const product = '0192f0a0-0000-7000-8000-00000000000a';
    expect(GiftCardListQuery.safeParse({ kind: 'package', productId: product }).success).toBe(true);
    expect(GiftCardListQuery.safeParse({ productId: 'gift-1' }).success).toBe(false);
    expect(GiftCardListQuery.safeParse({ kind: 'voucher' }).success).toBe(false);
    expect(GIFT_CARD_LIMITS.sharedProducts).toBe(50);
    const doc = buildOpenApiDocument('0.0.0-test');
    const shared = doc.paths?.['/orgs/{orgId}/gift-card-products'];
    expect(Object.keys(shared ?? {}).sort()).toEqual(['get', 'post']);
    expect(Object.keys(doc.paths?.['/orgs/{orgId}/gift-card-products/{productId}'] ?? {})).toEqual(['put']);
    expect(Object.keys(doc.paths?.['/orgs/{orgId}/gift-card-products/{productId}/archive'] ?? {})).toEqual(['post']);
    // The shared routes have no location in the path.
    const names = (shared?.post?.parameters ?? []).map((p) => JSON.stringify(p));
    expect(names.some((n) => n.includes('LocationId'))).toBe(false);
    expect(JSON.stringify(shared?.post?.responses)).toContain('GIFT_CARD_SHARED_NO_TYPE');
    const listParams = JSON.stringify(doc.paths?.['/orgs/{orgId}/locations/{locationId}/gift-cards']?.get?.parameters);
    expect(listParams).toContain('productId');
  });

  it('gift cards: HQ lets locations link their own reservation type to a shared package (FEAT-025, DR-174 h)', () => {
    const pkg = {
      kind: 'package',
      name: 'Proeverij',
      description: null,
      amountsCents: [],
      customMinCents: null,
      customMaxCents: null,
      priceCents: 7500,
      guests: 2,
      includes: null,
      validityMonths: 12,
    };
    // Off by default; left out of an update: unchanged.
    expect(CreateGiftCardProductRequest.parse(pkg).locationsMayLinkType).toBe(false);
    expect(CreateGiftCardProductRequest.parse({ ...pkg, locationsMayLinkType: true }).locationsMayLinkType).toBe(true);
    expect(
      UpdateGiftCardProductRequest.parse({ ...pkg, active: true, version: 1 }).locationsMayLinkType,
    ).toBeUndefined();
    // A gift card is never booked with a type, so it cannot carry the switch.
    const card = { ...pkg, kind: 'gift_card', priceCents: null, guests: null, amountsCents: [2500] };
    expect(CreateGiftCardProductRequest.safeParse(card).success).toBe(true);
    const refused = CreateGiftCardProductRequest.safeParse({ ...card, locationsMayLinkType: true });
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.path).toEqual(['locationsMayLinkType']);
    // The location's link: a type or none, with the version read (0 = never saved).
    const type = '0192f0a0-0000-7000-8000-0000000000cc';
    expect(UpdateGiftCardProductTypeLinkRequest.safeParse({ reservationTypeId: type, version: 0 }).success).toBe(true);
    expect(UpdateGiftCardProductTypeLinkRequest.safeParse({ reservationTypeId: null, version: 3 }).success).toBe(true);
    expect(UpdateGiftCardProductTypeLinkRequest.safeParse({ reservationTypeId: type }).success).toBe(false);
    expect(UpdateGiftCardProductTypeLinkRequest.safeParse({ reservationTypeId: 'x', version: 0 }).success).toBe(false);
    expect(
      UpdateGiftCardProductTypeLinkRequest.safeParse({ reservationTypeId: null, version: 0, allowed: true }).success,
    ).toBe(false);
    expect(
      GiftCardProductTypeLink.safeParse({
        productId: '0192f0a0-0000-7000-8000-0000000000dd',
        allowed: false,
        reservationTypeId: type,
        version: 2,
      }).success,
    ).toBe(true);
    const doc = buildOpenApiDocument('0.0.0-test');
    const path = doc.paths?.['/orgs/{orgId}/locations/{locationId}/gift-card-products/{productId}/reservation-type'];
    expect(Object.keys(path ?? {}).sort()).toEqual(['get', 'put']);
    expect(JSON.stringify(path?.put?.responses)).toContain('GIFT_CARD_TYPE_LINK_NOT_ALLOWED');
    expect(JSON.stringify(path?.put?.parameters)).toContain('IdempotencyKey');
  });

  it('gift cards: the report — twelve months, cents, both scopes, read-only, the report period (FEAT-025 item 12, DR-171 g)', () => {
    const zero = { count: 0, cents: 0 };
    const period = {
      soldGiftCards: { count: 2, cents: 7500 },
      soldPackages: zero,
      redeemedCents: 2000,
      reversedCents: 500,
      expiredCents: 0,
      cancelledCents: 0,
    };
    const liability = {
      asOf: '2026-12-31',
      issuedCents: 7500,
      redeemedCents: 2000,
      reversedCents: 500,
      expiredCents: 0,
      cancelledCents: 0,
      outstandingCents: 6000,
    };
    const month = (m: string) => ({
      month: m,
      soldCents: 0,
      redeemedCents: 0,
      reversedCents: 0,
      expiredCents: 0,
      cancelledCents: 0,
      outstandingCents: 0,
    });
    const months = Array.from({ length: 12 }, (_, i) => month(`2026-${String(i + 1).padStart(2, '0')}`));
    const report = {
      locationId: null,
      from: '2026-12-01',
      to: '2026-12-31',
      currency: 'EUR',
      period,
      liability,
      products: [],
      months,
      packages: { booked: 1, redeemed: 0 },
      locations: [],
    };
    expect(GiftCardReport.safeParse(report).success).toBe(true);
    expect(GiftCardReport.safeParse({ ...report, months: months.slice(1) }).success).toBe(false);
    expect(GiftCardReport.safeParse({ ...report, months: [...months.slice(1), month('2026-1')] }).success).toBe(false);
    expect(
      GiftCardReport.safeParse({ ...report, period: { ...period, soldPackages: { count: -1, cents: 0 } } }).success,
    ).toBe(false);
    expect(GiftCardReport.safeParse({ ...report, liability: { ...liability, outstandingCents: 1.5 } }).success).toBe(
      false,
    );
    const doc = buildOpenApiDocument('0.0.0-test');
    for (const path of [
      '/orgs/{orgId}/locations/{locationId}/reports/gift-cards',
      '/orgs/{orgId}/reports/gift-cards',
    ]) {
      expect(Object.keys(doc.paths?.[path] ?? {}), path).toEqual(['get']);
      const parameters = JSON.stringify(doc.paths?.[path]?.get?.parameters);
      expect(parameters).toContain('from');
      expect(parameters).toContain('to');
      expect(JSON.stringify(doc.paths?.[path]?.get?.responses)).toContain('GiftCardReport');
    }
    const organisation = JSON.stringify(doc.paths?.['/orgs/{orgId}/reports/gift-cards']?.get?.parameters);
    expect(organisation).not.toContain('LocationId');
  });

  it('gift cards: the voucher design — colour #RRGGBB, an image, the message switch (FEAT-025, DR-171 e)', () => {
    const card = {
      kind: 'gift_card',
      name: 'Bon',
      description: null,
      amountsCents: [2500],
      customMinCents: null,
      customMaxCents: null,
      priceCents: null,
      guests: null,
      includes: null,
      validityMonths: 12,
    };
    const created = CreateGiftCardProductRequest.parse(card);
    // Left out: follow the widget accent, no image, the message field on.
    expect(created).toMatchObject({ designColour: null, designImageId: null, messageEnabled: true });
    const image = '0192f0a0-0000-7000-8000-0000000000bb';
    expect(
      CreateGiftCardProductRequest.safeParse({ ...card, designColour: '#A1b2C3', designImageId: image }).success,
    ).toBe(true);
    for (const colour of ['red', '#abc', '#12345G', '#1234567', 'url(x)', '']) {
      expect(CreateGiftCardProductRequest.safeParse({ ...card, designColour: colour }).success, colour).toBe(false);
    }
    expect(CreateGiftCardProductRequest.safeParse({ ...card, designImageId: 'logo.png' }).success).toBe(false);
    expect(CreateGiftCardProductRequest.safeParse({ ...card, messageEnabled: 'no' }).success).toBe(false);
    // An update leaves each design field unchanged when it is left out.
    const update = UpdateGiftCardProductRequest.parse({ ...card, active: true, version: 1 });
    expect(update.designColour).toBeUndefined();
    expect(update.designImageId).toBeUndefined();
    expect(update.messageEnabled).toBeUndefined();
    expect(
      UpdateGiftCardProductRequest.safeParse({ ...card, active: true, version: 1, designColour: null }).success,
    ).toBe(true);
    // The shared (HQ) routes refuse an image: HQ has no image store; the database checks it too.
    const doc = buildOpenApiDocument('0.0.0-test');
    expect(JSON.stringify(doc.paths?.['/orgs/{orgId}/gift-card-products']?.post?.responses)).toContain(
      'GIFT_CARD_SHARED_NO_IMAGE',
    );
    expect(JSON.stringify(doc.paths?.['/orgs/{orgId}/locations/{locationId}/gift-cards']?.post?.responses)).toContain(
      'GIFT_CARD_MESSAGE_OFF',
    );
    expect(Object.keys(doc.paths?.['/public/vouchers/{token}/image']?.get?.responses ?? {}).sort()).toEqual([
      '200',
      '404',
      '429',
    ]);
    expect(
      PublicVoucher.safeParse({
        restaurant: 'De Haven',
        kind: 'gift_card',
        productName: 'Bon',
        packageGuests: null,
        packageIncludes: null,
        currency: 'EUR',
        initialCents: 2500,
        balanceCents: 2500,
        status: 'active',
        expiresOn: '2027-12-31',
        recipientName: null,
        message: null,
        language: 'nl',
        bookingUrl: null,
      }).success,
    ).toBe(false);
  });

  it('looks a gift card up by exactly one of the code or the voucher link token (DR-171 f)', () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ-_01234';
    expect(token).toHaveLength(43);
    expect(LookupGiftCardRequest.parse({ code: 'abcd-efgh-jklm-npqr' })).toEqual({ code: 'ABCDEFGHJKLMNPQR' });
    expect(LookupGiftCardRequest.parse({ token })).toEqual({ token });
    expect(LookupGiftCardRequest.safeParse({ code: 'ABCDEFGHJKLMNPQR', token }).success).toBe(false);
    expect(LookupGiftCardRequest.safeParse({}).success).toBe(false);
    expect(LookupGiftCardRequest.safeParse({ token: `${token}A` }).success).toBe(false);
    expect(LookupGiftCardRequest.safeParse({ token: `${token.slice(1)}+` }).success).toBe(false);
    const body = JSON.stringify(
      buildOpenApiDocument('0.0.0-test').components?.schemas?.['LookupGiftCardRequest'] ?? null,
    );
    expect(body).toContain('"code"');
    expect(body).toContain('"token"');
  });

  it('reads the voucher token from a scanned or pasted page URL, or a bare token; anything else is a code', () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ-_01234';
    expect(voucherTokenFromInput(token)).toBe(token);
    expect(voucherTokenFromInput(`  ${token}\n`)).toBe(token);
    expect(voucherTokenFromInput(`https://book.guestit.nl/bon/${token}`)).toBe(token);
    expect(voucherTokenFromInput(`https://book.guestit.nl/bon/${token}?utm=qr#top`)).toBe(token);
    expect(voucherTokenFromInput(`https://book.guestit.nl/bon/${token}/`)).toBe(token);
    // A code, a token one character too long or short, another path: no token.
    expect(voucherTokenFromInput('ABCD-EFGH-JKLM-NPQR')).toBeNull();
    expect(voucherTokenFromInput(`https://book.guestit.nl/bon/${token}A`)).toBeNull();
    expect(voucherTokenFromInput(`https://book.guestit.nl/bon/${token.slice(1)}`)).toBeNull();
    expect(voucherTokenFromInput(`https://book.guestit.nl/manage/${token}`)).toBeNull();
    expect(voucherTokenFromInput('')).toBeNull();
  });

  it('the online shop: the browser names a choice, never a price; terms are required; the token opens the status only (FEAT-025 P2)', () => {
    const order = {
      productId: '0190a0a0-0000-7000-8000-000000000001',
      amountCents: 2500,
      buyerName: 'A. Guest',
      buyerEmail: 'guest@example.com',
      termsAccepted: true,
    };
    expect(CreateGiftCardOrderRequest.parse(order)).toMatchObject({ recipientName: null, message: null });
    // Server-owned fields and a price are refused (strict body).
    for (const extra of [{ priceCents: 1 }, { status: 'paid' }, { currency: 'EUR' }, { paymentMethod: 'online' }]) {
      expect(CreateGiftCardOrderRequest.safeParse({ ...order, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(CreateGiftCardOrderRequest.safeParse({ ...order, termsAccepted: false }).success).toBe(false);
    const { termsAccepted: _terms, ...withoutTerms } = order;
    expect(CreateGiftCardOrderRequest.safeParse(withoutTerms).success).toBe(false);
    expect(CreateGiftCardOrderRequest.safeParse({ ...order, amountCents: 0 }).success).toBe(false);
    expect(CreateGiftCardOrderRequest.safeParse({ ...order, buyerEmail: 'not-an-address' }).success).toBe(false);

    expect(GIFT_CARD_ORDER_TOKEN_PATTERN.test('a'.repeat(43))).toBe(true);
    expect(GIFT_CARD_ORDER_TOKEN_PATTERN.test('a'.repeat(42))).toBe(false);
    expect(GIFT_CARD_ORDER_TOKEN_PATTERN.test(`${'a'.repeat(42)}+`)).toBe(false);
    expect(GIFT_CARD_SHOP).toMatchObject({ withdrawalDays: 14, orderMinutes: 60, descriptionMax: 32 });

    // The return page never says refunded, and never carries a code or a full address.
    expect(PublicGiftCardOrderStatus.options).not.toContain('refunded');
    expect(Object.keys(PublicGiftCardOrder.shape)).not.toContain('code');
    expect(Object.keys(PublicGiftCardOrder.shape)).not.toContain('buyerEmail');
    expect(SimulateGiftCardPaymentRequest.safeParse({ outcome: 'expired' }).success).toBe(false);
    expect(UpdateGiftCardShopRequest.parse({ enabled: true, version: 0 })).toEqual({ enabled: true, version: 0 });
    expect(RefundGiftCardRequest.safeParse({ reason: 'withdrawal', version: 0 }).success).toBe(false);

    // Staff never choose online; a card can be labelled online once the shop issued it.
    expect(GiftCardPaymentMethod.options).not.toContain('online');
    expect(GiftCardPaidWith.options).toContain('online');
  });

  it('a location’s PAY. sales location is an SL code, set only through the console body (DR-171 j)', () => {
    expect(UpdateLocationPaymentSettingsRequest.parse({ paynlServiceId: 'SL-2750-4193', version: 0 })).toEqual({
      paynlServiceId: 'SL-2750-4193',
      version: 0,
    });
    expect(UpdateLocationPaymentSettingsRequest.parse({ paynlServiceId: null, version: 3 }).paynlServiceId).toBeNull();
    for (const bad of ['SL-275-4193', 'sl-2750-4193', 'AT-0096-7929', 'SL-2750-41930', ' SL-2750-4193', '']) {
      expect(UpdateLocationPaymentSettingsRequest.safeParse({ paynlServiceId: bad, version: 1 }).success, bad).toBe(
        false,
      );
    }
    // Strict: no secret or token can ride along, and the restaurant's switch body cannot carry the code.
    expect(
      UpdateLocationPaymentSettingsRequest.safeParse({ paynlServiceId: null, version: 1, apiToken: 'x' }).success,
    ).toBe(false);
    expect(
      UpdateGiftCardShopRequest.safeParse({ enabled: true, version: 1, paynlServiceId: 'SL-2750-4193' }).success,
    ).toBe(false);
    expect(Object.keys(LocationPaymentSettings.shape)).not.toContain('apiToken');
    expect(PAYNL_SERVICE_ID_PATTERN.test('SL-1234-5678')).toBe(true);
    expect(Object.keys(GiftCardShopSettings.shape)).toEqual(
      expect.arrayContaining(['paynlServiceId', 'paynlUsesDefault', 'testMode']),
    );
  });
});

describe('the change window (ZC item 3)', () => {
  it('is whole hours from 0 to 720', () => {
    for (const ok of [0, 1, 720]) expect(ChangeHours.safeParse(ok).success, String(ok)).toBe(true);
    for (const bad of [-1, 721, 1.5, '1', null]) expect(ChangeHours.safeParse(bad).success, String(bad)).toBe(false);
  });

  it('is optional and nullable in the update (left out = unchanged) and in the answer (older servers)', () => {
    const update = UpdateLocationSettingsRequest.shape.changeHours;
    expect(update.safeParse(undefined).success).toBe(true);
    expect(update.safeParse(null).success).toBe(true);
    expect(update.safeParse(3).success).toBe(true);
    expect(update.safeParse(721).success).toBe(false);
    const answer = LocationSettings.shape.changeHours;
    expect(answer.safeParse(undefined).success).toBe(true);
    expect(answer.safeParse(null).success).toBe(true);
    expect(answer.safeParse(-1).success).toBe(false);
  });

  it('ManageView.changeUntil is optional for older clients and an instant when given', () => {
    const changeUntil = ManageView.shape.changeUntil;
    expect(changeUntil.safeParse(undefined).success).toBe(true);
    expect(changeUntil.safeParse('2026-10-01T16:00:00.000Z').success).toBe(true);
    expect(changeUntil.safeParse('tomorrow').success).toBe(false);
  });
});
