import { ClientConfig } from '@guestit/contracts';
import {
  type CreateMarketingAudienceRequest,
  type CreateMarketingCampaignRequest,
  MarketingAutomation,
  type MarketingAutomationKind,
  MarketingAutomationList,
  type UpdateMarketingAutomationRequest,
  MarketingAudience,
  type MarketingAudienceFilters,
  MarketingAudienceList,
  MarketingAudiencePreview,
  MarketingCampaign,
  MarketingCampaignList,
  MarketingPreview,
  MarketingResults,
  type MarketingScheduleRequest,
  type MarketingChannel,
  MarketingSettings,
  MarketingSmsSettings,
  MarketingTestQueued,
  type UpdateMarketingAudienceRequest,
  type UpdateMarketingCampaignRequest,
  type UpdateMarketingSettingsRequest,
  type UpdateMarketingSmsSettingsRequest,
} from '@guestit/contracts';
import {
  type CancelGiftCardRequest,
  type CreateGiftCardProductRequest,
  type ExtendGiftCardRequest,
  GiftCardDetail,
  GiftCardList,
  type GiftCardListQuery,
  GiftCardProduct,
  GiftCardProductList,
  GiftCardProductTypeLink,
  type UpdateGiftCardProductTypeLinkRequest,
  GiftCardShopSettings,
  GiftCardVoucherQueued,
  LocationPaymentSettings,
  type LookupGiftCardRequest,
  type UpdateLocationPaymentSettingsRequest,
  type RedeemGiftCardRequest,
  type RefundGiftCardRequest,
  type UpdateGiftCardShopRequest,
  ReservationGiftCardLine,
  type ReverseGiftCardEntryRequest,
  type SellGiftCardRequest,
  SoldGiftCard,
  type UpdateGiftCardProductRequest,
  type SaveWidgetDraftRequest,
  type SaveWidgetEmbedRequest,
  WidgetAssetList,
  Menu,
  MenuList,
  SetupSteps,
  type ManualSetupStep,
  type CreateMenuRequest,
  type UpdateMenuRequest,
  WidgetAssetUploadResult,
  WidgetEmbed,
  WidgetDesignStateResponse,
  ActivityPage,
  ActivityPeople,
  type ActivityQuery,
  AttachmentLink,
  AttachmentList,
  Guest,
  type GuestInvoiceDetailsRequest,
  GuestPage,
  type CreateGuestRequest,
  AttachmentUploadResult,
  AdminLocationList,
  AdminOrganisationList,
  AdminPosConnectionList,
  AdminFailedImportList,
  AdminImportTemplateList,
  AdminImportUsageList,
  ImportAiSetting,
  SmsUsageReport,
  type CloseExternalLinkRequest,
  type CreateAdminOrganisationRequest,
  type CreatePosConnectionRequest,
  ExternalLink,
  ExternalLinkList,
  ExternalRecordList,
  type CreateOrganisationFromExternalRequest,
  PosConnection,
  PosConnectionList,
  IssuedPosSecret,
  PosEventList,
  type ProposeExternalLinkRequest,
  type VerifyExternalLinkRequest,
  CreatedAdminOrganisation,
  type OpenSupportAccessRequest,
  SupportAccess,
  SupportAccessList,
  type AcceptInvitationRequest,
  type CreateLocationRequest,
  HqDay,
  HqWeek,
  SiblingLinks,
  type UpdateSiblingLinksRequest,
  CapacitySettings,
  type CreateOfferRequest,
  type CreatePhaseRequest,
  BookingExperience,
  BookingExperienceList,
  type CreateBookingExperienceRequest,
  ExperienceReport,
  ChannelReport,
  GoogleIntegration,
  type UpdateGoogleIntegrationRequest,
  type UpdateBookingExperienceRequest,
  type CreateReservationTypeRequest,
  ReservationType,
  ReservationTypeList,
  StaffList,
  StaffMember,
  type StaffPermissionsRequest,
  type StaffRoleRequest,
  type UpdateReservationTypeRequest,
  type CreateServiceExceptionRequest,
  type CreateServiceRequest,
  type CreateTableRequest,
  type CreateTagRequest,
  type CreateZoneRequest,
  Location,
  LocationSettings,
  Offer,
  OfferList,
  OrganisationSettings,
  Phase,
  PhaseList,
  Service,
  ServiceException,
  ServiceExceptionList,
  ServiceList,
  ServiceSettings,
  Table,
  TableList,
  TagDefinition,
  TagList,
  type UpdateCapacitySettingsRequest,
  type UpdateLocationRequest,
  type UpdateLocationSettingsRequest,
  type UpdateOfferRequest,
  type UpdateOrganisationSettingsRequest,
  type UpdatePhaseRequest,
  type UpdateServiceExceptionRequest,
  type UpdateServiceRequest,
  type UpdateServiceSettingsRequest,
  type UpdateTableRequest,
  type UpdateTagRequest,
  type UpdateZoneRequest,
  type UpdateZoneOverbookingRequest,
  Zone,
  ZoneList,
  TableBlock,
  TableBlockList,
  type CreateTableBlockRequest,
  type UpdateTableBlockRequest,
  ZoneRemovalImpact,
  ZoneRemovalResult,
  ZoneRemovalUndoResult,
  type CancelReservationRequest,
  type SetReservationOptionRequest,
  type ConfirmRequestRequest,
  type ProposeTimeRequest,
  type CreateReservationRequest,
  type CreateWaitlistEntryRequest,
  DeviceStaffList,
  type ApplyPlanRequest,
  ApplyPlanResult,
  type IgnoreRecommendationRequest,
  Explanation,
  FeasibleDraftList,
  type FeasibleDraftRequest,
  FeasibleList,
  GiftCardReport,
  LocationReport,
  BookingAnalysis,
  TodayOverview,
  ConversationList,
  DayStrip,
  ConversationThread,
  OptimizerKpis,
  AdviceSummary,
  LocationAdvice,
  Predictions,
  type PredictionKind,
  OrganisationReport,
  ReservationTypeCounts,
  IgnoreRecommendationResult,
  RecommendationList,
  Floor,
  FloorPlanPreview,
  FloorPlanSet,
  type PreviewFloorPlanRequest,
  type ReplaceFloorPlanRequest,
  OperationalDay,
  DaySummaryList,
  type SwapTablesRequest,
  SwapTablesResult,
  Reservation,
  ReservationList,
  Combination,
  CombinationList,
  type CreateCombinationRequest,
  type UpdateCombinationRequest,
  ReservationResult,
  ReservationReminder,
  type UpdateGuestRequest,
  type AnonymiseGuestRequest,
  ReservationAgreement,
  ReservationAgreementList,
  type CreateAgreementRequest,
  type UpdateReservationRequest,
  type UpdateWaitlistEntryRequest,
  type VisitRequest,
  WalkInOptions,
  type WalkInRequest,
  type WaitlistAnswerRequest,
  type WaitlistConvertRequest,
  WaitlistEntry,
  WaitlistList,
  type WaitlistOfferRequest,
  WaitlistResult,
  type Locale,
  LocationList,
  Me,
  SessionList,
  SessionResponse,
  TrustedDevice,
  type TrustDeviceRequest,
  NotificationLog,
  type NotificationLogQuery,
  NotificationTemplate,
  NotificationTemplateList,
  type UpdateNotificationTemplateRequest,
  AdminOrganisation,
  CAPTCHA_HEADER,
  type CreateRegistrationRequest,
  RegistrationAccepted,
  RegistrationAccessRequested,
  RegistrationOutcome,
  RegistrationProvisioned,
  RegistrationSettings,
  type DietaryPermission,
  ImportExceptions,
  type ExceptionCause,
  ImportJob,
  ImportOverbooking,
  ImportJobList,
  type OccupancyChoice,
  type ImportTypeChoice,
  type ResolveImportRequest,
  type CommitImportRequest,
  type RollbackImportRequest,
  type MapImportRequest,
  type ReplyReviewRequest,
  Review,
  ReviewList,
  type StaffActiveRequest,
  type StaffPinRequest,
  StaffPinResult,
  type InviteRequest,
  Membership,
} from '@guestit/contracts';
import { apiDownload, apiRequest, apiUpload } from './client';

/** One location of one organisation: every reservation route lives under it. */
export interface Scope {
  organisationId: string;
  locationId: string;
}

const at = (scope: Scope, suffix: string) =>
  `/orgs/${encodeURIComponent(scope.organisationId)}/locations/${encodeURIComponent(scope.locationId)}${suffix}`;
const org = (organisationId: string) => `/orgs/${encodeURIComponent(organisationId)}`;
const query = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) search.set(key, value);
  const text = search.toString();
  return text ? `?${text}` : '';
};
const activityParams = (filter: Omit<ActivityQuery, 'format'>) => ({
  from: filter.from,
  to: filter.to,
  kind: filter.kind,
  actor: filter.actor,
  q: filter.q,
  reservation: filter.reservation,
  limit: filter.limit === undefined ? undefined : String(filter.limit),
  cursor: filter.cursor,
});
/** A change with the Idempotency-Key of its submit (see useSubmitKey). */
type Keyed = { idempotencyKey?: string; answers?: readonly string[] };

/** FEAT-025: the gift card answers its screens explain themselves (no generic "someone changed this"). */
export const GIFT_CARD_ANSWERS = [
  'GIFT_CARD_NOT_ACTIVE',
  'GIFT_CARD_EXPIRED',
  'GIFT_CARD_BALANCE_TOO_LOW',
  'GIFT_CARD_PACKAGE_WHOLE',
  'GIFT_CARD_ENTRY_NOT_REVERSIBLE',
  'GIFT_CARD_NOT_EXTENDABLE',
  'GIFT_CARD_EXPIRY_NOT_LATER',
  'GIFT_CARD_CLAIM_NOT_RESERVED',
  'GIFT_CARD_PRODUCT_INACTIVE',
  'GIFT_CARD_AMOUNT_NOT_OFFERED',
  'GIFT_CARD_OTHER_LOCATION',
  'GIFT_CARD_NO_EMAIL',
  'GIFT_CARD_KIND_FIXED',
  'GIFT_CARD_PRODUCT_LIMIT',
  'GIFT_CARD_SHARED_NO_TYPE',
  // DR-174 h: head office has not allowed a location's own type on this shared package.
  'GIFT_CARD_TYPE_LINK_NOT_ALLOWED',
  // P2 (ADR 0020, Proposed): the refund of a card bought online.
  'GIFT_CARD_NOT_ONLINE',
  'GIFT_CARD_REFUND_USED',
  'GIFT_CARD_REFUND_PERIOD_OVER',
  'GIFT_CARD_REFUND_UNAVAILABLE',
  // DR-171 j: PAY. asks to wait before the refund (PAY-3000 or a rate limit).
  'GIFT_CARD_REFUND_RETRY_LATER',
] as const;

/** FEAT-026: the campaign answers its screens explain themselves. */
export const MARKETING_ANSWERS = [
  'MARKETING_CAMPAIGN_NOT_DRAFT',
  'MARKETING_NOT_AWAITING_APPROVAL',
  'MARKETING_NOT_CANCELLABLE',
  'MARKETING_AUDIENCE_LIMIT',
  'MARKETING_NO_OWN_ADDRESS',
  // FEAT-026 P2 (DR-176): SMS.
  'MARKETING_SMS_UNAVAILABLE',
  'MARKETING_SMS_BUDGET_EXCEEDED',
  'MARKETING_SMS_NO_TEST_NUMBER',
  // FEAT-026 P3 (DR-177): automations.
  'MARKETING_AUTOMATION_NOT_OFF',
  'MARKETING_AUTOMATION_NOT_SAVED',
  'MARKETING_AUTOMATION_OFF',
] as const;

/** One function per API route the staff app uses (blocks B05, B06, B16). */
export const api = {
  login: (email: string, password: string, signal?: AbortSignal) =>
    apiRequest('POST', '/auth/login', {
      body: { email, password },
      schema: SessionResponse,
      anonymous: true,
      ...(signal ? { signal } : {}),
    }),
  logout: () => apiRequest('POST', '/auth/logout'),
  // Anonymous: a 401 here means "nobody signed in"; the auth guard decides what to show.
  me: () => apiRequest('GET', '/me', { schema: Me, anonymous: true }),
  setLocale: (locale: Locale) => apiRequest('PUT', '/auth/locale', { body: { locale } }),
  forgotPassword: (email: string) => apiRequest('POST', '/auth/password/forgot', { body: { email }, anonymous: true }),
  resetPassword: (token: string, newPassword: string) =>
    apiRequest('POST', '/auth/password/reset', { body: { token, newPassword }, anonymous: true }),
  changePassword: (newPassword: string) =>
    apiRequest('PUT', '/auth/password', { body: { newPassword }, schema: SessionResponse }),
  acceptInvitation: (request: AcceptInvitationRequest) =>
    apiRequest('POST', '/auth/invitations/accept', { body: request, schema: SessionResponse, anonymous: true }),
  // Block B28a: self-registration (public routes; no session, no Idempotency-Key).
  registrationSettings: () =>
    apiRequest('GET', '/onboarding/settings', { schema: RegistrationSettings, anonymous: true }),
  register: (body: CreateRegistrationRequest, captcha?: string) =>
    apiRequest('POST', '/onboarding/registrations', {
      body,
      schema: RegistrationAccepted,
      anonymous: true,
      ...(captcha ? { headers: { [CAPTCHA_HEADER]: captcha } } : {}),
    }),
  verifyRegistration: (id: string, token: string) =>
    apiRequest('POST', `/onboarding/registrations/${encodeURIComponent(id)}/verify`, {
      body: { token },
      schema: RegistrationOutcome,
      anonymous: true,
    }),
  requestRegistrationAccess: (id: string, token: string, organisationId: string) =>
    apiRequest('POST', `/onboarding/registrations/${encodeURIComponent(id)}/access-request`, {
      body: { token, organisationId },
      schema: RegistrationAccessRequested,
      anonymous: true,
    }),
  provisionRegistration: (id: string, token: string, duplicateReason: string) =>
    apiRequest('POST', `/onboarding/registrations/${encodeURIComponent(id)}/provision`, {
      body: { token, duplicateReason },
      schema: RegistrationProvisioned,
      anonymous: true,
    }),
  // Block B27a: the Guestit Admin console (platform routes; writes need step-up).
  adminOrganisations: () => apiRequest('GET', '/admin/organisations', { schema: AdminOrganisationList }),
  createAdminOrganisation: (body: CreateAdminOrganisationRequest, keyed: Keyed = {}) =>
    apiRequest('POST', '/admin/organisations', { body, schema: CreatedAdminOrganisation, ...keyed }),
  /** The organisation's data as a ZIP of CSV files (block B28b; guest.export, step-up). */
  exportOrganisation: (organisationId: string) => apiDownload(`/orgs/${encodeURIComponent(organisationId)}/export`),
  convertTrial: (organisationId: string, version: number, keyed: Keyed = {}) =>
    apiRequest('POST', `/admin/organisations/${encodeURIComponent(organisationId)}/convert`, {
      body: { version },
      schema: AdminOrganisation,
      ...keyed,
    }),
  mySupportAccess: () => apiRequest('GET', '/admin/support-access/mine', { schema: SupportAccessList }),
  allSupportAccess: () => apiRequest('GET', '/admin/support-access', { schema: SupportAccessList }),
  openSupportAccess: (body: OpenSupportAccessRequest, keyed: Keyed = {}) =>
    apiRequest('POST', '/admin/support-access', { body, schema: SupportAccess, ...keyed }),
  endSupportAccess: (id: string) =>
    apiRequest('POST', `/admin/support-access/${encodeURIComponent(id)}/end`, { schema: SupportAccess }),
  revokeSupportAccess: (id: string) =>
    apiRequest('POST', `/admin/support-access/${encodeURIComponent(id)}/revoke`, { schema: SupportAccess }),
  // Block B27b: link verification and POS connection records (DR-79 c).
  adminLocations: () => apiRequest('GET', '/admin/locations', { schema: AdminLocationList }),
  externalLinks: () => apiRequest('GET', '/admin/external-links', { schema: ExternalLinkList }),
  proposeExternalLink: (body: ProposeExternalLinkRequest, keyed: Keyed = {}) =>
    apiRequest('POST', '/admin/external-links', { body, schema: ExternalLink, ...keyed }),
  decideExternalLink: (
    id: string,
    action: 'verify' | 'reject' | 'unlink',
    body: VerifyExternalLinkRequest | CloseExternalLinkRequest,
    keyed: Keyed = {},
  ) =>
    apiRequest('POST', `/admin/external-links/${encodeURIComponent(id)}/${action}`, {
      body,
      schema: ExternalLink,
      ...keyed,
    }),
  // Block B34: the external restaurant data adapter (DR-98).
  searchExternalRecords: (q: string) =>
    apiRequest('GET', `/admin/external-records?q=${encodeURIComponent(q)}`, { schema: ExternalRecordList }),
  createOrganisationFromExternal: (body: CreateOrganisationFromExternalRequest, keyed: Keyed = {}) =>
    apiRequest('POST', '/admin/organisations/from-external', { body, schema: CreatedAdminOrganisation, ...keyed }),
  adminPosConnections: () => apiRequest('GET', '/admin/pos-connections', { schema: AdminPosConnectionList }),
  // FEAT-027 part 7: the AI import in the console.
  adminImportUsage: (days: number) =>
    apiRequest('GET', `/admin/imports/usage?days=${days}`, { schema: AdminImportUsageList }),
  adminFailedImports: () => apiRequest('GET', '/admin/imports/failed', { schema: AdminFailedImportList }),
  adminImportTemplates: () => apiRequest('GET', '/admin/imports/templates', { schema: AdminImportTemplateList }),
  importAiSetting: () => apiRequest('GET', '/admin/imports/settings', { schema: ImportAiSetting }),
  updateImportAiSetting: (aiEnabled: boolean, version: number, keyed: Keyed = {}) =>
    apiRequest('PUT', '/admin/imports/settings', { body: { aiEnabled, version }, schema: ImportAiSetting, ...keyed }),
  // FEAT-025 (DR-171 j): a location's PAY. sales location (trial.convert, step-up on the write).
  locationPaymentSettings: (locationId: string) =>
    apiRequest('GET', `/admin/locations/${encodeURIComponent(locationId)}/payment-settings`, {
      schema: LocationPaymentSettings,
    }),
  updateLocationPaymentSettings: (locationId: string, body: UpdateLocationPaymentSettingsRequest, keyed: Keyed = {}) =>
    apiRequest('PUT', `/admin/locations/${encodeURIComponent(locationId)}/payment-settings`, {
      body,
      schema: LocationPaymentSettings,
      ...keyed,
    }),
  // Block B36 (SYS-005): the monthly SMS usage report.
  smsUsage: (month?: string) =>
    apiRequest('GET', `/admin/sms-usage${month ? `?month=${encodeURIComponent(month)}` : ''}`, {
      schema: SmsUsageReport,
    }),
  createPosConnection: (
    scope: { organisationId: string; locationId: string },
    body: CreatePosConnectionRequest,
    keyed: Keyed = {},
  ) =>
    apiRequest('POST', `/orgs/${scope.organisationId}/locations/${scope.locationId}/pos-connections`, {
      body,
      schema: PosConnection,
      ...keyed,
    }),
  removePosConnection: (scope: { organisationId: string; locationId: string }, id: string) =>
    apiRequest(
      'DELETE',
      `/orgs/${scope.organisationId}/locations/${scope.locationId}/pos-connections/${encodeURIComponent(id)}`,
      { schema: PosConnection },
    ),
  posConnections: (scope: { organisationId: string; locationId: string }) =>
    apiRequest('GET', `/orgs/${scope.organisationId}/locations/${scope.locationId}/pos-connections`, {
      schema: PosConnectionList,
    }),
  issuePosSecret: (
    scope: { organisationId: string; locationId: string },
    id: string,
    version: number,
    keyed: Keyed = {},
  ) =>
    apiRequest(
      'POST',
      `/orgs/${scope.organisationId}/locations/${scope.locationId}/pos-connections/${encodeURIComponent(id)}/secret`,
      { body: { version }, schema: IssuedPosSecret, ...keyed },
    ),
  posEvents: (scope: { organisationId: string; locationId: string }) =>
    apiRequest('GET', `/orgs/${scope.organisationId}/locations/${scope.locationId}/pos-events`, {
      schema: PosEventList,
    }),
  stepUp: (password: string) => apiRequest('POST', '/auth/step-up', { body: { password }, schema: SessionResponse }),
  requestEmailCode: (email: string, remember: boolean, signal?: AbortSignal) =>
    apiRequest('POST', '/auth/email-code/request', {
      body: { email, remember },
      schema: EmailCodeChallenge,
      anonymous: true,
      ...(signal ? { signal } : {}),
    }),
  /** Demo switch (DR-195): whether the sign-in page may skip the email code. */
  clientConfig: () => apiRequest('GET', '/client-config', { schema: ClientConfig, anonymous: true }),
  signInWithoutCode: (email: string, remember: boolean) =>
    apiRequest('POST', '/auth/email-only/sign-in', {
      body: { email, remember },
      schema: SessionResponse,
      anonymous: true,
    }),
  verifyEmailCode: (challengeId: string, loginCode: string) =>
    apiRequest('POST', '/auth/email-code/verify', {
      body: { challengeId, loginCode },
      schema: SessionResponse,
      anonymous: true,
    }),
  requestStepUpCode: () => apiRequest('POST', '/auth/step-up/email-code/request', { schema: EmailCodeChallenge }),
  verifyStepUpCode: (challengeId: string, loginCode: string) =>
    apiRequest('POST', '/auth/step-up/email-code/verify', {
      body: { challengeId, loginCode },
      schema: SessionResponse,
    }),
  setPin: (pin: string) => apiRequest('PUT', '/auth/pin', { body: { pin } }),
  sessions: () => apiRequest('GET', '/auth/sessions', { schema: SessionList }),
  revokeSession: (sessionId: string) => apiRequest('DELETE', `/auth/sessions/${encodeURIComponent(sessionId)}`),
  revokeOtherSessions: () => apiRequest('DELETE', '/auth/sessions'),
  trustDevice: (request: TrustDeviceRequest) =>
    apiRequest('POST', '/auth/devices', { body: request, schema: TrustedDevice }),
  deviceStaff: (deviceId: string) =>
    apiRequest('GET', `/auth/devices/${encodeURIComponent(deviceId)}/staff`, {
      schema: DeviceStaffList,
      anonymous: true,
    }),
  pinSwitch: (userId: string, pin: string) =>
    apiRequest('POST', '/auth/pin-switch', { body: { userId, pin }, schema: SessionResponse, anonymous: true }),
  locations: (organisationId: string) =>
    apiRequest('GET', `/orgs/${encodeURIComponent(organisationId)}/locations`, { schema: LocationList }),

  // ---- block B17: the reservation workflow (contracts of blocks B11, B13, B15, B17) ----
  operationalDay: (scope: Scope, businessDate: string) =>
    apiRequest('GET', at(scope, `/operational-day${query({ businessDate })}`), { schema: OperationalDay }),
  /** FEAT-024 P3: the figures per day of the Week and Month views. */
  daySummary: (scope: Scope, from: string, to: string) =>
    apiRequest('GET', at(scope, `/day-summary${query({ from, to })}`), { schema: DaySummaryList }),
  floor: (scope: Scope, date: string) => apiRequest('GET', at(scope, `/floor${query({ date })}`), { schema: Floor }),
  /** FEAT-041 (DR-208): the drawn floor plan, taken over from a file of the till. */
  floorPlan: (scope: Scope) => apiRequest('GET', at(scope, '/floor-plan'), { schema: FloorPlanSet }),
  previewFloorPlan: (scope: Scope, body: PreviewFloorPlanRequest) =>
    apiRequest('POST', at(scope, '/floor-plan/import/preview'), { body, schema: FloorPlanPreview }),
  replaceFloorPlan: (scope: Scope, body: ReplaceFloorPlanRequest) =>
    apiRequest('PUT', at(scope, '/floor-plan'), { body, schema: FloorPlanSet }),
  reservations: (scope: Scope, businessDate: string) =>
    apiRequest('GET', at(scope, `/reservations${query({ businessDate })}`), { schema: ReservationList }),
  createReservation: (scope: Scope, body: CreateReservationRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, '/reservations'), { body, schema: ReservationResult, ...keyed }),
  /** FEAT-024 P2: swap the tables of two bookings in one change. */
  swapTables: (scope: Scope, id: string, body: SwapTablesRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/swap`), {
      body,
      schema: SwapTablesResult,
      ...keyed,
    }),
  updateReservation: (scope: Scope, id: string, body: UpdateReservationRequest, keyed: Keyed = {}) =>
    apiRequest('PATCH', at(scope, `/reservations/${encodeURIComponent(id)}`), {
      body,
      schema: ReservationResult,
      ...keyed,
    }),
  cancelReservation: (scope: Scope, id: string, body: CancelReservationRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/cancel`), { body, schema: Reservation }),
  /** FEAT-024 P5: "Delete" — cancel and hide (DR-161 e). */
  deleteReservation: (scope: Scope, id: string, body: CancelReservationRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/delete`), { body, schema: Reservation }),
  resendConfirmation: (scope: Scope, id: string) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/resend-confirmation`), {
      body: {},
      schema: Reservation,
    }),
  /** ZC item 2: under option until a moment, or lift it (until: null). */
  setReservationOption: (scope: Scope, id: string, body: SetReservationOptionRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/option`), { body, schema: Reservation }),
  agreements: (scope: Scope, id: string) =>
    apiRequest('GET', at(scope, `/reservations/${encodeURIComponent(id)}/agreements`), {
      schema: ReservationAgreementList,
    }),
  addAgreement: (scope: Scope, id: string, body: CreateAgreementRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/agreements`), {
      body,
      schema: ReservationAgreement,
      ...keyed,
    }),
  useAgreement: (scope: Scope, id: string, agreementId: string, version: number) =>
    apiRequest(
      'POST',
      at(scope, `/reservations/${encodeURIComponent(id)}/agreements/${encodeURIComponent(agreementId)}/use`),
      { body: { version }, schema: ReservationAgreement },
    ),
  removeAgreement: (scope: Scope, id: string, agreementId: string, version: number) =>
    apiRequest(
      'POST',
      at(scope, `/reservations/${encodeURIComponent(id)}/agreements/${encodeURIComponent(agreementId)}/remove`),
      { body: { version } },
    ),
  reservationReminder: (scope: Scope, id: string) =>
    apiRequest('GET', at(scope, `/reservations/${encodeURIComponent(id)}/reminder`), { schema: ReservationReminder }),
  noShow: (scope: Scope, id: string, body: CancelReservationRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/no-show`), { body, schema: Reservation }),
  restoreReservation: (scope: Scope, id: string, body: CancelReservationRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/restore`), {
      body,
      schema: ReservationResult,
    }),
  /** ZC item 6: propose another time for a request; the guest accepts it from the manage link. */
  proposeTime: (scope: Scope, id: string, body: ProposeTimeRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/proposal`), { body, schema: Reservation }),
  confirmRequest: (scope: Scope, id: string, body: ConfirmRequestRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/confirm`), {
      body,
      schema: ReservationResult,
    }),
  setVisit: (scope: Scope, id: string, body: VisitRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/visit`), { body, schema: Reservation }),
  // ---- block B18: table assignment and walk-ins (register DR-71) ----
  /** The "to be assigned" work list: live bookings without a table, over business dates or one service. */
  unassigned: (scope: Scope, range: { from: string; to: string } | { businessDate: string; serviceId: string }) =>
    apiRequest('GET', at(scope, `/reservations${query({ ...range, unassigned: 'true' })}`), {
      schema: ReservationList,
    }),
  /**
   * The seats the engine accepts for one reservation, best first (read only). A reservation cancelled a moment ago
   * answers INVALID_TRANSITION: nothing was changed, so no "someone changed this" and no refresh of every query.
   */
  feasible: (scope: Scope, reservationId: string) =>
    apiRequest('POST', at(scope, '/assignments/feasible'), {
      body: { reservationId },
      schema: FeasibleList,
      answers: ['INVALID_TRANSITION'],
    }),
  /** FEAT-023 (DR-160 d): the seats for a booking not saved yet, best first, with its stay (read only). */
  feasibleDraft: (scope: Scope, body: FeasibleDraftRequest) =>
    apiRequest('POST', at(scope, '/assignments/feasible-draft'), { body, schema: FeasibleDraftList }),
  lockAssignment: (scope: Scope, assignmentId: string, version: number) =>
    apiRequest('POST', at(scope, `/assignments/${encodeURIComponent(assignmentId)}/lock`), {
      body: { version },
      schema: Reservation,
    }),
  unlockAssignment: (scope: Scope, assignmentId: string, version: number) =>
    apiRequest('POST', at(scope, `/assignments/${encodeURIComponent(assignmentId)}/unlock`), {
      body: { version },
      schema: Reservation,
    }),
  // ---- block B20: suggestions and explanations (register DR-86) ----
  /** Suggestions for the services of a date (read only; table.assign). */
  recommendations: (scope: Scope, date: string) =>
    apiRequest('GET', at(scope, `/assignments/recommendations${query({ date })}`), { schema: RecommendationList }),
  /** Apply a suggestion: its moves through the plan application (one transaction; STALE_PLAN when outdated). */
  applyPlan: (scope: Scope, body: ApplyPlanRequest) =>
    apiRequest('POST', at(scope, '/assignments/plan/apply'), { body, schema: ApplyPlanResult }),
  ignoreRecommendation: (scope: Scope, body: IgnoreRecommendationRequest) =>
    apiRequest('POST', at(scope, '/assignments/recommendations/ignore'), {
      body,
      schema: IgnoreRecommendationResult,
    }),
  /** Why this table: the recorded decision, or the analysis now (reservation.read). */
  explainAssignment: (scope: Scope, assignmentId: string) =>
    apiRequest('GET', at(scope, `/assignments/${encodeURIComponent(assignmentId)}/explain`), { schema: Explanation }),
  walkInOptions: (scope: Scope, partySize: number) =>
    apiRequest('GET', at(scope, `/walk-ins/options${query({ partySize: String(partySize) })}`), {
      schema: WalkInOptions,
    }),
  createWalkIn: (scope: Scope, body: WalkInRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, '/walk-ins'), { body, schema: ReservationResult, ...keyed }),
  /** FEAT-016: the activity log of the location (audit.activity_read), one page newest first. */
  activity: (scope: Scope, filter: Omit<ActivityQuery, 'format'>) =>
    apiRequest('GET', at(scope, `/activity${query(activityParams(filter))}`), { schema: ActivityPage }),
  /** FEAT-016: every filtered row as CSV, headers in the staff language. */
  activityCsv: (scope: Scope, filter: Omit<ActivityQuery, 'format' | 'cursor' | 'limit'>) =>
    apiDownload(at(scope, `/activity${query({ ...activityParams(filter), format: 'csv' })}`)),
  /** FEAT-016: who changed a reservation at the location in the period (the staff filter). */
  activityPeople: (scope: Scope, from: string, to: string) =>
    apiRequest('GET', at(scope, `/activity/people${query({ from, to })}`), { schema: ActivityPeople }),

  // ---- block B22a: settings with HQ inheritance, offers, phases, attributes (register DR-73) ----
  organisationSettings: (organisationId: string) =>
    apiRequest('GET', `${org(organisationId)}/settings`, { schema: OrganisationSettings }),
  updateOrganisationSettings: (organisationId: string, body: UpdateOrganisationSettingsRequest) =>
    apiRequest('PUT', `${org(organisationId)}/settings`, { body, schema: OrganisationSettings }),
  locationSettings: (scope: Scope) => apiRequest('GET', at(scope, '/settings'), { schema: LocationSettings }),
  updateLocationSettings: (scope: Scope, body: UpdateLocationSettingsRequest) =>
    apiRequest('PUT', at(scope, '/settings'), { body, schema: LocationSettings }),
  // FEAT-021: the widget editor's draft, Publish and Restore.
  widgetDesign: (scope: Scope) => apiRequest('GET', at(scope, '/widget-design'), { schema: WidgetDesignStateResponse }),
  saveWidgetDraft: (scope: Scope, body: SaveWidgetDraftRequest, keepalive = false) =>
    apiRequest('PUT', at(scope, '/widget-design/draft'), { body, schema: WidgetDesignStateResponse, keepalive }),
  publishWidgetDesign: (scope: Scope, version: number) =>
    apiRequest('POST', at(scope, '/widget-design/publish'), { body: { version }, schema: WidgetDesignStateResponse }),
  restoreWidgetDesign: (scope: Scope, version: number) =>
    apiRequest('POST', at(scope, '/widget-design/restore'), { body: { version }, schema: WidgetDesignStateResponse }),
  // FEAT-021 part (b): widget images and the allowed-domain list.
  widgetAssets: (scope: Scope) => apiRequest('GET', at(scope, '/widget-assets'), { schema: WidgetAssetList }),
  uploadWidgetAsset: (scope: Scope, file: Blob) =>
    apiUpload(at(scope, '/widget-assets'), file, WidgetAssetUploadResult),
  // FEAT-025 (DR-174 a): the same images for the gift card product editor, with giftcard.manage.
  giftCardImages: (scope: Scope) => apiRequest('GET', at(scope, '/gift-card-images'), { schema: WidgetAssetList }),
  uploadGiftCardImage: (scope: Scope, file: Blob) =>
    apiUpload(at(scope, '/gift-card-images'), file, WidgetAssetUploadResult),
  // ---- FEAT-024 P9: menu cards as PDF (register DR-161 ab) ----
  menus: (scope: Scope) => apiRequest('GET', at(scope, '/menus'), { schema: MenuList }),
  /** FEAT-024 P10 (DR-161 ad): the five setup steps, and marking the widget or e-mail step. */
  reviews: (scope: Scope) => apiRequest('GET', at(scope, '/reviews'), { schema: ReviewList }),
  replyToReview: (scope: Scope, id: string, body: ReplyReviewRequest) =>
    apiRequest('PUT', at(scope, `/reviews/${encodeURIComponent(id)}/reply`), { body, schema: Review }),
  setupSteps: (scope: Scope) => apiRequest('GET', at(scope, '/setup-steps'), { schema: SetupSteps }),
  markSetupStep: (scope: Scope, step: ManualSetupStep) =>
    apiRequest('POST', at(scope, `/setup-steps/${step}/done`), { schema: SetupSteps }),
  createMenu: (scope: Scope, body: CreateMenuRequest) =>
    apiRequest('POST', at(scope, '/menus'), { body, schema: Menu }),
  updateMenu: (scope: Scope, id: string, body: UpdateMenuRequest) =>
    apiRequest('PUT', at(scope, `/menus/${encodeURIComponent(id)}`), { body, schema: Menu }),
  removeMenu: (scope: Scope, id: string) => apiRequest('DELETE', at(scope, `/menus/${encodeURIComponent(id)}`)),
  reorderMenus: (scope: Scope, ids: string[]) =>
    apiRequest('PUT', at(scope, '/menus/order'), { body: { ids }, schema: MenuList }),
  uploadMenuFile: (scope: Scope, id: string, file: File) =>
    apiUpload(at(scope, `/menus/${encodeURIComponent(id)}/file?filename=${encodeURIComponent(file.name)}`), file, Menu),
  widgetEmbed: (scope: Scope) => apiRequest('GET', at(scope, '/widget-embed'), { schema: WidgetEmbed }),
  saveWidgetEmbed: (scope: Scope, body: SaveWidgetEmbedRequest) =>
    apiRequest('PUT', at(scope, '/widget-embed'), { body, schema: WidgetEmbed }),
  offers: (scope: Scope) => apiRequest('GET', at(scope, '/offers'), { schema: OfferList }),
  createOffer: (scope: Scope, body: CreateOfferRequest) =>
    apiRequest('POST', at(scope, '/offers'), { body, schema: Offer }),
  updateOffer: (scope: Scope, id: string, body: UpdateOfferRequest) =>
    apiRequest('PUT', at(scope, `/offers/${encodeURIComponent(id)}`), { body, schema: Offer }),
  deleteOffer: (scope: Scope, id: string) => apiRequest('DELETE', at(scope, `/offers/${encodeURIComponent(id)}`)),
  setOfferState: (scope: Scope, id: string, enabled: boolean) =>
    apiRequest('PUT', at(scope, `/offers/${encodeURIComponent(id)}/state`), { body: { enabled }, schema: Offer }),
  hqOffers: (organisationId: string) => apiRequest('GET', `${org(organisationId)}/offers`, { schema: OfferList }),
  createHqOffer: (organisationId: string, body: CreateOfferRequest) =>
    apiRequest('POST', `${org(organisationId)}/offers`, { body, schema: Offer }),
  updateHqOffer: (organisationId: string, id: string, body: UpdateOfferRequest) =>
    apiRequest('PUT', `${org(organisationId)}/offers/${encodeURIComponent(id)}`, { body, schema: Offer }),
  deleteHqOffer: (organisationId: string, id: string) =>
    apiRequest('DELETE', `${org(organisationId)}/offers/${encodeURIComponent(id)}`),
  // ---- block B22b: e-mail texts with HQ inheritance and the notification log (register DR-74) ----
  notificationTemplates: (scope: Scope) =>
    apiRequest('GET', at(scope, '/notification-templates'), { schema: NotificationTemplateList }),
  saveNotificationTemplate: (scope: Scope, key: string, locale: string, body: UpdateNotificationTemplateRequest) =>
    apiRequest('PUT', at(scope, `/notification-templates/${encodeURIComponent(key)}/${encodeURIComponent(locale)}`), {
      body,
      schema: NotificationTemplate,
    }),
  revertNotificationTemplate: (scope: Scope, key: string, locale: string) =>
    apiRequest(
      'DELETE',
      at(scope, `/notification-templates/${encodeURIComponent(key)}/${encodeURIComponent(locale)}`),
      {
        schema: NotificationTemplate,
      },
    ),
  hqNotificationTemplates: (organisationId: string) =>
    apiRequest('GET', `${org(organisationId)}/notification-templates`, { schema: NotificationTemplateList }),
  saveHqNotificationTemplate: (
    organisationId: string,
    key: string,
    locale: string,
    body: UpdateNotificationTemplateRequest,
  ) =>
    apiRequest(
      'PUT',
      `${org(organisationId)}/notification-templates/${encodeURIComponent(key)}/${encodeURIComponent(locale)}`,
      { body, schema: NotificationTemplate },
    ),
  revertHqNotificationTemplate: (organisationId: string, key: string, locale: string) =>
    apiRequest(
      'DELETE',
      `${org(organisationId)}/notification-templates/${encodeURIComponent(key)}/${encodeURIComponent(locale)}`,
      { schema: NotificationTemplate },
    ),
  notifications: (scope: Scope, params: Partial<Pick<NotificationLogQuery, 'reservationId' | 'before'>> = {}) =>
    apiRequest('GET', at(scope, `/notifications${query({ limit: '50', ...params })}`), { schema: NotificationLog }),
  phases: (scope: Scope) => apiRequest('GET', at(scope, '/phases'), { schema: PhaseList }),
  createPhase: (scope: Scope, body: CreatePhaseRequest) =>
    apiRequest('POST', at(scope, '/phases'), { body, schema: Phase }),
  updatePhase: (scope: Scope, id: string, body: UpdatePhaseRequest) =>
    apiRequest('PUT', at(scope, `/phases/${encodeURIComponent(id)}`), { body, schema: Phase }),
  deletePhase: (scope: Scope, id: string) => apiRequest('DELETE', at(scope, `/phases/${encodeURIComponent(id)}`)),
  reorderPhases: (scope: Scope, ids: string[]) =>
    apiRequest('PUT', at(scope, '/phases/order'), { body: { ids }, schema: PhaseList }),
  setPhase: (scope: Scope, id: string, body: { phaseId: string | null; version: number }) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/phase`), { body, schema: Reservation }),
  tags: (scope: Scope, kind: 'reservation' | 'guest') =>
    apiRequest('GET', at(scope, `/tags${query({ kind })}`), { schema: TagList }),
  createTag: (scope: Scope, body: CreateTagRequest) =>
    apiRequest('POST', at(scope, '/tags'), { body, schema: TagDefinition }),
  updateTag: (scope: Scope, id: string, body: UpdateTagRequest) =>
    apiRequest('PUT', at(scope, `/tags/${encodeURIComponent(id)}`), { body, schema: TagDefinition }),
  deleteTag: (scope: Scope, id: string) => apiRequest('DELETE', at(scope, `/tags/${encodeURIComponent(id)}`)),
  // ---- block B29: reservation types and colours (RES-015; register DR-78) ----
  reservationTypes: (scope: Scope) =>
    apiRequest('GET', at(scope, '/reservation-types'), { schema: ReservationTypeList }),
  createReservationType: (scope: Scope, body: CreateReservationTypeRequest) =>
    apiRequest('POST', at(scope, '/reservation-types'), { body, schema: ReservationType }),
  updateReservationType: (scope: Scope, id: string, body: UpdateReservationTypeRequest) =>
    apiRequest('PUT', at(scope, `/reservation-types/${encodeURIComponent(id)}`), { body, schema: ReservationType }),
  deleteReservationType: (scope: Scope, id: string) =>
    apiRequest('DELETE', at(scope, `/reservation-types/${encodeURIComponent(id)}`)),
  reorderReservationTypes: (scope: Scope, ids: string[]) =>
    apiRequest('PUT', at(scope, '/reservation-types/order'), { body: { ids }, schema: ReservationTypeList }),
  // ---- FEAT-015: Settings → Staff, permissions per staff member (DR-152) ----
  staff: (scope: Scope) => apiRequest('GET', at(scope, '/staff'), { schema: StaffList }),
  setStaffRole: (scope: Scope, membershipId: string, body: StaffRoleRequest) =>
    apiRequest('PUT', at(scope, `/staff/${encodeURIComponent(membershipId)}/role`), { body, schema: StaffMember }),
  setStaffPermissions: (scope: Scope, membershipId: string, body: StaffPermissionsRequest) =>
    apiRequest('PUT', at(scope, `/staff/${encodeURIComponent(membershipId)}/permissions`), {
      body,
      schema: StaffMember,
    }),
  // FEAT-024 P11 (DR-161 ah, c): access switch, a new PIN shown once, invite and delete.
  setStaffActive: (scope: Scope, membershipId: string, body: StaffActiveRequest) =>
    apiRequest('PUT', at(scope, `/staff/${encodeURIComponent(membershipId)}/active`), { body, schema: StaffMember }),
  newStaffPin: (scope: Scope, membershipId: string, body: StaffPinRequest) =>
    apiRequest('POST', at(scope, `/staff/${encodeURIComponent(membershipId)}/pin`), { body, schema: StaffPinResult }),
  inviteStaff: (organisationId: string, body: InviteRequest) =>
    apiRequest('POST', `${org(organisationId)}/users/invite`, { body, schema: Membership }),
  revokeMembership: (membershipId: string) => apiRequest('DELETE', `/memberships/${encodeURIComponent(membershipId)}`),
  // ---- FEAT-025 P1: gift cards and packages (DR-164, DR-169, DR-170) ----
  giftCardProducts: (scope: Scope) =>
    apiRequest('GET', at(scope, '/gift-card-products'), { schema: GiftCardProductList }),
  createGiftCardProduct: (scope: Scope, body: CreateGiftCardProductRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, '/gift-card-products'), {
      body,
      schema: GiftCardProduct,
      answers: GIFT_CARD_ANSWERS,
      ...keyed,
    }),
  updateGiftCardProduct: (scope: Scope, id: string, body: UpdateGiftCardProductRequest, keyed: Keyed = {}) =>
    apiRequest('PUT', at(scope, `/gift-card-products/${encodeURIComponent(id)}`), {
      body,
      schema: GiftCardProduct,
      answers: GIFT_CARD_ANSWERS,
      ...keyed,
    }),
  archiveGiftCardProduct: (scope: Scope, id: string, version: number) =>
    apiRequest('POST', at(scope, `/gift-card-products/${encodeURIComponent(id)}/archive`), {
      body: { version },
      schema: GiftCardProduct,
      answers: GIFT_CARD_ANSWERS,
    }),
  // DR-174 (h): this location's own reservation type for a shared package, when head office allows it.
  giftCardProductTypeLink: (scope: Scope, id: string) =>
    apiRequest('GET', at(scope, `/gift-card-products/${encodeURIComponent(id)}/reservation-type`), {
      schema: GiftCardProductTypeLink,
    }),
  updateGiftCardProductTypeLink: (scope: Scope, id: string, body: UpdateGiftCardProductTypeLinkRequest) =>
    apiRequest('PUT', at(scope, `/gift-card-products/${encodeURIComponent(id)}/reservation-type`), {
      body,
      schema: GiftCardProductTypeLink,
      answers: GIFT_CARD_ANSWERS,
    }),
  // DR-171 (d): HQ's shared products, for every location of the organisation.
  sharedGiftCardProducts: (organisationId: string) =>
    apiRequest('GET', `${org(organisationId)}/gift-card-products`, { schema: GiftCardProductList }),
  createSharedGiftCardProduct: (organisationId: string, body: CreateGiftCardProductRequest, keyed: Keyed = {}) =>
    apiRequest('POST', `${org(organisationId)}/gift-card-products`, {
      body,
      schema: GiftCardProduct,
      answers: GIFT_CARD_ANSWERS,
      ...keyed,
    }),
  updateSharedGiftCardProduct: (
    organisationId: string,
    id: string,
    body: UpdateGiftCardProductRequest,
    keyed: Keyed = {},
  ) =>
    apiRequest('PUT', `${org(organisationId)}/gift-card-products/${encodeURIComponent(id)}`, {
      body,
      schema: GiftCardProduct,
      answers: GIFT_CARD_ANSWERS,
      ...keyed,
    }),
  archiveSharedGiftCardProduct: (organisationId: string, id: string, version: number) =>
    apiRequest('POST', `${org(organisationId)}/gift-card-products/${encodeURIComponent(id)}/archive`, {
      body: { version },
      schema: GiftCardProduct,
      answers: GIFT_CARD_ANSWERS,
    }),
  giftCards: (scope: Scope, params: GiftCardListQuery = {}) =>
    apiRequest('GET', at(scope, `/gift-cards${query({ ...params })}`), { schema: GiftCardList }),
  giftCard: (scope: Scope, id: string) =>
    apiRequest('GET', at(scope, `/gift-cards/${encodeURIComponent(id)}`), { schema: GiftCardDetail }),
  /** The only answer with the code (shown once; register DR-168). */
  sellGiftCard: (scope: Scope, body: SellGiftCardRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, '/gift-cards'), { body, schema: SoldGiftCard, answers: GIFT_CARD_ANSWERS, ...keyed }),
  /** A POST: the code travels in the body, never in a URL. */
  /** By the typed code, or by the link token of the voucher QR (DR-171 f). */
  lookupGiftCard: (scope: Scope, body: LookupGiftCardRequest) =>
    apiRequest('POST', at(scope, '/gift-cards/lookup'), {
      body,
      schema: GiftCardDetail,
      answers: GIFT_CARD_ANSWERS,
    }),
  redeemGiftCard: (scope: Scope, id: string, body: RedeemGiftCardRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/gift-cards/${encodeURIComponent(id)}/redemptions`), {
      body,
      schema: GiftCardDetail,
      answers: GIFT_CARD_ANSWERS,
      ...keyed,
    }),
  reverseGiftCardEntry: (scope: Scope, id: string, body: ReverseGiftCardEntryRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/gift-cards/${encodeURIComponent(id)}/reversals`), {
      body,
      schema: GiftCardDetail,
      answers: GIFT_CARD_ANSWERS,
      ...keyed,
    }),
  extendGiftCard: (scope: Scope, id: string, body: ExtendGiftCardRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/gift-cards/${encodeURIComponent(id)}/extend`), {
      body,
      schema: GiftCardDetail,
      answers: GIFT_CARD_ANSWERS,
      ...keyed,
    }),
  cancelGiftCard: (scope: Scope, id: string, body: CancelGiftCardRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/gift-cards/${encodeURIComponent(id)}/cancel`), {
      body,
      schema: GiftCardDetail,
      answers: GIFT_CARD_ANSWERS,
      ...keyed,
    }),
  /** P2 (ADR 0020, Proposed): refund an unused card bought online; on success it is cancelled. */
  refundGiftCard: (scope: Scope, id: string, body: RefundGiftCardRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/gift-cards/${encodeURIComponent(id)}/refund`), {
      body,
      schema: GiftCardDetail,
      answers: GIFT_CARD_ANSWERS,
      ...keyed,
    }),
  /** P2: the location's online shop switch and own terms text, and whether the platform can take online sales at all. */
  giftCardShop: (scope: Scope) => apiRequest('GET', at(scope, '/gift-card-shop'), { schema: GiftCardShopSettings }),
  updateGiftCardShop: (scope: Scope, body: UpdateGiftCardShopRequest) =>
    apiRequest('PUT', at(scope, '/gift-card-shop'), { body, schema: GiftCardShopSettings }),
  releaseGiftCardClaim: (scope: Scope, id: string, claimId: string, version: number) =>
    apiRequest(
      'POST',
      at(scope, `/gift-cards/${encodeURIComponent(id)}/claims/${encodeURIComponent(claimId)}/release`),
      { body: { version }, schema: GiftCardDetail, answers: GIFT_CARD_ANSWERS },
    ),
  resendGiftCardVoucher: (scope: Scope, id: string) =>
    apiRequest('POST', at(scope, `/gift-cards/${encodeURIComponent(id)}/voucher-email`), {
      body: {},
      schema: GiftCardVoucherQueued,
      answers: GIFT_CARD_ANSWERS,
    }),
  giftCardVoucherPdf: (scope: Scope, id: string) =>
    apiDownload(at(scope, `/gift-cards/${encodeURIComponent(id)}/voucher.pdf`)),
  reservationGiftCard: (scope: Scope, reservationId: string) =>
    apiRequest('GET', at(scope, `/reservations/${encodeURIComponent(reservationId)}/gift-card`), {
      schema: ReservationGiftCardLine,
    }),
  // ---- block B32: Booking Experiences (FEAT-007; DR-95) ----
  bookingExperiences: (scope: Scope) =>
    apiRequest('GET', at(scope, '/booking-experiences'), { schema: BookingExperienceList }),
  createBookingExperience: (scope: Scope, body: CreateBookingExperienceRequest) =>
    apiRequest('POST', at(scope, '/booking-experiences'), { body, schema: BookingExperience }),
  updateBookingExperience: (scope: Scope, id: string, body: UpdateBookingExperienceRequest) =>
    apiRequest('PUT', at(scope, `/booking-experiences/${encodeURIComponent(id)}`), { body, schema: BookingExperience }),
  setBookingExperienceStatus: (scope: Scope, id: string, status: 'activate' | 'pause', version: number) =>
    apiRequest('POST', at(scope, `/booking-experiences/${encodeURIComponent(id)}/${status}`), {
      body: { version },
      schema: BookingExperience,
    }),
  deleteBookingExperience: (scope: Scope, id: string) =>
    apiRequest('DELETE', at(scope, `/booking-experiences/${encodeURIComponent(id)}`)),
  /** Records everything still open of the reward as issued (reservation.service). */
  redeemReward: (scope: Scope, id: string, version: number) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/redemptions`), {
      body: { version },
      schema: Reservation,
    }),
  /** Corrects an issued reward: reversed with a reason, never deleted (reservation.modify). */
  reverseRedemption: (scope: Scope, id: string, redemptionId: string, body: { version: number; reason: string }) =>
    apiRequest(
      'POST',
      at(scope, `/reservations/${encodeURIComponent(id)}/redemptions/${encodeURIComponent(redemptionId)}/reverse`),
      { body, schema: Reservation },
    ),
  // The settings of blocks B09–B12, first given screens in block B22a.
  location: (scope: Scope) =>
    apiRequest('GET', `${org(scope.organisationId)}/locations/${encodeURIComponent(scope.locationId)}`, {
      schema: Location,
    }),
  // ---- FEAT-014 item 4, FEAT-017: the Today screen (DR-144, DR-154) ----
  today: (scope: Scope, date: string) =>
    apiRequest('GET', at(scope, `/today${query({ date })}`), { schema: TodayOverview }),
  /** FEAT-017 item 3: the phone Bookings day strip — fourteen days from `from`. */
  dayStrip: (scope: Scope, from: string) =>
    apiRequest('GET', at(scope, `/day-strip${query({ from })}`), { schema: DayStrip }),
  // FEAT-017, FEAT-014 item 7: Messages (DR-145, DR-155).
  conversations: (scope: Scope) => apiRequest('GET', at(scope, '/messages'), { schema: ConversationList }),
  conversation: (scope: Scope, guestId: string) =>
    apiRequest('GET', at(scope, `/messages/${encodeURIComponent(guestId)}`), { schema: ConversationThread }),
  markConversationRead: (scope: Scope, guestId: string) =>
    apiRequest('POST', at(scope, `/messages/${encodeURIComponent(guestId)}/read`), {
      body: {},
      schema: ConversationThread,
    }),
  /** FEAT-024 P12: archive the conversation until the guest writes again (guest.modify). */
  archiveConversation: (scope: Scope, guestId: string) =>
    apiRequest('POST', at(scope, `/messages/${encodeURIComponent(guestId)}/archive`), { body: {} }),
  replyToGuest: (scope: Scope, guestId: string, body: string) =>
    apiRequest('POST', at(scope, `/messages/${encodeURIComponent(guestId)}/reply`), {
      body: { body },
      schema: ConversationThread,
    }),
  // ---- block B21a: reports (register DR-88) ----
  /** The location's report over business dates from–to (report.read). */
  locationReport: (scope: Scope, from: string, to: string) =>
    apiRequest('GET', at(scope, `/reports/summary${query({ from, to })}`), { schema: LocationReport }),
  /** FEAT-039 (DR-199): the booking analysis of the widget attempts (report.read). */
  locationBookingAnalysis: (
    scope: Scope,
    filter: { from: string; to: string; partySize?: string; weekday?: string; period?: string; device?: string },
  ) => apiRequest('GET', at(scope, `/reports/booking-analysis${query(filter)}`), { schema: BookingAnalysis }),
  /** Every location side by side (report.read at organisation scope). */
  organisationReport: (organisationId: string, from: string, to: string) =>
    apiRequest('GET', `${org(organisationId)}/reports/summary${query({ from, to })}`, { schema: OrganisationReport }),
  /** FEAT-025 item 12: gift cards and the outstanding liability of the location (report.read + giftcard.read). */
  giftCardReport: (scope: Scope, from: string, to: string) =>
    apiRequest('GET', at(scope, `/reports/gift-cards${query({ from, to })}`), { schema: GiftCardReport }),
  /** The same for the whole organisation, with each location (both permissions organisation-wide). */
  organisationGiftCardReport: (organisationId: string, from: string, to: string) =>
    apiRequest('GET', `${org(organisationId)}/reports/gift-cards${query({ from, to })}`, { schema: GiftCardReport }),
  /** Bookings per reservation type (block B29; at most 90 days). */
  reservationTypeCounts: (scope: Scope, from: string, to: string) =>
    apiRequest('GET', at(scope, `/reports/reservation-types${query({ from, to })}`), { schema: ReservationTypeCounts }),
  /** Booking Experiences shown, chosen, booked and issued (block B32; at most 92 days). */
  bookingExperienceReport: (scope: Scope, from: string, to: string) =>
    apiRequest('GET', at(scope, `/reports/booking-experiences${query({ from, to })}`), { schema: ExperienceReport }),
  // ---- block B33: Google Reservations, phase 1 (FEAT-009; settings.modify, the report report.read) ----
  googleIntegration: (scope: Scope) =>
    apiRequest('GET', at(scope, '/integrations/google'), { schema: GoogleIntegration }),
  updateGoogleIntegration: (scope: Scope, body: UpdateGoogleIntegrationRequest) =>
    apiRequest('PATCH', at(scope, '/integrations/google'), { body, schema: GoogleIntegration }),
  checkGoogleLink: (scope: Scope) =>
    apiRequest('POST', at(scope, '/integrations/google/reachability'), { schema: GoogleIntegration }),
  googleChannelReport: (scope: Scope, from: string, to: string) =>
    apiRequest('GET', at(scope, `/reports/channels${query({ source: 'google', from, to })}`), {
      schema: ChannelReport,
    }),
  // ---- block B21b: optimizer KPIs and predictions (register DR-88 c, DR-89) ----
  /** The table planner's figures over business dates from–to (report.read; OPT-010). */
  optimizerKpis: (scope: Scope, from: string, to: string) =>
    apiRequest('GET', at(scope, `/reports/optimizer${query({ from, to })}`), { schema: OptimizerKpis }),
  /** The watcher (FEAT-037; DR-197): read-only advice on tables and their rules for business dates from–to (report.read). */
  locationAdvice: (scope: Scope, from: string, to: string) =>
    apiRequest('GET', at(scope, `/reports/advice${query({ from, to })}`), { schema: LocationAdvice }),
  locationAdviceSummary: (scope: Scope, from: string, to: string, locale: string) =>
    apiRequest('GET', at(scope, `/reports/advice/summary${query({ from, to, locale })}`), { schema: AdviceSummary }),
  /** Advisory predictions for one business date (prediction.read; PRED-001..005). */
  predictions: (scope: Scope, date: string, kind?: PredictionKind) =>
    apiRequest('GET', at(scope, `/predictions${query({ date, kind })}`), { schema: Predictions }),
  // ---- block B30: reservation attachments (FEAT-005; register DR-91) ----
  attachments: (scope: Scope, reservationId: string) =>
    apiRequest('GET', at(scope, `/reservations/${encodeURIComponent(reservationId)}/attachments`), {
      schema: AttachmentList,
    }),
  /** The raw bytes of a file or a pasted screenshot; the server decides the type from the content. */
  uploadAttachment: (scope: Scope, reservationId: string, file: Blob, filename?: string) =>
    apiUpload(
      at(scope, `/reservations/${encodeURIComponent(reservationId)}/attachments${query({ filename })}`),
      file,
      AttachmentUploadResult,
    ),
  /** A 5-minute link to open a clean file (audited as a view). */
  attachmentLink: (scope: Scope, attachmentId: string) =>
    apiRequest('GET', at(scope, `/attachments/${encodeURIComponent(attachmentId)}/link`), { schema: AttachmentLink }),
  deleteAttachment: (scope: Scope, attachmentId: string) =>
    apiRequest('DELETE', at(scope, `/attachments/${encodeURIComponent(attachmentId)}`)),
  // ---- FEAT-014 item 6: Guests, with New guest (DR-145) ----
  guests: (organisationId: string, filter: { q?: string; cursor?: string; locationId?: string; tag?: string }) =>
    apiRequest(
      'GET',
      `${org(organisationId)}/guests${query({ q: filter.q, cursor: filter.cursor, locationId: filter.locationId, tag: filter.tag })}`,
      { schema: GuestPage },
    ),
  /** FEAT-024 P6: the profile editor saves the full set of editable fields with the version. */
  updateGuest: (organisationId: string, guestId: string, body: UpdateGuestRequest, keyed: Keyed = {}) =>
    apiRequest('PUT', `${org(organisationId)}/guests/${encodeURIComponent(guestId)}`, {
      body,
      schema: Guest,
      ...keyed,
    }),
  /** FEAT-024 P6 (DR-161 e): "Delete" anonymises. */
  anonymiseGuest: (organisationId: string, guestId: string, body: AnonymiseGuestRequest) =>
    apiRequest('POST', `${org(organisationId)}/guests/${encodeURIComponent(guestId)}/anonymise`, { body }),
  guestReservations: (scope: Scope, guestId: string) =>
    apiRequest('GET', at(scope, `/reservations/guest/${encodeURIComponent(guestId)}`), { schema: ReservationList }),
  createGuest: (organisationId: string, body: CreateGuestRequest, keyed: Keyed = {}) =>
    apiRequest('POST', `${org(organisationId)}/guests`, { body, schema: Guest, ...keyed }),
  // ---- block B31: invoice details saved on the guest (FEAT-006 P4; register DR-93) ----
  guest: (organisationId: string, guestId: string) =>
    apiRequest('GET', `${org(organisationId)}/guests/${encodeURIComponent(guestId)}`, { schema: Guest }),
  saveGuestInvoiceDetails: (organisationId: string, guestId: string, body: GuestInvoiceDetailsRequest) =>
    apiRequest('PUT', `${org(organisationId)}/guests/${encodeURIComponent(guestId)}/invoice-details`, {
      body,
      schema: Guest,
    }),
  // ---- block B22c: HQ (register DR-75) ----
  createLocation: (organisationId: string, body: CreateLocationRequest, keyed: Keyed = {}) =>
    apiRequest('POST', `${org(organisationId)}/locations`, { body, schema: Location, ...keyed }),
  hqDay: (organisationId: string, businessDate: string) =>
    apiRequest('GET', `${org(organisationId)}/reservations${query({ businessDate })}`, { schema: HqDay }),
  hqWeek: (organisationId: string, from: string) =>
    apiRequest('GET', `${org(organisationId)}/reservations/week${query({ from })}`, { schema: HqWeek }),
  siblingLinks: (organisationId: string) =>
    apiRequest('GET', `${org(organisationId)}/sibling-links`, { schema: SiblingLinks }),
  saveSiblingLinks: (organisationId: string, body: UpdateSiblingLinksRequest) =>
    apiRequest('PUT', `${org(organisationId)}/sibling-links`, { body, schema: SiblingLinks }),
  updateLocation: (scope: Scope, body: UpdateLocationRequest) =>
    apiRequest('PUT', `${org(scope.organisationId)}/locations/${encodeURIComponent(scope.locationId)}`, {
      body,
      schema: Location,
    }),
  services: (scope: Scope) => apiRequest('GET', at(scope, '/services'), { schema: ServiceList }),
  createService: (scope: Scope, body: CreateServiceRequest) =>
    apiRequest('POST', at(scope, '/services'), { body, schema: Service }),
  updateService: (scope: Scope, id: string, body: UpdateServiceRequest) =>
    apiRequest('PUT', at(scope, `/services/${encodeURIComponent(id)}`), { body, schema: Service }),
  serviceExceptions: (scope: Scope) =>
    apiRequest('GET', at(scope, '/service-exceptions'), { schema: ServiceExceptionList }),
  createServiceException: (scope: Scope, body: CreateServiceExceptionRequest) =>
    apiRequest('POST', at(scope, '/service-exceptions'), { body, schema: ServiceException }),
  updateServiceException: (scope: Scope, id: string, body: UpdateServiceExceptionRequest) =>
    apiRequest('PUT', at(scope, `/service-exceptions/${encodeURIComponent(id)}`), { body, schema: ServiceException }),
  serviceSettings: (scope: Scope) => apiRequest('GET', at(scope, '/service-settings'), { schema: ServiceSettings }),
  updateServiceSettings: (scope: Scope, body: UpdateServiceSettingsRequest) =>
    apiRequest('PUT', at(scope, '/service-settings'), { body, schema: ServiceSettings }),
  capacitySettings: (scope: Scope) => apiRequest('GET', at(scope, '/capacity-settings'), { schema: CapacitySettings }),
  updateCapacitySettings: (scope: Scope, body: UpdateCapacitySettingsRequest) =>
    apiRequest('PUT', at(scope, '/capacity-settings'), { body, schema: CapacitySettings }),
  zones: (scope: Scope) => apiRequest('GET', at(scope, '/zones'), { schema: ZoneList }),
  createZone: (scope: Scope, body: CreateZoneRequest) =>
    apiRequest('POST', at(scope, '/zones'), { body, schema: Zone }),
  updateZone: (scope: Scope, id: string, body: UpdateZoneRequest) =>
    apiRequest('PUT', at(scope, `/zones/${encodeURIComponent(id)}`), { body, schema: Zone }),
  deleteZone: (scope: Scope, id: string) => apiRequest('DELETE', at(scope, `/zones/${encodeURIComponent(id)}`)),
  /** The zone's overbooking margin, 0–30 % (block B12; capacity.modify). */
  updateZoneOverbooking: (scope: Scope, id: string, body: UpdateZoneOverbookingRequest) =>
    apiRequest('PUT', at(scope, `/zones/${encodeURIComponent(id)}/overbooking`), { body, schema: Zone }),
  /** DR-191 (T): table blocks (settings.modify); each change is audited by the server. */
  tableBlocks: (scope: Scope, params: { from?: string; to?: string } = {}) =>
    apiRequest('GET', at(scope, `/table-blocks${query(params)}`), { schema: TableBlockList }),
  createTableBlock: (scope: Scope, body: CreateTableBlockRequest) =>
    apiRequest('POST', at(scope, '/table-blocks'), { body, schema: TableBlock }),
  updateTableBlock: (scope: Scope, id: string, body: UpdateTableBlockRequest) =>
    apiRequest('PUT', at(scope, `/table-blocks/${encodeURIComponent(id)}`), { body, schema: TableBlock }),
  deleteTableBlock: (scope: Scope, id: string) =>
    apiRequest('DELETE', at(scope, `/table-blocks/${encodeURIComponent(id)}`)),
  // ---- FEAT-013: zone order, removal with relocation, undo (DR-137, DR-140, DR-153) ----
  reorderZones: (scope: Scope, ids: string[]) =>
    apiRequest('PUT', at(scope, '/zones/order'), { body: { ids }, schema: ZoneList }),
  zoneRemovalImpact: (scope: Scope, id: string) =>
    apiRequest('GET', at(scope, `/zones/${encodeURIComponent(id)}/removal`), { schema: ZoneRemovalImpact }),
  removeZone: (scope: Scope, id: string, version: number) =>
    apiRequest('POST', at(scope, `/zones/${encodeURIComponent(id)}/removal`), {
      body: { version },
      schema: ZoneRemovalResult,
    }),
  undoZoneRemoval: (scope: Scope, removalId: string) =>
    apiRequest('POST', at(scope, `/zone-removals/${encodeURIComponent(removalId)}/undo`), {
      body: {},
      schema: ZoneRemovalUndoResult,
    }),
  tables: (scope: Scope) => apiRequest('GET', at(scope, '/tables'), { schema: TableList }),
  createTable: (scope: Scope, body: CreateTableRequest) =>
    apiRequest('POST', at(scope, '/tables'), { body, schema: Table }),
  updateTable: (scope: Scope, id: string, body: UpdateTableRequest) =>
    apiRequest('PUT', at(scope, `/tables/${encodeURIComponent(id)}`), { body, schema: Table }),
  deleteTable: (scope: Scope, id: string) => apiRequest('DELETE', at(scope, `/tables/${encodeURIComponent(id)}`)),
  // ---- FEAT-024 P8: table combinations (API of block B11) ----
  combinations: (scope: Scope) => apiRequest('GET', at(scope, '/table-combinations'), { schema: CombinationList }),
  createCombination: (scope: Scope, body: CreateCombinationRequest) =>
    apiRequest('POST', at(scope, '/table-combinations'), { body, schema: Combination }),
  updateCombination: (scope: Scope, id: string, body: UpdateCombinationRequest) =>
    apiRequest('PUT', at(scope, `/table-combinations/${encodeURIComponent(id)}`), { body, schema: Combination }),
  deleteCombination: (scope: Scope, id: string) =>
    apiRequest('DELETE', at(scope, `/table-combinations/${encodeURIComponent(id)}`)),

  waitlist: (scope: Scope, businessDate: string) =>
    apiRequest('GET', at(scope, `/waitlist${query({ businessDate })}`), { schema: WaitlistList }),
  addToWaitlist: (scope: Scope, body: CreateWaitlistEntryRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, '/waitlist'), { body, schema: WaitlistEntry, ...keyed }),
  updateWaitlistEntry: (scope: Scope, id: string, body: UpdateWaitlistEntryRequest, keyed: Keyed = {}) =>
    apiRequest('PATCH', at(scope, `/waitlist/${encodeURIComponent(id)}`), { body, schema: WaitlistEntry, ...keyed }),
  offerWaitlist: (scope: Scope, id: string, body: WaitlistOfferRequest) =>
    apiRequest('POST', at(scope, `/waitlist/${encodeURIComponent(id)}/offer`), { body, schema: WaitlistEntry }),
  answerWaitlist: (scope: Scope, id: string, body: WaitlistAnswerRequest) =>
    apiRequest('POST', at(scope, `/waitlist/${encodeURIComponent(id)}/answer`), { body, schema: WaitlistResult }),
  convertWaitlist: (scope: Scope, id: string, body: WaitlistConvertRequest) =>
    apiRequest('POST', at(scope, `/waitlist/${encodeURIComponent(id)}/convert`), { body, schema: WaitlistResult }),
  removeFromWaitlist: (scope: Scope, id: string) =>
    apiRequest('POST', at(scope, `/waitlist/${encodeURIComponent(id)}/remove`), { body: {}, schema: WaitlistEntry }),

  // ---- block B23: import — upload, analysis and mapping (AIMIG-001..004; DR-101) ----
  imports: (scope: Scope) => apiRequest('GET', at(scope, '/imports'), { schema: ImportJobList }),
  importJob: (scope: Scope, id: string) =>
    apiRequest('GET', at(scope, `/imports/${encodeURIComponent(id)}`), { schema: ImportJob }),
  /** Every file goes as octet-stream: the server decides the format by its bytes. */
  uploadImport: (
    scope: Scope,
    file: Blob,
    filename?: string,
    batch: { batchId?: string; group?: boolean; serviceList?: 'zenchef' } = {},
  ) =>
    apiUpload(
      at(
        scope,
        `/imports${query({ filename, batchId: batch.batchId, group: batch.group ? 'true' : undefined, serviceList: batch.serviceList })}`,
      ),
      file,
      ImportJob,
    ),
  /** FEAT-027 (DR-178 b): the person allows this document to be read by the AI layer, once. */
  extractImport: (scope: Scope, id: string, version: number, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/imports/${encodeURIComponent(id)}/extract`), {
      body: { version, consent: true },
      schema: ImportJob,
      ...keyed,
    }),
  /** FEAT-027: stop an import before its commit. */
  cancelImport: (scope: Scope, id: string, version: number, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/imports/${encodeURIComponent(id)}/cancel`), {
      body: { version },
      schema: ImportJob,
      ...keyed,
    }),
  /** FEAT-027 (DR-178 d): the services the import would take over their limit. */
  importOverbooking: (scope: Scope, id: string) =>
    apiRequest('GET', at(scope, `/imports/${encodeURIComponent(id)}/overbooking`), { schema: ImportOverbooking }),
  analyzeImport: (scope: Scope, id: string, version: number, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/imports/${encodeURIComponent(id)}/analyze`), {
      body: { version },
      schema: ImportJob,
      ...keyed,
    }),
  mapImport: (scope: Scope, id: string, body: MapImportRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/imports/${encodeURIComponent(id)}/map`), { body, schema: ImportJob, ...keyed }),
  /** Block B24: queue the dry run (dietary values need import.dietary). */
  dryRunImport: (
    scope: Scope,
    id: string,
    body: {
      version: number;
      occupancy?: OccupancyChoice;
      dietary?: DietaryPermission | null;
      types?: ImportTypeChoice | null;
    },
    keyed: Keyed = {},
  ) =>
    apiRequest('POST', at(scope, `/imports/${encodeURIComponent(id)}/dry-run`), { body, schema: ImportJob, ...keyed }),
  importExceptions: (
    scope: Scope,
    id: string,
    params: { cause?: ExceptionCause; after?: number; limit?: number } = {},
  ) =>
    apiRequest(
      'GET',
      at(
        scope,
        `/imports/${encodeURIComponent(id)}/exceptions${query({
          cause: params.cause,
          after: params.after?.toString(),
          limit: params.limit?.toString(),
        })}`,
      ),
      {
        schema: ImportExceptions,
      },
    ),
  resolveImport: (scope: Scope, id: string, body: ResolveImportRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/imports/${encodeURIComponent(id)}/resolve`), { body, schema: ImportJob, ...keyed }),
  // ---- block B25: commit, resume, rollback and the report (AIMIG-010..013; DR-103) ----
  commitImport: (scope: Scope, id: string, body: CommitImportRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/imports/${encodeURIComponent(id)}/commit`), { body, schema: ImportJob, ...keyed }),
  resumeImport: (scope: Scope, id: string, version: number, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/imports/${encodeURIComponent(id)}/resume`), {
      body: { version },
      schema: ImportJob,
      ...keyed,
    }),
  rollbackImport: (scope: Scope, id: string, body: RollbackImportRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/imports/${encodeURIComponent(id)}/rollback`), { body, schema: ImportJob, ...keyed }),
  /** The report as CSV (every row, codes only). */
  importReportCsv: (scope: Scope, id: string) =>
    apiDownload(at(scope, `/imports/${encodeURIComponent(id)}/report${query({ format: 'csv' })}`)),
  // ---- FEAT-026 P1: e-mail campaigns (DR-165, DR-166, DR-175) ----
  marketingAudiences: (scope: Scope) =>
    apiRequest('GET', at(scope, '/marketing/audiences'), { schema: MarketingAudienceList }),
  createMarketingAudience: (scope: Scope, body: CreateMarketingAudienceRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, '/marketing/audiences'), {
      body,
      schema: MarketingAudience,
      answers: MARKETING_ANSWERS,
      ...keyed,
    }),
  updateMarketingAudience: (scope: Scope, id: string, body: UpdateMarketingAudienceRequest, keyed: Keyed = {}) =>
    apiRequest('PUT', at(scope, `/marketing/audiences/${encodeURIComponent(id)}`), {
      body,
      schema: MarketingAudience,
      ...keyed,
    }),
  archiveMarketingAudience: (scope: Scope, id: string, version: number) =>
    apiRequest('POST', at(scope, `/marketing/audiences/${encodeURIComponent(id)}/archive`), {
      body: { version },
      schema: MarketingAudience,
    }),
  /** The live count; a POST because the filters are a body, but it changes nothing. */
  previewMarketingAudience: (scope: Scope, filters: MarketingAudienceFilters, channel: MarketingChannel = 'email') =>
    apiRequest('POST', at(scope, '/marketing/audiences/preview'), {
      body: { filters, channel },
      schema: MarketingAudiencePreview,
    }),
  marketingCampaigns: (scope: Scope) =>
    apiRequest('GET', at(scope, '/marketing/campaigns'), { schema: MarketingCampaignList }),
  marketingCampaign: (scope: Scope, id: string) =>
    apiRequest('GET', at(scope, `/marketing/campaigns/${encodeURIComponent(id)}`), { schema: MarketingCampaign }),
  createMarketingCampaign: (scope: Scope, body: CreateMarketingCampaignRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, '/marketing/campaigns'), { body, schema: MarketingCampaign, ...keyed }),
  updateMarketingCampaign: (scope: Scope, id: string, body: UpdateMarketingCampaignRequest, keyed: Keyed = {}) =>
    apiRequest('PUT', at(scope, `/marketing/campaigns/${encodeURIComponent(id)}`), {
      body,
      schema: MarketingCampaign,
      answers: MARKETING_ANSWERS,
      ...keyed,
    }),
  marketingPreview: (scope: Scope, id: string, language?: string) =>
    apiRequest('GET', at(scope, `/marketing/campaigns/${encodeURIComponent(id)}/preview${query({ language })}`), {
      schema: MarketingPreview,
    }),
  testMarketingCampaign: (scope: Scope, id: string, language: string) =>
    apiRequest('POST', at(scope, `/marketing/campaigns/${encodeURIComponent(id)}/test`), {
      body: { language },
      schema: MarketingTestQueued,
      answers: MARKETING_ANSWERS,
    }),
  scheduleMarketingCampaign: (scope: Scope, id: string, body: MarketingScheduleRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, `/marketing/campaigns/${encodeURIComponent(id)}/schedule`), {
      body,
      schema: MarketingCampaign,
      answers: MARKETING_ANSWERS,
      ...keyed,
    }),
  approveMarketingCampaign: (scope: Scope, id: string, version: number) =>
    apiRequest('POST', at(scope, `/marketing/campaigns/${encodeURIComponent(id)}/approve`), {
      body: { version },
      schema: MarketingCampaign,
      answers: MARKETING_ANSWERS,
    }),
  cancelMarketingCampaign: (scope: Scope, id: string, version: number) =>
    apiRequest('POST', at(scope, `/marketing/campaigns/${encodeURIComponent(id)}/cancel`), {
      body: { version },
      schema: MarketingCampaign,
      answers: MARKETING_ANSWERS,
    }),
  marketingResults: (scope: Scope, id: string) =>
    apiRequest('GET', at(scope, `/marketing/campaigns/${encodeURIComponent(id)}/results`), {
      schema: MarketingResults,
    }),
  // FEAT-026 P3 (DR-177): the location's automations.
  marketingAutomations: (scope: Scope) =>
    apiRequest('GET', at(scope, '/marketing/automations'), { schema: MarketingAutomationList }),
  updateMarketingAutomation: (
    scope: Scope,
    kind: MarketingAutomationKind,
    body: UpdateMarketingAutomationRequest,
    keyed: Keyed = {},
  ) =>
    apiRequest('PUT', at(scope, `/marketing/automations/${kind}`), {
      body,
      schema: MarketingAutomation,
      answers: MARKETING_ANSWERS,
      ...keyed,
    }),
  switchMarketingAutomation: (
    scope: Scope,
    kind: MarketingAutomationKind,
    action: 'enable' | 'approve' | 'disable',
    version: number,
  ) =>
    apiRequest('POST', at(scope, `/marketing/automations/${kind}/${action}`), {
      body: { version },
      schema: MarketingAutomation,
      answers: MARKETING_ANSWERS,
    }),
  marketingAutomationPreview: (
    scope: Scope,
    kind: MarketingAutomationKind,
    language: string,
    channel: MarketingChannel,
  ) =>
    apiRequest('GET', at(scope, `/marketing/automations/${kind}/preview${query({ language, channel })}`), {
      schema: MarketingPreview,
    }),
  marketingAutomationResults: (scope: Scope, kind: MarketingAutomationKind) =>
    apiRequest('GET', at(scope, `/marketing/automations/${kind}/results`), { schema: MarketingResults }),
  marketingImages: (scope: Scope) => apiRequest('GET', at(scope, '/marketing/images'), { schema: WidgetAssetList }),
  uploadMarketingImage: (scope: Scope, file: Blob) =>
    apiUpload(at(scope, '/marketing/images'), file, WidgetAssetUploadResult),
  /** FEAT-026 P2 (DR-176): the location's SMS budget, use this month, price and the own test number. */
  marketingSms: (scope: Scope) => apiRequest('GET', at(scope, '/marketing/sms'), { schema: MarketingSmsSettings }),
  updateMarketingSmsBudget: (scope: Scope, body: UpdateMarketingSmsSettingsRequest, keyed: Keyed = {}) =>
    apiRequest('PUT', at(scope, '/marketing/sms'), { body, schema: MarketingSmsSettings, ...keyed }),
  updateMarketingTestNumber: (scope: Scope, phone: string | null, keyed: Keyed = {}) =>
    apiRequest('PUT', at(scope, '/marketing/sms/test-number'), {
      body: { phone },
      schema: MarketingSmsSettings,
      ...keyed,
    }),
  /** The sender as the composer shows it at this location (marketing.read). */
  locationMarketingSettings: (scope: Scope) =>
    apiRequest('GET', at(scope, '/marketing/settings'), { schema: MarketingSettings }),
  marketingSettings: (organisationId: string) =>
    apiRequest('GET', `${org(organisationId)}/marketing/settings`, { schema: MarketingSettings }),
  updateMarketingSettings: (organisationId: string, body: UpdateMarketingSettingsRequest, keyed: Keyed = {}) =>
    apiRequest('PUT', `${org(organisationId)}/marketing/settings`, {
      body,
      schema: MarketingSettings,
      answers: MARKETING_ANSWERS,
      ...keyed,
    }),
  verifyMarketingSender: (organisationId: string, version: number) =>
    apiRequest('POST', `${org(organisationId)}/marketing/settings/verify`, {
      body: { version },
      schema: MarketingSettings,
      answers: MARKETING_ANSWERS,
    }),
};
import { EmailCodeChallenge } from '@guestit/contracts';
