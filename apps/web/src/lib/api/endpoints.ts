import {
  type AcceptInvitationRequest,
  DeviceStaffList,
  type Locale,
  LocationList,
  Me,
  SessionList,
  SessionResponse,
  TrustedDevice,
  type TrustDeviceRequest,
} from '@guestit/contracts';
import { apiRequest } from './client';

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
};
