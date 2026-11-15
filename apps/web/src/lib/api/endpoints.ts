import {
  type AcceptInvitationRequest,
  AuditPage,
  type CancelReservationRequest,
  type ConfirmRequestRequest,
  type CreateReservationRequest,
  type CreateWaitlistEntryRequest,
  DeviceStaffList,
  FeasibleList,
  Floor,
  OperationalDay,
  Reservation,
  ReservationList,
  ReservationResult,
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
} from '@guestit/contracts';
import { apiRequest } from './client';

/** One location of one organisation: every reservation route lives under it. */
export interface Scope {
  organisationId: string;
  locationId: string;
}

const at = (scope: Scope, suffix: string) =>
  `/orgs/${encodeURIComponent(scope.organisationId)}/locations/${encodeURIComponent(scope.locationId)}${suffix}`;
const query = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) search.set(key, value);
  const text = search.toString();
  return text ? `?${text}` : '';
};
/** A change with the Idempotency-Key of its submit (see useSubmitKey). */
type Keyed = { idempotencyKey?: string };

/** One function per API route the staff app uses (blocks B05, B06, B16). */
export const api = {
  login: (email: string, password: string) =>
    apiRequest('POST', '/auth/login', { body: { email, password }, schema: SessionResponse, anonymous: true }),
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
  stepUp: (password: string) => apiRequest('POST', '/auth/step-up', { body: { password }, schema: SessionResponse }),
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
  floor: (scope: Scope, date: string) => apiRequest('GET', at(scope, `/floor${query({ date })}`), { schema: Floor }),
  reservations: (scope: Scope, businessDate: string) =>
    apiRequest('GET', at(scope, `/reservations${query({ businessDate })}`), { schema: ReservationList }),
  createReservation: (scope: Scope, body: CreateReservationRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, '/reservations'), { body, schema: ReservationResult, ...keyed }),
  updateReservation: (scope: Scope, id: string, body: UpdateReservationRequest, keyed: Keyed = {}) =>
    apiRequest('PATCH', at(scope, `/reservations/${encodeURIComponent(id)}`), {
      body,
      schema: ReservationResult,
      ...keyed,
    }),
  cancelReservation: (scope: Scope, id: string, body: CancelReservationRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/cancel`), { body, schema: Reservation }),
  noShow: (scope: Scope, id: string, body: CancelReservationRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/no-show`), { body, schema: Reservation }),
  restoreReservation: (scope: Scope, id: string, body: CancelReservationRequest) =>
    apiRequest('POST', at(scope, `/reservations/${encodeURIComponent(id)}/restore`), {
      body,
      schema: ReservationResult,
    }),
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
  /** The seats the engine accepts for one reservation, best first (read only). */
  feasible: (scope: Scope, reservationId: string) =>
    apiRequest('POST', at(scope, '/assignments/feasible'), { body: { reservationId }, schema: FeasibleList }),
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
  walkInOptions: (scope: Scope, partySize: number) =>
    apiRequest('GET', at(scope, `/walk-ins/options${query({ partySize: String(partySize) })}`), {
      schema: WalkInOptions,
    }),
  createWalkIn: (scope: Scope, body: WalkInRequest, keyed: Keyed = {}) =>
    apiRequest('POST', at(scope, '/walk-ins'), { body, schema: ReservationResult, ...keyed }),
  /** The history of one reservation (AUDIT-003; audit.read): its events since it was created. */
  reservationHistory: (scope: Scope, id: string, from: string) =>
    apiRequest(
      'GET',
      `/orgs/${encodeURIComponent(scope.organisationId)}/audit${query({
        entity: id,
        locationId: scope.locationId,
        from,
        limit: '200',
      })}`,
      { schema: AuditPage },
    ),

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
};
