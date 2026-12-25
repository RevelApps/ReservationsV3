import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { SUPPORTED_LOCALES } from '../common/locale.ts';
import {
  MESSAGING_SIGNATURE_HEADER,
  MESSAGING_TIMESTAMP_HEADER,
  MessagingWebhookResult,
  SmsUsageQuery,
  SmsUsageReport,
} from '../integrations/messaging.ts';
import { CmWebhookResponse } from '../integrations/cm.ts';
import {
  IssuedPosSecret,
  IssuePosSecretRequest,
  POS_SIGNATURE_HEADER,
  POS_TIMESTAMP_HEADER,
  PosEvent,
  PosEventList,
  PosEventReason,
  PosEventResult,
  PosEventStatus,
} from '../integrations/pos.ts';
import {
  CreateRegistrationRequest,
  ProvisionRegistrationRequest,
  RegistrationAccepted,
  RegistrationAccessRequest,
  RegistrationAccessRequested,
  RegistrationMatch,
  RegistrationOutcome,
  RegistrationProvisioned,
  RegistrationSettings,
  VerifyRegistrationRequest,
} from '../onboarding/registration.ts';
import { AdminTrial, ConvertTrialRequest, MeTrial } from '../onboarding/trial.ts';
import {
  CreateOrganisationFromExternalRequest,
  ExternalRecord,
  ExternalRecordIssue,
  ExternalRecordList,
  ExternalSyncKindStatus,
  ExternalSyncStatus,
} from '../integrations/external-restaurant.ts';
import {
  BookingExperience,
  BookingExperienceList,
  CreateBookingExperienceRequest,
  CreateRedemptionRequest,
  ExperienceEventRequest,
  ExperienceOfferQuery,
  ExperienceOffers,
  ExperienceReport,
  ExperienceReportQuery,
  ExperienceStatusRequest,
  ReverseRedemptionRequest,
  UpdateBookingExperienceRequest,
} from '../experiences/experiences.ts';
import {
  ChannelReport,
  ChannelReportQuery,
  GoogleIntegration,
  UpdateGoogleIntegrationRequest,
} from '../integrations/google.ts';
import { GuestInvoiceDetailsRequest, InvoiceDetails, InvoiceDetailsInput } from '../reservations/invoice-details.ts';
import {
  ChangePasswordRequest,
  CSRF_COOKIE,
  CSRF_HEADER,
  DEVICE_COOKIE,
  DeviceStaffList,
  ForgotPasswordRequest,
  LoginRequest,
  Me,
  PinSwitchRequest,
  ResetPasswordRequest,
  SESSION_COOKIE,
  SessionList,
  SessionResponse,
  SetLocaleRequest,
  SetPinRequest,
  StepUpRequest,
  TrustDeviceRequest,
  TrustedDevice,
  VerifyEmailRequest,
} from '../auth/auth.ts';
import {
  AvailabilityMonthQuery,
  AvailabilityQuery,
  DayAvailability,
  MonthAvailability,
} from '../availability/availability.ts';
import { CapacitySettings, CreateHoldRequest, Hold, UpdateCapacitySettingsRequest } from '../capacity/capacity.ts';
import {
  AcceptProposalRequest,
  CAPTCHA_HEADER,
  ManageAvailabilityMonthQuery,
  ManageAvailabilityQuery,
  ManageCancelRequest,
  ManageChangeRequest,
  ManageView,
  PublicAvailabilityMonthQuery,
  PublicAvailabilityQuery,
  PublicHold,
  PublicHoldRequest,
  PublicLocation,
  PublicReservationRequest,
  PublicReservationResult,
} from '../public/public-booking.ts';
import {
  CreateWaitlistEntryRequest,
  UpdateWaitlistEntryRequest,
  WaitlistAnswerRequest,
  WaitlistConvertRequest,
  WaitlistEntry,
  WaitlistList,
  WaitlistOfferRequest,
  WaitlistQuery,
  WaitlistRemoveRequest,
  WaitlistResult,
} from '../waitlist/waitlist.ts';
import {
  AssignmentLockRequest,
  FeasibleDraftList,
  FeasibleDraftRequest,
  FeasibleList,
  FeasibleRequest,
  FeasibleSeat,
  WalkInOptions,
  WalkInOptionsQuery,
  WalkInRequest,
} from '../assignments/assignment.ts';
import {
  DecisionPage,
  DecisionQuery,
  Explanation,
  IgnoreRecommendationRequest,
  IgnoreRecommendationResult,
  OptimizerDecision,
  RecommendationList,
  RecommendationQuery,
} from '../optimizer/decisions.ts';
import {
  ApplyPlanRequest,
  ApplyPlanResult,
  LocationOptimizerConfig,
  OrganisationOptimizerConfig,
  Plan,
  PlanRequest,
  UpdateLocationOptimizerConfigRequest,
  UpdateOrganisationOptimizerConfigRequest,
} from '../optimizer/optimizer.ts';
import {
  CreateOfferRequest,
  CreatePhaseRequest,
  CreateTagRequest,
  LocationSettings,
  Offer,
  OfferList,
  OfferStateRequest,
  OrganisationSettings,
  Phase,
  PhaseList,
  ReorderPhasesRequest,
  TagDefinition,
  TagList,
  TagQuery,
  UpdateLocationSettingsRequest,
  UpdateOfferRequest,
  UpdateOrganisationSettingsRequest,
  UpdatePhaseRequest,
  UpdateTagRequest,
} from '../settings/settings.ts';
import {
  CancelReservationRequest,
  DeleteReservationRequest,
  ResendConfirmationRequest,
  SetReservationOptionRequest,
  ReservationReminder,
  CreateAgreementRequest,
  ReservationAgreement,
  ReservationAgreementList,
  AgreementVersionRequest,
  SwapTablesRequest,
  SwapTablesResult,
  ConfirmRequestRequest,
  CreateReservationRequest,
  ProposeTimeRequest,
  NoShowRequest,
  RestoreReservationRequest,
  Reservation,
  ReservationList,
  ReservationQuery,
  ReservationResult,
  UpdateReservationRequest,
  VisitRequest,
  PhaseRequest,
} from '../reservations/reservation.ts';
import {
  CreateReservationTypeRequest,
  ReorderReservationTypesRequest,
  ReservationType,
  ReservationTypeCounts,
  ReservationTypeCountsQuery,
  ReservationTypeList,
  UpdateReservationTypeRequest,
} from '../reservations/reservation-types.ts';
import {
  AdminLocation,
  AdminLocationList,
  AdminOrganisation,
  AdminOrganisationList,
  AdminPosConnection,
  AdminPosConnectionList,
  CloseExternalLinkRequest,
  CreateAdminOrganisationRequest,
  CreatedAdminOrganisation,
  CreatePosConnectionRequest,
  ExternalLink,
  ExternalLinkList,
  OpenSupportAccessRequest,
  PosConnection,
  PosConnectionList,
  ProposeExternalLinkRequest,
  SupportAccess,
  SupportAccessList,
  VerifyExternalLinkRequest,
} from '../admin/admin.ts';
import {
  AdminFailedImport,
  AdminFailedImportList,
  AdminImportTemplate,
  AdminImportTemplateList,
  AdminImportUsage,
  AdminImportUsageList,
  ImportAiSetting,
  UpdateImportAiSettingRequest,
} from '../admin/imports.ts';
import {
  NotificationLog,
  NotificationLogEntry,
  NotificationLogQuery,
  NotificationTemplate,
  NotificationTemplateList,
  UpdateNotificationTemplateRequest,
} from '../notifications/notifications.ts';
import { ErrorEnvelope } from '../common/error.ts';
import { IDEMPOTENCY_KEY_HEADER, IdempotencyKey } from '../common/idempotency.ts';
import { AttemptEventRequest, BookingAnalysis, BookingAnalysisQuery } from '../reporting/booking-analysis.ts';
import { REQUEST_ID_HEADER, RequestId } from '../common/request-id.ts';
import { ClientConfig, HealthResponse, MonitoringRelayResponse, ReadinessResponse } from '../health/health.ts';
import { CreateLocationRequest, Location, LocationList, UpdateLocationRequest } from '../tenancy/location.ts';
import { AcceptInvitationRequest, InviteRequest, Membership } from '../authorization/authorization.ts';
import { MeMembership } from '../authorization/permissions.ts';
import {
  StaffActiveRequest,
  StaffList,
  StaffMember,
  StaffPermissionsRequest,
  StaffPinRequest,
  StaffPinResult,
  StaffRoleRequest,
} from '../authorization/staff.ts';
import { AuditEvent, AuditPage, AuditQuery } from '../audit/audit.ts';
import { ActivityPage, ActivityPeople, ActivityPeopleQuery, ActivityQuery } from '../audit/activity.ts';
import {
  Combination,
  CombinationList,
  CreateCombinationRequest,
  CreateTableBlockRequest,
  CreateTableRequest,
  CreateZoneRequest,
  Floor,
  FloorListQuery,
  FloorQuery,
  Table,
  TableBlock,
  TableBlockList,
  TableBlockQuery,
  TableList,
  UpdateCombinationRequest,
  UpdateTableBlockRequest,
  UpdateTableRequest,
  UpdateZoneOverbookingRequest,
  ReorderZonesRequest,
  ZoneRemovalImpact,
  RemoveZoneRequest,
  ZoneRemovalResult,
  ZoneRemovalUndoResult,
  UpdateZoneRequest,
  Zone,
  ZoneList,
} from '../floor/floor.ts';
import {
  FloorPlanPreview,
  FloorPlanSet,
  PreviewFloorPlanRequest,
  ReplaceFloorPlanRequest,
} from '../floor/floor-plan.ts';
import {
  CreateServiceExceptionRequest,
  CreateServiceRequest,
  DaySummaryList,
  DaySummaryQuery,
  OperationalDay,
  OperationalDayQuery,
  Service,
  ServiceException,
  ServiceExceptionList,
  ServiceExceptionQuery,
  ServiceList,
  ServiceListQuery,
  ServiceSettings,
  UpdateServiceExceptionRequest,
  UpdateServiceRequest,
  UpdateServiceSettingsRequest,
} from '../services/service.ts';
import {
  CreateGuestRequest,
  Guest,
  GuestExport,
  GuestPage,
  GuestQuery,
  MergeGuestRequest,
  MergeResult,
  ReasonRequest,
  RecordConsentRequest,
  UndoMergeResult,
  UpdateGuestRequest,
  AnonymiseGuestRequest,
  GuestListItem,
  GuestHere,
} from '../guests/guest.ts';
import { HqDay, HqDayQuery, HqWeek, HqWeekQuery, SiblingLinks, UpdateSiblingLinksRequest } from '../hq/hq.ts';
import {
  DayStrip,
  DayStripQuery,
  GiftCardReport,
  LocationReport,
  OrganisationReport,
  ReportQuery,
  TodayOverview,
  TodayQuery,
} from '../reporting/reports.ts';
import { ConversationList, ConversationThread, ReplyRequest } from '../messages/messages.ts';
import {
  CreateMenuRequest,
  Menu,
  MenuList,
  PublicMenu,
  ReorderMenusRequest,
  UpdateMenuRequest,
} from '../settings/menus.ts';
import {
  ArchiveGiftCardProductRequest,
  CancelGiftCardRequest,
  GiftCardVoucherQueued,
  PublicVoucher,
  ResendGiftCardVoucherRequest,
  GiftCardClaim,
  ReservationGiftCardLine,
  ReleaseGiftCardClaimRequest,
  PublicGiftCardCheckRequest,
  PublicGiftCardCheck,
  CreateGiftCardProductRequest,
  ExtendGiftCardRequest,
  GiftCard,
  GiftCardDetail,
  GiftCardEntry,
  GiftCardList,
  GiftCardProduct,
  GiftCardProductList,
  GiftCardTotals,
  LookupGiftCardRequest,
  RedeemGiftCardRequest,
  ReverseGiftCardEntryRequest,
  SellGiftCardRequest,
  SoldGiftCard,
  UpdateGiftCardProductRequest,
  GiftCardProductTypeLink,
  UpdateGiftCardProductTypeLinkRequest,
} from '../gift-cards/gift-cards.ts';
import {
  ArchiveMarketingAudienceRequest,
  CreateMarketingAudienceRequest,
  CreateMarketingCampaignRequest,
  MarketingAudience,
  MarketingAudienceFilters,
  MarketingAudienceList,
  MarketingAudiencePreview,
  MarketingAudiencePreviewRequest,
  MarketingCampaign,
  MarketingCampaignList,
  MarketingCampaignSummary,
  MarketingContent,
  MarketingCta,
  MarketingDnsRecord,
  MarketingPreview,
  MarketingResults,
  MarketingScheduleRequest,
  MarketingSender,
  MarketingSettings,
  MarketingSmsPreview,
  MarketingSmsSettings,
  MarketingSmsText,
  MarketingSms,
  UpdateMarketingSmsSettingsRequest,
  UpdateMarketingTestNumberRequest,
  MarketingTestQueued,
  MarketingTestRequest,
  MarketingVersionRequest,
  PublicUnsubscribe,
  UpdateMarketingAudienceRequest,
  UpdateMarketingCampaignRequest,
  UpdateMarketingSettingsRequest,
} from '../marketing/marketing.ts';
import {
  MarketingAutomation,
  MarketingAutomationList,
  MarketingAutomationSummary,
  UpdateMarketingAutomationRequest,
} from '../marketing/automation.ts';
import {
  CreateGiftCardOrderRequest,
  GiftCardCheckout,
  GiftCardShopSettings,
  LocationPaymentSettings,
  PaymentExchangeBody,
  PublicGiftCardOrder,
  PublicShop,
  RefundGiftCardRequest,
  ShopProduct,
  SimulateGiftCardPaymentRequest,
  UpdateGiftCardShopRequest,
  UpdateLocationPaymentSettingsRequest,
} from '../gift-cards/shop.ts';
import { SetupStep, SetupSteps } from '../settings/setup.ts';
import { ManageReview, ReplyReviewRequest, Review, ReviewList, SubmitReviewRequest } from '../guests/reviews.ts';
import {
  SaveWidgetDraftRequest,
  SaveWidgetEmbedRequest,
  WidgetAsset,
  WidgetAssetList,
  WidgetAssetUploadResult,
  WidgetDesign,
  WidgetDesignActionRequest,
  WidgetDesignState,
  WidgetEmailPreview,
  WidgetEmailPreviewQuery,
  WidgetEmbed,
} from '../widget/widget-design.ts';
import { OptimizerKpis } from '../reporting/optimizer-kpis.ts';
import { AdviceSummary, AdviceSummaryQuery, LocationAdvice } from '../reporting/advice.ts';
import { PredictionQuery, Predictions } from '../predictions/predictions.ts';
import {
  Attachment,
  AttachmentContentQuery,
  AttachmentLink,
  AttachmentList,
  AttachmentUploadQuery,
  AttachmentUploadResult,
} from '../attachments/attachments.ts';
import {
  AnalyzeImportRequest,
  ImportJob,
  ImportJobList,
  ImportTemplate,
  ImportTemplateList,
  RetireImportTemplateRequest,
  ExtractImportRequest,
  CancelImportRequest,
  ImportOverbooking,
  ImportUploadQuery,
  MapImportRequest,
  DryRunImportRequest,
  ImportExceptions,
  ImportExceptionsQuery,
  ResolveImportRequest,
  CommitImportRequest,
  ResumeImportRequest,
  RollbackImportRequest,
  ImportReport,
  ImportProgress,
  ImportReconciliation,
  ImportRollback,
} from '../imports/imports.ts';

/**
 * Every route is registered here from its Zod schemas; the OpenAPI document
 * and the typed client are generated from this registry (decision T3).
 *
 * Schemas become components through Zod's own JSON Schema output, so the
 * schemas themselves never need `.openapi()` — application bundles import the
 * contracts without loading this generator.
 */
type JsonSchema = Record<string, unknown>;

function component(schema: z.ZodType): JsonSchema {
  const { $schema: _ignored, ...json } = z.toJSONSchema(schema, { target: 'draft-2020-12' }) as JsonSchema;
  return json;
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (name: string) => ({ 'application/json': { schema: ref(name) } });
// Every response carries the correlation id (block B02).
const withRequestId = (description: string, name: string) => ({
  description,
  headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
  content: json(name),
});

export function buildRegistry(): OpenAPIRegistry {
  const registry = new OpenAPIRegistry();

  registry.registerComponent('schemas', 'HealthResponse', component(HealthResponse));
  registry.registerComponent('schemas', 'ClientConfig', component(ClientConfig));
  registry.registerComponent('schemas', 'MonitoringRelayResponse', component(MonitoringRelayResponse));
  registry.registerComponent('schemas', 'ReadinessResponse', component(ReadinessResponse));
  registry.registerComponent('schemas', 'ErrorEnvelope', component(ErrorEnvelope));
  registry.registerComponent('schemas', 'Location', component(Location));
  registry.registerComponent('schemas', 'LocationList', component(LocationList));
  registry.registerComponent('schemas', 'CreateLocationRequest', component(CreateLocationRequest));
  registry.registerComponent('schemas', 'UpdateLocationRequest', component(UpdateLocationRequest));
  registry.registerComponent('parameters', 'IdempotencyKey', {
    name: IDEMPOTENCY_KEY_HEADER,
    in: 'header',
    required: true,
    description:
      'Required on every mutation (400 IDEMPOTENCY_KEY_REQUIRED without it). Since block B15 the first successful ' +
      'answer is stored for 24 hours per caller and key and replayed (header Idempotent-Replayed: true); the same ' +
      'key with another request is 409 IDEMPOTENCY_MISMATCH, a repeat while the first runs 409 IDEMPOTENCY_IN_PROGRESS.',
    schema: component(IdempotencyKey),
  });
  registry.registerComponent('parameters', 'OrgId', {
    name: 'orgId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  registry.registerComponent('parameters', 'LocationId', {
    name: 'locationId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  registry.registerComponent('headers', 'RequestId', {
    description:
      'Correlation id of the request. Echoed when the client sent a valid X-Request-Id, otherwise generated. ' +
      'The same value appears as correlationId in logs and error responses.',
    required: true,
    schema: component(RequestId),
  });

  registry.registerPath({
    method: 'get',
    path: '/health',
    operationId: 'getHealth',
    tags: ['health'],
    summary: 'Liveness, application version and commit SHA',
    responses: {
      200: withRequestId('The API process is alive', 'HealthResponse'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/health/ready',
    operationId: 'getReadiness',
    tags: ['health'],
    summary: 'Readiness: the database is reachable',
    responses: {
      200: withRequestId('All dependencies reachable', 'ReadinessResponse'),
      503: withRequestId('At least one dependency unreachable', 'ReadinessResponse'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/client-config',
    operationId: 'getClientConfig',
    tags: ['health'],
    summary: 'Run-time configuration for the browser apps (block B26): error monitoring on or off',
    responses: {
      200: withRequestId('The browser configuration', 'ClientConfig'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/monitoring/envelope',
    operationId: 'relayMonitoringEnvelope',
    tags: ['health'],
    summary:
      'Relay one Sentry-protocol envelope of the browser apps to the configured error monitoring (block B26; DR-108 c). ' +
      'At most 256 kB; its header must name exactly the configured DSN. Changes no data.',
    request: {
      body: {
        required: true,
        content: {
          'text/plain': { schema: { type: 'string' } },
          'application/x-sentry-envelope': { schema: { type: 'string' } },
        },
      },
    },
    responses: {
      200: withRequestId('Accepted by the monitoring service', 'MonitoringRelayResponse'),
      400: withRequestId('Not an envelope for the configured DSN', 'ErrorEnvelope'),
      404: withRequestId('Error monitoring is off', 'ErrorEnvelope'),
      413: withRequestId('Envelope too large', 'ErrorEnvelope'),
      415: withRequestId('Not an envelope', 'ErrorEnvelope'),
      429: withRequestId('The monitoring service asks to slow down', 'ErrorEnvelope'),
      502: withRequestId('The monitoring service did not accept it', 'ErrorEnvelope'),
    },
  });

  // Locations (block B04). Out-of-scope ids answer 404, never 403.
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const readErrors = {
    401: err('No authenticated user (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation or location outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const writeErrors = {
    ...readErrors,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    409: err('LOCATION_SLUG_TAKEN, PUBLIC_SLUG_TAKEN or STALE_VERSION'),
    422: err('Body fails validation (VALIDATION_FAILED, with details)'),
  };
  const orgParam = { $ref: '#/components/parameters/OrgId' };
  const locationParam = { $ref: '#/components/parameters/LocationId' };
  const keyParam = { $ref: '#/components/parameters/IdempotencyKey' };
  // Signed in with the session cookie; every change also carries the CSRF token (block B05).
  const csrfParam = { $ref: '#/components/parameters/CsrfToken' };
  const security = [{ session: [] }];
  const body = (name: string) => ({ required: true, content: json(name) });

  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations',
    operationId: 'listLocations',
    tags: ['locations'],
    summary: 'Locations of the organisation (permission location.read)',
    security,
    parameters: [orgParam] as never,
    responses: { 200: withRequestId('Locations in scope', 'LocationList'), ...readErrors },
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/locations',
    operationId: 'createLocation',
    tags: ['locations'],
    summary: 'Create a location (permission location.manage)',
    security,
    parameters: [orgParam, keyParam, csrfParam] as never,
    request: { body: body('CreateLocationRequest') as never },
    responses: { 201: withRequestId('Created', 'Location'), ...writeErrors },
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}',
    operationId: 'getLocation',
    tags: ['locations'],
    summary: 'One location (permission location.read)',
    security,
    parameters: [orgParam, locationParam] as never,
    responses: { 200: withRequestId('The location', 'Location'), ...readErrors },
  });
  registry.registerPath({
    method: 'put',
    path: '/orgs/{orgId}/locations/{locationId}',
    operationId: 'updateLocation',
    tags: ['locations'],
    summary: 'Replace a location’s editable fields (permission location.manage; version required)',
    security,
    parameters: [orgParam, locationParam, keyParam, csrfParam] as never,
    request: { body: body('UpdateLocationRequest') as never },
    responses: { 200: withRequestId('Updated', 'Location'), ...writeErrors },
  });

  registerAuth(registry);
  registerAuthorization(registry);
  registerAudit(registry);
  registerGuests(registry);
  registerServices(registry);
  registerFloor(registry);
  registerCapacity(registry);
  registerAvailability(registry);
  registerReservations(registry);
  registerPublicBooking(registry);
  registerWaitlist(registry);
  registerAssignments(registry);
  registerOptimizer(registry);
  registerSettings(registry);
  registerNotifications(registry);
  registerHq(registry);
  registerReservationTypes(registry);
  registerExperiences(registry);
  registerGoogle(registry);
  registerReporting(registry);
  registerMessages(registry);
  registerWidgetDesign(registry);
  registerAttachments(registry);
  registerImports(registry);
  registerAdmin(registry);
  registerOnboarding(registry);
  registerGiftCards(registry);
  registerGiftCardShop(registry);
  registerMarketing(registry);
  return registry;
}

/** Audit search (block B07; AUDIT-002). Read-only: no Idempotency-Key, no CSRF. */
function registerAudit(registry: OpenAPIRegistry): void {
  registry.registerComponent('schemas', 'AuditEvent', component(AuditEvent));
  registry.registerComponent('schemas', 'AuditPage', component(AuditPage));
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/audit',
    operationId: 'searchAudit',
    tags: ['audit'],
    summary:
      'Search the audit log (permission audit.read), newest first. Organisation-wide audit.read sees every event; ' +
      'audit.read at some locations sees only the events of those locations. The window defaults to the last ' +
      '30 days and spans at most 366 days.',
    security: [{ session: [] }],
    parameters: [{ $ref: '#/components/parameters/OrgId' }] as never,
    request: { query: AuditQuery },
    responses: {
      200: withRequestId('One page of audit events', 'AuditPage'),
      401: err('No valid session (UNAUTHENTICATED)'),
      403: err('In scope, but without audit.read (FORBIDDEN)'),
      404: err('Organisation or location outside the caller’s scope (NOT_FOUND)'),
      422: err('VALIDATION_FAILED (also a window longer than 366 days, from after to, or a bad cursor)'),
    },
  });
  // FEAT-016 (DR-141, DR-150): the activity log of a location, read only.
  registry.registerComponent('schemas', 'ActivityPage', component(ActivityPage));
  registry.registerComponent('schemas', 'ActivityPeople', component(ActivityPeople));
  const locationParams = [
    { $ref: '#/components/parameters/OrgId' },
    { $ref: '#/components/parameters/LocationId' },
  ] as never;
  const activityErrors = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without audit.activity_read (FORBIDDEN)'),
    404: err('Organisation or location outside the caller’s scope (NOT_FOUND)'),
    422: err('VALIDATION_FAILED: no period, from after to, more than 366 days, a bad cursor, or export_too_large'),
  };
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/activity',
    operationId: 'listActivity',
    tags: ['audit'],
    summary:
      'The activity log (audit.activity_read; FEAT-016): every change to a reservation at the location, newest ' +
      'first, with who did it, the reservation and the old → new values, names resolved when read. Filters: ' +
      'local dates from–to, kind, actor (a user id, guest or system), text q (guest, table, staff member), one ' +
      'reservation. format=csv downloads every filtered row (headers in the staff language, formula-safe). ' +
      'There is no route that changes or deletes an entry.',
    security: [{ session: [] }],
    parameters: locationParams,
    request: { query: ActivityQuery as never },
    responses: {
      200: {
        description: 'One page of entries, or the CSV',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: { ...json('ActivityPage'), 'text/csv': { schema: { type: 'string' } } },
      },
      ...activityErrors,
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/activity/people',
    operationId: 'listActivityPeople',
    tags: ['audit'],
    summary:
      'The staff members who changed a reservation at the location between the local dates from and to (FEAT-016).',
    security: [{ session: [] }],
    parameters: locationParams,
    request: { query: ActivityPeopleQuery as never },
    responses: { 200: withRequestId('The people', 'ActivityPeople'), ...activityErrors } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/export',
    operationId: 'exportOrganisation',
    tags: ['audit'],
    summary:
      'Download the organisation’s data as a ZIP of CSV files (block B28b; decision B9; DR-83 c): locations, zones, ' +
      'tables, services, guests, reservations and the waitlist. Organisation-wide guest.export with step-up; ' +
      'generated on request, nothing is stored; audited as organisation.exported. Allowed in read-only.',
    security: [{ session: [] }],
    parameters: [{ $ref: '#/components/parameters/OrgId' }] as never,
    responses: {
      200: {
        description: 'The ZIP file (Content-Disposition: attachment)',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: { 'application/zip': { schema: { type: 'string', format: 'binary' } } },
      },
      401: err('No valid session (UNAUTHENTICATED)'),
      403: err('Without organisation-wide guest.export (FORBIDDEN), or STEP_UP_REQUIRED'),
      404: err('Organisation outside the caller’s scope (NOT_FOUND)'),
    },
  });
}

/**
 * Guests (block B08; GUEST-001..004, HQ-005; register DR-26, DR-52, DR-53).
 * Organisation-wide; a grant at any location of the organisation reaches its
 * guests, and location data is shown only for the locations the caller
 * reaches. Every change takes an Idempotency-Key and the CSRF token; merge,
 * undo and export need a reason, which the audit stores.
 */
function registerGuests(registry: OpenAPIRegistry): void {
  const schemas = {
    Guest,
    GuestPage,
    CreateGuestRequest,
    UpdateGuestRequest,
    AnonymiseGuestRequest,
    GuestListItem,
    GuestHere,
    RecordConsentRequest,
    MergeGuestRequest,
    MergeResult,
    ReasonRequest,
    UndoMergeResult,
    GuestExport,
    InvoiceDetails,
    InvoiceDetailsInput,
    GuestInvoiceDetailsRequest,
  };
  for (const [name, schema] of Object.entries(schemas)) registry.registerComponent('schemas', name, component(schema));
  for (const name of ['guestId', 'mergeId']) {
    registry.registerComponent('parameters', name === 'guestId' ? 'GuestId' : 'MergeId', {
      name,
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const security = [{ session: [] }];
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation or guest outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (without the permission) or CSRF_INVALID'),
    422: err('VALIDATION_FAILED, with details (for example phone: invalid_phone)'),
  };
  const change = (...names: string[]) => params('OrgId', ...names, 'IdempotencyKey', 'CsrfToken');

  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/guests',
    operationId: 'searchGuests',
    tags: ['guests'],
    summary:
      'Search the organisation’s live guests (permission guest.read): q matches part of the name, the start of ' +
      'the email or, when it looks like a phone number, digits of the phone; without q, all live guests by name. ' +
      'Cursor pagination.',
    security,
    parameters: params('OrgId'),
    request: { query: GuestQuery },
    responses: {
      200: withRequestId('One page of guests', 'GuestPage'),
      ...read,
      422: err('VALIDATION_FAILED (also a bad cursor)'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/guests',
    operationId: 'createGuest',
    tags: ['guests'],
    summary:
      'Create a guest (permission guest.modify). The email is unique per organisation; the phone is normalised to ' +
      'E.164 with the organisation’s country and may be shared by several guests.',
    security,
    parameters: change(),
    request: { body: body('CreateGuestRequest') },
    responses: {
      201: withRequestId('Created', 'Guest'),
      ...write,
      409: err('Another live guest has this email (GUEST_EMAIL_EXISTS)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/guests/{guestId}',
    operationId: 'getGuest',
    tags: ['guests'],
    summary:
      'One guest with consent state and the location data of the locations the caller reaches (guest.read). ' +
      'A merged profile answers with status merged and mergedIntoId.',
    security,
    parameters: params('OrgId', 'GuestId'),
    responses: { 200: withRequestId('The guest', 'Guest'), ...read },
  });
  registry.registerPath({
    method: 'put',
    path: '/orgs/{orgId}/guests/{guestId}',
    operationId: 'updateGuest',
    tags: ['guests'],
    summary: 'Replace a live guest’s editable fields (permission guest.modify; version required).',
    security,
    parameters: change('GuestId'),
    request: { body: body('UpdateGuestRequest') },
    responses: {
      200: withRequestId('Updated', 'Guest'),
      ...write,
      409: err('STALE_VERSION, GUEST_EMAIL_EXISTS or GUEST_NOT_LIVE (merged or anonymised)'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/guests/{guestId}/anonymise',
    operationId: 'anonymiseGuest',
    tags: ['guests'],
    summary:
      'FEAT-024 P6 (register DR-161 e; decision B9): staff "Delete" — the guest is anonymised exactly as retention ' +
      'does (profile, booking contacts, invoice details, messages, attachments, agreement texts), never deleted ' +
      '(permission guest.merge; version and reason required). Audited guest.anonymised.',
    security,
    parameters: change('GuestId'),
    request: { body: body('AnonymiseGuestRequest') },
    responses: {
      204: { description: 'Anonymised', headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } } },
      ...write,
      409: err('STALE_VERSION or GUEST_NOT_LIVE (merged or anonymised)'),
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/orgs/{orgId}/guests/{guestId}/invoice-details',
    operationId: 'saveGuestInvoiceDetails',
    tags: ['guests'],
    summary:
      'Save to guest profile (block B31; FEAT-006 P4; register DR-93; permission guest.modify; version required): ' +
      'the seven invoice fields on the guest, one copy for the whole organisation, offered as a one-tap fill on ' +
      'this guest’s later reservations; null or a set without any value removes them. Audited as ' +
      'guest.invoice_details_changed with field names only.',
    security,
    parameters: change('GuestId'),
    request: { body: body('GuestInvoiceDetailsRequest') },
    responses: {
      200: withRequestId('Saved; the guest', 'Guest'),
      ...write,
      409: err('STALE_VERSION or GUEST_NOT_LIVE (merged or anonymised)'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/guests/{guestId}/consent-events',
    operationId: 'recordGuestConsent',
    tags: ['guests'],
    summary:
      'Record consent or an opt-out as a new event (permission guest.modify); events are never changed and the ' +
      'current state is derived from them.',
    security,
    parameters: change('GuestId'),
    request: { body: body('RecordConsentRequest') },
    responses: {
      201: withRequestId('Recorded; the guest with its derived consent state', 'Guest'),
      ...write,
      409: err('GUEST_NOT_LIVE (merged or anonymised)'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/guests/{guestId}/merge',
    operationId: 'mergeGuest',
    tags: ['guests'],
    summary:
      'Merge another profile into this guest (permission guest.merge, reason required). Transactional and ' +
      'version-checked on both profiles; the audit event holds both profiles before and after, and the merge can ' +
      'be undone.',
    security,
    parameters: change('GuestId'),
    request: { body: body('MergeGuestRequest') },
    responses: {
      200: withRequestId('Merged', 'MergeResult'),
      ...write,
      409: err('STALE_VERSION, GUEST_NOT_LIVE or GUEST_MERGE_SELF'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/guest-merges/{mergeId}/undo',
    operationId: 'undoGuestMerge',
    tags: ['guests'],
    summary:
      'Undo a merge from its audit record (permission guest.merge, reason required): both profiles return to ' +
      'their state before the merge. Refused when the surviving profile changed since.',
    security,
    parameters: change('MergeId'),
    request: { body: body('ReasonRequest') },
    responses: {
      200: withRequestId('Undone', 'UndoMergeResult'),
      ...write,
      409: err('MERGE_ALREADY_UNDONE, MERGE_CHANGED_SINCE, MERGE_UNDO_LEGACY or GUEST_EMAIL_EXISTS'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/guests/{guestId}/export',
    operationId: 'exportGuest',
    tags: ['guests'],
    summary:
      'Export one guest’s data for a data-subject request (permission guest.export, reason required, audited): ' +
      'the profile, profiles merged into it, location data of the reached locations and the consent history.',
    security,
    parameters: change('GuestId'),
    request: { body: body('ReasonRequest') },
    responses: { 200: withRequestId('The export', 'GuestExport'), ...write },
  });
}

/**
 * Memberships and invitations (block B06; docs/security/AUTHORIZATION-MATRIX.md).
 * Inviting and revoking are sensitive actions (step-up) and tenant mutations
 * (Idempotency-Key, CSRF); accepting an invitation happens before any session.
 */
function registerAuthorization(registry: OpenAPIRegistry): void {
  registry.registerComponent('schemas', 'InviteRequest', component(InviteRequest));
  registry.registerComponent('schemas', 'Membership', component(Membership));
  registry.registerComponent('schemas', 'AcceptInvitationRequest', component(AcceptInvitationRequest));
  registry.registerComponent('schemas', 'MeMembership', component(MeMembership));
  registry.registerComponent('parameters', 'MembershipId', {
    name: 'membershipId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });

  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const noContent = (description: string) => ({
    description,
    headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
  });
  const security = [{ session: [] }];
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const scoped = {
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err(
      'FORBIDDEN (without user.manage, or the role exceeds your own: ROLE_NOT_GRANTABLE), CSRF_INVALID or STEP_UP_REQUIRED',
    ),
    404: err('Organisation, location or membership outside the caller’s scope, or unknown (NOT_FOUND)'),
  };

  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/users/invite',
    operationId: 'inviteUser',
    tags: ['memberships'],
    summary:
      'Invite a person with a role, for the whole organisation or one location (permission user.manage, step-up). ' +
      'The invitation email is queued; the link is single-use and valid for 7 days.',
    security,
    parameters: params('OrgId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('InviteRequest') } as never },
    responses: {
      201: withRequestId('Invited (status invited)', 'Membership'),
      ...scoped,
      409: err('The person already has a live membership or invitation here (MEMBERSHIP_EXISTS)'),
      422: err('VALIDATION_FAILED or UNKNOWN_ROLE (also a role whose scope does not fit the location choice)'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/memberships/{membershipId}',
    operationId: 'revokeMembership',
    tags: ['memberships'],
    summary:
      'Revoke a membership or a pending invitation (permission user.manage in its scope, step-up). Takes effect ' +
      'at once; sessions bound to the organisation end. Repeating it changes nothing.',
    security,
    parameters: params('MembershipId', 'IdempotencyKey', 'CsrfToken'),
    responses: {
      204: noContent('Revoked'),
      ...scoped,
      409: err('It is the organisation’s last administrator (LAST_ADMINISTRATOR)'),
    },
  });
  // FEAT-015 (DR-133, DR-152): Settings → Staff, permissions per staff member.
  registry.registerComponent('schemas', 'StaffList', component(StaffList));
  registry.registerComponent('schemas', 'StaffMember', component(StaffMember));
  registry.registerComponent('schemas', 'StaffPermissionsRequest', component(StaffPermissionsRequest));
  registry.registerComponent('schemas', 'StaffRoleRequest', component(StaffRoleRequest));
  registry.registerComponent('schemas', 'StaffActiveRequest', component(StaffActiveRequest));
  registry.registerComponent('schemas', 'StaffPinRequest', component(StaffPinRequest));
  registry.registerComponent('schemas', 'StaffPinResult', component(StaffPinResult));
  const staffChange = {
    ...scoped,
    403: err(
      'FORBIDDEN without user.manage; ROLE_NOT_GRANTABLE (the person’s or the new role exceeds your own), ' +
        'PERMISSION_NOT_GRANTABLE (a permission you do not hold), OWN_PERMISSIONS, CSRF_INVALID or STEP_UP_REQUIRED',
    ),
    404: err('Organisation, location or membership outside the caller’s scope, head office, or unknown (NOT_FOUND)'),
    409: err('The staff member was changed meanwhile (STALE_VERSION)'),
  };
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/staff',
    operationId: 'listStaff',
    tags: ['memberships'],
    summary:
      'The staff of a location and head office (read only), each with role, role defaults, overrides and the ' +
      'effective permissions; the roles and permissions the caller may give (user.manage; FEAT-015).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The staff', 'StaffList'), ...scoped },
  });
  registry.registerPath({
    method: 'put',
    path: '/orgs/{orgId}/locations/{locationId}/staff/{membershipId}/permissions',
    operationId: 'setStaffPermissions',
    tags: ['memberships'],
    summary:
      'Replace a staff member’s permission overrides (user.manage, step-up; FEAT-015). An empty list is “back to ' +
      'the default of the role”; a value equal to the role is no override. Never overridable: location.read, the ' +
      'owner’s and Guestit permissions, and change or cancel for Floor Staff (DR-133). One audit entry ' +
      'auth.permission_changed per changed permission; takes effect on the person’s next request.',
    security,
    parameters: params('OrgId', 'LocationId', 'MembershipId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('StaffPermissionsRequest') } as never },
    responses: {
      200: withRequestId('The staff member as now', 'StaffMember'),
      ...staffChange,
      422: err('VALIDATION_FAILED (not_overridable)'),
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/orgs/{orgId}/locations/{locationId}/staff/{membershipId}/role',
    operationId: 'setStaffRole',
    tags: ['memberships'],
    summary:
      'Change a staff member’s role at the location (user.manage, step-up; FEAT-015). The overrides stay; those ' +
      'equal to the new role are marked redundant, and Floor Staff lose a granted change or cancel. Audited as ' +
      'auth.role_changed.',
    security,
    parameters: params('OrgId', 'LocationId', 'MembershipId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('StaffRoleRequest') } as never },
    responses: {
      200: withRequestId('The staff member as now', 'StaffMember'),
      ...staffChange,
      422: err('UNKNOWN_ROLE, or VALIDATION_FAILED (role_scope: an organisation role at a location)'),
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/orgs/{orgId}/locations/{locationId}/staff/{membershipId}/active',
    operationId: 'setStaffActive',
    tags: ['memberships'],
    summary:
      'Switch a staff member’s access at the location off or on (user.manage, step-up; FEAT-024 P11, DR-161 ah). ' +
      'Off = suspended: the membership grants nothing, the person’s sessions in the organisation end, the history ' +
      'stays. Audited auth.membership_suspended / auth.membership_resumed.',
    security,
    parameters: params('OrgId', 'LocationId', 'MembershipId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('StaffActiveRequest') } as never },
    responses: {
      200: withRequestId('The staff member as now', 'StaffMember'),
      ...staffChange,
      422: err('STAFF_INVITED (the invitation was not accepted yet), VALIDATION_FAILED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/locations/{locationId}/staff/{membershipId}/pin',
    operationId: 'newStaffPin',
    tags: ['memberships'],
    summary:
      'A new random six-digit PIN for an active staff member, answered once (user.manage, step-up; FEAT-024 P11, ' +
      'DR-161 c). Only the Argon2id hash is stored; earlier PIN failures are cleared. Audited auth.pin_reset ' +
      'without the PIN.',
    security,
    parameters: params('OrgId', 'LocationId', 'MembershipId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('StaffPinRequest') } as never },
    responses: {
      200: withRequestId('The new PIN, once, and the staff member', 'StaffPinResult'),
      ...staffChange,
      409: err('STALE_VERSION, or PIN_SHARED (the person also works for another organisation)'),
      422: err('STAFF_NOT_ACTIVE, VALIDATION_FAILED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/auth/invitations/accept',
    operationId: 'acceptInvitation',
    tags: ['auth'],
    summary:
      'Accept an invitation: a new account sets its password, an existing one confirms its password. ' +
      'Activates the membership and signs in.',
    request: { body: { required: true, content: json('AcceptInvitationRequest') } as never },
    responses: {
      200: withRequestId(`Signed in; Set-Cookie session and CSRF cookies`, 'SessionResponse'),
      400: err('Unknown, used, expired or withdrawn invitation (TOKEN_INVALID)'),
      401: err('Wrong password for an existing account (INVALID_CREDENTIALS)'),
      422: err('VALIDATION_FAILED or PASSWORD_POLICY'),
      429: err('Too many attempts (RATE_LIMITED)'),
    },
  });
}

/**
 * Staff identity (block B05; docs/security/AUTHENTICATION.md). Auth routes do
 * not take an Idempotency-Key (register DR-42): each is naturally idempotent
 * or single-use, and replaying a stored answer would hand out a session.
 */
function registerAuth(registry: OpenAPIRegistry): void {
  const schemas = {
    EmailCodeRequest,
    EmailCodeChallenge,
    EmailCodeVerify,
    LoginRequest,
    StepUpRequest,
    ForgotPasswordRequest,
    ResetPasswordRequest,
    ChangePasswordRequest,
    VerifyEmailRequest,
    SetLocaleRequest,
    SetPinRequest,
    TrustDeviceRequest,
    PinSwitchRequest,
    SessionResponse,
    SessionList,
    TrustedDevice,
    DeviceStaffList,
    Me,
  };
  for (const [name, schema] of Object.entries(schemas)) registry.registerComponent('schemas', name, component(schema));
  registry.registerComponent('securitySchemes', 'session', {
    type: 'apiKey',
    in: 'cookie',
    name: SESSION_COOKIE,
    description: `Opaque session cookie (HttpOnly, Secure, SameSite=Lax). State-changing requests also send ${CSRF_HEADER}.`,
  });
  registry.registerComponent('securitySchemes', 'trustedDevice', {
    type: 'apiKey',
    in: 'cookie',
    name: DEVICE_COOKIE,
    description: 'Long-lived cookie of a device trusted for PIN switching at one location.',
  });
  registry.registerComponent('parameters', 'CsrfToken', {
    name: CSRF_HEADER,
    in: 'header',
    required: true,
    description:
      'CSRF token of the session (from the last SessionResponse or the __Host-guestit_csrf cookie). 403 CSRF_INVALID without it.',
    schema: { type: 'string' },
  });

  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const noContent = (description: string) => ({
    description,
    headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
  });
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const csrf = { $ref: '#/components/parameters/CsrfToken' };
  const session = [{ session: [] }];
  const signedIn = { 401: err('No valid session (UNAUTHENTICATED)') };
  const mutation = { ...signedIn, 403: err('CSRF_INVALID') };
  const sensitive = { ...signedIn, 403: err('CSRF_INVALID or STEP_UP_REQUIRED') };
  const invalid = { 422: err('Body fails validation (VALIDATION_FAILED, with details)') };
  const limited = { 429: err('Too many attempts (RATE_LIMITED)') };
  const sessionOpened = withRequestId(
    `Session opened or rotated; Set-Cookie ${SESSION_COOKIE} (HttpOnly) and ${CSRF_COOKIE}`,
    'SessionResponse',
  );

  const paths: Parameters<OpenAPIRegistry['registerPath']>[0][] = [
    {
      method: 'post',
      path: '/auth/email-code/request',
      operationId: 'requestEmailCode',
      summary: 'Request a browser-bound email code (same response for every address)',
      request: { body: body('EmailCodeRequest') },
      responses: {
        202: withRequestId('Challenge; HttpOnly browser cookie, no code in response', 'EmailCodeChallenge'),
        ...invalid,
        ...limited,
      },
    },
    {
      method: 'post',
      path: '/auth/email-code/verify',
      operationId: 'verifyEmailCode',
      summary: 'Consume email code once; 12-hour session or hard 7-day remembered session',
      request: { body: body('EmailCodeVerify') },
      responses: { 200: sessionOpened, 401: err('CODE_INVALID'), ...invalid, ...limited },
    },
    {
      method: 'post',
      path: '/auth/email-only/sign-in',
      operationId: 'signInWithoutCode',
      summary: 'Demo switch (DR-195): sign in by address alone; 404 unless DEMO_EMAIL_ONLY_SIGN_IN=on',
      request: { body: body('EmailCodeRequest') },
      responses: { 200: sessionOpened, 401: err('CODE_INVALID'), 404: err('NOT_FOUND'), ...invalid, ...limited },
    },
    {
      method: 'post',
      path: '/auth/step-up/email-code/request',
      operationId: 'requestStepUpEmailCode',
      summary: 'Send a code to the signed-in user, bound to this session',
      security: session,
      parameters: [csrf],
      responses: { 202: withRequestId('Challenge', 'EmailCodeChallenge'), ...mutation, ...limited },
    },
    {
      method: 'post',
      path: '/auth/step-up/email-code/verify',
      operationId: 'verifyStepUpEmailCode',
      summary: 'Confirm sensitive action by email; rotate without extending expiry',
      security: session,
      parameters: [csrf],
      request: { body: body('EmailCodeVerify') },
      responses: { 200: sessionOpened, ...mutation, ...invalid, ...limited },
    },
    {
      method: 'post',
      path: '/auth/login',
      operationId: 'login',
      summary: 'Sign in with email and password',
      request: { body: body('LoginRequest') },
      responses: {
        200: sessionOpened,
        401: err('Unknown address, wrong password, locked or unverified account — one answer (INVALID_CREDENTIALS)'),
        ...invalid,
        ...limited,
      },
    },
    {
      method: 'post',
      path: '/auth/logout',
      operationId: 'logout',
      summary: 'Sign out: the session is revoked server-side',
      security: session,
      parameters: [csrf] as never,
      responses: { 204: noContent('Signed out'), ...mutation },
    },
    {
      method: 'get',
      path: '/me',
      operationId: 'getMe',
      summary: 'The signed-in user and the current session (memberships and permissions: block B06)',
      security: session,
      responses: { 200: withRequestId('Profile and session', 'Me'), ...signedIn },
    },
    {
      method: 'put',
      path: '/auth/locale',
      operationId: 'setMyLocale',
      summary:
        "Set the signed-in user's own language (nl or en) for the interface and for emails; " +
        'takes no Idempotency-Key: setting a value twice has the same effect (block B16, DR-50)',
      security: session,
      parameters: [csrf] as never,
      request: { body: body('SetLocaleRequest') },
      responses: { 204: noContent('Language saved'), ...mutation, ...invalid },
    },
    {
      method: 'get',
      path: '/auth/sessions',
      operationId: 'listSessions',
      summary: 'The user’s active sessions',
      security: session,
      responses: { 200: withRequestId('Active sessions', 'SessionList'), ...signedIn },
    },
    {
      method: 'delete',
      path: '/auth/sessions',
      operationId: 'revokeOtherSessions',
      summary: 'Revoke all of the user’s sessions except the current one',
      security: session,
      parameters: [csrf] as never,
      responses: { 204: noContent('Revoked'), ...mutation },
    },
    {
      method: 'delete',
      path: '/auth/sessions/{sessionId}',
      operationId: 'revokeSession',
      summary: 'Revoke one of the user’s own sessions',
      security: session,
      parameters: [
        csrf,
        { name: 'sessionId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
      ] as never,
      responses: { 204: noContent('Revoked'), ...mutation, 404: err('Not one of the user’s sessions (NOT_FOUND)') },
    },
    {
      method: 'post',
      path: '/auth/step-up',
      operationId: 'stepUp',
      summary: 'Confirm the password again; sensitive actions are allowed for 10 minutes (session rotates)',
      security: session,
      parameters: [csrf] as never,
      request: { body: body('StepUpRequest') },
      responses: { 200: sessionOpened, ...mutation, ...invalid, ...limited },
    },
    {
      method: 'post',
      path: '/auth/password/forgot',
      operationId: 'forgotPassword',
      summary: 'Request a password-reset link; the answer is the same for known and unknown addresses',
      request: { body: body('ForgotPasswordRequest') },
      responses: { 202: noContent('Accepted'), ...invalid, ...limited },
    },
    {
      method: 'post',
      path: '/auth/password/reset',
      operationId: 'resetPassword',
      summary: 'Set a new password with a single-use link (30 minutes); revokes every session of the user',
      request: { body: body('ResetPasswordRequest') },
      responses: {
        204: noContent('Password reset; sign in again'),
        400: err('Unknown, used or expired link (TOKEN_INVALID)'),
        422: err('VALIDATION_FAILED or PASSWORD_POLICY'),
        ...limited,
      },
    },
    {
      method: 'put',
      path: '/auth/password',
      operationId: 'changePassword',
      summary: 'Change the password (step-up); revokes every session and opens a new one',
      security: session,
      parameters: [csrf] as never,
      request: { body: body('ChangePasswordRequest') },
      responses: { 200: sessionOpened, ...sensitive, 422: err('VALIDATION_FAILED or PASSWORD_POLICY') },
    },
    {
      method: 'post',
      path: '/auth/email/verify',
      operationId: 'verifyEmail',
      summary: 'Confirm an email address with a single-use link',
      request: { body: body('VerifyEmailRequest') },
      responses: { 204: noContent('Confirmed'), 400: err('TOKEN_INVALID'), ...invalid },
    },
    {
      method: 'put',
      path: '/auth/pin',
      operationId: 'setPin',
      summary: 'Set or change the personal six-digit PIN (password session only)',
      security: session,
      parameters: [csrf] as never,
      request: { body: body('SetPinRequest') },
      responses: {
        204: noContent('PIN set'),
        ...signedIn,
        403: err('CSRF_INVALID or PASSWORD_SESSION_REQUIRED'),
        ...invalid,
      },
    },
    {
      method: 'post',
      path: '/auth/devices',
      operationId: 'trustDevice',
      summary: 'Trust this device for PIN switching at a location (permission device.trust, step-up)',
      security: session,
      parameters: [csrf] as never,
      request: { body: body('TrustDeviceRequest') },
      responses: {
        201: withRequestId(`Trusted; Set-Cookie ${DEVICE_COOKIE}`, 'TrustedDevice'),
        ...signedIn,
        403: err('CSRF_INVALID, STEP_UP_REQUIRED or FORBIDDEN'),
        404: err('Organisation or location outside the caller’s scope, or unknown (NOT_FOUND)'),
        ...invalid,
      },
    },
    {
      method: 'delete',
      path: '/auth/devices/{deviceId}',
      operationId: 'untrustDevice',
      summary: 'Revoke a device’s trust and end its PIN sessions (permission device.trust, step-up)',
      security: session,
      parameters: [
        csrf,
        { name: 'deviceId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
      ] as never,
      responses: {
        204: noContent('Untrusted'),
        ...signedIn,
        403: err('CSRF_INVALID, STEP_UP_REQUIRED or FORBIDDEN'),
        404: err('Unknown device, or outside the caller’s scope (NOT_FOUND)'),
      },
    },
    {
      method: 'get',
      path: '/auth/devices/{deviceId}/staff',
      operationId: 'listDeviceStaff',
      summary: 'People who may switch to themselves with a PIN on this trusted device',
      security: [{ trustedDevice: [] }],
      parameters: [
        { name: 'deviceId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
      ] as never,
      responses: {
        200: withRequestId('Staff of the device’s location with a PIN', 'DeviceStaffList'),
        401: err('No trusted-device cookie, or the device is no longer trusted (DEVICE_NOT_TRUSTED)'),
        404: err('Not this device (NOT_FOUND)'),
      },
    },
    {
      method: 'post',
      path: '/auth/pin-switch',
      operationId: 'pinSwitch',
      summary: 'Switch user with a PIN on a trusted device; ends the previous session on the device',
      security: [{ trustedDevice: [] }],
      request: { body: body('PinSwitchRequest') },
      responses: {
        200: sessionOpened,
        401: err('DEVICE_NOT_TRUSTED, or a wrong PIN / no access (PIN_INVALID)'),
        403: err(
          'Five wrong PINs: PIN switching disabled on this device until a password sign-in (PIN_SWITCH_DISABLED)',
        ),
        ...invalid,
        ...limited,
      },
    },
  ];
  for (const path of paths) registry.registerPath({ tags: ['auth'], ...path });
}

export function buildOpenApiDocument(version: string): ReturnType<OpenApiGeneratorV31['generateDocument']> {
  const generator = new OpenApiGeneratorV31(buildRegistry().definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Guestit Reservations API',
      version,
      description: 'Generated from the Zod schemas in packages/contracts. Do not edit by hand.',
    },
  });
}

/**
 * Services, channel policy, date exceptions, service settings and the
 * operational day (block B09; SVC-001..007; PRODUCT-DECISIONS §1–3, §5, §7;
 * ADR 0016; register DR-54). Per location. Nothing is deleted: services and
 * exceptions are archived. Changes take an Idempotency-Key and the CSRF token.
 */
function registerServices(registry: OpenAPIRegistry): void {
  const schemas = {
    Service,
    ServiceList,
    CreateServiceRequest,
    UpdateServiceRequest,
    ServiceException,
    ServiceExceptionList,
    CreateServiceExceptionRequest,
    UpdateServiceExceptionRequest,
    ServiceSettings,
    UpdateServiceSettingsRequest,
    OperationalDay,
    DaySummaryList,
  };
  for (const [name, schema] of Object.entries(schemas)) registry.registerComponent('schemas', name, component(schema));
  for (const [component_, name] of [
    ['ServiceId', 'serviceId'],
    ['ExceptionId', 'exceptionId'],
  ] as const) {
    registry.registerComponent('parameters', component_, {
      name,
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location or record outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (without settings.modify) or CSRF_INVALID'),
    422: err('VALIDATION_FAILED, with details'),
  };
  const change = (...names: string[]) => params('OrgId', 'LocationId', ...names, 'IdempotencyKey', 'CsrfToken');

  registry.registerPath({
    method: 'get',
    path: `${base}/services`,
    operationId: 'listServices',
    tags: ['services'],
    summary: 'The week services of a location (settings.modify), by weekday, start and id; archived ones on request.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: ServiceListQuery },
    responses: { 200: withRequestId('The services', 'ServiceList'), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/services`,
    operationId: 'createService',
    tags: ['services'],
    summary:
      'Create a week service (settings.modify). An end at or before the start runs into the next day; a channel ' +
      'window outside the service is clamped to it.',
    security,
    parameters: change(),
    request: { body: body('CreateServiceRequest') },
    responses: { 201: withRequestId('Created', 'Service'), ...write },
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/services/{serviceId}`,
    operationId: 'updateService',
    tags: ['services'],
    summary:
      'Replace a service’s editable fields, or archive it with active: false (settings.modify; version required). ' +
      'Never moves or cancels a reservation.',
    security,
    parameters: change('ServiceId'),
    request: { body: body('UpdateServiceRequest') },
    responses: { 200: withRequestId('Updated', 'Service'), ...write, 409: err('STALE_VERSION') },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/service-exceptions`,
    operationId: 'listServiceExceptions',
    tags: ['services'],
    summary:
      'Date exceptions of a location that overlap the range (settings.modify); from defaults to the location’s ' +
      'today. Archived ones on request.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: ServiceExceptionQuery },
    responses: { 200: withRequestId('The exceptions', 'ServiceExceptionList'), ...read, 422: err('VALIDATION_FAILED') },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/service-exceptions`,
    operationId: 'createServiceException',
    tags: ['services'],
    summary:
      'Create a date exception (settings.modify): close, or amend with a mode per service; a service not listed in ' +
      'an amend is closed. At least one channel; at most 366 days.',
    security,
    parameters: change(),
    request: { body: body('CreateServiceExceptionRequest') },
    responses: { 201: withRequestId('Created', 'ServiceException'), ...write },
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/service-exceptions/{exceptionId}`,
    operationId: 'updateServiceException',
    tags: ['services'],
    summary: 'Replace a date exception, or archive it with active: false (settings.modify; version required).',
    security,
    parameters: change('ExceptionId'),
    request: { body: body('UpdateServiceExceptionRequest') },
    responses: { 200: withRequestId('Updated', 'ServiceException'), ...write, 409: err('STALE_VERSION') },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/service-settings`,
    operationId: 'getServiceSettings',
    tags: ['services'],
    summary:
      'Stay duration, turn time, stay rules and the auto-checkout margin of a location (settings.modify); the ' +
      'defaults with version 0 until first saved.',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The settings', 'ServiceSettings'), ...read },
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/service-settings`,
    operationId: 'updateServiceSettings',
    tags: ['services'],
    summary: 'Replace the service settings and stay rules (settings.modify; version required, 0 for the first save).',
    security,
    parameters: change(),
    request: { body: body('UpdateServiceSettingsRequest') },
    responses: { 200: withRequestId('Updated', 'ServiceSettings'), ...write, 409: err('STALE_VERSION') },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/operational-day`,
    operationId: 'getOperationalDay',
    tags: ['services'],
    summary:
      'The services of one business date (reservation.read) with their channel windows after exceptions and week ' +
      'policy, in local time and as UTC instants, in the location’s zone. businessDate defaults to the ' +
      'location’s today. Reservation totals and conflicts are added by blocks B12 and B13.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: OperationalDayQuery },
    responses: { 200: withRequestId('The operational day', 'OperationalDay'), ...read, 422: err('VALIDATION_FAILED') },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/day-summary`,
    operationId: 'getDaySummary',
    tags: ['services'],
    summary:
      'FEAT-024 P3: per business date of from..to (at most 42 days) the live reservations, guests, peak occupancy ' +
      'against the seats, the counts per service and a closure notice, for the Week and Month views (reservation.read).',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: DaySummaryQuery },
    responses: { 200: withRequestId('The days', 'DaySummaryList'), ...read, 422: err('VALIDATION_FAILED') },
  });
}

/**
 * The floor (block B10; TABLE-001..003, TABLE-006 data, TABLE-008, TABLE-009,
 * OPT-012, the margin of CAP-004; register DR-56, DR-57). Per location.
 * Objects in use are archived; DELETE works only while nothing refers to
 * them. Changes take an Idempotency-Key and the CSRF token.
 */
function registerFloor(registry: OpenAPIRegistry): void {
  const schemas = {
    Zone,
    ZoneList,
    CreateZoneRequest,
    UpdateZoneRequest,
    UpdateZoneOverbookingRequest,
    ReorderZonesRequest,
    ZoneRemovalImpact,
    RemoveZoneRequest,
    ZoneRemovalResult,
    ZoneRemovalUndoResult,
    Table,
    TableList,
    CreateTableRequest,
    UpdateTableRequest,
    Combination,
    CombinationList,
    CreateCombinationRequest,
    UpdateCombinationRequest,
    TableBlock,
    TableBlockList,
    CreateTableBlockRequest,
    UpdateTableBlockRequest,
    Floor,
    FloorPlanSet,
    FloorPlanPreview,
    PreviewFloorPlanRequest,
    ReplaceFloorPlanRequest,
  };
  for (const [name, schema] of Object.entries(schemas)) registry.registerComponent('schemas', name, component(schema));
  for (const [componentName, name] of [
    ['ZoneId', 'zoneId'],
    ['TableId', 'tableId'],
    ['CombinationId', 'combinationId'],
    ['BlockId', 'blockId'],
    ['RemovalId', 'removalId'],
  ] as const) {
    registry.registerComponent('parameters', componentName, {
      name,
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location or record outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (without the permission) or CSRF_INVALID'),
    422: err('VALIDATION_FAILED, with details'),
  };
  const change = (...names: string[]) => params('OrgId', 'LocationId', ...names, 'IdempotencyKey', 'CsrfToken');
  const noContent = {
    description: 'Deleted',
    headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
  };

  const resource = (
    plural: string,
    idParam: string,
    schema: string,
    listSchema: string,
    createSchema: string,
    updateSchema: string,
    label: string,
    notes: { create: string; update: string; remove: string; conflict: string },
    query: z.ZodObject,
  ) => {
    registry.registerPath({
      method: 'get',
      path: `${base}/${plural}`,
      operationId: `list${schema}s`,
      tags: ['floor'],
      summary: `The ${label}s of a location (settings.modify); archived ones on request.`,
      security,
      parameters: params('OrgId', 'LocationId'),
      request: { query },
      responses: { 200: withRequestId(`The ${label}s`, listSchema), ...read, 422: err('VALIDATION_FAILED') },
    });
    registry.registerPath({
      method: 'post',
      path: `${base}/${plural}`,
      operationId: `create${schema}`,
      tags: ['floor'],
      summary: notes.create,
      security,
      parameters: change(),
      request: { body: body(createSchema) },
      responses: { 201: withRequestId('Created', schema), ...write },
    });
    registry.registerPath({
      method: 'put',
      path: `${base}/${plural}/{${idParam[0]!.toLowerCase()}${idParam.slice(1)}}`,
      operationId: `update${schema}`,
      tags: ['floor'],
      summary: notes.update,
      security,
      parameters: change(idParam),
      request: { body: body(updateSchema) },
      responses: { 200: withRequestId('Updated', schema), ...write, 409: err(`STALE_VERSION or ${notes.conflict}`) },
    });
    registry.registerPath({
      method: 'delete',
      path: `${base}/${plural}/{${idParam[0]!.toLowerCase()}${idParam.slice(1)}}`,
      operationId: `delete${schema}`,
      tags: ['floor'],
      summary: notes.remove,
      security,
      parameters: change(idParam),
      responses: { 204: noContent, ...write, 409: err(`${schema.toUpperCase()}_IN_USE: archive it instead`) },
    });
  };

  resource(
    'zones',
    'ZoneId',
    'Zone',
    'ZoneList',
    'CreateZoneRequest',
    'UpdateZoneRequest',
    'zone',
    {
      create: 'Create a zone (settings.modify); its overbooking margin starts at 0.',
      update: 'Replace a zone’s editable fields, or archive it (settings.modify; version required). Not the margin.',
      remove: 'Delete a zone that has no tables or combinations (settings.modify).',
      conflict: 'nothing else',
    },
    z.strictObject({ includeArchived: FloorListQuery.shape.includeArchived }),
  );
  resource(
    'tables',
    'TableId',
    'Table',
    'TableList',
    'CreateTableRequest',
    'UpdateTableRequest',
    'table',
    {
      create: 'Create a table in a zone of the location (settings.modify). Attributes from the fixed catalogue.',
      update:
        'Replace a table’s editable fields, or archive it (settings.modify; version required). A table in a ' +
        'combination cannot change zone.',
      remove: 'Delete a table that no combination, block or reservation refers to (settings.modify).',
      conflict: 'TABLE_IN_COMBINATION (zone change)',
    },
    FloorListQuery,
  );
  resource(
    'table-combinations',
    'CombinationId',
    'Combination',
    'CombinationList',
    'CreateCombinationRequest',
    'UpdateCombinationRequest',
    'combination',
    {
      create:
        'Create a combination of at least two live tables of one zone (settings.modify); it links only through ' +
        'tableIds and occupies all of them when booked.',
      update: 'Replace a combination, or archive it (settings.modify; version required).',
      remove: 'Delete a combination that no reservation refers to (settings.modify).',
      conflict: 'nothing else',
    },
    FloorListQuery,
  );
  resource(
    'table-blocks',
    'BlockId',
    'TableBlock',
    'TableBlockList',
    'CreateTableBlockRequest',
    'UpdateTableBlockRequest',
    'table block',
    {
      create:
        'Take a table out of service between two local moments (settings.modify). Existing reservations are never ' +
        'moved. 422 nonexistent-local-time or ambiguous-local-time (with options) for times around a clock change.',
      update: 'Replace a block (settings.modify; version required).',
      remove: 'Lift a block (settings.modify).',
      conflict: 'BLOCK_OVERLAP (another block of this table covers part of the period)',
    },
    TableBlockQuery,
  );
  // FEAT-013 (register DR-137, DR-140, DR-153): zone order, removal with relocation, undo.
  registry.registerPath({
    method: 'put',
    path: `${base}/zones/order`,
    operationId: 'reorderZones',
    tags: ['floor'],
    summary: 'Put every live zone of the location in a new order (settings.modify); every screen follows it.',
    security,
    parameters: change(),
    request: { body: body('ReorderZonesRequest') },
    responses: { 200: withRequestId('The live zones in their new order', 'ZoneList'), ...write },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/zones/{zoneId}/removal`,
    operationId: 'getZoneRemovalImpact',
    tags: ['floor'],
    summary:
      'What removing the zone would touch (settings.modify): its tables, combinations and upcoming reservations, ' +
      'whether it is the last zone, and the undo period.',
    security,
    parameters: params('OrgId', 'LocationId', 'ZoneId'),
    responses: { 200: withRequestId('The impact', 'ZoneRemovalImpact'), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/zones/{zoneId}/removal`,
    operationId: 'removeZone',
    tags: ['floor'],
    summary:
      'Remove a zone (settings.modify; version required), in one transaction: the zone, its tables and ' +
      'combinations are archived; every upcoming reservation in it moves to the best table elsewhere, or keeps ' +
      'its time and party size in "To assign" without a table. Nothing is cancelled. Undo within the period.',
    security,
    parameters: change('ZoneId'),
    request: { body: body('RemoveZoneRequest') },
    responses: {
      200: withRequestId('Removed; how many moved and how many wait in "To assign"', 'ZoneRemovalResult'),
      ...write,
      409: err('STALE_VERSION, LAST_ZONE (a location keeps one zone) or CAPACITY_CHANGED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/zone-removals/{removalId}/undo`,
    operationId: 'undoZoneRemoval',
    tags: ['floor'],
    summary:
      'Undo a zone removal within its period (settings.modify): the zone, tables and combinations come back; ' +
      'each reservation returns to its own table when that is still free and it was not changed since.',
    security,
    parameters: change('RemovalId'),
    responses: {
      200: withRequestId('Undone; how many came back and how many stayed', 'ZoneRemovalUndoResult'),
      ...write,
      409: err('ALREADY_UNDONE or UNDO_EXPIRED'),
    },
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/zones/{zoneId}/overbooking`,
    operationId: 'updateZoneOverbooking',
    tags: ['floor'],
    summary:
      'Set the zone’s overbooking margin, whole percent 0–30, for bookings without a table (capacity.modify; ' +
      'version required).',
    security,
    parameters: change('ZoneId'),
    request: { body: body('UpdateZoneOverbookingRequest') },
    responses: { 200: withRequestId('Updated', 'Zone'), ...write, 409: err('STALE_VERSION') },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/floor`,
    operationId: 'getFloor',
    tags: ['floor'],
    summary:
      'The floor model of a location in one call (reservation.read): zones, tables, combinations and the blocks ' +
      'overlapping the date (default: the location’s today). Archived objects on request.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: FloorQuery },
    responses: { 200: withRequestId('The floor', 'Floor'), ...read, 422: err('VALIDATION_FAILED') },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/floor-plan`,
    operationId: 'getFloorPlan',
    tags: ['floor'],
    summary:
      'The drawn floor plan of a location (reservation.read): where each table stands and what is around it. No ' +
      'plans = no drawing (DR-208).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The drawing', 'FloorPlanSet'), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/floor-plan/import/preview`,
    operationId: 'previewFloorPlan',
    tags: ['floor'],
    summary:
      'What a layout file of the till would link (settings.modify): tables by name, once on both sides. Writes ' +
      'nothing.',
    security,
    parameters: change(),
    request: { body: body('PreviewFloorPlanRequest') },
    responses: { 200: withRequestId('What would be linked, and what not', 'FloorPlanPreview'), ...write },
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/floor-plan`,
    operationId: 'replaceFloorPlan',
    tags: ['floor'],
    summary:
      'Replace the drawing with the previewed file (settings.modify; the preview’s fingerprint required). Never ' +
      'creates or changes a table.',
    security,
    parameters: change(),
    request: { body: body('ReplaceFloorPlanRequest') },
    responses: {
      200: withRequestId('Replaced', 'FloorPlanSet'),
      ...write,
      409: err('FLOOR_PLAN_CHANGED: tables or the drawing changed since the preview'),
    },
  });
}

function registerCapacity(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    CapacitySettings,
    UpdateCapacitySettingsRequest,
    CreateHoldRequest,
    Hold,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'HoldId', {
    name: 'holdId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location or record outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (without the permission) or CSRF_INVALID'),
    422: err('VALIDATION_FAILED, with details; nonexistent-local-time; ambiguous-local-time (with options)'),
  };
  const change = (...names: string[]) => params('OrgId', 'LocationId', ...names, 'IdempotencyKey', 'CsrfToken');
  registry.registerPath({
    method: 'get',
    path: `${base}/capacity-settings`,
    operationId: 'getCapacitySettings',
    tags: ['capacity'],
    summary: 'The location’s capacity settings (capacity.modify); version 0 while the defaults apply (all limits off).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The settings', 'CapacitySettings'), ...read },
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/capacity-settings`,
    operationId: 'updateCapacitySettings',
    tags: ['capacity'],
    summary:
      'Replace the capacity settings (capacity.modify; version required): service limit for inherit, arrival ' +
      'pacing and windows, overbooking master switch, hold length. Never moves a reservation.',
    security,
    parameters: change(),
    request: { body: body('UpdateCapacitySettingsRequest') },
    responses: { 200: withRequestId('Updated', 'CapacitySettings'), ...write, 409: err('STALE_VERSION') },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/holds`,
    operationId: 'createHold',
    tags: ['capacity'],
    summary:
      'Hold capacity for a party while a booking is completed (reservation.create; T11). The full capacity check ' +
      'runs under the capacity lock; the hold counts until it is consumed, released or expires.',
    security,
    parameters: change(),
    request: { body: body('CreateHoldRequest') },
    responses: {
      201: withRequestId('Held', 'Hold'),
      ...write,
      409: err('CAPACITY_CHANGED: the capacity is no longer there (details name the rule)'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: `${base}/holds/{holdId}`,
    operationId: 'releaseHold',
    tags: ['capacity'],
    summary: 'Release a hold (reservation.create); releasing an expired or released hold succeeds as well.',
    security,
    parameters: change('HoldId'),
    responses: {
      204: { description: 'Released', headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } } },
      ...write,
      409: err('HOLD_CONSUMED: the hold already became a reservation'),
    },
  });
}

/**
 * Availability (block B14; CAP-006; decision T11; register DR-65). Indicative:
 * computed from a snapshot, possibly cached, never a confirmation — the write
 * path decides under the capacity lock.
 */
function registerAvailability(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({ DayAvailability, MonthAvailability })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation or location outside the caller’s scope, or unknown (NOT_FOUND)'),
    422: err('VALIDATION_FAILED'),
  };
  registry.registerPath({
    method: 'get',
    path: `${base}/availability`,
    operationId: 'getAvailability',
    tags: ['availability'],
    summary:
      'INDICATIVE bookable times of one calendar date for a party and channel (reservation.read): the day status, ' +
      'how the party books (book, request, too-large) and each time with the stay offered. Requests and live ' +
      'holds count as taken; online the lead time and horizon apply. Never a confirmation: booking runs the full ' +
      'check under the capacity lock and may answer 409 CAPACITY_CHANGED. No guest data.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: AvailabilityQuery },
    responses: { 200: withRequestId('The availability of the date', 'DayAvailability'), ...read },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/availability/month`,
    operationId: 'getAvailabilityMonth',
    tags: ['availability'],
    summary:
      'INDICATIVE day status (bookable, closed, full, outside) of every date of a month for a party and channel ' +
      '(reservation.read), with the location’s today and, online, the last date within the horizon. No guest data.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: AvailabilityMonthQuery },
    responses: { 200: withRequestId('The day status of the month', 'MonthAvailability'), ...read },
  });
}

/**
 * Reservations (block B15; RES-001, RES-003..006, RES-014; registers DR-61..67).
 * The authoritative write path: every create and every change that touches
 * capacity runs the full check under the capacity lock.
 */
function registerReservations(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    Reservation,
    ReservationList,
    ReservationResult,
    CreateReservationRequest,
    UpdateReservationRequest,
    CancelReservationRequest,
    DeleteReservationRequest,
    ResendConfirmationRequest,
    SetReservationOptionRequest,
    ReservationReminder,
    CreateAgreementRequest,
    ReservationAgreement,
    ReservationAgreementList,
    AgreementVersionRequest,
    SwapTablesRequest,
    SwapTablesResult,
    NoShowRequest,
    RestoreReservationRequest,
    ConfirmRequestRequest,
    ProposeTimeRequest,
    VisitRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'ReservationId', {
    name: 'reservationId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}/reservations';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location or reservation outside the caller’s scope, or unknown (NOT_FOUND)'),
    422: err('VALIDATION_FAILED'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (without the permission, also table.assign or reservation.overbook) or CSRF_INVALID'),
    422: err(
      'VALIDATION_FAILED with details (validation codes such as too-small, outside-service, no-table, lead, ' +
        'horizon, maxpax); nonexistent-local-time; ambiguous-local-time (with options)',
    ),
  };
  const change = (...names: string[]) => params('OrgId', 'LocationId', ...names, 'IdempotencyKey', 'CsrfToken');
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'listReservations',
    tags: ['reservations'],
    summary:
      'The reservations of one business date (reservation.read), by arrival; filter on booking status, zone, ' +
      'contact (name, email or phone) and unassigned (active bookings without a table). Block B31: q also ' +
      'matches the invoice name and description, and invoice=true|false keeps only reservations with or without ' +
      'invoice details; each reservation carries its invoice details, hasInvoiceDetails and attachmentCount.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: ReservationQuery },
    responses: { 200: withRequestId('The reservations', 'ReservationList'), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: base,
    operationId: 'createReservation',
    tags: ['reservations'],
    summary:
      'Create a reservation (reservation.create; table.assign with a table; reservation.overbook with an override ' +
      'of outside-service, arrival-cap or service-cap and a reason). AUTHORITATIVE: the full capacity check runs ' +
      'under the capacity lock. The contact is linked to a guest profile on email or phone, never on the name; ' +
      'conflicting evidence leaves it unlinked for a person (guestLink).',
    security,
    parameters: change(),
    request: { body: body('CreateReservationRequest') },
    responses: {
      201: withRequestId('Created', 'ReservationResult'),
      ...write,
      409: err(
        'CAPACITY_CHANGED (details name the rule), HOLD_EXPIRED, HOLD_CONSUMED, IDEMPOTENCY_MISMATCH, ' +
          'IDEMPOTENCY_IN_PROGRESS',
      ),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{reservationId}`,
    operationId: 'getReservation',
    tags: ['reservations'],
    summary: 'One reservation (reservation.read).',
    security,
    parameters: params('OrgId', 'LocationId', 'ReservationId'),
    responses: { 200: withRequestId('The reservation', 'Reservation'), ...read },
  });
  registry.registerPath({
    method: 'patch',
    path: `${base}/{reservationId}`,
    operationId: 'updateReservation',
    tags: ['reservations'],
    summary:
      'Change a reservation (reservation.modify; table.assign on a seat change; version required). A change of ' +
      'date, time, duration, party size, table or zone runs the full check; a refused change leaves the ' +
      'reservation exactly as it was.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('UpdateReservationRequest') },
    responses: {
      200: withRequestId('Changed', 'ReservationResult'),
      ...write,
      409: err('STALE_VERSION, CAPACITY_CHANGED, INVALID_TRANSITION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/swap`,
    operationId: 'swapTables',
    tags: ['reservations'],
    summary:
      'FEAT-024 P2: swap tables (reservation.modify and table.assign). The booking takes the table of otherId ' +
      '(at date and time, when given) and the other booking takes its table, in one transaction; each move is ' +
      'checked by the capacity engine and a refusal changes nothing.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('SwapTablesRequest') },
    responses: {
      200: withRequestId('Swapped', 'SwapTablesResult'),
      ...write,
      409: err('STALE_VERSION, ASSIGNMENT_LOCKED, INVALID_TRANSITION, CAPACITY_CHANGED, IDEMPOTENCY_MISMATCH'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/delete`,
    operationId: 'deleteReservation',
    tags: ['reservations'],
    summary:
      'FEAT-024 P5: "Delete" (reservation.cancel). A live reservation is cancelled as with cancel and hidden ' +
      'from the day lists; a cancelled or no-show one is only hidden. Nothing is deleted: the reservation and ' +
      'its history stay. A seated or finished visit is refused.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('DeleteReservationRequest') },
    responses: {
      200: withRequestId('Deleted (cancelled and hidden)', 'Reservation'),
      ...write,
      409: err('STALE_VERSION, INVALID_TRANSITION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{reservationId}/reminder`,
    operationId: 'getReservationReminder',
    tags: ['reservations'],
    summary:
      'FEAT-024 P5: the reminder line of the editor (reservation.read): planned or sent per the message log, ' +
      'and how many days ahead it was booked against the location threshold.',
    security,
    parameters: params('OrgId', 'LocationId', 'ReservationId'),
    responses: { 200: withRequestId('The reminder', 'ReservationReminder'), ...read },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/guest/{guestId}`,
    operationId: 'listGuestReservations',
    tags: ['reservations'],
    summary:
      'FEAT-024 P6: one guest’s visit history at this location (reservation.read), newest first, at most 50; ' +
      'deleted (hidden) reservations are left out.',
    security,
    parameters: params('OrgId', 'LocationId', 'GuestId'),
    responses: { 200: withRequestId('The reservations', 'ReservationList'), ...read },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{reservationId}/agreements`,
    operationId: 'listReservationAgreements',
    tags: ['reservations'],
    summary: 'FEAT-024 P5 part 3: the agreements and benefits of a reservation (reservation.read), oldest first.',
    security,
    parameters: params('OrgId', 'LocationId', 'ReservationId'),
    responses: { 200: withRequestId('The agreements', 'ReservationAgreementList'), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/agreements`,
    operationId: 'addReservationAgreement',
    tags: ['reservations'],
    summary:
      'FEAT-024 P5 part 3: add a free product, a discount or another agreement (reservation.modify). Nothing is ' +
      'charged or sent to a POS. Refused on a cancelled or no-show reservation (409 RESERVATION_NOT_LIVE).',
    security,
    parameters: change('ReservationId'),
    request: { body: body('CreateAgreementRequest') },
    responses: {
      201: withRequestId('Added', 'ReservationAgreement'),
      ...write,
      409: err('RESERVATION_NOT_LIVE, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/agreements/{agreementId}/use`,
    operationId: 'useReservationAgreement',
    tags: ['reservations'],
    summary: 'FEAT-024 P5 part 3: register the use of everything still open (reservation.service; version required).',
    security,
    parameters: change('ReservationId', 'AgreementId'),
    request: { body: body('AgreementVersionRequest') },
    responses: {
      200: withRequestId('Used', 'ReservationAgreement'),
      ...write,
      409: err('STALE_VERSION, AGREEMENT_USED, RESERVATION_NOT_LIVE, IDEMPOTENCY_MISMATCH'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/agreements/{agreementId}/remove`,
    operationId: 'removeReservationAgreement',
    tags: ['reservations'],
    summary: 'FEAT-024 P5 part 3: remove an unused agreement (reservation.modify; kept as removed, audited).',
    security,
    parameters: change('ReservationId', 'AgreementId'),
    request: { body: body('AgreementVersionRequest') },
    responses: {
      204: { description: 'Removed', headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } } },
      ...write,
      409: err('STALE_VERSION, AGREEMENT_USED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/resend-confirmation`,
    operationId: 'resendConfirmation',
    tags: ['reservations'],
    summary:
      'FEAT-024 P5: queue the confirmation (or "request received") once more (reservation.modify). Only a live, ' +
      'expected reservation with an e-mail address or phone number.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('ResendConfirmationRequest') },
    responses: {
      200: withRequestId('Queued', 'Reservation'),
      ...write,
      409: err('INVALID_TRANSITION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/option`,
    operationId: 'setReservationOption',
    tags: ['reservations'],
    summary:
      'ZC item 2: hold a live, expected reservation "under option" until a moment after now and before its ' +
      'arrival, or lift the option (until: null) (reservation.modify; version required). The table stays held; ' +
      'an option that runs out is shown as expired, never cancelled by itself. Audited reservation.option_set / ' +
      'reservation.option_cleared.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('SetReservationOptionRequest') },
    responses: {
      200: withRequestId('Set', 'Reservation'),
      ...write,
      409: err('STALE_VERSION, INVALID_TRANSITION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('VALIDATION_FAILED (until/option_in_past, until/option_after_arrival)'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/cancel`,
    operationId: 'cancelReservation',
    tags: ['reservations'],
    summary:
      'Cancel (reservation.cancel): frees service, zone and table capacity at once; cancelling twice is one ' +
      'cancellation.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('CancelReservationRequest') },
    responses: {
      200: withRequestId('Cancelled', 'Reservation'),
      ...write,
      409: err('STALE_VERSION, INVALID_TRANSITION (for example visit-in-progress), IDEMPOTENCY_MISMATCH'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/no-show`,
    operationId: 'markNoShow',
    tags: ['reservations'],
    summary:
      'No-show (reservation.cancel; block B17): a confirmed reservation whose visit has not started; frees the ' +
      'table and records the no-show fee per guest × party size when the location has one — nothing is charged. ' +
      'Marking twice is one no-show.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('NoShowRequest') },
    responses: {
      200: withRequestId('Marked as no-show', 'Reservation'),
      ...write,
      409: err('STALE_VERSION, INVALID_TRANSITION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/restore`,
    operationId: 'restoreReservation',
    tags: ['reservations'],
    summary:
      'Restore a cancelled or no-show reservation to confirmed (reservation.cancel; block B17). The full capacity ' +
      'check runs first; when the table or capacity was taken in the meantime the answer is 409 CAPACITY_CHANGED ' +
      'and the reservation stays as it was.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('RestoreReservationRequest') },
    responses: {
      200: withRequestId('Restored', 'ReservationResult'),
      ...write,
      409: err('STALE_VERSION, INVALID_TRANSITION, CAPACITY_CHANGED, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/confirm`,
    operationId: 'confirmRequest',
    tags: ['reservations'],
    summary:
      'Confirm a booking request (reservation.modify; table.assign when naming a table; reservation.overbook for ' +
      'an override; RES-014, block B17). The full check runs without the large-party exemption.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('ConfirmRequestRequest') },
    responses: {
      200: withRequestId('Confirmed', 'ReservationResult'),
      ...write,
      409: err('STALE_VERSION, INVALID_TRANSITION, CAPACITY_CHANGED, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    },
  });
  // ZC item 6: propose another time for a request; the guest accepts it from the manage link.
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/proposal`,
    operationId: 'proposeTime',
    tags: ['reservations'],
    summary:
      'Propose another arrival for a booking request (reservation.modify; version required). The new time is ' +
      'checked like the request itself; nothing is held. The guest gets the time_proposal message; a new proposal ' +
      'replaces the old one. 422 until/proposal_in_past, nonexistent or ambiguous local time.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('ProposeTimeRequest') },
    responses: {
      200: withRequestId('Proposed', 'Reservation'),
      ...write,
      409: err(
        'STALE_VERSION, INVALID_TRANSITION (not a request), ASSIGNMENT_LOCKED (unlock the table first), ' +
          'CAPACITY_CHANGED, IDEMPOTENCY_MISMATCH',
      ),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{reservationId}/visit`,
    operationId: 'setVisitStatus',
    tags: ['reservations'],
    summary:
      'Visit status: arrived, seated, done, or back (reservation.service; Floor Staff may). Done frees the table ' +
      'from now plus turn time.',
    security,
    parameters: change('ReservationId'),
    request: { body: body('VisitRequest') },
    responses: {
      200: withRequestId('Changed', 'Reservation'),
      ...write,
      409: err('STALE_VERSION, INVALID_TRANSITION, CAPACITY_CHANGED (reopening a done visit), IDEMPOTENCY_MISMATCH'),
    },
  });
}

/**
 * The public booking API and guest self-service (block B15; RES-002, RES-013;
 * decisions B10, B17). No session, no CSRF; scope from the slug or the token.
 */
function registerPublicBooking(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    PublicLocation,
    PublicHoldRequest,
    PublicHold,
    PublicReservationRequest,
    PublicReservationResult,
    ManageView,
    ManageCancelRequest,
    ManageChangeRequest,
    AcceptProposalRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'PublicSlug', {
    name: 'slug',
    in: 'path',
    required: true,
    schema: { type: 'string', pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' },
  });
  registry.registerComponent('parameters', 'ManageToken', {
    name: 'token',
    in: 'path',
    required: true,
    description: 'The 128-bit token of the guest’s manage link (base64url, 22 characters).',
    schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{22}$' },
  });
  registry.registerComponent('parameters', 'CaptchaToken', {
    name: CAPTCHA_HEADER,
    in: 'header',
    required: false,
    description: 'Only when the API answered 403 CAPTCHA_REQUIRED (abuse signals); never for an ordinary booking.',
    schema: { type: 'string', maxLength: 4096 },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const limited = { 429: err('RATE_LIMITED (per IP or per location); Retry-After says when to try again') };
  const unknown = { 404: err('Unknown or archived public address (NOT_FOUND)') };
  const write = {
    ...limited,
    ...unknown,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err(
      'CAPTCHA_REQUIRED: abuse signals fired; repeat with a valid X-Captcha-Token. PUBLIC_BOOKING_CLOSED: the restaurant’s trial has ended (block B28b)',
    ),
    422: err('VALIDATION_FAILED with details (lead, horizon, maxpax, outside-service, no-table …); time errors'),
  };
  const base = '/public/book/{slug}';
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'getPublicLocation',
    tags: ['public'],
    summary: 'The booking facts of a location by its public address: name, today, online rules. No session.',
    parameters: params('PublicSlug'),
    responses: { 200: withRequestId('The location', 'PublicLocation'), ...limited, ...unknown },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/availability`,
    operationId: 'getPublicAvailability',
    tags: ['public'],
    summary: 'INDICATIVE online bookable times of one date for a party (as the staff availability, channel online).',
    parameters: params('PublicSlug'),
    request: { query: PublicAvailabilityQuery },
    responses: {
      200: withRequestId('The availability', 'DayAvailability'),
      ...limited,
      ...unknown,
      422: err('VALIDATION_FAILED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/availability/month`,
    operationId: 'getPublicAvailabilityMonth',
    tags: ['public'],
    summary: 'INDICATIVE online day status of every date of a month for a party.',
    parameters: params('PublicSlug'),
    request: { query: PublicAvailabilityMonthQuery },
    responses: {
      200: withRequestId('The day status of the month', 'MonthAvailability'),
      ...limited,
      ...unknown,
      422: err('VALIDATION_FAILED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/holds`,
    operationId: 'createPublicHold',
    tags: ['public'],
    summary:
      'Hold a table for the party while the guest completes the booking. The server chooses the table under the ' +
      'capacity lock (the smallest that fits, a single table before a combination); lead time and horizon apply.',
    parameters: params('PublicSlug', 'IdempotencyKey', 'CaptchaToken'),
    request: { body: body('PublicHoldRequest') },
    responses: {
      201: withRequestId('Held', 'PublicHold'),
      ...write,
      409: err('CAPACITY_CHANGED, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/reservations`,
    operationId: 'createPublicReservation',
    tags: ['public'],
    summary:
      'Book online (RES-002): consumes the hold when given, otherwise chooses a table under the capacity lock; a ' +
      'party above the online maximum becomes a request without a table (RES-014). Answers the guest’s manage link ' +
      'once.',
    parameters: params('PublicSlug', 'IdempotencyKey', 'CaptchaToken'),
    request: { body: body('PublicReservationRequest') },
    responses: {
      201: withRequestId('Booked', 'PublicReservationResult'),
      ...write,
      409: err(
        'HOLD_EXPIRED (with fresh offers), HOLD_CONSUMED, CAPACITY_CHANGED, DUPLICATE_RESERVATION, ' +
          'EXPERIENCE_UNAVAILABLE (block B32: the chosen offer is gone; nothing booked), ' +
          'GOOGLE_PAUSED (block B33: ref=google while Google is paused or off; the plain link still books), ' +
          'IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS',
      ),
    },
  });
  const token = {
    ...limited,
    404: err('Unknown token (NOT_FOUND)'),
    410: err('MANAGE_LINK_EXPIRED: the visit is over'),
  };
  registry.registerPath({
    method: 'get',
    path: '/manage/{token}',
    operationId: 'getManagedReservation',
    tags: ['public'],
    summary: 'The guest’s own reservation (RES-013), until the planned end of the visit.',
    parameters: params('ManageToken'),
    responses: { 200: withRequestId('The reservation', 'ManageView'), ...token },
  });
  registry.registerPath({
    method: 'post',
    path: '/manage/{token}/cancel',
    operationId: 'cancelManagedReservation',
    tags: ['public'],
    summary:
      'The guest cancels free of charge up to and including exactly cancelHours before arrival; later the answer ' +
      'is 409 CANCEL_WINDOW_CLOSED and the guest contacts the restaurant, unless the location allows late ' +
      'cancellation online: then it is cancelled and marked late, only with acceptLate (otherwise 409 ' +
      'LATE_CANCEL_NOT_CONFIRMED). Cancelling twice is one cancellation.',
    parameters: params('ManageToken', 'IdempotencyKey'),
    request: { body: body('ManageCancelRequest') },
    responses: {
      200: withRequestId('Cancelled', 'ManageView'),
      ...token,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      409: err(
        'CANCEL_WINDOW_CLOSED, LATE_CANCEL_NOT_CONFIRMED (late, without acceptLate), INVALID_TRANSITION ' +
          '(the visit started), IDEMPOTENCY_MISMATCH',
      ),
      422: err('VALIDATION_FAILED'),
    },
  });
  // ZC item 6: the guest accepts the time the restaurant proposed for their request.
  registry.registerPath({
    method: 'post',
    path: '/manage/{token}/proposal/accept',
    operationId: 'acceptProposedTime',
    tags: ['public'],
    summary:
      'The guest accepts the proposed time: the request moves to it and is confirmed in one step, checked by the ' +
      'engine again (nothing was held). The body names the proposal the page showed; another one standing now ' +
      'is refused (NO_PROPOSAL). The guest gets the "request confirmed" message. Accepting twice answers the ' +
      'confirmed reservation.',
    parameters: params('ManageToken', 'IdempotencyKey'),
    request: { body: body('AcceptProposalRequest') },
    responses: {
      200: withRequestId('Moved and confirmed', 'ManageView'),
      ...token,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      409: err(
        'NO_PROPOSAL (the proposal can no longer be accepted: none, passed, not the one shown, changed ' +
          'meanwhile or no room; the reason stays internal), IDEMPOTENCY_MISMATCH',
      ),
    },
  });
  // FEAT-022 (DR-147, DR-159): the guest changes date, time and party size through the one engine.
  registry.registerPath({
    method: 'get',
    path: '/manage/{token}/availability',
    operationId: 'getManagedAvailability',
    tags: ['public'],
    summary:
      'INDICATIVE online times of one date for the guest’s change, with the reservation’s own type (as the ' +
      'booking page). The guest’s own table still counts as taken here; the change itself does not count it.',
    parameters: params('ManageToken'),
    request: { query: ManageAvailabilityQuery },
    responses: { 200: withRequestId('The availability', 'DayAvailability'), ...token, 422: err('VALIDATION_FAILED') },
  });
  registry.registerPath({
    method: 'get',
    path: '/manage/{token}/availability/month',
    operationId: 'getManagedAvailabilityMonth',
    tags: ['public'],
    summary: 'INDICATIVE online day status of every date of a month for the guest’s change.',
    parameters: params('ManageToken'),
    request: { query: ManageAvailabilityMonthQuery },
    responses: {
      200: withRequestId('The day status of the month', 'MonthAvailability'),
      ...token,
      422: err('VALIDATION_FAILED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/manage/{token}/change',
    operationId: 'changeManagedReservation',
    tags: ['public'],
    summary:
      'The guest moves their confirmed booking to another date, time or party size, checked like a new online ' +
      'booking (booking window, online party limit, capacity; the server chooses the table). Allowed while a free ' +
      'cancellation is; the guest gets the change e-mail.',
    parameters: params('ManageToken', 'IdempotencyKey'),
    request: { body: body('ManageChangeRequest') },
    responses: {
      200: withRequestId('Changed', 'ManageView'),
      ...token,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      409: err(
        'CHANGE_NOT_ALLOWED (not confirmed, a locked table or an agreed Booking Experience), CANCEL_WINDOW_CLOSED, ' +
          'CAPACITY_CHANGED / VALIDATION_FAILED details (no table, outside service), IDEMPOTENCY_MISMATCH',
      ),
      422: err('VALIDATION_FAILED with details (lead, horizon, maxpax, outside-service); time errors'),
    },
  });
}

/**
 * The waitlist (block B17; RES-009; register DR-68). Every mutation needs
 * reservation.create; an offer is recorded only — no message is sent until
 * notifications arrive (block B22).
 */
function registerWaitlist(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    WaitlistEntry,
    WaitlistList,
    WaitlistResult,
    CreateWaitlistEntryRequest,
    UpdateWaitlistEntryRequest,
    WaitlistOfferRequest,
    WaitlistAnswerRequest,
    WaitlistConvertRequest,
    WaitlistRemoveRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'WaitlistEntryId', {
    name: 'entryId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}/waitlist';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location or entry outside the caller’s scope, or unknown (NOT_FOUND)'),
    422: err('VALIDATION_FAILED'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (also table.assign when naming a table, reservation.overbook for an override) or CSRF_INVALID'),
    422: err(
      'VALIDATION_FAILED with details: waitlist off (waitlist/off), phone needed to offer (phone/required), ' +
        'invalid_phone, capacity codes such as too-small, outside-service, no-table',
    ),
    409: err('STALE_VERSION, INVALID_TRANSITION, CAPACITY_CHANGED, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
  };
  const change = (...names: string[]) => params('OrgId', 'LocationId', ...names, 'IdempotencyKey', 'CsrfToken');
  const entry = `${base}/{entryId}`;
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'listWaitlist',
    tags: ['waitlist'],
    summary:
      'The open entries (waiting or offered) of one business date (reservation.read): priority first, then ' +
      'who waits longest.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: WaitlistQuery },
    responses: { 200: withRequestId('The open entries', 'WaitlistList'), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: base,
    operationId: 'addToWaitlist',
    tags: ['waitlist'],
    summary:
      'Put a guest on the waitlist (reservation.create). The quoted wait is the location’s setting; the wanted ' +
      'time defaults to now plus that wait (or 30 minutes).',
    security,
    parameters: change(),
    request: { body: body('CreateWaitlistEntryRequest') },
    responses: {
      201: withRequestId('Added', 'WaitlistEntry'),
      ...write,
      409: err(
        'WAITLIST_FULL (the date already holds the location’s maximum of open entries; ZC item 7), ' +
          'IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS',
      ),
    },
  });
  registry.registerPath({
    method: 'patch',
    path: entry,
    operationId: 'updateWaitlistEntry',
    tags: ['waitlist'],
    summary: 'Change an open entry (reservation.create; version required).',
    security,
    parameters: change('WaitlistEntryId'),
    request: { body: body('UpdateWaitlistEntryRequest') },
    responses: { 200: withRequestId('Changed', 'WaitlistEntry'), ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${entry}/offer`,
    operationId: 'offerWaitlistTable',
    tags: ['waitlist'],
    summary:
      'Offer a table now (reservation.create): the server chooses the best free table for the party under the ' +
      'capacity lock, or checks the one staff name. The offer is recorded with its answer deadline; nothing is ' +
      'sent to the guest yet (block B22). Needs a phone number.',
    security,
    parameters: change('WaitlistEntryId'),
    request: { body: body('WaitlistOfferRequest') },
    responses: { 200: withRequestId('Offered', 'WaitlistEntry'), ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${entry}/answer`,
    operationId: 'answerWaitlistOffer',
    tags: ['waitlist'],
    summary:
      'Record the guest’s answer (reservation.create). accepted: a confirmed reservation now, the guest seated, ' +
      'after the full check — on another table when the offered one was taken, or the offer lapses and the guest ' +
      'stays on the list. declined or expired: the offer is withdrawn.',
    security,
    parameters: change('WaitlistEntryId'),
    request: { body: body('WaitlistAnswerRequest') },
    responses: { 200: withRequestId('Answered', 'WaitlistResult'), ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${entry}/convert`,
    operationId: 'convertWaitlistEntry',
    tags: ['waitlist'],
    summary:
      'Book a reservation at the wanted (or given) time instead (reservation.create), with the full check; the ' +
      'server chooses the table unless one is named.',
    security,
    parameters: change('WaitlistEntryId'),
    request: { body: body('WaitlistConvertRequest') },
    responses: { 200: withRequestId('Booked', 'WaitlistResult'), ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${entry}/remove`,
    operationId: 'removeWaitlistEntry',
    tags: ['waitlist'],
    summary: 'Take the guest off the list (reservation.create). The entry is kept, marked removed.',
    security,
    parameters: change('WaitlistEntryId'),
    request: { body: body('WaitlistRemoveRequest') },
    responses: { 200: withRequestId('Removed', 'WaitlistEntry'), ...write },
  });
}

/**
 * The table optimizer (block B19; OPT-002..004, OPT-011; decision B11 advice
 * only; register DR-85): HQ and location configuration, a plan for one
 * service (read only) and applying the moves staff accept in one transaction.
 */
function registerOptimizer(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    OrganisationOptimizerConfig,
    UpdateOrganisationOptimizerConfigRequest,
    LocationOptimizerConfig,
    UpdateLocationOptimizerConfigRequest,
    PlanRequest,
    Plan,
    ApplyPlanRequest,
    ApplyPlanResult,
    OptimizerDecision,
    DecisionPage,
    Explanation,
    RecommendationList,
    IgnoreRecommendationRequest,
    IgnoreRecommendationResult,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const security = [{ session: [] }];
  const org = '/orgs/{orgId}';
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location or service outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN or CSRF_INVALID'),
    409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    422: err(
      'VALIDATION_FAILED (component_unavailable: a weight above 0 for a component computed only from block B21)',
    ),
  };
  const orgChange = params('OrgId', 'IdempotencyKey', 'CsrfToken');
  const change = params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken');
  registry.registerPath({
    method: 'get',
    path: `${org}/optimizer/config`,
    operationId: 'getOrganisationOptimizerConfig',
    tags: ['optimizer'],
    summary:
      'The organisation’s optimizer defaults (optimizer.configure): a weight per score component and the cutoff ' +
      'in minutes before the service starts. Version 0 while the built-in defaults apply.',
    security,
    parameters: params('OrgId'),
    responses: { 200: withRequestId('The defaults', 'OrganisationOptimizerConfig'), ...read },
  });
  registry.registerPath({
    method: 'put',
    path: `${org}/optimizer/config`,
    operationId: 'updateOrganisationOptimizerConfig',
    tags: ['optimizer'],
    summary: 'Change the organisation’s optimizer defaults (optimizer.configure; audited).',
    security,
    parameters: orgChange,
    request: { body: body('UpdateOrganisationOptimizerConfigRequest') },
    responses: { 200: withRequestId('Updated', 'OrganisationOptimizerConfig'), ...write },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/optimizer/config`,
    operationId: 'getLocationOptimizerConfig',
    tags: ['optimizer'],
    summary:
      'A location’s effective optimizer configuration (optimizer.configure): each value with its source ' +
      '(organisation or location) and HQ’s value. Advice is the only mode (decision B11).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The configuration', 'LocationOptimizerConfig'), ...read },
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/optimizer/config`,
    operationId: 'updateLocationOptimizerConfig',
    tags: ['optimizer'],
    summary:
      'Set or remove a location’s overrides (optimizer.configure; audited): a value overrides, null takes HQ’s ' +
      'value again. The weights are overridden as one set.',
    security,
    parameters: change,
    request: { body: body('UpdateLocationOptimizerConfigRequest') },
    responses: { 200: withRequestId('Updated', 'LocationOptimizerConfig'), ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assignments/plan`,
    operationId: 'planService',
    tags: ['optimizer'],
    summary:
      'A table plan for one service (table.assign; read only, nothing changes; as every POST it carries an ' +
      'Idempotency-Key). Plans only provisional assignments and reservations without a table; final and locked ' +
      'ones stay. The same input and optimizer version give the same plan. Beyond the time budget: 503 ' +
      'OPTIMIZER_UNAVAILABLE, and manual assignment keeps working.',
    security,
    parameters: change,
    request: { body: body('PlanRequest') },
    responses: {
      200: withRequestId('The plan', 'Plan'),
      ...read,
      400: write[400],
      422: err('VALIDATION_FAILED (for example no such service on that date)'),
      503: err('OPTIMIZER_UNAVAILABLE: no plan within the time budget'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assignments/plan/apply`,
    operationId: 'applyPlan',
    tags: ['optimizer'],
    summary:
      'Apply the moves a staff member accepts (table.assign; audited) in one transaction. Every move is checked ' +
      'again before commit — the reservation version, its assignment, the lock, the cutoff, availability, ' +
      'capacity and every hard constraint; one deviation and nothing moves (409 STALE_PLAN with the moves that ' +
      'deviate). Moves only provisional assignments and reservations without a table.',
    security,
    parameters: change,
    request: { body: body('ApplyPlanRequest') },
    responses: {
      200: withRequestId('Applied', 'ApplyPlanResult'),
      ...write,
      409: err('STALE_PLAN, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('VALIDATION_FAILED'),
    },
  });
  // Block B20 (OPT-005..009; register DR-86).
  registry.registerPath({
    method: 'get',
    path: `${base}/assignments/recommendations`,
    operationId: 'listRecommendations',
    tags: ['optimizer'],
    summary:
      'Suggestions for the services of a date (table.assign; read only): the current plan of each service as ' +
      'moves with a reason and the score gain, plus the last event they answer. Computed on demand; a suggestion ' +
      'is applied with POST …/assignments/plan/apply, so nothing changes without a staff action (decision B11). ' +
      'Ignored suggestions stay hidden until the situation changes. A service whose plan exceeds the time budget ' +
      'is marked unavailable.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: RecommendationQuery },
    responses: {
      200: withRequestId('The suggestions', 'RecommendationList'),
      ...read,
      422: err('VALIDATION_FAILED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assignments/recommendations/ignore`,
    operationId: 'ignoreRecommendation',
    tags: ['optimizer'],
    summary:
      'Record that staff ignored a suggestion (table.assign; decision log). Nothing else changes; the suggestion ' +
      'stays hidden while its plan is the same.',
    security,
    parameters: change,
    request: { body: body('IgnoreRecommendationRequest') },
    responses: {
      200: withRequestId('Recorded', 'IgnoreRecommendationResult'),
      ...write,
      409: err('IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('VALIDATION_FAILED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/assignments/{assignmentId}/explain`,
    operationId: 'explainAssignment',
    tags: ['optimizer'],
    summary:
      'Why this table (reservation.read; acceptance 3): the candidates of the decision, why each other seat was ' +
      'discarded (a constraint) or ranked lower (the score), the weights and versions. An assignment from before ' +
      'block B20 gets the analysis computed now (source now).',
    security,
    parameters: [...params('OrgId', 'LocationId'), { $ref: '#/components/parameters/AssignmentId' }] as never,
    responses: { 200: withRequestId('The explanation', 'Explanation'), ...read },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/optimizer/decisions`,
    operationId: 'listOptimizerDecisions',
    tags: ['optimizer'],
    summary:
      'The decision log (audit.read; OPT-009): every table assignment and ignored suggestion between two business ' +
      'dates, oldest first, with candidates, constraints, scores, versions, the staff choice and the real outcome. ' +
      'No personal data.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: DecisionQuery },
    responses: {
      200: withRequestId('A page of decisions', 'DecisionPage'),
      ...read,
      422: err('VALIDATION_FAILED'),
    },
  });
}

/**
 * Table assignment and walk-ins (block B18; TABLE-004..007, RES-008; ADR 0004;
 * register DR-71). Assigning or moving a table stays the reservation PATCH
 * with a seat; these routes list the valid seats, lock and unlock, and seat a
 * walk-in. Every change goes through the one assignment service.
 */
function registerAssignments(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    FeasibleSeat,
    FeasibleRequest,
    FeasibleList,
    FeasibleDraftRequest,
    FeasibleDraftList,
    AssignmentLockRequest,
    WalkInOptions,
    WalkInRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'AssignmentId', {
    name: 'assignmentId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location, reservation or assignment outside the caller’s scope, or unknown (NOT_FOUND)'),
    422: err('VALIDATION_FAILED'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN or CSRF_INVALID'),
    409: err('STALE_VERSION, INVALID_TRANSITION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
  };
  const change = (...names: string[]) => params('OrgId', 'LocationId', ...names, 'IdempotencyKey', 'CsrfToken');
  registry.registerPath({
    method: 'post',
    path: `${base}/assignments/feasible`,
    operationId: 'listFeasibleSeats',
    tags: ['assignments'],
    summary:
      'The seats the constraint engine accepts for one reservation at its own time, party and stay (table.assign; ' +
      'read only; as every POST it carries an Idempotency-Key). Ordered by the placement rule; tables never ' +
      'proposed automatically are included and marked. Assign with PATCH /reservations/{id} and a seat.',
    security,
    parameters: change(),
    request: { body: body('FeasibleRequest') },
    responses: { 200: withRequestId('The valid seats', 'FeasibleList'), ...read, 400: write[400] },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assignments/feasible-draft`,
    operationId: 'listFeasibleSeatsForDraft',
    tags: ['assignments'],
    summary:
      'FEAT-023 (DR-160 d): the seats for a booking not saved yet, best first, with the stay it gets (table.assign; ' +
      'read only; as every POST it carries an Idempotency-Key). The type’s zones limit the list; its days and ' +
      'times are judged on save. Create with `seat: {type: "auto"}` to take the best one.',
    security,
    parameters: change(),
    request: { body: body('FeasibleDraftRequest') },
    responses: { 200: withRequestId('The valid seats', 'FeasibleDraftList'), ...read, 400: write[400] },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assignments/{assignmentId}/lock`,
    operationId: 'lockAssignment',
    tags: ['assignments'],
    summary:
      'Lock the active assignment (table.lock; audited): it becomes final and is not moved until unlocked. ' +
      '`version` is the reservation’s.',
    security,
    parameters: change('AssignmentId'),
    request: { body: body('AssignmentLockRequest') },
    responses: { 200: withRequestId('Locked', 'Reservation'), ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assignments/{assignmentId}/unlock`,
    operationId: 'unlockAssignment',
    tags: ['assignments'],
    summary: 'Unlock the assignment (table.lock; audited). It stays final.',
    security,
    parameters: change('AssignmentId'),
    request: { body: body('AssignmentLockRequest') },
    responses: { 200: withRequestId('Unlocked', 'Reservation'), ...write },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/walk-ins/options`,
    operationId: 'walkInOptions',
    tags: ['assignments'],
    summary:
      'The free seats now for a walk-in party (reservation.read): the arrival rounded down to the arrival slot, ' +
      'the stay for the party size, at most six seats best first.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: WalkInOptionsQuery },
    responses: { 200: withRequestId('The free seats', 'WalkInOptions'), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/walk-ins`,
    operationId: 'createWalkIn',
    tags: ['assignments'],
    summary:
      'A walk-in, seated now (reservation.create and table.assign): source walkin, a final assignment through the ' +
      'one write path; the server chooses the best free seat unless one is named. A name is not needed. Refused ' +
      'when walk-ins are off (walkins/off) or nothing is free (no-table; the waitlist is the way on).',
    security,
    parameters: change(),
    request: { body: body('WalkInRequest') },
    responses: {
      201: withRequestId('Seated', 'ReservationResult'),
      ...write,
      409: err('CAPACITY_CHANGED, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    },
  });
}

/** Block B22a: settings with inheritance, offers, phases and attribute catalogues (DR-72, DR-73). */
function registerSettings(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    OrganisationSettings,
    UpdateOrganisationSettingsRequest,
    LocationSettings,
    UpdateLocationSettingsRequest,
    Offer,
    OfferList,
    CreateOfferRequest,
    UpdateOfferRequest,
    OfferStateRequest,
    Phase,
    PhaseList,
    CreatePhaseRequest,
    UpdatePhaseRequest,
    ReorderPhasesRequest,
    TagDefinition,
    TagList,
    CreateTagRequest,
    UpdateTagRequest,
    PhaseRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  for (const name of ['OfferId', 'PhaseId', 'TagId']) {
    registry.registerComponent('parameters', name, {
      name: name.charAt(0).toLowerCase() + name.slice(1),
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  }
  const noContent = (description: string) => ({
    description,
    headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const security = [{ session: [] }];
  const org = '/orgs/{orgId}';
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location or item outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN or CSRF_INVALID'),
    409: err('STALE_VERSION, OFFER_IN_USE, PHASE_IN_USE, TAG_IN_USE, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    422: err('VALIDATION_FAILED'),
  };
  const orgChange = (...names: string[]) => params('OrgId', ...names, 'IdempotencyKey', 'CsrfToken');
  const change = (...names: string[]) => params('OrgId', 'LocationId', ...names, 'IdempotencyKey', 'CsrfToken');
  const path = (
    method: 'get' | 'post' | 'put' | 'delete',
    url: string,
    operationId: string,
    summary: string,
    parameters: never,
    request: { name?: string; query?: z.ZodType },
    responses: Record<number, unknown>,
  ) =>
    registry.registerPath({
      method,
      path: url,
      operationId,
      tags: ['settings'],
      summary,
      security,
      parameters,
      request: {
        ...(request.name ? { body: body(request.name) } : {}),
        ...(request.query ? { query: request.query as never } : {}),
      },
      responses: responses as never,
    });

  path(
    'get',
    `${org}/settings`,
    'getOrganisationSettings',
    'The organisation’s defaults (HQ) of the inheritable settings (settings.modify in the organisation scope); ' +
      'version 0 while the built-in defaults apply.',
    params('OrgId'),
    {},
    { 200: withRequestId('The defaults', 'OrganisationSettings'), ...read },
  );
  path(
    'put',
    `${org}/settings`,
    'updateOrganisationSettings',
    'Replace the HQ defaults (settings.modify in the organisation scope; audited settings.update). Locations ' +
      'without an override follow at once.',
    orgChange(),
    { name: 'UpdateOrganisationSettingsRequest' },
    { 200: withRequestId('Saved', 'OrganisationSettings'), ...write },
  );
  path(
    'get',
    `${base}/settings`,
    'getLocationSettings',
    'The location’s settings (settings.modify): each inheritable value with its source (organisation or ' +
      'location) and HQ’s value, and the location’s own values.',
    params('OrgId', 'LocationId'),
    {},
    { 200: withRequestId('The settings', 'LocationSettings'), ...read },
  );
  path(
    'put',
    `${base}/settings`,
    'updateLocationSettings',
    'Replace the location’s settings (settings.modify; audited settings.update). An override is a value; null ' +
      'follows HQ and removes the override.',
    change(),
    { name: 'UpdateLocationSettingsRequest' },
    { 200: withRequestId('Saved', 'LocationSettings'), ...write },
  );

  path(
    'get',
    `${org}/offers`,
    'listOrganisationOffers',
    'HQ offers (settings.modify in the organisation scope).',
    params('OrgId'),
    {},
    { 200: withRequestId('The offers', 'OfferList'), ...read },
  );
  path(
    'post',
    `${org}/offers`,
    'createOrganisationOffer',
    'An offer for every location of the organisation (settings.modify in the organisation scope).',
    orgChange(),
    { name: 'CreateOfferRequest' },
    { 201: withRequestId('Created', 'Offer'), ...write },
  );
  path(
    'put',
    `${org}/offers/{offerId}`,
    'updateOrganisationOffer',
    'Change or archive an HQ offer.',
    orgChange('OfferId'),
    { name: 'UpdateOfferRequest' },
    { 200: withRequestId('Saved', 'Offer'), ...write },
  );
  path(
    'delete',
    `${org}/offers/{offerId}`,
    'deleteOrganisationOffer',
    'Delete an HQ offer that no reservation ever used (409 OFFER_IN_USE otherwise: archive it).',
    orgChange('OfferId'),
    {},
    { 204: noContent('Deleted'), ...write },
  );
  path(
    'get',
    `${base}/offers`,
    'listLocationOffers',
    'The offers at the location (reservation.read: the reservation editor offers them): its own and HQ’s, each with enabledHere and usage.',
    params('OrgId', 'LocationId'),
    {},
    { 200: withRequestId('The offers', 'OfferList'), ...read },
  );
  path(
    'post',
    `${base}/offers`,
    'createLocationOffer',
    'An offer of this location only (settings.modify).',
    change(),
    { name: 'CreateOfferRequest' },
    { 201: withRequestId('Created', 'Offer'), ...write },
  );
  path(
    'put',
    `${base}/offers/{offerId}`,
    'updateLocationOffer',
    'Change or archive one of the location’s own offers (an HQ offer is read only here: 404).',
    change('OfferId'),
    { name: 'UpdateOfferRequest' },
    { 200: withRequestId('Saved', 'Offer'), ...write },
  );
  path(
    'delete',
    `${base}/offers/{offerId}`,
    'deleteLocationOffer',
    'Delete one of the location’s own offers that no reservation ever used (409 OFFER_IN_USE otherwise).',
    change('OfferId'),
    {},
    { 204: noContent('Deleted'), ...write },
  );
  path(
    'put',
    `${base}/offers/{offerId}/state`,
    'setOfferStateHere',
    'Switch an HQ offer off for this location, or back on (an explicit override; settings.modify).',
    change('OfferId'),
    { name: 'OfferStateRequest' },
    { 200: withRequestId('Saved', 'Offer'), ...write },
  );

  path(
    'get',
    `${base}/phases`,
    'listPhases',
    'The phase catalogue (reservation.read: the screens show phases).',
    params('OrgId', 'LocationId'),
    {},
    { 200: withRequestId('The phases', 'PhaseList'), ...read },
  );
  path(
    'post',
    `${base}/phases`,
    'createPhase',
    'Add a phase (settings.modify).',
    change(),
    { name: 'CreatePhaseRequest' },
    { 201: withRequestId('Created', 'Phase'), ...write },
  );
  path(
    'put',
    `${base}/phases/order`,
    'reorderPhases',
    'Put every phase in a new order (settings.modify).',
    change(),
    { name: 'ReorderPhasesRequest' },
    { 200: withRequestId('The phases', 'PhaseList'), ...write },
  );
  path(
    'put',
    `${base}/phases/{phaseId}`,
    'updatePhase',
    'Change a phase (settings.modify).',
    change('PhaseId'),
    { name: 'UpdatePhaseRequest' },
    { 200: withRequestId('Saved', 'Phase'), ...write },
  );
  path(
    'delete',
    `${base}/phases/{phaseId}`,
    'deletePhase',
    'Delete a phase no reservation carries (409 PHASE_IN_USE otherwise: switch it off).',
    change('PhaseId'),
    {},
    { 204: noContent('Deleted'), ...write },
  );

  path(
    'get',
    `${base}/tags`,
    'listTags',
    'One attribute catalogue (reservation attributes or guest characteristics; reservation.read).',
    params('OrgId', 'LocationId'),
    { query: TagQuery },
    { 200: withRequestId('The catalogue', 'TagList'), ...read },
  );
  path(
    'post',
    `${base}/tags`,
    'createTag',
    'Add an attribute (settings.modify).',
    change(),
    { name: 'CreateTagRequest' },
    { 201: withRequestId('Created', 'TagDefinition'), ...write },
  );
  path(
    'put',
    `${base}/tags/{tagId}`,
    'updateTag',
    'Change an attribute (settings.modify); a rename rewrites the name on every reservation or guest of the ' +
      'location that carries it, in one transaction.',
    change('TagId'),
    { name: 'UpdateTagRequest' },
    { 200: withRequestId('Saved', 'TagDefinition'), ...write },
  );
  path(
    'delete',
    `${base}/tags/{tagId}`,
    'deleteTag',
    'Delete an attribute nothing carries (409 TAG_IN_USE otherwise: switch it off).',
    change('TagId'),
    {},
    { 204: noContent('Deleted'), ...write },
  );

  path(
    'post',
    `${base}/reservations/{reservationId}/phase`,
    'setReservationPhase',
    'Set or clear the phase of a live reservation (reservation.service; audited). A label: the visit status ' +
      'does not change (DR-73 b).',
    change('ReservationId'),
    { name: 'PhaseRequest' },
    { 200: withRequestId('Saved', 'Reservation'), ...write },
  );
}

/** Block B22b: e-mail texts with HQ inheritance and the notification log (DR-74). */
function registerNotifications(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    NotificationTemplate,
    NotificationTemplateList,
    UpdateNotificationTemplateRequest,
    NotificationLogEntry,
    NotificationLog,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'TemplateKey', {
    name: 'key',
    in: 'path',
    required: true,
    schema: { type: 'string', enum: [...NotificationTemplate.shape.key.options] },
  });
  registry.registerComponent('parameters', 'TemplateLocale', {
    name: 'locale',
    in: 'path',
    required: true,
    schema: { type: 'string', enum: [...SUPPORTED_LOCALES] },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location, message or language outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN or CSRF_INVALID'),
    409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    422: err(
      'VALIDATION_FAILED (unknown_placeholder: a placeholder the message does not offer; missing_placeholder: ' +
        'the time proposal without {link})',
    ),
  };
  for (const [prefix, level, idPart] of [
    ['/orgs/{orgId}', ['OrgId'], 'Organisation'],
    ['/orgs/{orgId}/locations/{locationId}', ['OrgId', 'LocationId'], 'Location'],
  ] as const) {
    const who =
      idPart === 'Organisation'
        ? 'HQ’s text for every location without an own text'
        : 'the location’s own text (source location), else HQ’s (organisation), else the built-in default';
    registry.registerPath({
      method: 'get',
      path: `${prefix}/notification-templates`,
      operationId: `list${idPart}NotificationTemplates`,
      tags: ['notifications'],
      summary: `Every guest message in Dutch and English as it applies here: ${who} (settings.modify).`,
      security,
      parameters: params(...level),
      responses: { 200: withRequestId('The texts', 'NotificationTemplateList'), ...read } as never,
    });
    registry.registerPath({
      method: 'put',
      path: `${prefix}/notification-templates/{key}/{locale}`,
      operationId: `save${idPart}NotificationTemplate`,
      tags: ['notifications'],
      summary:
        'Save this level’s own text (settings.modify; audited template.update). Plain text with ' +
        'placeholders; the server renders it into a fixed layout, never HTML (DR-74 c). Version 0 creates it.',
      security,
      parameters: params(...level, 'TemplateKey', 'TemplateLocale', 'IdempotencyKey', 'CsrfToken'),
      request: { body: { required: true, content: json('UpdateNotificationTemplateRequest') } } as never,
      responses: { 200: withRequestId('Saved', 'NotificationTemplate'), ...write } as never,
    });
    registry.registerPath({
      method: 'delete',
      path: `${prefix}/notification-templates/{key}/{locale}`,
      operationId: `revert${idPart}NotificationTemplate`,
      tags: ['notifications'],
      summary:
        'Remove this level’s own text, so the level above applies again (settings.modify; audited ' +
        'template.revert). Answers the text that now applies.',
      security,
      parameters: params(...level, 'TemplateKey', 'TemplateLocale', 'IdempotencyKey', 'CsrfToken'),
      responses: { 200: withRequestId('Reverted', 'NotificationTemplate'), ...write } as never,
    });
  }
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/notifications',
    operationId: 'listNotifications',
    tags: ['notifications'],
    summary:
      'The notification log, newest first (reservation.read; DR-74 f): status, attempts, the error class and ' +
      'the recipient masked, never the address. `next` pages with `before`.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: NotificationLogQuery as never },
    responses: {
      200: withRequestId('The log', 'NotificationLog'),
      ...read,
      422: err('VALIDATION_FAILED'),
    } as never,
  });
}

/** Block B22c: HQ's combined day list and week strip, and the sibling-link settings (DR-75). */
function registerHq(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({ HqDay, HqWeek, SiblingLinks, UpdateSiblingLinksRequest })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission at organisation scope (FORBIDDEN)'),
    404: err('Organisation outside the caller’s scope (NOT_FOUND)'),
    422: err('VALIDATION_FAILED'),
  };
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/reservations',
    operationId: 'listOrganisationReservations',
    tags: ['hq'],
    summary:
      'HQ’s combined day list (reservation.read at organisation scope; DR-75 c): every location of the ' +
      'organisation for one business date, with counts per location; a reservation opens at its location.',
    security,
    parameters: params('OrgId'),
    request: { query: HqDayQuery as never },
    responses: { 200: withRequestId('The day', 'HqDay'), ...read } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/reservations/week',
    operationId: 'getOrganisationWeek',
    tags: ['hq'],
    summary:
      'Covers and reservations per location for seven business dates from `from` (reservation.read, organisation).',
    security,
    parameters: params('OrgId'),
    request: { query: HqWeekQuery as never },
    responses: { 200: withRequestId('The week', 'HqWeek'), ...read } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/sibling-links',
    operationId: 'getSiblingLinks',
    tags: ['hq'],
    summary:
      'Whether the public booking page suggests the group’s other locations, and which (settings.modify, organisation).',
    security,
    parameters: params('OrgId'),
    responses: { 200: withRequestId('The settings', 'SiblingLinks'), ...read } as never,
  });
  registry.registerPath({
    method: 'put',
    path: '/orgs/{orgId}/sibling-links',
    operationId: 'saveSiblingLinks',
    tags: ['hq'],
    summary:
      'Save the switch and the hidden locations with the organisation settings’ version (settings.modify, ' +
      'organisation; audited settings.siblings). A location of another organisation answers 422.',
    security,
    parameters: params('OrgId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('UpdateSiblingLinksRequest') } } as never,
    responses: {
      200: withRequestId('Saved', 'SiblingLinks'),
      ...read,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('FORBIDDEN or CSRF_INVALID'),
      409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    } as never,
  });
}

/** Reservation types and colours (block B29; RES-015; FEAT-003; register DR-78). */
function registerReservationTypes(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    ReservationType,
    ReservationTypeList,
    CreateReservationTypeRequest,
    UpdateReservationTypeRequest,
    ReorderReservationTypesRequest,
    ReservationTypeCounts,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'ReservationTypeId', {
    name: 'reservationTypeId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location or type outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN or CSRF_INVALID'),
    409: err('STALE_VERSION, RESERVATION_TYPE_IN_USE, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    422: err('VALIDATION_FAILED (a name the location already has: `name` `taken`)'),
  };
  const change = (...names: string[]) => params('OrgId', 'LocationId', ...names, 'IdempotencyKey', 'CsrfToken');
  const path = (
    method: 'get' | 'post' | 'put' | 'delete',
    url: string,
    operationId: string,
    summary: string,
    parameters: never,
    request: { name?: string; query?: z.ZodType },
    responses: Record<number, unknown>,
  ) =>
    registry.registerPath({
      method,
      path: url,
      operationId,
      tags: ['reservation-types'],
      summary,
      security,
      parameters,
      request: {
        ...(request.name ? { body: { required: true, content: json(request.name) } as never } : {}),
        ...(request.query ? { query: request.query as never } : {}),
      },
      responses: responses as never,
    });

  path(
    'get',
    `${base}/reservation-types`,
    'listReservationTypes',
    'The location’s reservation types with their colours, in order (reservation.read: the screens show them).',
    params('OrgId', 'LocationId'),
    {},
    { 200: withRequestId('The types', 'ReservationTypeList'), ...read },
  );
  path(
    'post',
    `${base}/reservation-types`,
    'createReservationType',
    'Add a reservation type at the end of the list (settings.modify).',
    change(),
    { name: 'CreateReservationTypeRequest' },
    { 201: withRequestId('Created', 'ReservationType'), ...write },
  );
  path(
    'put',
    `${base}/reservation-types/order`,
    'reorderReservationTypes',
    'Put every type in a new order (settings.modify).',
    change(),
    { name: 'ReorderReservationTypesRequest' },
    { 200: withRequestId('The types', 'ReservationTypeList'), ...write },
  );
  path(
    'put',
    `${base}/reservation-types/{reservationTypeId}`,
    'updateReservationType',
    'Rename, recolour or switch a type on or off (settings.modify); reservations keep their type.',
    change('ReservationTypeId'),
    { name: 'UpdateReservationTypeRequest' },
    { 200: withRequestId('Saved', 'ReservationType'), ...write },
  );
  path(
    'delete',
    `${base}/reservation-types/{reservationTypeId}`,
    'deleteReservationType',
    'Delete a type no reservation carries (409 RESERVATION_TYPE_IN_USE otherwise: switch it off; DR-78 c).',
    change('ReservationTypeId'),
    {},
    {
      204: { description: 'Deleted', headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } } },
      ...write,
    },
  );
  path(
    'get',
    `${base}/reports/reservation-types`,
    'getReservationTypeCounts',
    'Bookings per type over at most 90 business dates, cancelled ones left out (report.read; FEAT-003 P6, DR-78 a).',
    params('OrgId', 'LocationId'),
    { query: ReservationTypeCountsQuery },
    { 200: withRequestId('The counts', 'ReservationTypeCounts'), ...read, 422: err('VALIDATION_FAILED') },
  );
}

/** Booking Experiences and rewards (block B32; EXP-001; FEAT-007; DR-95; ADR 0008). */
function registerGoogle(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    GoogleIntegration,
    UpdateGoogleIntegrationRequest,
    ChannelReport,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation or location outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN or CSRF_INVALID'),
    409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    422: err('VALIDATION_FAILED (a Maps link or Place ID in the wrong format; nothing to change)'),
  };
  const change = params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken');
  const ok = (description: string) => withRequestId(description, 'GoogleIntegration');
  registry.registerPath({
    method: 'get',
    path: `${base}/integrations/google`,
    operationId: 'getGoogleIntegration',
    tags: ['integrations'],
    summary:
      'Google Reservations of the location (block B33; FEAT-009 phase 1): the owner’s choice, the status derived ' +
      'from facts (never switched on), the link with ?ref=google, the link check and the evidence (settings.modify).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: ok('The Google settings'), ...read } as never,
  });
  registry.registerPath({
    method: 'patch',
    path: `${base}/integrations/google`,
    operationId: 'updateGoogleIntegration',
    tags: ['integrations'],
    summary:
      'Pause, switch off or re-enable Google, record “I added the link”, or change the listing data; version-checked ' +
      '(0 before the first save) and audited google.<change> (settings.modify).',
    security,
    parameters: change,
    request: { body: { required: true, content: json('UpdateGoogleIntegrationRequest') } as never },
    responses: { 200: ok('The Google settings after the change'), ...write } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/integrations/google/reachability`,
    operationId: 'checkGoogleLink',
    tags: ['integrations'],
    summary:
      'Run the link check now (DR-97 a: an internal check of the booking page and online bookability; no outgoing ' +
      'call) and record when it ran; audited google.link_checked (settings.modify).',
    security,
    parameters: change,
    responses: { 200: ok('The Google settings with the check'), ...write } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/reports/channels`,
    operationId: 'getChannelReport',
    tags: ['reports'],
    summary:
      'Google as a channel over business dates (FEAT-009 P11): per origin (link, unknown) reservations, guests, ' +
      'cancellations and no-shows, guests per weekday and arrival hour; revenue null until till data exists (report.read).',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: ChannelReportQuery as never },
    responses: {
      200: withRequestId('The channel report', 'ChannelReport'),
      ...read,
      422: err('VALIDATION_FAILED (source other than google; to before from; more than 366 days)'),
    } as never,
  });
}

function registerExperiences(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    BookingExperience,
    BookingExperienceList,
    CreateBookingExperienceRequest,
    UpdateBookingExperienceRequest,
    ExperienceStatusRequest,
    ExperienceOffers,
    ExperienceEventRequest,
    ExperienceReport,
    CreateRedemptionRequest,
    ReverseRedemptionRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  for (const [name, param] of [
    ['ExperienceId', 'experienceId'],
    ['RedemptionId', 'redemptionId'],
    ['AgreementId', 'agreementId'],
  ] as const) {
    registry.registerComponent('parameters', name, {
      name: param,
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location, experience or reservation outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN or CSRF_INVALID'),
    409: err('STALE_VERSION, EXPERIENCE_IN_USE, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    422: err('VALIDATION_FAILED (cross-field rules: window, party range, caps, times); EXPERIENCE_INCOMPLETE'),
  };
  const noContent = (description: string) => ({
    description,
    headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
  });
  const change = (...names: string[]) => params('OrgId', 'LocationId', ...names, 'IdempotencyKey', 'CsrfToken');
  const path = (
    method: 'get' | 'post' | 'put' | 'delete',
    url: string,
    operationId: string,
    summary: string,
    parameters: never,
    request: { name?: string; query?: z.ZodType },
    responses: Record<number, unknown>,
    tag = 'booking-experiences',
  ) =>
    registry.registerPath({
      method,
      path: url,
      operationId,
      tags: [tag],
      summary,
      security,
      parameters,
      request: {
        ...(request.name ? { body: { required: true, content: json(request.name) } as never } : {}),
        ...(request.query ? { query: request.query as never } : {}),
      },
      responses: responses as never,
    });

  path(
    'get',
    `${base}/booking-experiences`,
    'listBookingExperiences',
    'The location’s Booking Experiences with today’s and total usage, the master switch and Smart availability ' +
      '(settings.modify).',
    params('OrgId', 'LocationId'),
    {},
    { 200: withRequestId('The experiences', 'BookingExperienceList'), ...read },
  );
  path(
    'post',
    `${base}/booking-experiences`,
    'createBookingExperience',
    'Add a Booking Experience; it starts paused (settings.modify; audited bookingexperience.create).',
    change(),
    { name: 'CreateBookingExperienceRequest' },
    { 201: withRequestId('Created', 'BookingExperience'), ...write },
  );
  path(
    'get',
    `${base}/booking-experiences/{experienceId}`,
    'getBookingExperience',
    'One Booking Experience (settings.modify).',
    params('OrgId', 'LocationId', 'ExperienceId'),
    {},
    { 200: withRequestId('The experience', 'BookingExperience'), ...read },
  );
  path(
    'put',
    `${base}/booking-experiences/{experienceId}`,
    'updateBookingExperience',
    'Change a Booking Experience (settings.modify; version-checked). Existing agreements keep what was promised.',
    change('ExperienceId'),
    { name: 'UpdateBookingExperienceRequest' },
    { 200: withRequestId('Saved', 'BookingExperience'), ...write },
  );
  path(
    'post',
    `${base}/booking-experiences/{experienceId}/activate`,
    'activateBookingExperience',
    'Publish: offered from now on (422 EXPERIENCE_INCOMPLETE without a name or an alternative time).',
    change('ExperienceId'),
    { name: 'ExperienceStatusRequest' },
    { 200: withRequestId('Active', 'BookingExperience'), ...write },
  );
  path(
    'post',
    `${base}/booking-experiences/{experienceId}/pause`,
    'pauseBookingExperience',
    'Pause: no new offers, at once and for bookings waiting on the experience lock; agreements stay.',
    change('ExperienceId'),
    { name: 'ExperienceStatusRequest' },
    { 200: withRequestId('Paused', 'BookingExperience'), ...write },
  );
  path(
    'delete',
    `${base}/booking-experiences/{experienceId}`,
    'deleteBookingExperience',
    'Delete an experience no reservation ever carried (409 EXPERIENCE_IN_USE otherwise: pause it).',
    change('ExperienceId'),
    {},
    { 204: noContent('Deleted'), ...write },
  );
  path(
    'get',
    `${base}/reports/booking-experiences`,
    'getBookingExperienceReport',
    'Shown, selected, booked, issued and estimated cost per experience, and per evening the first round and ' +
      'table rounds, over at most 92 dates (report.read). A correlation, not proof; no revenue.',
    params('OrgId', 'LocationId'),
    { query: ExperienceReportQuery },
    { 200: withRequestId('The report', 'ExperienceReport'), ...read, 422: err('VALIDATION_FAILED') },
  );
  const redemption = {
    ...write,
    409: err(
      'STALE_VERSION, EXPERIENCE_ALREADY_ISSUED, EXPERIENCE_DROPPED, RESERVATION_NOT_LIVE, REDEMPTION_IN_POS, ' +
        'IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS',
    ),
  };
  path(
    'post',
    `${base}/reservations/{reservationId}/redemptions`,
    'createRedemption',
    'Record the open quantity of the agreed reward as issued (reservation.service; audited; version-checked).',
    change('ReservationId'),
    { name: 'CreateRedemptionRequest' },
    { 201: withRequestId('Issued', 'Reservation'), ...redemption },
    'reservations',
  );
  path(
    'post',
    `${base}/reservations/{reservationId}/redemptions/{redemptionId}/reverse`,
    'reverseRedemption',
    'Correct an issued reward: the redemption is reversed with a reason, never deleted (reservation.modify).',
    change('ReservationId', 'RedemptionId'),
    { name: 'ReverseRedemptionRequest' },
    { 200: withRequestId('Corrected', 'Reservation'), ...redemption },
    'reservations',
  );

  const limited = { 429: err('RATE_LIMITED (per IP); Retry-After says when to try again') };
  const unknown = { 404: err('Unknown or archived public address (NOT_FOUND)') };
  registry.registerPath({
    method: 'get',
    path: '/public/book/{slug}/experiences',
    operationId: 'getPublicExperienceOffers',
    tags: ['public'],
    summary:
      'INDICATIVE: up to two Booking Experience offers for a chosen time and party. Empty when the switch is off, ' +
      'nothing is published, the party is a request, or no alternative passes the normal availability check.',
    parameters: params('PublicSlug'),
    request: { query: ExperienceOfferQuery },
    responses: {
      200: withRequestId('The offers', 'ExperienceOffers'),
      ...limited,
      ...unknown,
      422: err('VALIDATION_FAILED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/public/book/{slug}/attempt-events',
    operationId: 'createPublicAttemptEvent',
    tags: ['public'],
    summary:
      'A step of a widget attempt (FEAT-039, DR-199): no personal data; a repeated event id changes nothing; ' +
      'a location that does not measure accepts and drops it.',
    parameters: params('PublicSlug', 'IdempotencyKey'),
    request: { body: { required: true, content: json('AttemptEventRequest') } as never },
    responses: {
      202: noContent('Recorded, or dropped when the location does not measure'),
      ...limited,
      ...unknown,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      422: err('VALIDATION_FAILED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/public/book/{slug}/experience-events',
    operationId: 'createPublicExperienceEvent',
    tags: ['public'],
    summary: 'The booking page saw or selected an offer; counted once per widget session and offer (DR-19).',
    parameters: params('PublicSlug', 'IdempotencyKey'),
    request: { body: { required: true, content: json('ExperienceEventRequest') } as never },
    responses: {
      202: noContent('Counted (a repeat changes nothing)'),
      ...limited,
      ...unknown,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      422: err('VALIDATION_FAILED; `experienceId` `unknown`'),
    },
  });
}

/** Messages: guest conversations and staff replies (FEAT-017, FEAT-014 item 7; register DR-145, DR-155). */
function registerMessages(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({ ConversationList, ConversationThread, ReplyRequest })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'GuestIdPath', {
    name: 'guestId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}/messages';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Location or conversation outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (without the permission) or CSRF_INVALID'),
  };
  const change = params('OrgId', 'LocationId', 'GuestIdPath', 'IdempotencyKey', 'CsrfToken');
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'listConversations',
    tags: ['messages'],
    summary: 'The guest conversations of the location, newest first, with unread counts (guest.read).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The conversations', 'ConversationList'), ...read },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{guestId}`,
    operationId: 'getConversation',
    tags: ['messages'],
    summary: 'One conversation with a guest, oldest first, and whether a reply can go out now (guest.read).',
    security,
    parameters: params('OrgId', 'LocationId', 'GuestIdPath'),
    responses: { 200: withRequestId('The conversation', 'ConversationThread'), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{guestId}/read`,
    operationId: 'markConversationRead',
    tags: ['messages'],
    summary: 'Marks the guest’s messages read (guest.read); audited guest.messages_read.',
    security,
    parameters: change,
    responses: { 200: withRequestId('The conversation', 'ConversationThread'), ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{guestId}/reply`,
    operationId: 'replyToGuest',
    tags: ['messages'],
    summary:
      'A reply over the channel the guest used, sent by the one notification sender, queued in this transaction ' +
      '(guest.modify); audited guest.message_sent without the text.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('ReplyRequest') } as never },
    responses: {
      200: withRequestId('The conversation with the reply', 'ConversationThread'),
      ...write,
      409: err('SMS_OFF, GUEST_OPTED_OUT or NO_RESERVATION'),
      422: err('VALIDATION_FAILED: body 1–1000 characters'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{guestId}/archive`,
    operationId: 'archiveConversation',
    tags: ['messages'],
    summary:
      'FEAT-024 P12: archives the conversation (guest.modify): it leaves the list until the guest writes again; ' +
      'the messages stay. Audited guest.conversation_archived.',
    security,
    parameters: change,
    responses: {
      204: { description: 'Archived', headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } } },
      ...write,
    },
  });
}

/** Reporting (block B21a; REP-001..004; register DR-88). */
function registerReporting(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    LocationReport,
    OrganisationReport,
    OptimizerKpis,
    LocationAdvice,
    AdviceSummary,
    Predictions,
    TodayOverview,
    DayStrip,
    GiftCardReport,
    BookingAnalysis,
    AttemptEventRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without report.read (FORBIDDEN)'),
    404: err('Organisation or location outside the caller’s scope (NOT_FOUND)'),
    422: err('VALIDATION_FAILED: from after to, or more than 366 days'),
  };
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/today',
    operationId: 'getToday',
    tags: ['reporting'],
    summary:
      'The Today screen (reservation.read; FEAT-014 item 4, FEAT-017; DR-144, DR-154): live reservations, guests, ' +
      'planned occupancy and no-shows of one business date (default: the location’s today), the same figures of ' +
      'the same weekday a week earlier (null without reservations), seats, and guests at the table per half hour.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: TodayQuery as never },
    responses: {
      200: withRequestId('The day', 'TodayOverview'),
      ...read,
      403: err('In scope, but without reservation.read (FORBIDDEN)'),
      422: err('VALIDATION_FAILED: date'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/day-strip',
    operationId: 'getDayStrip',
    tags: ['reporting'],
    summary:
      'The phone Bookings day strip (reservation.read; FEAT-017 item 3): fourteen business dates from `from` ' +
      '(default: the location’s today), each with live reservations and guests, and closed when no service is open.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: DayStripQuery as never },
    responses: {
      200: withRequestId('The fourteen days', 'DayStrip'),
      ...read,
      403: err('In scope, but without reservation.read (FORBIDDEN)'),
      422: err('VALIDATION_FAILED: from'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/reports/booking-analysis',
    operationId: 'getBookingAnalysis',
    tags: ['reporting'],
    summary:
      'Booking analysis (report.read; FEAT-039, DR-199): widget attempts that started on a local date in the ' +
      'period, from opening to a confirmed booking, every share with its numerator and denominator. Read only.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: BookingAnalysisQuery as never },
    responses: { 200: withRequestId('The analysis', 'BookingAnalysis'), ...read } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/reports/summary',
    operationId: 'getLocationReport',
    tags: ['reporting'],
    summary:
      'The location’s report over business dates `from`–`to` (report.read; REP-001..003, DR-88 b): headline figures ' +
      'with their denominators, guests per weekday and arrival slot, sources, and every day with its services.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: ReportQuery as never },
    responses: { 200: withRequestId('The report', 'LocationReport'), ...read } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/reports/summary',
    operationId: 'getOrganisationReport',
    tags: ['reporting'],
    summary:
      'Every location of the organisation side by side and the organisation as a whole (report.read at ' +
      'organisation scope; REP-004, DR-88).',
    security,
    parameters: params('OrgId'),
    request: { query: ReportQuery as never },
    responses: { 200: withRequestId('The report', 'OrganisationReport'), ...read } as never,
  });
  // FEAT-025 handover item 12 (register DR-171 g): the gift card report and the outstanding liability.
  const giftCardRead = { ...read, 403: err('In scope, but without report.read or giftcard.read (FORBIDDEN)') };
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/reports/gift-cards',
    operationId: 'getLocationGiftCardReport',
    tags: ['reporting'],
    summary:
      'Gift cards and packages of the location over business dates `from`–`to` (report.read and giftcard.read; ' +
      'FEAT-025 § 3.5, § 4): sold (gift cards and packages apart), redeemed, reversed, expired and cancelled in ' +
      'the period; the outstanding liability at `to` with its reconciliation (issued − redeemed + reversed − ' +
      'expired − cancelled); per product; twelve months up to `to`; packages booked with a code. Sales, expiry ' +
      'and cancellations count where the card was sold, redemptions where they were done (DR-171 g). Cents, no VAT.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: ReportQuery as never },
    responses: { 200: withRequestId('The report', 'GiftCardReport'), ...giftCardRead } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/reports/gift-cards',
    operationId: 'getOrganisationGiftCardReport',
    tags: ['reporting'],
    summary:
      'Gift cards and packages of the whole organisation (report.read and giftcard.read at organisation scope; ' +
      'FEAT-025 acceptance 9): the same figures with every card and entry once, and each location’s figures, ' +
      'which add up to the totals.',
    security,
    parameters: params('OrgId'),
    request: { query: ReportQuery as never },
    responses: { 200: withRequestId('The report', 'GiftCardReport'), ...giftCardRead } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/reports/optimizer',
    operationId: 'getOptimizerKpis',
    tags: ['reporting'],
    summary:
      'Optimizer KPIs over business dates `from`–`to` (report.read; OPT-010, DR-88 c): seat utilization, ' +
      'fragmentation, turn efficiency, rejected demand, capacity utilization, predicted against measured stay, ' +
      'acceptance and override rates, capacity unlocked, and the no-show calibration (PRED-005). No RevPASH (DR-02).',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: ReportQuery as never },
    responses: { 200: withRequestId('The KPIs', 'OptimizerKpis'), ...read } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/reports/advice',
    operationId: 'getLocationAdvice',
    tags: ['reporting'],
    summary:
      'The watcher over business dates `from`–`to` (report.read; FEAT-037, DR-197): per party size the dates on ' +
      'which online times are missing only because of a minimum, combinations that take more guests than their ' +
      'seats, and large tables bookable online by small parties. Read only; no guest data.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: ReportQuery as never },
    responses: { 200: withRequestId('The advice', 'LocationAdvice'), ...read } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/reports/advice/summary',
    operationId: 'getLocationAdviceSummary',
    tags: ['reporting'],
    summary:
      'The watcher worded by Claude (report.read; FEAT-037, DR-197): only the computed facts are sent, no guest data. ' +
      '`available` is false while the AI is off (DR-23) or gave no usable answer.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: AdviceSummaryQuery as never },
    responses: { 200: withRequestId('The summary', 'AdviceSummary'), ...read } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/predictions',
    operationId: 'getPredictions',
    tags: ['reporting'],
    summary:
      'Advisory predictions for one business date (prediction.read; PRED-001..004, DR-21, DR-89): expected stay, ' +
      'no-show and cancellation probability per live reservation, and expected guests per 30-minute slot. ' +
      'Historical baselines of the location; without history the configured duration. Never changes a booking.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: PredictionQuery as never },
    responses: {
      200: withRequestId('The predictions', 'Predictions'),
      ...read,
      403: err('In scope, but without prediction.read (FORBIDDEN)'),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
}

/**
 * Reservation attachments (block B30; FEAT-005; DR-91): staff only. The upload
 * body is the file's raw bytes; the content decides the type. A file opens
 * only when the malware scan said clean, through a short-lived link.
 */
function registerAttachments(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({ Attachment, AttachmentList, AttachmentUploadResult, AttachmentLink })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'AttachmentId', {
    name: 'attachmentId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation, location, reservation or file outside the caller’s scope, deleted, or unknown (NOT_FOUND)'),
    503: err('Object storage or the link secret is not configured (ATTACHMENTS_UNAVAILABLE)'),
  };
  const opened = {
    ...read,
    409: err('Not (yet) clean: ATTACHMENT_SCANNING while it is checked, ATTACHMENT_BLOCKED when infected or failed'),
  };
  registry.registerPath({
    method: 'get',
    path: `${base}/reservations/{reservationId}/attachments`,
    operationId: 'listAttachments',
    tags: ['attachments'],
    summary:
      'The files of a reservation with their scan status, the limits and the location’s used storage ' +
      '(reservation.read; FEAT-005 P1, P6).',
    security,
    parameters: params('OrgId', 'LocationId', 'ReservationId'),
    responses: { 200: withRequestId('The files', 'AttachmentList'), ...read } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/reservations/{reservationId}/attachments`,
    operationId: 'uploadAttachment',
    tags: ['attachments'],
    summary:
      'Attach a file (reservation.modify; FEAT-005 P1–P7, DR-91): the raw bytes of a JPEG, PNG, WebP or PDF ' +
      'of at most 10 MB. The type is detected from the content, image metadata is removed, and the file stays ' +
      'quarantined until the malware scan. The same file twice on a reservation answers 200 with `duplicate`.',
    security,
    parameters: params('OrgId', 'LocationId', 'ReservationId', 'IdempotencyKey', 'CsrfToken'),
    request: {
      query: AttachmentUploadQuery as never,
      body: {
        required: true,
        content: {
          'application/octet-stream': { schema: { type: 'string', format: 'binary' } },
          'image/jpeg': { schema: { type: 'string', format: 'binary' } },
          'image/png': { schema: { type: 'string', format: 'binary' } },
          'image/webp': { schema: { type: 'string', format: 'binary' } },
          'application/pdf': { schema: { type: 'string', format: 'binary' } },
        },
      } as never,
    },
    responses: {
      201: withRequestId('Attached; quarantined until the scan', 'AttachmentUploadResult'),
      200: withRequestId('The same file was already attached (duplicate)', 'AttachmentUploadResult'),
      ...read,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('FORBIDDEN or CSRF_INVALID'),
      409: err('IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      413: err('Over 10 MB (ATTACHMENT_TOO_LARGE)'),
      415: err('Not a JPEG, PNG, WebP or PDF (ATTACHMENT_TYPE)'),
      422: err(
        'ATTACHMENT_EMPTY, ATTACHMENT_MALFORMED, ATTACHMENT_LIMIT_RESERVATION (10 files), ' +
          'ATTACHMENT_LIMIT_LOCATION (2 GB)',
      ),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/attachments/{attachmentId}/link`,
    operationId: 'getAttachmentLink',
    tags: ['attachments'],
    summary:
      'A link to open a clean file, valid for 5 minutes and only for the signed-in user (reservation.read; ' +
      'FEAT-005 P2). Audited as a view.',
    security,
    parameters: params('OrgId', 'LocationId', 'AttachmentId'),
    responses: { 200: withRequestId('The link', 'AttachmentLink'), ...opened } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/attachments/{attachmentId}/content`,
    operationId: 'getAttachmentContent',
    tags: ['attachments'],
    summary:
      'The bytes of a clean file, inline, with nosniff, no-store and a restrictive Content-Security-Policy ' +
      '(reservation.read and a valid link token for this user; an invalid or expired token is 404).',
    security,
    parameters: params('OrgId', 'LocationId', 'AttachmentId'),
    request: { query: AttachmentContentQuery as never },
    responses: {
      200: {
        description: 'The file',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: {
          'image/jpeg': { schema: { type: 'string', format: 'binary' } },
          'image/png': { schema: { type: 'string', format: 'binary' } },
          'image/webp': { schema: { type: 'string', format: 'binary' } },
          'application/pdf': { schema: { type: 'string', format: 'binary' } },
        },
      },
      ...opened,
      422: err('VALIDATION_FAILED (no token)'),
    } as never,
  });
  registry.registerPath({
    method: 'delete',
    path: `${base}/attachments/{attachmentId}`,
    operationId: 'deleteAttachment',
    tags: ['attachments'],
    summary:
      'Remove a file (reservation.modify; soft delete, audited). It never opens again; its stored object is ' +
      'removed later by the purge job (DR-91 d).',
    security,
    parameters: params('OrgId', 'LocationId', 'AttachmentId', 'IdempotencyKey', 'CsrfToken'),
    responses: {
      204: { description: 'Deleted', headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } } },
      ...read,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('FORBIDDEN or CSRF_INVALID'),
      409: err('IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    } as never,
  });
}

/**
 * Import: source, parsing and AI-assisted mapping (block B23; AIMIG-001..004;
 * DR-101). The upload body is the file's raw bytes; the bytes decide the
 * format. The analysis runs in the worker; the AI layer only proposes.
 */
function registerImports(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    ImportJob,
    ImportJobList,
    ImportTemplate,
    ImportTemplateList,
    RetireImportTemplateRequest,
    ExtractImportRequest,
    CancelImportRequest,
    ImportOverbooking,
    AnalyzeImportRequest,
    MapImportRequest,
    DryRunImportRequest,
    ImportExceptions,
    ResolveImportRequest,
    CommitImportRequest,
    ResumeImportRequest,
    RollbackImportRequest,
    ImportReport,
    ImportProgress,
    ImportReconciliation,
    ImportRollback,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'TemplateId', {
    name: 'templateId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  registry.registerComponent('parameters', 'ImportId', {
    name: 'importId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}/imports';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without import.execute (FORBIDDEN)'),
    404: err('Organisation, location or import outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN or CSRF_INVALID'),
  };
  const binary = { schema: { type: 'string', format: 'binary' } };
  registry.registerPath({
    method: 'post',
    path: base,
    operationId: 'uploadImport',
    tags: ['imports'],
    summary:
      'Upload an export file (import.execute; AIMIG-001, IMPORT-001; FEAT-027): the raw bytes of a CSV, TSV, text, ' +
      'XLSX, XLS, ODS, JSON, XML, HTML, DOCX, SQL dump, PDF, image or ZIP file of at most 50 MB ' +
      '(AI_IMPORT_MAX_FILE_SIZE_MB), 100,000 rows and 200 columns per table. The format is detected from the content; ' +
      'an old Word .doc is refused (IMPORT_DOC). A ZIP file, a workbook with several sheets and a file with several ' +
      'tables become one job per part in a batch (`batch`); `batchId` adds a file to an earlier batch and ' +
      '`group=true` starts one. SQL is read as data only, never executed. The response is the first job. The same ' +
      'file as an earlier import is accepted and named in `sameFileAs`.',
    security,
    parameters: params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken'),
    request: {
      query: ImportUploadQuery as never,
      body: {
        required: true,
        content: {
          'application/octet-stream': binary,
          'text/csv': binary,
          'application/xml': binary,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': binary,
        },
      } as never,
    },
    responses: {
      201: withRequestId('Uploaded; not analysed yet', 'ImportJob'),
      ...write,
      409: err('IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      413: err('Over 10 MB (IMPORT_TOO_LARGE)'),
      415: err('IMPORT_TYPE (not CSV, XLSX, JSON or XML), IMPORT_XLS (old Excel format: save as .xlsx or CSV)'),
      422: err('IMPORT_EMPTY'),
      503: err('Object storage is not configured (IMPORT_UNAVAILABLE)'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'listImports',
    tags: ['imports'],
    summary: 'The location’s latest 50 imports, newest first (import.execute).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The imports', 'ImportJobList'), ...read } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/templates`,
    operationId: 'listImportTemplates',
    tags: ['imports'],
    summary:
      'The organisation’s learned mapping templates, active first (import.execute; FEAT-027, DR-178 e, h): column ' +
      'names and target fields only. A template is learned when an import is committed and reused by the analysis ' +
      'of a file with the same columns.',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The templates', 'ImportTemplateList'), ...read } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/templates/{templateId}/retire`,
    operationId: 'retireImportTemplate',
    tags: ['imports'],
    summary:
      'Retire a learned template so it is no longer reused (import.execute; FEAT-027). Audited; the template stays ' +
      'for the history. A later commit of the same structure learns it again.',
    security,
    parameters: params('OrgId', 'LocationId', 'TemplateId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('RetireImportTemplateRequest') } as never },
    responses: {
      200: withRequestId('Retired', 'ImportTemplate'),
      ...write,
      409: err('STALE_VERSION, IMPORT_TEMPLATE_RETIRED'),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{importId}`,
    operationId: 'getImport',
    tags: ['imports'],
    summary:
      'One import with the discovered columns (type, samples, fill and uniqueness) and the mapping in force: per ' +
      'column the target field, confidence, level, origin and issues (import.execute; AIMIG-002, AIMIG-003).',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId'),
    responses: { 200: withRequestId('The import', 'ImportJob'), ...read } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{importId}/analyze`,
    operationId: 'analyzeImport',
    tags: ['imports'],
    summary:
      'Queue the analysis (import.execute; AIMIG-001, AIMIG-002): schema discovery and, when an AI provider is ' +
      'configured, a masked mapping proposal checked against the allowlist and the sample. Poll the import for ' +
      '`analyzed` or `failed`.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('AnalyzeImportRequest') } as never },
    responses: {
      202: withRequestId('Queued', 'ImportJob'),
      ...write,
      409: err('STALE_VERSION, IMPORT_BUSY (being analysed), IMPORT_FAILED (the file cannot be read), IMPORT_STATUS'),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{importId}/extract`,
    operationId: 'extractImport',
    tags: ['imports'],
    summary:
      'Allow this document (a PDF without a text table, a scan, a photo or prose) to be read by the AI layer — once, ' +
      'for this import only (import.execute; FEAT-027, DR-178 b). Its original content leaves Guestit unmasked; only ' +
      'while AI_IMPORT_DOCUMENTS is on and, in production, the provider is verified. The analysis runs again.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('ExtractImportRequest') } as never },
    responses: {
      202: withRequestId('Queued', 'ImportJob'),
      ...write,
      409: err('STALE_VERSION, IMPORT_STATUS (not waiting for consent)'),
      422: err('VALIDATION_FAILED (consent must be true)'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{importId}/overbooking`,
    operationId: 'getImportOverbooking',
    tags: ['imports'],
    summary:
      'The services the import’s new reservations would take over their guest limit (import.execute; FEAT-027, ' +
      'DR-178 d): after a dry run, before the commit. Informational only — imported reservations are existing ' +
      'commitments and bypass capacity and pacing (DR-103 c); the same service classification and limit as every booking.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId'),
    responses: {
      200: withRequestId('The overbooking', 'ImportOverbooking'),
      ...read,
      409: err('IMPORT_STATUS (no dry run, or already committed)'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{importId}/cancel`,
    operationId: 'cancelImport',
    tags: ['imports'],
    summary:
      'Stop an import before its commit (import.execute; FEAT-027): nothing has been written; the import stays in ' +
      'the history as cancelled. A running analysis or dry run finishes without effect.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('CancelImportRequest') } as never },
    responses: {
      200: withRequestId('Cancelled', 'ImportJob'),
      ...write,
      409: err('STALE_VERSION, IMPORT_COMMITTED, IMPORT_STATUS'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{importId}/map`,
    operationId: 'mapImport',
    tags: ['imports'],
    summary:
      'Save the mapping (import.execute; AIMIG-003, IMPORT-002): per column a target field from the allowlist or ' +
      'null (not imported), and value mappings for status and language. Checked on the sample and stored as a new ' +
      'mapping version; earlier versions are kept.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('MapImportRequest') } as never },
    responses: {
      200: withRequestId('Mapped', 'ImportJob'),
      ...write,
      409: err('STALE_VERSION, IMPORT_NOT_ANALYZED, IMPORT_FILE_MISSING'),
      422: err(
        'VALIDATION_FAILED (a field outside the allowlist), IMPORT_UNKNOWN_COLUMN, IMPORT_DUPLICATE_COLUMN, ' +
          'IMPORT_DUPLICATE_TARGET, IMPORT_VALUE_MAPPING, IMPORT_OTHER_LOCATION_COLUMN (DR-194: a bookings column of another location)',
      ),
      503: err('Object storage is not configured (IMPORT_UNAVAILABLE)'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{importId}/dry-run`,
    operationId: 'dryRunImport',
    tags: ['imports'],
    summary:
      'Queue the dry run (import.execute; AIMIG-005..009, IMPORT-003..005; block B24): every row validated, the ' +
      'rows of one guest grouped and matched with the guest matching rules, times read in the location’s zone, ' +
      'tables matched and clashes found, and every row planned. Writes only import records — never a guest or a ' +
      'reservation. `dietary` permits allergy and dietary values and needs import.dietary (DR-102). Poll the ' +
      'import for `validated` and its `preview`.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('DryRunImportRequest') } as never },
    responses: {
      202: withRequestId('Queued', 'ImportJob'),
      ...write,
      403: err('FORBIDDEN (also: dietary without import.dietary) or CSRF_INVALID'),
      409: err(
        'STALE_VERSION, IMPORT_BUSY, IMPORT_FAILED, IMPORT_NOT_MAPPED (save the mapping first), ' +
          'IMPORT_MAPPING_INCOMPLETE (mandatory fields missing)',
      ),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{importId}/exceptions`,
    operationId: 'importExceptions',
    tags: ['imports'],
    summary:
      'The rows of the latest dry run that have a cause, by row number (import.execute; AIMIG-007): a cause to ' +
      'filter on, `after` and `limit` for paging. Identity causes list the existing profiles the row points at; ' +
      'an ambiguous time lists both readings.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId'),
    request: { query: ImportExceptionsQuery as never },
    responses: {
      200: withRequestId('The rows', 'ImportExceptions'),
      ...read,
      409: err('IMPORT_NO_DRY_RUN (no current dry run), IMPORT_BUSY'),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{importId}/resolve`,
    operationId: 'resolveImport',
    tags: ['imports'],
    summary:
      'Decisions on the latest dry run (import.execute; AIMIG-006): per guest group link to one of the profiles ' +
      'it points at, a new profile, skip, or merge two of them (guest.merge; carried out by the commit, never ' +
      'here); per ambiguous time its occurrence. The rows concerned are planned again and the preview follows.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('ResolveImportRequest') } as never },
    responses: {
      200: withRequestId('Decided', 'ImportJob'),
      ...write,
      403: err('FORBIDDEN (also: merge without guest.merge) or CSRF_INVALID'),
      409: err('STALE_VERSION, IMPORT_NO_DRY_RUN, IMPORT_BUSY'),
      422: err(
        'VALIDATION_FAILED, IMPORT_UNKNOWN_GROUP, IMPORT_UNKNOWN_ROW, IMPORT_INVALID_DECISION, ' +
          'IMPORT_DUPLICATE_DECISION',
      ),
    } as never,
  });
  // Block B25 (AIMIG-010..013, IMPORT-006..009; ADR 0006; DR-103): the commit, its rollback and the report.
  registry.registerPath({
    method: 'post',
    path: `${base}/{importId}/commit`,
    operationId: 'commitImport',
    tags: ['imports'],
    summary:
      'Commits the previewed dry run (import.execute; AIMIG-010): queues the commit, which writes the stored ' +
      'plans in batches through the guest and reservation services and sends nothing to guests. Needs every ' +
      'decision taken; the same file committed before needs confirmDuplicate.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('CommitImportRequest') } as never },
    responses: {
      202: withRequestId('Commit queued (status committing)', 'ImportJob'),
      ...write,
      409: err('STALE_VERSION, IMPORT_NOT_READY, DUPLICATE_IMPORT, IMPORT_COMMITTED, IMPORT_BUSY'),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{importId}/resume`,
    operationId: 'resumeImport',
    tags: ['imports'],
    summary:
      'Resumes an interrupted commit with the rows not done (import.execute; AIMIG-013); rows already written ' +
      'are never written again.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('ResumeImportRequest') } as never },
    responses: {
      202: withRequestId('Commit queued again (status committing)', 'ImportJob'),
      ...write,
      409: err('STALE_VERSION, IMPORT_NOT_INTERRUPTED, IMPORT_BUSY'),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{importId}/rollback`,
    operationId: 'rollbackImport',
    tags: ['imports'],
    summary:
      'Rolls the import back with a reason (import.execute; AIMIG-012; ADR 0006): created reservations are ' +
      'cancelled, created guests archived, filled fields and merges reverted — each only while it is as the ' +
      'import left it; otherwise skipped and listed in the report. Nothing is sent to guests.',
    security,
    parameters: params('OrgId', 'LocationId', 'ImportId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('RollbackImportRequest') } as never },
    responses: {
      202: withRequestId('Rollback queued (status rolling_back)', 'ImportJob'),
      ...write,
      409: err('STALE_VERSION, IMPORT_NOT_COMMITTED, IMPORT_ROLLED_BACK, IMPORT_BUSY'),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{importId}/report`,
    operationId: 'importReport',
    tags: ['imports'],
    summary:
      'The import report (import.execute; IMPORT-007..009): mapping, preview, commit figures, duration, ' +
      'reconciliation, rollback and the rows that did not go through; format=csv downloads every row ' +
      '(codes only, never guest data; formula-safe).',
    security,
    parameters: [
      ...params('OrgId', 'LocationId', 'ImportId'),
      { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'csv'] } },
    ] as never,
    responses: {
      200: {
        description: 'The report',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: { ...json('ImportReport'), 'text/csv': { schema: { type: 'string' } } },
      },
      ...read,
      409: err('IMPORT_NO_DRY_RUN'),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
}

/** The Guestit Admin console (block B27a; register DR-79): platform routes, writes need step-up. */
function registerAdmin(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    AdminTrial,
    ConvertTrialRequest,
    AdminOrganisation,
    AdminOrganisationList,
    CreateAdminOrganisationRequest,
    CreatedAdminOrganisation,
    OpenSupportAccessRequest,
    SupportAccess,
    SupportAccessList,
    AdminLocation,
    AdminLocationList,
    ProposeExternalLinkRequest,
    VerifyExternalLinkRequest,
    CloseExternalLinkRequest,
    ExternalLink,
    ExternalLinkList,
    ExternalSyncKindStatus,
    ExternalSyncStatus,
    ExternalRecordIssue,
    ExternalRecord,
    ExternalRecordList,
    CreateOrganisationFromExternalRequest,
    CreatePosConnectionRequest,
    PosConnection,
    PosConnectionList,
    AdminPosConnection,
    AdminPosConnectionList,
    AdminImportUsage,
    AdminImportUsageList,
    AdminFailedImport,
    AdminFailedImportList,
    AdminImportTemplate,
    AdminImportTemplateList,
    ImportAiSetting,
    UpdateImportAiSettingRequest,
    PosEventStatus,
    PosEventReason,
    PosEventResult,
    PosEvent,
    PosEventList,
    IssuePosSecretRequest,
    IssuedPosSecret,
    MessagingWebhookResult,
    SmsUsageReport,
    // FEAT-026 P3 part B (DR-177): CM.com's callbacks as documented by CM.com (accepted loosely; see cm.ts).
    CmWebhookResponse,
    CmStatusReportBody: z.object({
      messages: z.object({
        msg: z.object({
          received: z.string().optional(),
          to: z.string().optional(),
          reference: z.string().optional(),
          status: z.object({
            code: z.int().describe('0 accepted, 1 rejected, 2 delivered, 3 failed, 4 read'),
            errorCode: z.int().nullable().optional(),
            errorDescription: z.string().nullable().optional(),
          }),
          operator: z.string().nullable().optional(),
        }),
      }),
    }),
    CmInboundBody: z.object({
      from: z.object({ number: z.string(), name: z.string().nullable().optional() }),
      to: z.object({ number: z.string() }),
      message: z.object({ text: z.string().nullable().optional() }),
      reference: z.string().nullable().optional(),
      timeUtc: z.string().nullable().optional(),
      channel: z.string().nullable().optional(),
    }),
    // Block B36: the messaging webhook's body as documented (the normalised model of the simulated provider).
    MessagingWebhookEventBody: z.union([
      z.object({
        id: z.string().min(1).max(200),
        type: z.literal('delivery'),
        channel: z.enum(['email', 'sms']),
        messageId: z.string().min(1).max(300),
        status: z.enum(['delivered', 'failed']),
        occurredAt: z.iso.datetime({ offset: true }),
        segments: z.int().min(1).max(50).optional(),
        errorCode: z.string().max(40).optional(),
      }),
      z.object({
        id: z.string().min(1).max(200),
        type: z.literal('inbound'),
        channel: z.literal('sms'),
        from: z.string(),
        text: z.string().max(1600),
        occurredAt: z.iso.datetime({ offset: true }),
      }),
    ]),
    // The intake's request body as documented (the server's PosWalkInEvent also trims and drops unknown fields).
    PosWalkInEventBody: z.object({
      eventId: z.string().min(1).max(100),
      type: z.literal('walk_in'),
      occurredAt: z.iso.datetime({ offset: true }),
      partySize: z.int().min(1).max(100),
      tableRef: z.string().max(50).nullable().optional(),
    }),
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  for (const [component_, name] of [
    ['SupportAccessId', 'supportAccessId'],
    ['ExternalLinkId', 'externalLinkId'],
    ['PosConnectionId', 'posConnectionId'],
  ] as const) {
    registry.registerComponent('parameters', component_, {
      name,
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('A Guestit role without the permission (FORBIDDEN)'),
    404: err('No Guestit role, or the record is unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN, STEP_UP_REQUIRED or CSRF_INVALID'),
    422: err('VALIDATION_FAILED'),
  };
  const change = (...names: string[]) => params(...names, 'IdempotencyKey', 'CsrfToken');
  const path = (
    method: 'get' | 'post' | 'put' | 'delete',
    url: string,
    operationId: string,
    summary: string,
    parameters: never,
    body: string | null,
    responses: Record<number, unknown>,
  ) =>
    registry.registerPath({
      method,
      path: url,
      operationId,
      tags: [url.startsWith('/admin') ? 'admin' : 'integrations'],
      summary,
      security,
      parameters,
      request: body ? { body: { required: true, content: json(body) } as never } : {},
      responses: responses as never,
    });

  path(
    'get',
    '/admin/organisations',
    'listAdminOrganisations',
    'Every organisation with its first location and owner (organisation.read).',
    params(),
    null,
    {
      200: withRequestId('The organisations', 'AdminOrganisationList'),
      ...read,
    },
  );
  path(
    'post',
    '/admin/organisations',
    'createAdminOrganisation',
    'Create an organisation, its first location and the owner invitation through the onboarding service (organisation.create, step-up). A suspected duplicate is 409 ORGANISATION_POSSIBLE_DUPLICATE with `duplicates`; send `duplicateReason` to create it anyway (audited; DR-79 a).',
    change(),
    'CreateAdminOrganisationRequest',
    {
      201: withRequestId('Created', 'CreatedAdminOrganisation'),
      ...write,
      409: err('ORGANISATION_POSSIBLE_DUPLICATE (with duplicates), slug taken, IDEMPOTENCY_MISMATCH'),
    },
  );
  path(
    'post',
    '/admin/organisations/{orgId}/convert',
    'convertTrial',
    'Convert a trial into a customer: trial, grace, read-only or deletion-scheduled becomes active at once (trial.convert, step-up; decisions B5; DR-11: manual, no billing). Version-checked and audited.',
    change('OrgId'),
    'ConvertTrialRequest',
    {
      200: withRequestId('The organisation', 'AdminOrganisation'),
      ...write,
      409: err('STALE_VERSION, TRIAL_NOT_CONVERTIBLE (already active or deleted)'),
    },
  );
  path(
    'get',
    '/admin/support-access/mine',
    'listMySupportAccess',
    'The caller’s own support access, newest first (support.access).',
    params(),
    null,
    {
      200: withRequestId('The support access', 'SupportAccessList'),
      ...read,
    },
  );
  path(
    'get',
    '/admin/support-access',
    'listSupportAccess',
    'Every support access, newest first (support.manage).',
    params(),
    null,
    {
      200: withRequestId('The support access', 'SupportAccessList'),
      ...read,
    },
  );
  path(
    'post',
    '/admin/support-access',
    'openSupportAccess',
    'Open support access to one organisation with a reason, for at most 480 minutes (support.access, step-up; DR-79 b).',
    change(),
    'OpenSupportAccessRequest',
    { 201: withRequestId('Opened', 'SupportAccess'), ...write, 409: err('SUPPORT_ACCESS_LIVE') },
  );
  path(
    'post',
    '/admin/support-access/{supportAccessId}/end',
    'endSupportAccess',
    'End one’s own support access early (support.access, step-up).',
    change('SupportAccessId'),
    null,
    { 200: withRequestId('Ended', 'SupportAccess'), ...write, 409: err('SUPPORT_ACCESS_ENDED') },
  );
  path(
    'post',
    '/admin/support-access/{supportAccessId}/revoke',
    'revokeSupportAccess',
    'Revoke anyone’s support access early (support.manage, step-up).',
    change('SupportAccessId'),
    null,
    { 200: withRequestId('Revoked', 'SupportAccess'), ...write, 409: err('SUPPORT_ACCESS_ENDED') },
  );

  // Block B27b: link verification and POS connections (ADM-002, ADM-003; register DR-79 c).
  path(
    'get',
    '/admin/locations',
    'listAdminLocations',
    'Every location of a live organisation, for the console forms (organisation.read).',
    params(),
    null,
    { 200: withRequestId('The locations', 'AdminLocationList'), ...read },
  );
  path(
    'get',
    '/admin/external-links',
    'listExternalLinks',
    'Every external restaurant link with its location, newest first (external_link.verify).',
    params(),
    null,
    { 200: withRequestId('The links', 'ExternalLinkList'), ...read },
  );
  path(
    'post',
    '/admin/external-links',
    'proposeExternalLink',
    'Propose a link between a location and its third-party record, entered by hand; no provider call (external_link.verify, step-up; DR-02).',
    change(),
    'ProposeExternalLinkRequest',
    {
      201: withRequestId('Proposed', 'ExternalLink'),
      ...write,
      409: err('EXTERNAL_LINK_OPEN (the location has a proposed or verified link), EXTERNAL_RECORD_LINKED'),
    },
  );
  for (const [action, operationId, summary, body] of [
    [
      'verify',
      'verifyExternalLink',
      'Verify a proposed link (external_link.verify, step-up).',
      'VerifyExternalLinkRequest',
    ],
    [
      'reject',
      'rejectExternalLink',
      'Reject a proposed link with a reason (external_link.verify, step-up).',
      'CloseExternalLinkRequest',
    ],
    [
      'unlink',
      'unlinkExternalLink',
      'Unlink a verified link with a reason (external_link.verify, step-up).',
      'CloseExternalLinkRequest',
    ],
  ] as const) {
    path(
      'post',
      `/admin/external-links/{externalLinkId}/${action}`,
      operationId,
      summary,
      change('ExternalLinkId'),
      body,
      {
        200: withRequestId('The link', 'ExternalLink'),
        ...write,
        409: err('STALE_VERSION, EXTERNAL_LINK_STATE, EXTERNAL_RECORD_LINKED'),
      },
    );
  }
  // Block B34: the external restaurant data adapter (EXT-001..003, ADM-002; DR-02, DR-98).
  path(
    'get',
    '/admin/external-records',
    'searchExternalRecords',
    'Search the third-party restaurant system (simulated until DR-02) by name, town or id; each record says the location it is verified for (external_link.verify). 503 EXTERNAL_DATA_UNAVAILABLE while synchronisation is off or the provider is unreachable.',
    [
      ...(params() as unknown as object[]),
      { name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 2, maxLength: 100 } },
    ] as never,
    null,
    {
      200: withRequestId('The records', 'ExternalRecordList'),
      ...read,
      422: err('VALIDATION_FAILED'),
      503: err('EXTERNAL_DATA_UNAVAILABLE'),
    },
  );
  path(
    'post',
    '/admin/organisations/from-external',
    'createOrganisationFromExternal',
    'Create an organisation and its first location from an external record through the one onboarding service and its duplicate check; the record is read again from the provider, and the link is created verified in the same transaction (organisation.create, step-up; decision B4; DR-98 c). Audited organisation.created and externallink.verified.',
    change(),
    'CreateOrganisationFromExternalRequest',
    {
      201: withRequestId('Created', 'CreatedAdminOrganisation'),
      ...write,
      409: err(
        'ORGANISATION_POSSIBLE_DUPLICATE (with duplicates), EXTERNAL_RECORD_LINKED, slug taken, IDEMPOTENCY_MISMATCH',
      ),
      422: err('VALIDATION_FAILED (externalRestaurantId not_found or invalid: the provider record fails validation)'),
      503: err('EXTERNAL_DATA_UNAVAILABLE'),
    },
  );
  path(
    'get',
    '/admin/pos-connections',
    'listAdminPosConnections',
    'Every POS connection record, newest first (integration.manage on a Guestit role).',
    params(),
    null,
    { 200: withRequestId('The connections', 'AdminPosConnectionList'), ...read },
  );
  // FEAT-027 part 7: the AI import in the console (import.execute on a Guestit role: platform_admin).
  path(
    'get',
    '/admin/imports/usage',
    'getAdminImportUsage',
    'Imports, AI calls, tokens and the estimated cost per organisation over the last `days` (1–366, default 30), ' +
      'most expensive first, at most 500 (import.execute on a Guestit role; FEAT-027). Never content of a file.',
    [{ name: 'days', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 366 } }] as never,
    null,
    { 200: withRequestId('The usage', 'AdminImportUsageList'), ...read, 422: err('VALIDATION_FAILED (days)') },
  );
  path(
    'get',
    '/admin/imports/failed',
    'listAdminFailedImports',
    'The latest 200 failed imports of every organisation: source type, failure code, AI outcome — no file name ' +
      '(import.execute on a Guestit role; FEAT-027).',
    params(),
    null,
    { 200: withRequestId('The failed imports', 'AdminFailedImportList'), ...read },
  );
  path(
    'get',
    '/admin/imports/templates',
    'listAdminImportTemplates',
    'Learned mapping templates of every organisation — structure only: version, status, platform, column counts, ' +
      'uses (import.execute on a Guestit role; FEAT-027).',
    params(),
    null,
    { 200: withRequestId('The templates', 'AdminImportTemplateList'), ...read },
  );
  path(
    'get',
    '/admin/imports/settings',
    'getImportAiSetting',
    'The AI import switch (import.execute on a Guestit role; FEAT-027).',
    params(),
    null,
    { 200: withRequestId('The switch', 'ImportAiSetting'), ...read },
  );
  path(
    'put',
    '/admin/imports/settings',
    'updateImportAiSetting',
    'Turn the AI import off or on for every organisation (import.execute on a Guestit role, step-up; FEAT-027): ' +
      'off = no AI call for any import (mapping by hand, no document extraction), effective at the next analysis; ' +
      'it never turns on a provider the worker does not have. Version-checked, audited in the platform audit.',
    change(),
    'UpdateImportAiSettingRequest',
    {
      200: withRequestId('The switch', 'ImportAiSetting'),
      ...write,
      409: err('STALE_VERSION'),
    },
  );
  const tenant = (...names: string[]) => params('OrgId', 'LocationId', ...names);
  const tenantChange = (...names: string[]) => tenant(...names, 'IdempotencyKey', 'CsrfToken');
  const posRead = { ...read, 403: err('No integration.manage (FORBIDDEN)'), 404: err('Out of scope (NOT_FOUND)') };
  path(
    'get',
    '/orgs/{orgId}/locations/{locationId}/pos-connections',
    'listPosConnections',
    'The location’s POS connection records (integration.manage).',
    tenant(),
    null,
    { 200: withRequestId('The connections', 'PosConnectionList'), ...posRead },
  );
  path(
    'post',
    '/orgs/{orgId}/locations/{locationId}/pos-connections',
    'createPosConnection',
    'Record a POS connection: provider name only, no credentials; status pending until block B35 (integration.manage, step-up; decision T9; DR-03).',
    tenantChange(),
    'CreatePosConnectionRequest',
    {
      201: withRequestId('Recorded', 'PosConnection'),
      ...write,
      ...posRead,
      409: err('POS_CONNECTION_EXISTS'),
    },
  );
  path(
    'delete',
    '/orgs/{orgId}/locations/{locationId}/pos-connections/{posConnectionId}',
    'removePosConnection',
    'Remove a POS connection record; the row is kept as removed (integration.manage, step-up).',
    tenantChange('PosConnectionId'),
    null,
    { 200: withRequestId('Removed', 'PosConnection'), ...write, ...posRead, 409: err('POS_CONNECTION_REMOVED') },
  );
  // Block B35 (POS-001; DR-03, DR-99): the signing secret, the event log and the signed intake.
  const unavailable = { 503: err('POS_WALKINS_UNAVAILABLE: the import is switched off or not configured') };
  path(
    'post',
    '/orgs/{orgId}/locations/{locationId}/pos-connections/{posConnectionId}/secret',
    'issuePosSecret',
    'Issue (or rotate) the connection’s signing secret, shown this once; the connection becomes active and an ' +
      'earlier secret stops working (integration.manage, step-up; DR-99 b).',
    tenantChange('PosConnectionId'),
    'IssuePosSecretRequest',
    {
      200: withRequestId('The secret, once', 'IssuedPosSecret'),
      ...write,
      ...posRead,
      409: err('STALE_VERSION, POS_CONNECTION_REMOVED'),
      ...unavailable,
    },
  );
  path(
    'get',
    '/orgs/{orgId}/locations/{locationId}/pos-events',
    'listPosEvents',
    'The location’s last 100 POS walk-in events, newest first, with what became of each (integration.manage).',
    tenant(),
    null,
    { 200: withRequestId('The events', 'PosEventList'), ...posRead },
  );
  for (const [component_, name, description] of [
    ['PosTimestamp', POS_TIMESTAMP_HEADER, 'Unix seconds when the POS signed the request; at most 5 minutes off.'],
    [
      'PosSignature',
      POS_SIGNATURE_HEADER,
      '`v1=<hex>`: HMAC-SHA256 with the connection secret over `<timestamp>.<raw body>`.',
    ],
  ] as const) {
    registry.registerComponent('parameters', component_, {
      name,
      in: 'header',
      required: true,
      description,
      schema: { type: 'string' },
    });
  }
  registry.registerPath({
    method: 'post',
    path: '/integrations/pos/{posConnectionId}/events',
    operationId: 'receivePosEvent',
    tags: ['integrations'],
    summary:
      'A walk-in event from a connected POS (block B35; DR-99): no session; the signature authenticates it and the ' +
      'connection decides the location. Every processed event answers 200 with its result — seated, unassigned, ' +
      'refused or rejected — and a repeated delivery of the same event id gets the first result. Nothing is sent ' +
      'to the POS.',
    security: [],
    parameters: params('PosConnectionId', 'PosTimestamp', 'PosSignature'),
    request: { body: { required: true, content: json('PosWalkInEventBody') } as never },
    responses: {
      200: withRequestId('What became of the event', 'PosEventResult'),
      401: err('POS_SIGNATURE_INVALID: missing, expired or wrong signature (logged)'),
      404: err('Unknown, inactive or removed connection (NOT_FOUND)'),
      409: err('POS_EVENT_IN_PROGRESS: the same event is still being processed; send it again shortly'),
      422: err('VALIDATION_FAILED: no usable eventId'),
      ...unavailable,
    } as never,
  });
  // Block B36 (SYS-001, SYS-005; DR-06, DR-100): the messaging providers' webhook and the SMS usage report.
  registry.registerComponent('parameters', 'MessagingProvider', {
    name: 'provider',
    in: 'path',
    required: true,
    description: 'The messaging provider; `simulated` until register DR-06 chooses real ones.',
    schema: { type: 'string', enum: ['simulated'] },
  });
  registry.registerPath({
    method: 'post',
    path: '/integrations/messaging/{provider}/webhook',
    operationId: 'receiveMessagingEvent',
    tags: ['integrations'],
    summary:
      'A delivery report or an SMS reply from the email or SMS provider (block B36; DR-100): no session; the ' +
      'webhook secret signs it (headers ' +
      MESSAGING_TIMESTAMP_HEADER +
      ' and ' +
      MESSAGING_SIGNATURE_HEADER +
      ", as the POS intake). A report sets the message delivered or undelivered when newer and adds an SMS's " +
      "segments to the usage ledger once; an opt-out reply (STOP) withdraws SMS consent for the number's guest " +
      'profiles. A repeated event id changes nothing again. Never touches a reservation.',
    security: [],
    parameters: params('MessagingProvider', 'PosTimestamp', 'PosSignature'),
    request: { body: { required: true, content: json('MessagingWebhookEventBody') } as never },
    responses: {
      200: withRequestId('What became of the event: applied, duplicate or ignored', 'MessagingWebhookResult'),
      401: err('MESSAGING_SIGNATURE_INVALID: missing, expired or wrong signature (logged)'),
      404: err('Not the configured provider (NOT_FOUND)'),
      422: err('VALIDATION_FAILED: not a valid event'),
      503: err('MESSAGING_UNAVAILABLE: no provider or webhook secret configured'),
    } as never,
  });
  // FEAT-026 P3 part B (DR-177): CM.com's status reports and incoming SMS. CM.com signs nothing.
  registry.registerComponent('parameters', 'CmWebhookToken', {
    name: 'token',
    in: 'path',
    required: true,
    description:
      'The secret path token (CM_WEBHOOK_TOKEN, 32-128 characters), compared in constant time; logged as :token.',
    schema: { type: 'string' },
  });
  const cmRefusals = {
    404: err(
      'NOT_FOUND: CM.com is not the provider, CM_WEBHOOK_TOKEN is unset, the token is wrong or the caller is ' +
        'outside CM_WEBHOOK_ALLOWED_IPS (a refusal is audited, without the token)',
    ),
    422: err('VALIDATION_FAILED: not CM.com’s shape'),
    429: err('RATE_LIMITED (public limit per IP, kind cm_webhook)'),
  };
  registry.registerPath({
    method: 'post',
    path: '/integrations/cm/{token}/status',
    operationId: 'receiveCmStatusReport',
    tags: ['integrations'],
    summary:
      'CM.com’s status report (JSON): 2 delivered, 1 rejected and 3 failed set the message — matched by our ' +
      'reference, the notification id — delivered or undelivered when newer (error class cm_<errorCode>); 0 and 4 ' +
      'change nothing. The body is a hint: only a message Guestit sent through CM.com changes. Every valid ' +
      'report answers 200 (CM.com retries anything else for 7 days); a repeat is a duplicate.',
    security: [],
    parameters: params('CmWebhookToken'),
    request: { body: { required: true, content: json('CmStatusReportBody') } as never },
    responses: { 200: withRequestId('What became of each message', 'CmWebhookResponse'), ...cmRefusals } as never,
  });
  registry.registerPath({
    method: 'post',
    path: '/integrations/cm/{token}/inbound',
    operationId: 'receiveCmInboundSms',
    tags: ['integrations'],
    summary:
      'An SMS a guest sent to Guestit’s shared number (CM.com incoming message, JSON). Only a reply to ' +
      'SMS_SENDER_ID counts; an opt-out word (STOP) withdraws SMS consent for the number’s guest profiles, any ' +
      'other text goes to the guest’s conversation (B36). The event id is derived from the sender, receiver, ' +
      'time and text, so CM.com’s retries are duplicates.',
    security: [],
    parameters: params('CmWebhookToken'),
    request: { body: { required: true, content: json('CmInboundBody') } as never },
    responses: { 200: withRequestId('What became of the reply', 'CmWebhookResponse'), ...cmRefusals } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/admin/sms-usage',
    operationId: 'getSmsUsageReport',
    tags: ['admin'],
    summary:
      'The SMS usage of every location in one UTC month for manual invoicing (block B36; SYS-005): messages and ' +
      'provider-reported segments; closed from the 5th of the next month, then it never changes (trial.convert, ' +
      'a Guestit role).',
    security,
    request: { query: SmsUsageQuery as never },
    responses: {
      200: withRequestId('The month', 'SmsUsageReport'),
      ...read,
      422: err('VALIDATION_FAILED: month is not YYYY-MM'),
    } as never,
  });
}

/**
 * Self-registration (block B28a; FEAT-002; ADR 0017; register DR-81). Public:
 * no session, no CSRF and no Idempotency-Key (like the auth routes, DR-42).
 * Limits per IP and per address; a captcha after a burst from one IP.
 */
function registerOnboarding(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    MeTrial,
    RegistrationSettings,
    CreateRegistrationRequest,
    RegistrationAccepted,
    VerifyRegistrationRequest,
    RegistrationMatch,
    RegistrationProvisioned,
    RegistrationOutcome,
    RegistrationAccessRequest,
    RegistrationAccessRequested,
    ProvisionRegistrationRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'RegistrationId', {
    name: 'registrationId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const body = (name: string) => ({ required: true, content: json(name) }) as never;
  const limited = { 429: err('RATE_LIMITED (per IP); Retry-After says when to try again') };
  const link = {
    ...limited,
    400: err('REGISTRATION_LINK_INVALID: unknown, used or expired link'),
    409: err('REGISTRATION_CLOSED (already provisioned or access requested), REGISTRATION_ACCOUNT_EXISTS'),
    422: err('VALIDATION_FAILED'),
  };
  const opened = `Set-Cookie ${SESSION_COOKIE} (HttpOnly) and ${CSRF_COOKIE}: the registrant is signed in`;
  const paths: Parameters<OpenAPIRegistry['registerPath']>[0][] = [
    {
      method: 'get',
      path: '/onboarding/settings',
      operationId: 'getRegistrationSettings',
      summary:
        'What the sign-up page needs first: the configured captcha provider (with the Turnstile site key) and the countries a restaurant can register in.',
      responses: { 200: withRequestId('The settings', 'RegistrationSettings') },
    },
    {
      method: 'post',
      path: '/onboarding/registrations',
      operationId: 'createRegistration',
      summary:
        'Sign a restaurant up. Always 202 for a valid request, whether or not the address has an account: a new address gets a verification link by email, an address with an account a sign-in email (no enumeration, FEAT-002 § 7). Nothing is created before verification.',
      parameters: params('CaptchaToken'),
      request: { body: body('CreateRegistrationRequest') },
      responses: {
        202: withRequestId('Accepted', 'RegistrationAccepted'),
        403: err('CAPTCHA_REQUIRED: a burst of sign-ups from this IP; repeat with a valid X-Captcha-Token'),
        422: err('VALIDATION_FAILED or PASSWORD_POLICY'),
        ...limited,
      },
    },
    {
      method: 'post',
      path: '/onboarding/registrations/{registrationId}/verify',
      operationId: 'verifyRegistration',
      summary:
        'Verify the address with the emailed link. Provisions the organisation, its first location, the registrant as organisation_admin and a 30-day trial in one transaction and signs them in (201 provisioned), or answers the existing restaurants it resembles (200 duplicate; DR-81 c). A verified link can be sent again until it expires; it never provisions twice.',
      parameters: params('RegistrationId'),
      request: { body: body('VerifyRegistrationRequest') },
      responses: {
        200: withRequestId('Looks like an existing restaurant', 'RegistrationOutcome'),
        201: withRequestId(`Provisioned; ${opened}`, 'RegistrationOutcome'),
        403: err('REGISTRATION_PROVISIONING_LIMIT: too many restaurants from this network today'),
        ...link,
      },
    },
    {
      method: 'post',
      path: '/onboarding/registrations/{registrationId}/access-request',
      operationId: 'requestRegistrationAccess',
      summary:
        "Ask one of the matching restaurants for access instead: its administrators get an email with the registrant's name and address and can invite them. Nothing is created; the registration closes.",
      parameters: params('RegistrationId'),
      request: { body: body('RegistrationAccessRequest') },
      responses: { 202: withRequestId('Requested', 'RegistrationAccessRequested'), ...link },
    },
    {
      method: 'post',
      path: '/onboarding/registrations/{registrationId}/provision',
      operationId: 'provisionRegistration',
      summary:
        'It is a different restaurant: provision it anyway with a written reason, shown to Guestit in the console and audited with the matches (DR-81 c).',
      parameters: params('RegistrationId'),
      request: { body: body('ProvisionRegistrationRequest') },
      responses: {
        201: withRequestId(`Provisioned; ${opened}`, 'RegistrationProvisioned'),
        403: err('REGISTRATION_PROVISIONING_LIMIT'),
        ...link,
      },
    },
  ];
  for (const path of paths) registry.registerPath({ tags: ['onboarding'], ...path });
}
import { EmailCodeRequest, EmailCodeChallenge, EmailCodeVerify } from '../auth/email-code.ts';

/** The booking widget design: draft, publish, restore (FEAT-021; register DR-146, DR-157). */
function registerWidgetDesign(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    WidgetDesign,
    WidgetDesignState,
    SaveWidgetDraftRequest,
    WidgetDesignActionRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}/widget-design';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without settings.modify (FORBIDDEN)'),
    404: err('Location outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (without settings.modify) or CSRF_INVALID'),
    409: err('STALE_VERSION: the draft was changed meanwhile'),
    422: err('VALIDATION_FAILED'),
  };
  const change = params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken');
  const state = { 200: withRequestId('The draft and the published design', 'WidgetDesignState') };
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'getWidgetDesign',
    tags: ['settings'],
    summary: 'The widget design: the draft, what guests see now, and whether they differ (settings.modify).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { ...state, ...read },
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/draft`,
    operationId: 'saveWidgetDraft',
    tags: ['settings'],
    summary: 'Saves the draft; guests see nothing of it until Publish (settings.modify); audited widget.draft_saved.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('SaveWidgetDraftRequest') } as never },
    responses: { ...state, ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/publish`,
    operationId: 'publishWidgetDesign',
    tags: ['settings'],
    summary: 'Makes the draft what guests see (settings.modify); audited widget.published with before and after.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('WidgetDesignActionRequest') } as never },
    responses: { ...state, ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/restore`,
    operationId: 'restoreWidgetDesign',
    tags: ['settings'],
    summary: 'Puts the published design back into the draft (settings.modify); audited widget.restored.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('WidgetDesignActionRequest') } as never },
    responses: { ...state, ...write },
  });
  registerWidgetAssetsAndEmbed(registry);
  registerMenus(registry);
  registerSetupSteps(registry);
  registerReviews(registry);
}

/** FEAT-021 part (b) (DR-146, DR-158): widget images and the allowed-domain list. */
function registerWidgetAssetsAndEmbed(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    WidgetAsset,
    WidgetAssetList,
    WidgetAssetUploadResult,
    WidgetEmbed,
    SaveWidgetEmbedRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'WidgetAssetId', {
    name: 'assetId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without settings.modify (FORBIDDEN)'),
    404: err('Location or image outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const binary = { schema: { type: 'string', format: 'binary' } };
  const image = { 'image/jpeg': binary, 'image/png': binary, 'image/webp': binary };
  const file = (description: string) => ({
    description,
    headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
    content: image,
  });
  registry.registerComponent('schemas', 'WidgetEmailPreview', component(WidgetEmailPreview));
  registry.registerPath({
    method: 'get',
    path: `${base}/widget-design/email-preview`,
    operationId: 'previewWidgetEmail',
    tags: ['settings'],
    summary:
      'FEAT-022: the confirmation e-mail of the saved draft in one language, made by the real renderer with ' +
      'sample booking details; images through the staff content route (clean ones only). Nothing is sent.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: WidgetEmailPreviewQuery },
    responses: { 200: withRequestId('The e-mail', 'WidgetEmailPreview'), ...read } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/widget-design/email-preview/page`,
    operationId: 'previewWidgetEmailPage',
    tags: ['settings'],
    summary:
      'FEAT-022: the same e-mail as an HTML page for the editor’s preview frame: CSP sandbox (no script), only ' +
      'inline styles and images, framed by this origin only; no-store.',
    security,
    parameters: params('OrgId', 'LocationId'),
    request: { query: WidgetEmailPreviewQuery },
    responses: {
      200: {
        description: 'The e-mail as a page',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: { 'text/html': { schema: { type: 'string' } } },
      },
      ...read,
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/widget-assets`,
    operationId: 'listWidgetAssets',
    tags: ['settings'],
    summary: 'The widget images of the location with their scan status, newest first (settings.modify).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The images', 'WidgetAssetList'), ...read } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/widget-assets`,
    operationId: 'uploadWidgetAsset',
    tags: ['settings'],
    summary:
      'Upload a widget image (settings.modify; FEAT-021 AC-4): the raw bytes of a JPEG, PNG or WebP of at most ' +
      '10 MB, detected by content, metadata removed, quarantined until the malware scan. The same bytes again ' +
      'answer 200 with `duplicate`. Audited widget.image_uploaded.',
    security,
    parameters: params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken'),
    request: {
      body: { required: true, content: { 'application/octet-stream': binary, ...image } } as never,
    },
    responses: {
      201: withRequestId('Uploaded; quarantined until the scan', 'WidgetAssetUploadResult'),
      200: withRequestId('The location already has this image (duplicate)', 'WidgetAssetUploadResult'),
      ...read,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('FORBIDDEN or CSRF_INVALID'),
      409: err('IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      413: err('Over 10 MB (ATTACHMENT_TOO_LARGE)'),
      415: err('Not a JPEG, PNG or WebP (WIDGET_IMAGE_TYPE)'),
      422: err('ATTACHMENT_EMPTY, ATTACHMENT_MALFORMED, WIDGET_IMAGE_LIMIT (200 images)'),
      503: err('Storage is not configured (ATTACHMENTS_UNAVAILABLE)'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/widget-assets/{assetId}/content`,
    operationId: 'getWidgetAssetContent',
    tags: ['settings'],
    summary:
      'A clean widget image for the editor’s preview, also before it is published (settings.modify); private, ' +
      'no-store, nosniff, sandboxed.',
    security,
    parameters: params('OrgId', 'LocationId', 'WidgetAssetId'),
    responses: {
      200: file('The image'),
      ...read,
      409: err('Not (yet) clean: ATTACHMENT_SCANNING while it is checked, ATTACHMENT_BLOCKED when refused'),
    } as never,
  });
  // The same image store for the gift card product editor (FEAT-025, DR-174 a): giftcard.manage, not settings.modify.
  registry.registerPath({
    method: 'get',
    path: `${base}/gift-card-images`,
    operationId: 'listGiftCardImages',
    tags: ['gift-cards'],
    summary:
      'The location’s widget images for the voucher design of a gift card product (giftcard.manage; DR-174 a): ' +
      'the same list as widget-assets, without the widget editor’s settings.modify.',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The images', 'WidgetAssetList'), ...read } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/gift-card-images`,
    operationId: 'uploadGiftCardImage',
    tags: ['gift-cards'],
    summary:
      'Upload an image for a gift card product’s voucher design (giftcard.manage; DR-174 a). Stored as a ' +
      'widget image of the location, with the same rules as widget-assets: JPEG, PNG or WebP of at most ' +
      '10 MB, detected by content, metadata removed, quarantined until the malware scan; the same bytes again ' +
      'answer 200 with `duplicate`. Audited widget.image_uploaded.',
    security,
    parameters: params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken'),
    request: {
      body: { required: true, content: { 'application/octet-stream': binary, ...image } } as never,
    },
    responses: {
      201: withRequestId('Uploaded; quarantined until the scan', 'WidgetAssetUploadResult'),
      200: withRequestId('The location already has this image (duplicate)', 'WidgetAssetUploadResult'),
      ...read,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('FORBIDDEN or CSRF_INVALID'),
      409: err('IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      413: err('Over 10 MB (ATTACHMENT_TOO_LARGE)'),
      415: err('Not a JPEG, PNG or WebP (WIDGET_IMAGE_TYPE)'),
      422: err('ATTACHMENT_EMPTY, ATTACHMENT_MALFORMED, WIDGET_IMAGE_LIMIT (200 images)'),
      503: err('Storage is not configured (ATTACHMENTS_UNAVAILABLE)'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/gift-card-images/{assetId}/content`,
    operationId: 'getGiftCardImageContent',
    tags: ['gift-cards'],
    summary:
      'A clean widget image for the gift card product editor (giftcard.manage; DR-174 a); private, no-store, ' +
      'nosniff, sandboxed.',
    security,
    parameters: params('OrgId', 'LocationId', 'WidgetAssetId'),
    responses: {
      200: file('The image'),
      ...read,
      409: err('Not (yet) clean: ATTACHMENT_SCANNING while it is checked, ATTACHMENT_BLOCKED when refused'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/widget-embed`,
    operationId: 'getWidgetEmbed',
    tags: ['settings'],
    summary: 'The hosts that may embed the booking widget, and the slug for the embed code (settings.modify).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The allowed hosts', 'WidgetEmbed'), ...read } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/widget-embed`,
    operationId: 'saveWidgetEmbed',
    tags: ['settings'],
    summary:
      'Replaces the allowed-domain list (settings.modify; DR-146): at most 20 host names such as restaurant.nl ' +
      'or *.restaurant.nl. Applies at once (not part of the draft). Audited widget.embed_domains_changed.',
    security,
    parameters: params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('SaveWidgetEmbedRequest') } as never },
    responses: {
      200: withRequestId('The allowed hosts', 'WidgetEmbed'),
      ...read,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('FORBIDDEN (without settings.modify) or CSRF_INVALID'),
      409: err('STALE_VERSION'),
      422: err('VALIDATION_FAILED: not a host name, a host twice, or more than 20'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/public/book/{slug}/images/{assetId}',
    operationId: 'getPublicWidgetImage',
    tags: ['public'],
    summary:
      'A widget image for guests (DR-146): only a clean image that the location’s published design uses; ' +
      'anything else is 404. Cacheable, nosniff, sandboxed. No session.',
    parameters: params('PublicSlug', 'WidgetAssetId'),
    responses: {
      200: file('The image'),
      404: err('Unknown slug or image, or not used by the published design (NOT_FOUND)'),
      429: err('RATE_LIMITED'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/public/frame-policy/{slug}',
    operationId: 'getPublicFramePolicy',
    tags: ['public'],
    summary:
      'For the web server of /embed/<slug> (DR-158): 204 with X-Frame-Ancestors — the location’s allowed hosts, ' +
      "or 'none' (also for an unknown slug). No session.",
    parameters: params('PublicSlug'),
    responses: {
      204: {
        description: 'The policy, in the X-Frame-Ancestors header',
        headers: {
          [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' },
          'X-Frame-Ancestors': { schema: { type: 'string' } },
        },
      },
    } as never,
  });
}

/** FEAT-024 P10 (register DR-161 af): guest reviews, collected through the review request. */
function registerReviews(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    Review,
    ReviewList,
    ReplyReviewRequest,
    ManageReview,
    SubmitReviewRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const json = (name: string) => ({ 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } });
  const base = '/orgs/{orgId}/locations/{locationId}/reviews';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Location or review outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'listReviews',
    tags: ['guests'],
    summary:
      'The location’s reviews, newest first (at most 500), with the average, the distribution and the topics (guest.read).',
    security: [{ session: [] }],
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The reviews', 'ReviewList'), ...read } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/{reviewId}/reply`,
    operationId: 'replyToReview',
    tags: ['guests'],
    summary:
      'Staff’s reply to a review, or null to remove it (guest.modify; version-checked). Stored with the review, never sent to a portal. Audited review.reply.',
    security: [{ session: [] }],
    parameters: [
      ...(params('OrgId', 'LocationId') as unknown as object[]),
      { name: 'reviewId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
      ...(params('IdempotencyKey', 'CsrfToken') as unknown as object[]),
    ] as never,
    request: { body: { required: true, content: json('ReplyReviewRequest') } as never },
    responses: {
      200: withRequestId('The review', 'Review'),
      ...read,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('VALIDATION_FAILED, REVIEW_REDACTED'),
    } as never,
  });
  const token = {
    404: err('Unknown token (NOT_FOUND)'),
    410: err('MANAGE_LINK_EXPIRED'),
    429: err('Too many requests (RATE_LIMITED)'),
  };
  registry.registerPath({
    method: 'get',
    path: '/manage/{token}/review',
    operationId: 'getManagedReview',
    tags: ['public'],
    summary:
      'The guest’s review page behind the review request’s link: open once the visit is over and not yet reviewed.',
    parameters: params('ManageToken'),
    responses: { 200: withRequestId('The review page', 'ManageReview'), ...token } as never,
  });
  registry.registerPath({
    method: 'post',
    path: '/manage/{token}/review',
    operationId: 'submitManagedReview',
    tags: ['public'],
    summary: 'The guest reviews the finished visit once: a score, topics and an optional text. Audited review.create.',
    parameters: params('ManageToken', 'IdempotencyKey'),
    request: { body: { required: true, content: json('SubmitReviewRequest') } as never },
    responses: {
      201: withRequestId('The review page with the review', 'ManageReview'),
      ...token,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      409: err('REVIEW_EXISTS, IDEMPOTENCY_MISMATCH'),
      422: err('VALIDATION_FAILED, REVIEW_NOT_ALLOWED'),
    } as never,
  });
}

/** FEAT-024 P10 (register DR-161 ad): the five setup steps of a location. */
function registerSetupSteps(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({ SetupStep, SetupSteps })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const base = '/orgs/{orgId}/locations/{locationId}/setup-steps';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without settings.modify (FORBIDDEN)'),
    404: err('Location outside the caller’s scope, or unknown step (NOT_FOUND)'),
  };
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'listSetupSteps',
    tags: ['settings'],
    summary:
      'The five setup steps in order: tables, opening hours and staff read from the location, the widget and e-mails as marked (settings.modify).',
    security: [{ session: [] }],
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The steps', 'SetupSteps'), ...read } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{step}/done`,
    operationId: 'markSetupStepDone',
    tags: ['settings'],
    summary:
      'Marks the widget or e-mail step as done (settings.modify); marking it again changes nothing. Audited setup.step_done.',
    security: [{ session: [] }],
    parameters: [
      ...(params('OrgId', 'LocationId') as unknown as object[]),
      { name: 'step', in: 'path', required: true, schema: { type: 'string', enum: ['widget', 'emails'] } },
      ...(params('IdempotencyKey', 'CsrfToken') as unknown as object[]),
    ] as never,
    responses: {
      200: withRequestId('The steps', 'SetupSteps'),
      ...read,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('FORBIDDEN (without settings.modify) or CSRF_INVALID'),
      409: err('IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('SETUP_STEP_AUTOMATIC: this step is read from the location’s data'),
    } as never,
  });
}

/** FEAT-024 P9 (register DR-161 ab): menu cards as PDF, scanned before guests see them. */
function registerMenus(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    Menu,
    MenuList,
    CreateMenuRequest,
    UpdateMenuRequest,
    ReorderMenusRequest,
    PublicMenu,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'MenuId', {
    name: 'menuId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const json = (name: string) => ({ 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } });
  const security = [{ session: [] }];
  const base = '/orgs/{orgId}/locations/{locationId}/menus';
  const read = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without settings.modify (FORBIDDEN)'),
    404: err('Location or menu outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const write = {
    ...read,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (without settings.modify) or CSRF_INVALID'),
    409: err('IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
  };
  const pdf = {
    description: 'The PDF',
    headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
    content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
  };
  const change = params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken');
  const one = params('OrgId', 'LocationId', 'MenuId', 'IdempotencyKey', 'CsrfToken');
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'listMenus',
    tags: ['settings'],
    summary:
      'The menu cards of the location in their order, with file, scan status and this month’s opens (settings.modify).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The menus', 'MenuList'), ...read } as never,
  });
  registry.registerPath({
    method: 'post',
    path: base,
    operationId: 'createMenu',
    tags: ['settings'],
    summary: 'A new, hidden menu card at the end of the list (settings.modify; at most 30). Audited menu.create.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('CreateMenuRequest') } as never },
    responses: {
      200: withRequestId('The menu', 'Menu'),
      201: withRequestId('The menu', 'Menu'),
      ...write,
      409: err('MENU_LIMIT, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('VALIDATION_FAILED'),
    } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/order`,
    operationId: 'reorderMenus',
    tags: ['settings'],
    summary: 'Every card of the location in a new order, each exactly once (settings.modify). Audited menu.reorder.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('ReorderMenusRequest') } as never },
    responses: { 200: withRequestId('The menus', 'MenuList'), ...write, 422: err('VALIDATION_FAILED') } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/{menuId}`,
    operationId: 'updateMenu',
    tags: ['settings'],
    summary:
      'Title, line and published (settings.modify), version-checked. Publishing needs a clean PDF ' +
      '(MENU_FILE_NEEDED). Audited menu.update.',
    security,
    parameters: one,
    request: { body: { required: true, content: json('UpdateMenuRequest') } as never },
    responses: {
      200: withRequestId('The menu', 'Menu'),
      ...write,
      409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('VALIDATION_FAILED, MENU_FILE_NEEDED'),
    } as never,
  });
  registry.registerPath({
    method: 'delete',
    path: `${base}/{menuId}`,
    operationId: 'removeMenu',
    tags: ['settings'],
    summary: 'Removes the card for staff and guests; its row and file are kept (settings.modify). Audited menu.remove.',
    security,
    parameters: one,
    responses: {
      204: { description: 'Removed', headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } } },
      ...write,
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/{menuId}/file`,
    operationId: 'uploadMenuFile',
    tags: ['settings'],
    summary:
      'Puts a PDF on the card (settings.modify): the raw bytes, at most 10 MB, recognised by content, ' +
      'quarantined until the malware scan; a published card is hidden again until then. `filename` is a label. ' +
      'Audited menu.file_uploaded.',
    security,
    parameters: [
      ...(one as unknown as object[]),
      { name: 'filename', in: 'query', required: false, schema: { type: 'string', maxLength: 255 } },
    ] as never,
    request: {
      body: {
        required: true,
        content: {
          'application/octet-stream': { schema: { type: 'string', format: 'binary' } },
          'application/pdf': { schema: { type: 'string', format: 'binary' } },
        },
      } as never,
    },
    responses: {
      200: withRequestId('The menu with its new file (quarantined)', 'Menu'),
      ...write,
      413: err('Over 10 MB (ATTACHMENT_TOO_LARGE)'),
      415: err('Not a PDF (MENU_FILE_TYPE)'),
      422: err('ATTACHMENT_EMPTY, ATTACHMENT_MALFORMED'),
      503: err('Storage is not configured (ATTACHMENTS_UNAVAILABLE)'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{menuId}/file`,
    operationId: 'getMenuFile',
    tags: ['settings'],
    summary: 'The clean PDF of a card, also while hidden (settings.modify); private, no-store, nosniff, sandboxed.',
    security,
    parameters: params('OrgId', 'LocationId', 'MenuId'),
    responses: {
      200: pdf,
      ...read,
      409: err('Not (yet) clean: ATTACHMENT_SCANNING while it is checked, ATTACHMENT_BLOCKED when refused'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/public/book/{slug}/menus/{menuId}',
    operationId: 'getPublicMenuFile',
    tags: ['public'],
    summary:
      'A menu card’s PDF for guests: only a published card with a clean file, else 404. Each open counts for ' +
      'the month. no-store, nosniff, sandboxed. No session.',
    parameters: params('PublicSlug', 'MenuId'),
    responses: {
      200: pdf,
      404: err('Unknown slug or menu, hidden, or not clean (NOT_FOUND)'),
      429: err('RATE_LIMITED'),
    } as never,
  });
}

/**
 * Gift cards and packages (FEAT-025 P1; register DR-164). Sold at the
 * restaurant's own till — no payment through Guestit (B19). The code is in
 * the answer to a sale only, and travels to the lookup in the body, never in a
 * URL. Changes take an Idempotency-Key and the CSRF token, and are audited
 * without the code or the buyer's contact details.
 */
function registerGiftCards(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    GiftCardProduct,
    GiftCardProductList,
    CreateGiftCardProductRequest,
    UpdateGiftCardProductRequest,
    ArchiveGiftCardProductRequest,
    GiftCardEntry,
    GiftCard,
    GiftCardDetail,
    GiftCardTotals,
    GiftCardList,
    SellGiftCardRequest,
    SoldGiftCard,
    LookupGiftCardRequest,
    RedeemGiftCardRequest,
    ReverseGiftCardEntryRequest,
    ExtendGiftCardRequest,
    CancelGiftCardRequest,
    ResendGiftCardVoucherRequest,
    GiftCardVoucherQueued,
    PublicVoucher,
    GiftCardClaim,
    ReservationGiftCardLine,
    ReleaseGiftCardClaimRequest,
    PublicGiftCardCheckRequest,
    PublicGiftCardCheck,
    GiftCardProductTypeLink,
    UpdateGiftCardProductTypeLinkRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  for (const [component_, name] of [
    ['GiftCardProductId', 'productId'],
    ['GiftCardId', 'giftCardId'],
    ['GiftCardClaimId', 'claimId'],
  ] as const) {
    registry.registerComponent('parameters', component_, {
      name,
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  }
  registry.registerComponent('parameters', 'VoucherToken', {
    name: 'token',
    in: 'path',
    required: true,
    description: 'The 256-bit token of the public voucher link (base64url, 43 characters); never the code.',
    schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const json = (name: string) => ({ 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } });
  const security = [{ session: [] }];
  const products = '/orgs/{orgId}/locations/{locationId}/gift-card-products';
  const cards = '/orgs/{orgId}/locations/{locationId}/gift-cards';
  const read = (permission: string) => ({
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err(`In scope, but without ${permission} (FORBIDDEN)`),
    404: err('Location, product or card outside the caller’s scope, or unknown (NOT_FOUND)'),
  });
  const write = (permission: string) => ({
    ...read(permission),
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err(`FORBIDDEN (without ${permission}), CSRF_INVALID or TRIAL_READ_ONLY`),
    409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    422: err('VALIDATION_FAILED'),
  });
  const change = params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken');
  const oneProduct = params('OrgId', 'LocationId', 'GiftCardProductId', 'IdempotencyKey', 'CsrfToken');
  const oneCard = params('OrgId', 'LocationId', 'GiftCardId', 'IdempotencyKey', 'CsrfToken');
  const tags = ['gift-cards'];

  registry.registerPath({
    method: 'get',
    path: products,
    operationId: 'listGiftCardProducts',
    tags,
    summary:
      'The gift cards and packages this location sells, its own and the shared ones of the organisation, in ' +
      'their order; archived ones left out (giftcard.read).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The products', 'GiftCardProductList'), ...read('giftcard.read') } as never,
  });
  registry.registerPath({
    method: 'post',
    path: products,
    operationId: 'createGiftCardProduct',
    tags,
    summary:
      'A new gift card (fixed amounts and/or a free amount) or package (price, guests, contents) at the end of ' +
      'the list (giftcard.manage; at most 50). The validity in months is required. Audited gift_card_product.create.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('CreateGiftCardProductRequest') } as never },
    responses: {
      200: withRequestId('The product', 'GiftCardProduct'),
      201: withRequestId('The product', 'GiftCardProduct'),
      ...write('giftcard.manage'),
      409: err('GIFT_CARD_PRODUCT_LIMIT, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err(
        'VALIDATION_FAILED, WIDGET_IMAGE_UNKNOWN (designImageId: not a widget image of this location, or refused by the virus check), ' +
          'GIFT_CARD_TYPE_LINK_SHARED_ONLY (locationsMayLinkType: a shared package only)',
      ),
    } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${products}/{productId}`,
    operationId: 'updateGiftCardProduct',
    tags,
    summary:
      'Changes a product of this location (giftcard.manage), version-checked; the kind stays. Cards already ' +
      'sold keep what they were sold with. A shared product is changed by HQ only (404 here). Audited ' +
      'gift_card_product.update.',
    security,
    parameters: oneProduct,
    request: { body: { required: true, content: json('UpdateGiftCardProductRequest') } as never },
    responses: {
      200: withRequestId('The product', 'GiftCardProduct'),
      ...write('giftcard.manage'),
      422: err('VALIDATION_FAILED, GIFT_CARD_KIND_FIXED, WIDGET_IMAGE_UNKNOWN, GIFT_CARD_TYPE_LINK_SHARED_ONLY'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${products}/{productId}/archive`,
    operationId: 'archiveGiftCardProduct',
    tags,
    summary:
      'Stops selling a product (giftcard.manage); it is kept for the cards already sold, never deleted. ' +
      'Audited gift_card_product.archive.',
    security,
    parameters: oneProduct,
    request: { body: { required: true, content: json('ArchiveGiftCardProductRequest') } as never },
    responses: { 200: withRequestId('The product', 'GiftCardProduct'), ...write('giftcard.manage') } as never,
  });

  // DR-174 (h): a location's own reservation type for a shared package, when HQ allows it.
  const typeLink = `${products}/{productId}/reservation-type`;
  const notSharedPackage = {
    404: err('Not a shared package of this organisation (a gift card, a location’s own product, archived or unknown)'),
  };
  registry.registerPath({
    method: 'get',
    path: typeLink,
    operationId: 'getGiftCardProductTypeLink',
    tags,
    summary:
      'The reservation type this location linked to a shared package, and whether head office allows a link ' +
      '(giftcard.manage). While it is not allowed a kept link does not apply: the package books a normal table. ' +
      '`version: 0` = never saved here.',
    security,
    parameters: params('OrgId', 'LocationId', 'GiftCardProductId'),
    responses: {
      200: withRequestId('The link', 'GiftCardProductTypeLink'),
      ...read('giftcard.manage'),
      ...notSharedPackage,
    } as never,
  });
  registry.registerPath({
    method: 'put',
    path: typeLink,
    operationId: 'updateGiftCardProductTypeLink',
    tags,
    summary:
      'Links one of this location’s active reservation types to a shared package, or none (null = a normal ' +
      'table), giftcard.manage at the location, version-checked (0 = never saved). A guest booking with the ' +
      'package’s code here then gets that type’s times and capacity. A type needs head office’s permission on ' +
      'the product (409 GIFT_CARD_TYPE_LINK_NOT_ALLOWED); clearing does not. Audited ' +
      'gift_card_product.location_type.',
    security,
    parameters: oneProduct,
    request: { body: { required: true, content: json('UpdateGiftCardProductTypeLinkRequest') } as never },
    responses: {
      200: withRequestId('The link', 'GiftCardProductTypeLink'),
      ...write('giftcard.manage'),
      ...notSharedPackage,
      409: err('GIFT_CARD_TYPE_LINK_NOT_ALLOWED, STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('VALIDATION_FAILED (reservationTypeId: unknown — not a type of this location; inactive)'),
    } as never,
  });

  // DR-171 (d): HQ's shared products, valid in every location of the organisation.
  const sharedProducts = '/orgs/{orgId}/gift-card-products';
  const hqChange = params('OrgId', 'IdempotencyKey', 'CsrfToken');
  const hqOneProduct = params('OrgId', 'GiftCardProductId', 'IdempotencyKey', 'CsrfToken');
  const hqNotFound = { 404: err('Organisation or shared product outside the caller’s scope, or unknown (NOT_FOUND)') };
  registry.registerPath({
    method: 'get',
    path: sharedProducts,
    operationId: 'listSharedGiftCardProducts',
    tags,
    summary:
      'HQ: the gift cards and packages shared with every location of the organisation, in their order; archived ' +
      'ones left out (giftcard.manage at organisation level).',
    security,
    parameters: params('OrgId'),
    responses: {
      200: withRequestId('The shared products', 'GiftCardProductList'),
      ...read('giftcard.manage'),
      ...hqNotFound,
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: sharedProducts,
    operationId: 'createSharedGiftCardProduct',
    tags,
    summary:
      'HQ: a new shared gift card or package at the end of the list (giftcard.manage at organisation level; at ' +
      'most 50). A shared package has no reservation type (types belong to one location); with ' +
      '`locationsMayLinkType` each location may link one of its own (DR-174 h). Audited ' +
      'gift_card_product.create.',
    security,
    parameters: hqChange,
    request: { body: { required: true, content: json('CreateGiftCardProductRequest') } as never },
    responses: {
      200: withRequestId('The product', 'GiftCardProduct'),
      201: withRequestId('The product', 'GiftCardProduct'),
      ...write('giftcard.manage'),
      ...hqNotFound,
      409: err('GIFT_CARD_PRODUCT_LIMIT, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err(
        'VALIDATION_FAILED (locationsMayLinkType on a gift card), GIFT_CARD_SHARED_NO_TYPE, ' +
          'GIFT_CARD_SHARED_NO_IMAGE (HQ has no image store)',
      ),
    } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${sharedProducts}/{productId}`,
    operationId: 'updateSharedGiftCardProduct',
    tags,
    summary:
      'HQ: changes a shared product (giftcard.manage at organisation level), version-checked; the kind stays. ' +
      'A product of one location is not reached here (404). Turning `locationsMayLinkType` off keeps the ' +
      'locations’ links, which stop applying (DR-174 h). Audited gift_card_product.update.',
    security,
    parameters: hqOneProduct,
    request: { body: { required: true, content: json('UpdateGiftCardProductRequest') } as never },
    responses: {
      200: withRequestId('The product', 'GiftCardProduct'),
      ...write('giftcard.manage'),
      ...hqNotFound,
      422: err('VALIDATION_FAILED, GIFT_CARD_KIND_FIXED, GIFT_CARD_SHARED_NO_TYPE, GIFT_CARD_SHARED_NO_IMAGE'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${sharedProducts}/{productId}/archive`,
    operationId: 'archiveSharedGiftCardProduct',
    tags,
    summary:
      'HQ: stops selling a shared product in every location (giftcard.manage at organisation level); kept for ' +
      'the cards already sold, never deleted. Audited gift_card_product.archive.',
    security,
    parameters: hqOneProduct,
    request: { body: { required: true, content: json('ArchiveGiftCardProductRequest') } as never },
    responses: {
      200: withRequestId('The product', 'GiftCardProduct'),
      ...write('giftcard.manage'),
      ...hqNotFound,
    } as never,
  });

  registry.registerPath({
    method: 'get',
    path: cards,
    operationId: 'listGiftCards',
    tags,
    summary:
      'Cards sold here, and shared cards of the organisation, newest first, 50 per page, with the totals of ' +
      'the month and the outstanding balance (giftcard.read). q matches the last four of the code or part of ' +
      'the buyer’s or recipient’s name.',
    security,
    parameters: [
      ...(params('OrgId', 'LocationId') as unknown as object[]),
      { name: 'q', in: 'query', required: false, schema: { type: 'string', maxLength: 80 } },
      {
        name: 'status',
        in: 'query',
        required: false,
        schema: { type: 'string', enum: ['active', 'used', 'expired', 'cancelled'] },
      },
      { name: 'kind', in: 'query', required: false, schema: { type: 'string', enum: ['gift_card', 'package'] } },
      {
        name: 'productId',
        in: 'query',
        required: false,
        description: 'Only cards sold from this product; the totals stay those of the whole location.',
        schema: { type: 'string', format: 'uuid' },
      },
      { name: 'cursor', in: 'query', required: false, schema: { type: 'string', maxLength: 200 } },
    ] as never,
    responses: {
      200: withRequestId('One page of cards', 'GiftCardList'),
      ...read('giftcard.read'),
      422: err('VALIDATION_FAILED (a bad cursor or filter)'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: cards,
    operationId: 'sellGiftCard',
    tags,
    summary:
      'Records a sale paid at the restaurant (giftcard.sell): the card and its issue entry in one transaction. ' +
      'The answer is the only one that carries the code. Audited gift_card.sell (no code, no e-mail address).',
    security,
    parameters: change,
    request: { body: { required: true, content: json('SellGiftCardRequest') } as never },
    responses: {
      200: withRequestId('The card and its code', 'SoldGiftCard'),
      201: withRequestId('The card and its code', 'SoldGiftCard'),
      ...write('giftcard.sell'),
      422: err(
        'VALIDATION_FAILED, GIFT_CARD_AMOUNT_NOT_OFFERED, GIFT_CARD_PRODUCT_INACTIVE, GIFT_CARD_MESSAGE_OFF (a message for a product without the message field)',
      ),
      503: err('No code key is configured (GIFT_CARDS_UNAVAILABLE)'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${cards}/lookup`,
    operationId: 'lookupGiftCard',
    tags,
    summary:
      'Finds a card by its code or by the link token of its voucher page (the QR holds the page URL; DR-171 f), ' +
      'exactly one of the two, sent in the body (giftcard.redeem). Any status is answered so staff see why a card ' +
      'cannot be used. Unknown, or sold elsewhere and not ' +
      'shared, is the same 404. A POST, so it takes an Idempotency-Key and the CSRF token like every POST, although it changes nothing.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('LookupGiftCardRequest') } as never },
    responses: {
      200: withRequestId('The card', 'GiftCardDetail'),
      ...read('giftcard.redeem'),
      422: err('VALIDATION_FAILED (not a code or a token, or both)'),
      503: err('No code key is configured (GIFT_CARDS_UNAVAILABLE)'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${cards}/{giftCardId}`,
    operationId: 'getGiftCard',
    tags,
    summary: 'One card with its ledger, who and when (giftcard.read).',
    security,
    parameters: params('OrgId', 'LocationId', 'GiftCardId'),
    responses: { 200: withRequestId('The card', 'GiftCardDetail'), ...read('giftcard.read') } as never,
  });
  const cardAction = (
    path: string,
    operationId: string,
    permission: string,
    body: string,
    summary: string,
    codes: string,
  ) =>
    registry.registerPath({
      method: 'post',
      path: `${cards}/{giftCardId}/${path}`,
      operationId,
      tags,
      summary,
      security,
      parameters: oneCard,
      request: { body: { required: true, content: json(body) } as never },
      responses: {
        200: withRequestId('The card', 'GiftCardDetail'),
        ...write(permission),
        409: err(`STALE_VERSION, ${codes}, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS`),
      } as never,
    });
  cardAction(
    'redemptions',
    'redeemGiftCard',
    'giftcard.redeem',
    'RedeemGiftCardRequest',
    'Takes an amount off a gift card, at most its balance, or uses a package whole (giftcard.redeem), ' +
      'under a lock on the card. Audited gift_card.redeem.',
    'GIFT_CARD_NOT_ACTIVE, GIFT_CARD_EXPIRED, GIFT_CARD_BALANCE_TOO_LOW',
  );
  cardAction(
    'reversals',
    'reverseGiftCardEntry',
    'giftcard.redeem',
    'ReverseGiftCardEntryRequest',
    'Undoes one redemption with a reason: the same business day with giftcard.redeem, later with ' +
      'giftcard.adjust. Each redemption is undone at most once. Audited gift_card.reverse.',
    'GIFT_CARD_ENTRY_NOT_REVERSIBLE, GIFT_CARD_NOT_ACTIVE',
  );
  cardAction(
    'extend',
    'extendGiftCard',
    'giftcard.adjust',
    'ExtendGiftCardRequest',
    'A later expiry date (giftcard.adjust), also for a card that expired; its balance comes back. ' +
      'Audited gift_card.extend.',
    'GIFT_CARD_NOT_EXTENDABLE',
  );
  cardAction(
    'cancel',
    'cancelGiftCard',
    'giftcard.adjust',
    'CancelGiftCardRequest',
    'Cancels a card with a reason (giftcard.adjust): the remaining balance is written off. Refunding the ' +
      'buyer happens at the restaurant’s till. Audited gift_card.cancel.',
    'GIFT_CARD_NOT_ACTIVE',
  );
  // FEAT-025 P1 slice 2 (DR-168): the voucher.
  registry.registerPath({
    method: 'post',
    path: `${cards}/{giftCardId}/voucher-email`,
    operationId: 'resendGiftCardVoucher',
    tags,
    summary:
      'Queues the voucher e-mail to the buyer once more (giftcard.sell), with the code opened from its ' +
      'sealed copy by the worker. Only an active card with a buyer e-mail address. Audited gift_card.voucher_resend.',
    security,
    parameters: oneCard,
    request: { body: { required: true, content: json('ResendGiftCardVoucherRequest') } as never },
    responses: {
      200: withRequestId('Queued again (a repeat with the same key)', 'GiftCardVoucherQueued'),
      202: withRequestId('Queued', 'GiftCardVoucherQueued'),
      ...write('giftcard.sell'),
      409: err('GIFT_CARD_NOT_ACTIVE, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('GIFT_CARD_NO_EMAIL (the card has no buyer e-mail address)'),
      503: err('No code or encryption key is configured (GIFT_CARDS_UNAVAILABLE)'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${cards}/{giftCardId}/voucher.pdf`,
    operationId: 'getGiftCardVoucherPdf',
    tags,
    summary:
      'The printable voucher with the code and the QR of the public page (giftcard.sell: it shows the code). ' +
      'Only an active card. Audited gift_card.voucher_pdf; never cached.',
    security,
    parameters: params('OrgId', 'LocationId', 'GiftCardId'),
    responses: {
      200: {
        description: 'The PDF',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
      },
      ...read('giftcard.sell'),
      409: err('GIFT_CARD_NOT_ACTIVE'),
      503: err('No code or encryption key is configured (GIFT_CARDS_UNAVAILABLE)'),
    } as never,
  });
  const voucher = {
    404: err('Unknown or cancelled (NOT_FOUND)'),
    429: err('RATE_LIMITED (per IP, Retry-After)'),
  };
  registry.registerPath({
    method: 'get',
    path: '/public/vouchers/{token}',
    operationId: 'getPublicVoucher',
    tags: ['public'],
    summary:
      'The public voucher page: product, balance and expiry, and what the page needs for the generated terms ' +
      'plus the selling location’s own terms text (DR-174 e); never the code or the buyer.',
    parameters: params('VoucherToken'),
    responses: { 200: withRequestId('The voucher', 'PublicVoucher'), ...voucher } as never,
  });
  // FEAT-025 P1 slice 3 (DR-170): packages booked through the widget.
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}/reservations/{reservationId}/gift-card',
    operationId: 'getReservationGiftCard',
    tags,
    summary:
      'The gift card or package on a reservation (giftcard.read): the reserved package or the noted card, ' +
      'with its balance; null when there is none.',
    security,
    parameters: params('OrgId', 'LocationId', 'ReservationId'),
    responses: { 200: withRequestId('The line', 'ReservationGiftCardLine'), ...read('giftcard.read') } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${cards}/{giftCardId}/claims/{claimId}/release`,
    operationId: 'releaseGiftCardClaim',
    tags,
    summary:
      'Releases a reserved package from its reservation (giftcard.redeem), for example after a no-show: the ' +
      'guest can book with it again. Version of the card. Audited gift_card.claim_release.',
    security,
    parameters: params('OrgId', 'LocationId', 'GiftCardId', 'GiftCardClaimId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('ReleaseGiftCardClaimRequest') } as never },
    responses: {
      200: withRequestId('The card', 'GiftCardDetail'),
      ...write('giftcard.redeem'),
      409: err('STALE_VERSION, GIFT_CARD_CLAIM_NOT_RESERVED, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: '/public/book/{slug}/gift-card-check',
    operationId: 'checkPublicGiftCard',
    tags: ['public'],
    summary:
      'The booking widget checks a gift card or package code (in the body, never the path): what it is and how ' +
      'it books. Rate limited per IP and per location; a code that matches nothing is counted, and too many ' +
      'misses from one IP are refused (429).',
    parameters: params('PublicSlug', 'IdempotencyKey'),
    request: { body: { required: true, content: json('PublicGiftCardCheckRequest') } as never },
    responses: {
      200: withRequestId('Usable here', 'PublicGiftCardCheck'),
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      404: err('GIFT_CARD_NOT_FOUND: unknown, used, expired, cancelled, reserved or valid elsewhere — one answer'),
      422: err('VALIDATION_FAILED (not a code)'),
      429: err('RATE_LIMITED (per IP and per location; after five misses from one IP), Retry-After'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/public/vouchers/{token}/qr.png',
    operationId: 'getPublicVoucherQr',
    tags: ['public'],
    summary: 'The QR image of the public voucher page, for the voucher e-mail.',
    parameters: params('VoucherToken'),
    responses: {
      200: {
        description: 'The QR code (PNG)',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: { 'image/png': { schema: { type: 'string', format: 'binary' } } },
      },
      ...voucher,
    } as never,
  });
  // FEAT-025 voucher design (DR-171 e): the product's image on the voucher page and in the e-mail.
  registry.registerPath({
    method: 'get',
    path: '/public/vouchers/{token}/image',
    operationId: 'getPublicVoucherImage',
    tags: ['public'],
    summary:
      'The design image of the voucher’s product (a widget image of the location that sold it), for the voucher ' +
      'page and e-mail: only a clean image; no image, or one not (yet) clean, is 404. Cacheable, nosniff, sandboxed.',
    parameters: params('VoucherToken'),
    responses: {
      200: {
        description: 'The image',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: Object.fromEntries(
          ['image/jpeg', 'image/png', 'image/webp'].map((type) => [
            type,
            { schema: { type: 'string', format: 'binary' } },
          ]),
        ),
      },
      ...voucher,
    } as never,
  });
}

/**
 * The online shop of gift cards and packages (FEAT-025 P2; DR-164, DR-171 b;
 * ADR 0020, Proposed). Public routes take the slug of the booking page, are
 * rate limited per IP (and orders per location, with a captcha on abuse) and
 * take an Idempotency-Key on writes. The provider's exchange call is a hint:
 * the server asks the provider for the status itself before it acts. Off until
 * ADR 0020 is accepted and the production switch GIFT_CARD_SHOP_LIVE is set.
 */
function registerGiftCardShop(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    ShopProduct,
    PublicShop,
    CreateGiftCardOrderRequest,
    GiftCardCheckout,
    PublicGiftCardOrder,
    SimulateGiftCardPaymentRequest,
    GiftCardShopSettings,
    UpdateGiftCardShopRequest,
    RefundGiftCardRequest,
    PaymentExchangeBody,
    LocationPaymentSettings,
    UpdateLocationPaymentSettingsRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'GiftCardOrderToken', {
    name: 'orderToken',
    in: 'path',
    required: true,
    description: 'The 256-bit token of the order’s return page (base64url, 43 characters); opens the status only.',
    schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const json = (name: string) => ({ 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } });
  const tags = ['gift-cards'];
  const publicTags = ['public'];
  const shop = '/public/shop/{slug}';
  const limited = { 429: err('RATE_LIMITED (per IP; orders also per location), Retry-After') };

  registry.registerPath({
    method: 'get',
    path: shop,
    operationId: 'getPublicGiftCardShop',
    tags: publicTags,
    summary:
      'The location’s shop: whether it is open and the products on sale (its own active products and the ' +
      'shared ones) with their amounts. Closed — switched off, not live, no provider, no code key, or a ' +
      'restaurant that takes no online sales — answers `open: false` and no products. `termsExtra` is the ' +
      'location’s own text after the terms the page generates from the products (DR-174 e).',
    parameters: params('PublicSlug'),
    responses: {
      200: withRequestId('The shop', 'PublicShop'),
      404: err('Unknown or archived booking page (NOT_FOUND)'),
      ...limited,
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${shop}/orders`,
    operationId: 'createGiftCardOrder',
    tags: publicTags,
    summary:
      'A guest orders a gift card or package: the server computes the amount from the product (never from ' +
      'the browser), stores the order (`open`, expiring after 60 minutes) and creates the checkout at the ' +
      'payment provider. Send the guest to `redirectUrl`. The card is issued only once the provider reports ' +
      'the order paid. Audited gift_card_order.create (no buyer contact details).',
    parameters: params('PublicSlug', 'IdempotencyKey', 'CaptchaToken'),
    request: { body: { required: true, content: json('CreateGiftCardOrderRequest') } as never },
    responses: {
      201: withRequestId(
        'The checkout (a repeat with the same key answers the same order and token)',
        'GiftCardCheckout',
      ),
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('CAPTCHA_REQUIRED (too many orders from one address)'),
      404: err('Unknown booking page, or a product not sold here (NOT_FOUND)'),
      409: err('GIFT_CARD_SHOP_CLOSED, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err(
        'VALIDATION_FAILED (termsAccepted must be true), GIFT_CARD_AMOUNT_NOT_OFFERED, GIFT_CARD_PRODUCT_INACTIVE, ' +
          'GIFT_CARD_MESSAGE_OFF',
      ),
      502: err('The payment provider did not create the checkout (PAYMENT_PROVIDER_UNAVAILABLE); the order is failed'),
      ...limited,
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${shop}/orders/{orderToken}`,
    operationId: 'getGiftCardOrder',
    tags: publicTags,
    summary:
      'The return page: the order’s status (open, paid, issued, cancelled, expired, failed). An unfinished ' +
      'order is re-checked with the provider first (idempotent; a card is issued at most once). Never the code.',
    parameters: params('PublicSlug', 'GiftCardOrderToken'),
    responses: {
      200: withRequestId('The order', 'PublicGiftCardOrder'),
      404: err('Unknown token, or an order of another booking page (NOT_FOUND)'),
      ...limited,
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${shop}/orders/{orderToken}/simulate`,
    operationId: 'simulateGiftCardPayment',
    tags: publicTags,
    summary:
      'Simulated provider only: the guest’s choice on the fake checkout (paid or cancelled), then the order is ' +
      'settled as after a real exchange call. 404 with any other provider and always in production.',
    parameters: params('PublicSlug', 'GiftCardOrderToken', 'IdempotencyKey'),
    request: { body: { required: true, content: json('SimulateGiftCardPaymentRequest') } as never },
    responses: {
      200: withRequestId('The order after the outcome', 'PublicGiftCardOrder'),
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      404: err('Not the simulated provider, production, or an unknown order (NOT_FOUND)'),
      422: err('VALIDATION_FAILED'),
      ...limited,
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: '/public/payments/paynl/exchange',
    operationId: 'receivePayNlExchange',
    tags: publicTags,
    summary:
      'PAY.’s exchange call (server to server). Only an order id is read from it; the order is looked up, the ' +
      'status is asked from PAY. itself, and only then acted on — a forged or repeated call changes nothing it ' +
      'should not. Always answers `TRUE|…` (text) once received, so PAY. stops retrying; an unknown order is ' +
      'answered the same and ignored. No Idempotency-Key (the order’s state makes a repeat harmless).',
    request: {
      body: {
        required: false,
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/PaymentExchangeBody' } },
          'application/x-www-form-urlencoded': { schema: { $ref: '#/components/schemas/PaymentExchangeBody' } },
        },
      } as never,
    },
    responses: {
      200: {
        description: 'Received: `TRUE|<what happened>`',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: { 'text/plain': { schema: { type: 'string', pattern: '^TRUE\\|' } } },
      },
      ...limited,
    } as never,
  });

  // Staff: the location's shop switch and the refund of a card bought online.
  const security = [{ session: [] }];
  const read = (permission: string) => ({
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err(`In scope, but without ${permission} (FORBIDDEN)`),
    404: err('Location or card outside the caller’s scope, or unknown (NOT_FOUND)'),
  });
  const write = (permission: string) => ({
    ...read(permission),
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err(`FORBIDDEN (without ${permission}), CSRF_INVALID or TRIAL_READ_ONLY`),
    422: err('VALIDATION_FAILED'),
  });
  const shopSettings = '/orgs/{orgId}/locations/{locationId}/gift-card-shop';
  registry.registerPath({
    method: 'get',
    path: shopSettings,
    operationId: 'getGiftCardShopSettings',
    tags,
    summary:
      'The location’s online shop switch, and whether the platform can take online sales at all ' + '(giftcard.read).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The switch', 'GiftCardShopSettings'), ...read('giftcard.read') } as never,
  });
  registry.registerPath({
    method: 'put',
    path: shopSettings,
    operationId: 'updateGiftCardShopSettings',
    tags,
    summary:
      'Switches the location’s online shop on or off and sets its own terms text (giftcard.manage), ' +
      'version-checked (0 = never saved). `termsExtra` is added after the generated terms (DR-174 e): trimmed, ' +
      'empty or null = none, left out = unchanged, at most 2000 characters. Guests can buy only while the ' +
      'platform is available too. Audited gift_card_shop.update.',
    security,
    parameters: params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('UpdateGiftCardShopRequest') } as never },
    responses: {
      200: withRequestId('The switch', 'GiftCardShopSettings'),
      ...write('giftcard.manage'),
      409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/locations/{locationId}/gift-cards/{giftCardId}/refund',
    operationId: 'refundGiftCard',
    tags,
    summary:
      'Refunds a card bought online (giftcard.adjust): only an active, unused card (balance equal to its value, ' +
      'no redemption, not reserved for a booking) of a paid order, within the withdrawal period of 14 days ' +
      'from the purchase, at the location that sold it. The refund is asked from the provider; on success the ' +
      'card is cancelled (its balance written off) and the order set `refunded` in one transaction. When the ' +
      'provider cannot refund through the API, nothing changes: 409 GIFT_CARD_REFUND_UNAVAILABLE — refund in ' +
      'the provider’s admin, then cancel the card. PAY. is refunded through its refund API with the PAY. order ' +
      'id stored at checkout (DR-171 j); when PAY. asks to wait (PAY-3000, or 429), nothing changes: 409 ' +
      'GIFT_CARD_REFUND_RETRY_LATER. Audited gift_card.refund.',
    security,
    parameters: params('OrgId', 'LocationId', 'GiftCardId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('RefundGiftCardRequest') } as never },
    responses: {
      200: withRequestId('The card, cancelled', 'GiftCardDetail'),
      ...write('giftcard.adjust'),
      409: err(
        'STALE_VERSION, GIFT_CARD_NOT_ONLINE (not bought online, or sold at another location), GIFT_CARD_NOT_ACTIVE, ' +
          'GIFT_CARD_REFUND_USED (redeemed or reserved), GIFT_CARD_REFUND_PERIOD_OVER, GIFT_CARD_REFUND_UNAVAILABLE ' +
          '(refund in the provider’s admin, then cancel the card), GIFT_CARD_REFUND_RETRY_LATER (the provider asks ' +
          'to wait; try again in a few minutes), IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS',
      ),
      502: err(
        'The provider refused the refund or could not be reached (GIFT_CARD_REFUND_FAILED); nothing changed here — ' +
          'check the provider’s admin before trying again',
      ),
      503: err('No payment provider is configured (PAYMENTS_UNAVAILABLE)'),
    } as never,
  });

  // Guestit Admin: the location's payment routing (DR-171 j). Money goes where this says, so a platform role only.
  const paymentSettings = '/admin/locations/{locationId}/payment-settings';
  const platformRead = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('A Guestit role without trial.convert (FORBIDDEN)'),
    404: err('No Guestit role, or an unknown location (NOT_FOUND)'),
  };
  registry.registerPath({
    method: 'get',
    path: paymentSettings,
    operationId: 'getLocationPaymentSettings',
    tags: ['admin'],
    summary:
      'A location’s PAY. sales location (SL code; null = the platform’s default PAYNL_SERVICE_ID), with the ' +
      'configured provider and test mode (trial.convert on a Guestit role; DR-171 j).',
    security,
    parameters: params('LocationId'),
    responses: {
      200: withRequestId('The payment routing', 'LocationPaymentSettings'),
      ...platformRead,
    } as never,
  });
  registry.registerPath({
    method: 'put',
    path: paymentSettings,
    operationId: 'updateLocationPaymentSettings',
    tags: ['admin'],
    summary:
      'Sets or clears a location’s own PAY. sales location `SL-1234-5678` (trial.convert on a Guestit role, ' +
      'step-up), version-checked on the location’s shop row (0 = never saved). The restaurant cannot change it. ' +
      'Audited gift_card_shop.paynl_service_id with the code before and after.',
    security,
    parameters: params('LocationId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('UpdateLocationPaymentSettingsRequest') } as never },
    responses: {
      200: withRequestId('The payment routing', 'LocationPaymentSettings'),
      ...platformRead,
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('FORBIDDEN, STEP_UP_REQUIRED or CSRF_INVALID'),
      409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      422: err('VALIDATION_FAILED (paynlServiceId is not SL-1234-5678)'),
    } as never,
  });
}

/**
 * Marketing campaigns (FEAT-026 P1; DR-165, DR-166, DR-175). Staff routes per
 * location (audiences, campaigns, the composer's images, the sender as
 * shown), the organisation's settings, and the public side of a campaign
 * e-mail: the unsubscribe page and its one-click POST (RFC 8058), the button
 * and the image.
 */
function registerMarketing(registry: OpenAPIRegistry): void {
  for (const [name, schema] of Object.entries({
    MarketingAudienceFilters,
    MarketingAudience,
    MarketingAudienceList,
    CreateMarketingAudienceRequest,
    UpdateMarketingAudienceRequest,
    ArchiveMarketingAudienceRequest,
    MarketingAudiencePreviewRequest,
    MarketingAudiencePreview,
    MarketingContent,
    MarketingCta,
    MarketingCampaign,
    MarketingCampaignSummary,
    MarketingCampaignList,
    CreateMarketingCampaignRequest,
    UpdateMarketingCampaignRequest,
    MarketingTestRequest,
    MarketingTestQueued,
    MarketingScheduleRequest,
    MarketingVersionRequest,
    MarketingSender,
    MarketingPreview,
    MarketingResults,
    MarketingDnsRecord,
    MarketingSettings,
    UpdateMarketingSettingsRequest,
    PublicUnsubscribe,
    MarketingSmsText,
    MarketingSms,
    MarketingSmsPreview,
    MarketingSmsSettings,
    UpdateMarketingSmsSettingsRequest,
    UpdateMarketingTestNumberRequest,
    MarketingAutomationSummary,
    MarketingAutomation,
    MarketingAutomationList,
    UpdateMarketingAutomationRequest,
  })) {
    registry.registerComponent('schemas', name, component(schema));
  }
  registry.registerComponent('parameters', 'MarketingAutomationKind', {
    name: 'kind',
    in: 'path',
    required: true,
    description: 'The automation (FEAT-026 P3): win_back or thank_you.',
    schema: { type: 'string', enum: ['win_back', 'thank_you'] },
  });
  for (const [component_, name] of [
    ['MarketingAudienceId', 'audienceId'],
    ['MarketingCampaignId', 'campaignId'],
  ] as const) {
    registry.registerComponent('parameters', component_, {
      name,
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  }
  registry.registerComponent('parameters', 'MarketingToken', {
    name: 'token',
    in: 'path',
    required: true,
    description: 'The 128-bit link token of one campaign e-mail (base64url, 22 characters); stored hashed.',
    schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{22}$' },
  });
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const params = (...names: string[]) => names.map((name) => ({ $ref: `#/components/parameters/${name}` })) as never;
  const json = (name: string) => ({ 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } });
  const security = [{ session: [] }];
  const tags = ['marketing'];
  const base = '/orgs/{orgId}/locations/{locationId}/marketing';
  const read = (permission: string) => ({
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err(`In scope, but without ${permission} (FORBIDDEN)`),
    404: err('Location, audience or campaign outside the caller’s scope, or unknown (NOT_FOUND)'),
  });
  const write = (permission: string) => ({
    ...read(permission),
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err(`FORBIDDEN (without ${permission}), CSRF_INVALID or TRIAL_READ_ONLY`),
    409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    422: err('VALIDATION_FAILED'),
  });
  const change = params('OrgId', 'LocationId', 'IdempotencyKey', 'CsrfToken');
  const oneAudience = params('OrgId', 'LocationId', 'MarketingAudienceId', 'IdempotencyKey', 'CsrfToken');
  const oneCampaign = params('OrgId', 'LocationId', 'MarketingCampaignId', 'IdempotencyKey', 'CsrfToken');
  const binary = { schema: { type: 'string', format: 'binary' } };
  const image = { 'image/jpeg': binary, 'image/png': binary, 'image/webp': binary };
  const file = (description: string) => ({
    description,
    headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
    content: image,
  });
  const notDraft = 'MARKETING_CAMPAIGN_NOT_DRAFT (only a draft changes or is sent)';

  // Audiences.
  registry.registerPath({
    method: 'get',
    path: `${base}/audiences`,
    operationId: 'listMarketingAudiences',
    tags,
    summary: 'The location’s saved audiences, newest first; archived ones left out (marketing.read).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The audiences', 'MarketingAudienceList'), ...read('marketing.read') } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/audiences`,
    operationId: 'createMarketingAudience',
    tags,
    summary:
      'A saved audience: filters on visits, last visit, language and tags (marketing.edit; at most 100). Consent ' +
      'is never a filter: it is applied on top when counting and sending. Audited marketingaudience.create.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('CreateMarketingAudienceRequest') } as never },
    responses: {
      201: withRequestId('The audience', 'MarketingAudience'),
      ...write('marketing.edit'),
      409: err('MARKETING_AUDIENCE_LIMIT, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/audiences/preview`,
    operationId: 'previewMarketingAudience',
    tags,
    summary:
      'The live count of filters (marketing.read): guests matched, guests reachable (marketing consent “yes”, or ' +
      'soft opt-in while it is on) and why the rest is left out. Changes nothing; a POST because the filters are ' +
      'a body.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('MarketingAudiencePreviewRequest') } as never },
    responses: {
      200: withRequestId('The count', 'MarketingAudiencePreview'),
      ...write('marketing.read'),
    } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/audiences/{audienceId}`,
    operationId: 'updateMarketingAudience',
    tags,
    summary: 'Changes an audience (marketing.edit), version-checked. Audited marketingaudience.update.',
    security,
    parameters: oneAudience,
    request: { body: { required: true, content: json('UpdateMarketingAudienceRequest') } as never },
    responses: { 200: withRequestId('The audience', 'MarketingAudience'), ...write('marketing.edit') } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/audiences/{audienceId}/archive`,
    operationId: 'archiveMarketingAudience',
    tags,
    summary:
      'Archives an audience (marketing.edit); campaigns that used it keep their snapshot. Audited ' +
      'marketingaudience.archive.',
    security,
    parameters: oneAudience,
    request: { body: { required: true, content: json('ArchiveMarketingAudienceRequest') } as never },
    responses: { 200: withRequestId('The audience', 'MarketingAudience'), ...write('marketing.edit') } as never,
  });

  // Campaigns.
  registry.registerPath({
    method: 'get',
    path: `${base}/campaigns`,
    operationId: 'listMarketingCampaigns',
    tags,
    summary: 'The location’s campaigns, newest first (marketing.read; the last 200).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The campaigns', 'MarketingCampaignList'), ...read('marketing.read') } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/campaigns`,
    operationId: 'createMarketingCampaign',
    tags,
    summary:
      'A draft e-mail campaign (marketing.edit): plain text per language, rendered into the fixed e-mail layout ' +
      '(no HTML), one image of the location, one button to the booking page, an optional offer, experience or ' +
      'gift card. Audited marketingcampaign.create (without the text).',
    security,
    parameters: change,
    request: { body: { required: true, content: json('CreateMarketingCampaignRequest') } as never },
    responses: {
      201: withRequestId('The campaign', 'MarketingCampaign'),
      ...write('marketing.edit'),
      422: err('VALIDATION_FAILED (an unknown audience, image, offer, experience or gift card of this location)'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/campaigns/{campaignId}`,
    operationId: 'getMarketingCampaign',
    tags,
    summary: 'One campaign (marketing.read).',
    security,
    parameters: params('OrgId', 'LocationId', 'MarketingCampaignId'),
    responses: { 200: withRequestId('The campaign', 'MarketingCampaign'), ...read('marketing.read') } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/campaigns/{campaignId}`,
    operationId: 'updateMarketingCampaign',
    tags,
    summary: 'Changes a draft (marketing.edit), version-checked. Audited marketingcampaign.update.',
    security,
    parameters: oneCampaign,
    request: { body: { required: true, content: json('UpdateMarketingCampaignRequest') } as never },
    responses: {
      200: withRequestId('The campaign', 'MarketingCampaign'),
      ...write('marketing.edit'),
      409: err(`STALE_VERSION, ${notDraft}, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS`),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/campaigns/{campaignId}/preview`,
    operationId: 'previewMarketingCampaign',
    tags,
    summary:
      'The e-mail of one language as a guest would get it (sample guest), with the sender and its warning ' +
      '(DR-175: no-reply, or where replies go) (marketing.read).',
    security,
    parameters: [
      ...(params('OrgId', 'LocationId', 'MarketingCampaignId') as unknown as object[]),
      { name: 'language', in: 'query', required: false, schema: { type: 'string', enum: [...SUPPORTED_LOCALES] } },
    ] as never,
    responses: { 200: withRequestId('The preview', 'MarketingPreview'), ...read('marketing.read') } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/campaigns/{campaignId}/preview/page`,
    operationId: 'previewMarketingCampaignPage',
    tags,
    summary:
      'The same e-mail as an HTML page for the composer’s preview frame (as FEAT-022): CSP sandbox (no script), ' +
      'only inline styles and images, framed by this origin only; no-store (marketing.read).',
    security,
    parameters: [
      ...(params('OrgId', 'LocationId', 'MarketingCampaignId') as unknown as object[]),
      { name: 'language', in: 'query', required: false, schema: { type: 'string', enum: [...SUPPORTED_LOCALES] } },
    ] as never,
    responses: {
      200: {
        description: 'The e-mail as a page',
        headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
        content: { 'text/html': { schema: { type: 'string' } } },
      },
      ...read('marketing.read'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/campaigns/{campaignId}/test`,
    operationId: 'testMarketingCampaign',
    tags,
    summary:
      'Sends one language to the signed-in staff member’s own address through the one notification path, ' +
      'subject prefixed [TEST] (marketing.edit). Never counted in the results. Audited marketingcampaign.test. ' +
      'An SMS campaign (FEAT-026 P2) goes only to the staff member’s own saved mobile number, at most 5 per staff ' +
      'member per day, and counts against the location’s SMS budget.',
    security,
    parameters: oneCampaign,
    request: { body: { required: true, content: json('MarketingTestRequest') } as never },
    responses: {
      200: withRequestId('Queued', 'MarketingTestQueued'),
      ...write('marketing.edit'),
      409: err(
        'MARKETING_CAMPAIGN_NOT_DRAFT (cancelled), MARKETING_SMS_UNAVAILABLE, MARKETING_SMS_NO_TEST_NUMBER, ' +
          'MARKETING_SMS_BUDGET_EXCEEDED (what is left: GET …/marketing/sms), IDEMPOTENCY_MISMATCH, ' +
          'IDEMPOTENCY_IN_PROGRESS',
      ),
      422: err('VALIDATION_FAILED, MARKETING_LANGUAGE_MISSING'),
      429: err('MARKETING_SMS_TEST_LIMIT (5 SMS tests per staff member per day)'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/campaigns/{campaignId}/schedule`,
    operationId: 'scheduleMarketingCampaign',
    tags,
    summary:
      'Send now, or later at a local date and time of the location (ADR 0016). With marketing.send it is ' +
      'scheduled; without it and with the organisation’s approval step on, it waits for approval; otherwise 403. ' +
      'Audited marketingcampaign.schedule or marketingcampaign.submit.',
    security,
    parameters: oneCampaign,
    request: { body: { required: true, content: json('MarketingScheduleRequest') } as never },
    responses: {
      200: withRequestId('The campaign', 'MarketingCampaign'),
      ...write('marketing.edit'),
      403: err('FORBIDDEN (without marketing.edit, or without marketing.send while approval is off), CSRF_INVALID'),
      409: err(
        `STALE_VERSION, ${notDraft}, MARKETING_SMS_UNAVAILABLE, MARKETING_SMS_BUDGET_EXCEEDED (an SMS campaign ` +
          'that does not fit the location’s monthly SMS budget; what is left: GET …/marketing/sms), ' +
          'IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS',
      ),
      422: err(
        'VALIDATION_FAILED, nonexistent-local-time, ambiguous-local-time (with the two occurrences), ' +
          'MARKETING_TIME_PAST, MARKETING_SMS_TOO_LONG (more than 8 segments with the opt-out line)',
      ),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/campaigns/{campaignId}/approve`,
    operationId: 'approveMarketingCampaign',
    tags,
    summary:
      'Approves a campaign waiting for approval (marketing.send); it is sent at its planned time, or now if that ' +
      'has passed. Audited marketingcampaign.approve.',
    security,
    parameters: oneCampaign,
    request: { body: { required: true, content: json('MarketingVersionRequest') } as never },
    responses: {
      200: withRequestId('The campaign', 'MarketingCampaign'),
      ...write('marketing.send'),
      409: err(
        'STALE_VERSION, MARKETING_NOT_AWAITING_APPROVAL, MARKETING_SMS_UNAVAILABLE, ' +
          'MARKETING_SMS_BUDGET_EXCEEDED (checked again on approval), IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS',
      ),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/campaigns/{campaignId}/cancel`,
    operationId: 'cancelMarketingCampaign',
    tags,
    summary:
      'Stops a campaign before or while it is sent (marketing.send): nothing more is queued, and e-mails queued ' +
      'but not yet sent are skipped. Audited marketingcampaign.cancel.',
    security,
    parameters: oneCampaign,
    request: { body: { required: true, content: json('MarketingVersionRequest') } as never },
    responses: {
      200: withRequestId('The campaign', 'MarketingCampaign'),
      ...write('marketing.send'),
      409: err('STALE_VERSION, MARKETING_NOT_CANCELLABLE, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/campaigns/{campaignId}/results`,
    operationId: 'getMarketingCampaignResults',
    tags,
    summary:
      'Sent, delivered, bounced, unsubscribed and clicked, and the reservations and guests through the ' +
      'campaign’s button within the attribution window (marketing.read). Opens are null (not tracked).',
    security,
    parameters: params('OrgId', 'LocationId', 'MarketingCampaignId'),
    responses: { 200: withRequestId('The results', 'MarketingResults'), ...read('marketing.read') } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/campaigns/{campaignId}/image`,
    operationId: 'getMarketingCampaignImage',
    tags,
    summary: 'The campaign’s image for the staff preview (marketing.read); private, no-store, nosniff, sandboxed.',
    security,
    parameters: params('OrgId', 'LocationId', 'MarketingCampaignId'),
    responses: {
      200: file('The image'),
      ...read('marketing.read'),
      409: err('Not (yet) clean: ATTACHMENT_SCANNING while it is checked, ATTACHMENT_BLOCKED when refused'),
    } as never,
  });

  // The composer's images: the location's widget image store (as gift card images, DR-174 a).
  registry.registerPath({
    method: 'get',
    path: `${base}/images`,
    operationId: 'listMarketingImages',
    tags,
    summary: 'The location’s widget images for the campaign composer (marketing.edit).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The images', 'WidgetAssetList'), ...read('marketing.edit') } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/images`,
    operationId: 'uploadMarketingImage',
    tags,
    summary:
      'Upload an image for a campaign (marketing.edit), stored as a widget image of the location with the same ' +
      'rules: JPEG, PNG or WebP of at most 10 MB, metadata removed, quarantined until the malware scan. Audited ' +
      'widget.image_uploaded.',
    security,
    parameters: change,
    request: { body: { required: true, content: { 'application/octet-stream': binary, ...image } } as never },
    responses: {
      201: withRequestId('Uploaded; quarantined until the scan', 'WidgetAssetUploadResult'),
      200: withRequestId('The location already has this image (duplicate)', 'WidgetAssetUploadResult'),
      ...read('marketing.edit'),
      400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
      403: err('FORBIDDEN or CSRF_INVALID'),
      409: err('IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      413: err('Over 10 MB (ATTACHMENT_TOO_LARGE)'),
      415: err('Not a JPEG, PNG or WebP (WIDGET_IMAGE_TYPE)'),
      422: err('ATTACHMENT_EMPTY, ATTACHMENT_MALFORMED, WIDGET_IMAGE_LIMIT (200 images)'),
      503: err('Storage is not configured (ATTACHMENTS_UNAVAILABLE)'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/images/{assetId}/content`,
    operationId: 'getMarketingImageContent',
    tags,
    summary: 'A clean widget image for the composer (marketing.edit); private, no-store, nosniff, sandboxed.',
    security,
    parameters: params('OrgId', 'LocationId', 'WidgetAssetId'),
    responses: {
      200: file('The image'),
      ...read('marketing.edit'),
      409: err('Not (yet) clean: ATTACHMENT_SCANNING while it is checked, ATTACHMENT_BLOCKED when refused'),
    } as never,
  });

  // Settings: as shown at a location, and the organisation's own.
  registry.registerPath({
    method: 'get',
    path: `${base}/settings`,
    operationId: 'getLocationMarketingSettings',
    tags,
    summary:
      'The organisation’s marketing settings as the composer shows them at this location: the sender with the ' +
      'location’s name and its warning (marketing.read).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The settings', 'MarketingSettings'), ...read('marketing.read') } as never,
  });
  // FEAT-026 P2 (DR-176): the location's SMS: budget, price, use this month, and the staff member's test number.
  registry.registerPath({
    method: 'get',
    path: `${base}/sms`,
    operationId: 'getMarketingSms',
    tags,
    summary:
      'The location’s SMS marketing: whether SMS can be sent, the monthly budget (UTC month), the price per ' +
      'segment, the segments and cost used and reserved this month, the opt-out line per language, and the ' +
      'signed-in staff member’s own test number, masked (marketing.read).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: { 200: withRequestId('The SMS settings', 'MarketingSmsSettings'), ...read('marketing.read') } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/sms`,
    operationId: 'updateMarketingSmsBudget',
    tags,
    summary:
      'Sets the location’s monthly SMS budget in cents (marketing.settings), version-checked (0 for the first ' +
      'save). 0 = no SMS campaigns. Audited marketing_location_settings.update.',
    security,
    parameters: change,
    request: { body: { required: true, content: json('UpdateMarketingSmsSettingsRequest') } as never },
    responses: {
      200: withRequestId('The SMS settings', 'MarketingSmsSettings'),
      ...write('marketing.settings'),
    } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/sms/test-number`,
    operationId: 'updateMarketingTestNumber',
    tags,
    summary:
      'Saves (or with null removes) the signed-in staff member’s own mobile number, the only number an SMS ' +
      'campaign test goes to (marketing.edit). Audited user.mobile_phone.update (masked).',
    security,
    parameters: change,
    request: { body: { required: true, content: json('UpdateMarketingTestNumberRequest') } as never },
    responses: {
      200: withRequestId('The SMS settings', 'MarketingSmsSettings'),
      ...write('marketing.edit'),
      422: err('VALIDATION_FAILED, MARKETING_MOBILE_INVALID'),
    } as never,
  });
  // Automations (FEAT-026 P3; DR-177).
  const oneAutomation = params('OrgId', 'LocationId', 'MarketingAutomationKind', 'IdempotencyKey', 'CsrfToken');
  registry.registerPath({
    method: 'get',
    path: `${base}/automations`,
    operationId: 'listMarketingAutomations',
    tags,
    summary:
      'The location’s automations (win-back, thank-you after the first visit), each with its message, condition, ' +
      'send window, status and what it sent in the last 30 days; never saved = the defaults, off (marketing.read).',
    security,
    parameters: params('OrgId', 'LocationId'),
    responses: {
      200: withRequestId('The automations', 'MarketingAutomationList'),
      ...read('marketing.read'),
    } as never,
  });
  registry.registerPath({
    method: 'put',
    path: `${base}/automations/{kind}`,
    operationId: 'updateMarketingAutomation',
    tags,
    summary:
      'Saves an automation while it is off (marketing.edit), version-checked (0 for the first save): channel, ' +
      'days (win-back 14–730, thank-you 1–14), the local send window and the message composed like a campaign. ' +
      'Audited marketingautomation.update (without the text).',
    security,
    parameters: oneAutomation,
    request: { body: { required: true, content: json('UpdateMarketingAutomationRequest') } as never },
    responses: {
      200: withRequestId('The automation', 'MarketingAutomation'),
      ...write('marketing.edit'),
      409: err(
        'STALE_VERSION, MARKETING_AUTOMATION_NOT_OFF (switch it off first), MARKETING_SMS_UNAVAILABLE, ' +
          'IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS',
      ),
      422: err('VALIDATION_FAILED, MARKETING_AUTOMATION_DAYS, MARKETING_SMS_TOO_LONG'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/automations/{kind}/enable`,
    operationId: 'enableMarketingAutomation',
    tags,
    summary:
      'Switches a saved automation on (marketing.edit at the door): with marketing.send it is on; without it, and ' +
      'with the organisation’s approval step on, it waits for approval; otherwise 403. It reacts only to what ' +
      'happens from today on. Audited marketingautomation.enable or marketingautomation.submit.',
    security,
    parameters: oneAutomation,
    request: { body: { required: true, content: json('MarketingVersionRequest') } as never },
    responses: {
      200: withRequestId('The automation', 'MarketingAutomation'),
      ...write('marketing.edit'),
      403: err('FORBIDDEN (without marketing.edit, or without marketing.send while approval is off), CSRF_INVALID'),
      409: err(
        'STALE_VERSION, MARKETING_AUTOMATION_NOT_OFF, MARKETING_AUTOMATION_NOT_SAVED, MARKETING_SMS_UNAVAILABLE, ' +
          'IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS',
      ),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/automations/{kind}/approve`,
    operationId: 'approveMarketingAutomation',
    tags,
    summary: 'Approves an automation waiting for approval (marketing.send). Audited marketingautomation.approve.',
    security,
    parameters: oneAutomation,
    request: { body: { required: true, content: json('MarketingVersionRequest') } as never },
    responses: {
      200: withRequestId('The automation', 'MarketingAutomation'),
      ...write('marketing.send'),
      409: err('STALE_VERSION, MARKETING_NOT_AWAITING_APPROVAL, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/automations/{kind}/disable`,
    operationId: 'disableMarketingAutomation',
    tags,
    summary:
      'Switches an automation off, or withdraws it from approval (marketing.edit): today’s messages not yet ' +
      'queued are skipped. Audited marketingautomation.disable.',
    security,
    parameters: oneAutomation,
    request: { body: { required: true, content: json('MarketingVersionRequest') } as never },
    responses: {
      200: withRequestId('The automation', 'MarketingAutomation'),
      ...write('marketing.edit'),
      409: err('STALE_VERSION, MARKETING_AUTOMATION_OFF, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/automations/{kind}/preview`,
    operationId: 'previewMarketingAutomation',
    tags,
    summary:
      'The saved message of one language as a guest would get it — the e-mail (or with ?channel=sms the SMS with ' +
      'its opt-out line and count) — with the sender warning (marketing.read).',
    security,
    parameters: [
      ...(params('OrgId', 'LocationId', 'MarketingAutomationKind') as unknown as object[]),
      { name: 'language', in: 'query', required: false, schema: { type: 'string', enum: ['nl', 'en', 'de', 'fr'] } },
      { name: 'channel', in: 'query', required: false, schema: { type: 'string', enum: ['email', 'sms'] } },
    ] as never,
    responses: { 200: withRequestId('The preview', 'MarketingPreview'), ...read('marketing.read') } as never,
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/automations/{kind}/results`,
    operationId: 'getMarketingAutomationResults',
    tags,
    summary:
      'Every run of the automation together: sent, delivered, bounced, unsubscribed, clicked, and the reservations ' +
      'and guests through its button within each run’s attribution window (marketing.read).',
    security,
    parameters: params('OrgId', 'LocationId', 'MarketingAutomationKind'),
    responses: { 200: withRequestId('The results', 'MarketingResults'), ...read('marketing.read') } as never,
  });
  const settings = '/orgs/{orgId}/marketing/settings';
  const orgRead = {
    401: err('No valid session (UNAUTHENTICATED)'),
    403: err('In scope, but without marketing.settings (FORBIDDEN)'),
    404: err('Organisation outside the caller’s scope (NOT_FOUND)'),
  };
  const orgWrite = {
    ...orgRead,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    403: err('FORBIDDEN (without marketing.settings), CSRF_INVALID or TRIAL_READ_ONLY'),
    409: err('STALE_VERSION, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
    422: err('VALIDATION_FAILED'),
  };
  registry.registerPath({
    method: 'get',
    path: settings,
    operationId: 'getMarketingSettings',
    tags,
    summary:
      'The organisation’s marketing settings (marketing.settings): the sender (default: Guestit’s no-reply ' +
      'address, “<restaurant> via Guestit”), the own address with its DNS records and status, reply-to, footer ' +
      'address, quiet hours, frequency cap, attribution window, approval step and soft opt-in. Version 0 = never ' +
      'saved (the defaults).',
    security,
    parameters: params('OrgId'),
    responses: { 200: withRequestId('The settings', 'MarketingSettings'), ...orgRead } as never,
  });
  registry.registerPath({
    method: 'put',
    path: settings,
    operationId: 'updateMarketingSettings',
    tags,
    summary:
      'Saves the settings (marketing.settings), version-checked (0 for the first save). A new or changed own ' +
      'address starts unverified and is never used as sender until Verify succeeds. Audited ' +
      'marketingsettings.update (without the addresses).',
    security,
    parameters: params('OrgId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('UpdateMarketingSettingsRequest') } as never },
    responses: {
      200: withRequestId('The settings', 'MarketingSettings'),
      ...orgWrite,
      422: err('VALIDATION_FAILED, MARKETING_FREEMAIL_ADDRESS, MARKETING_GUESTIT_ADDRESS'),
    } as never,
  });
  registry.registerPath({
    method: 'post',
    path: `${settings}/verify`,
    operationId: 'verifyMarketingSender',
    tags,
    summary:
      'Asks the e-mail adapter whether the own domain’s DNS records are in place (marketing.settings); verified, ' +
      'pending or failed. Audited marketingsettings.verify.',
    security,
    parameters: params('OrgId', 'IdempotencyKey', 'CsrfToken'),
    request: { body: { required: true, content: json('MarketingVersionRequest') } as never },
    responses: {
      200: withRequestId('The settings', 'MarketingSettings'),
      ...orgWrite,
      409: err('STALE_VERSION, MARKETING_NO_OWN_ADDRESS, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS'),
      503: err('No e-mail provider is configured (MARKETING_VERIFICATION_UNAVAILABLE)'),
    } as never,
  });

  // Public: the e-mail's links.
  const publicTags = ['public'];
  const limited = { 429: err('RATE_LIMITED (per IP); Retry-After says when to try again') };
  const unknown = { 404: err('Unknown link (NOT_FOUND)') };
  registry.registerPath({
    method: 'get',
    path: '/public/unsubscribe/{token}',
    operationId: 'getPublicUnsubscribe',
    tags: publicTags,
    summary: 'The unsubscribe page’s state: the restaurant, the language and whether the guest is still subscribed.',
    parameters: params('MarketingToken'),
    responses: { 200: withRequestId('The state', 'PublicUnsubscribe'), ...unknown, ...limited } as never,
  });
  registry.registerPath({
    method: 'post',
    path: '/public/unsubscribe/{token}',
    operationId: 'publicUnsubscribe',
    tags: publicTags,
    summary:
      'Unsubscribes from the organisation’s marketing e-mail: the page’s button and the mail client’s one-click ' +
      'POST (RFC 8058, List-Unsubscribe-Post). Records a consent event (marketing, not granted, source ' +
      'unsubscribe); a repeat records nothing. No session, CSRF token or Idempotency-Key (mail clients send none).',
    parameters: params('MarketingToken'),
    responses: { 200: withRequestId('Unsubscribed', 'PublicUnsubscribe'), ...unknown, ...limited } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/public/marketing/click/{token}',
    operationId: 'clickPublicCampaign',
    tags: publicTags,
    summary:
      'The campaign button: counts the click once, then redirects (302) to the booking page (or the shop) with ' +
      '`ref=campaign` and the campaign id.',
    parameters: params('MarketingToken'),
    responses: {
      302: {
        description: 'To the booking page',
        headers: {
          [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' },
          Location: { schema: { type: 'string' } },
        },
      },
      ...unknown,
      ...limited,
    } as never,
  });
  registry.registerPath({
    method: 'get',
    path: '/public/marketing/campaigns/{campaignId}/image',
    operationId: 'getPublicCampaignImage',
    tags: publicTags,
    summary:
      'The campaign’s image in the e-mail: the same address for every recipient, so mail providers’ image ' +
      'proxies can cache it; a cancelled campaign, no image or one not (yet) clean is 404.',
    parameters: params('MarketingCampaignId'),
    responses: { 200: file('The image'), ...unknown, ...limited } as never,
  });
}
