import { TodayPage } from '../features/today/TodayPage';
import { GuestsPage } from '../features/guests/GuestsPage';
import { MessagesPage } from '../features/messages/MessagesPage';
import { GiftCardsPage } from '../features/gift-cards/GiftCardsPage';
import { MarketingPage } from '../features/marketing/MarketingPage';
import { Navigate, Outlet, type RouteObject } from 'react-router';
import { AccountPage } from '../features/account/AccountPage';
import { AdminLayout } from '../features/admin/AdminLayout';
import { LinksPage } from '../features/admin/LinksPage';
import { OrganisationsPage } from '../features/admin/OrganisationsPage';
import { ImportsPage } from '../features/admin/ImportsPage';
import { PosPage } from '../features/admin/PosPage';
import { PaymentsPage } from '../features/admin/PaymentsPage';
import { SmsUsagePage } from '../features/admin/SmsUsagePage';
import { SupportAccessPage } from '../features/admin/SupportAccessPage';
import { AssignPage } from '../features/assignments/AssignPage';
import { HqReportsPage } from '../features/reports/HqReportsPage';
import { ReportsPage } from '../features/reports/ReportsPage';
import { FloorPage } from '../features/assignments/FloorPage';
import { HqLocationsPage } from '../features/hq/HqLocationsPage';
import { HqOverviewPage } from '../features/hq/HqOverviewPage';
import { HqSiblingsPage } from '../features/hq/HqSiblingsPage';
import { AcceptInvitationPage } from '../features/auth/AcceptInvitationPage';
import { ForgotPasswordPage } from '../features/auth/ForgotPasswordPage';
import { SignUpPage } from '../features/signup/SignUpPage';
import { VerifyRegistrationPage } from '../features/signup/VerifyRegistrationPage';
import { PinSwitchPage } from '../features/auth/PinSwitchPage';
import { ResetPasswordPage } from '../features/auth/ResetPasswordPage';
import { SignInPage } from '../features/auth/SignInPage';
import { LocationSelectPage } from '../features/locations/LocationSelectPage';
import { ServiceListImportPage } from '../features/import/ServiceListImportPage';
import { BookingsRoute } from '../features/reservations/BookingsRoute';
import { SettingsPage } from '../features/settings/SettingsPage';
import { AreaPlaceholder, NotFoundPage } from '../features/system/NotFoundPage';
import { WaitlistPage } from '../features/waitlist/WaitlistPage';
import { RequireSession } from '../lib/session/RequireSession';
import { LocationGate } from './LocationContext';
import { RootRedirect } from './RootRedirect';
import { StaffLayout } from './StaffLayout';

/**
 * The staff app's routes (block B16; the reservations and waitlist screens of block B17; the work list and
 * floor overview of block B18; the settings screens of block B22a; the Guestit Admin console of blocks B27a and B27b). Public: sign-in, forgot and reset
 * password, accept invitation, PIN switch, sign-up and its verification link. Everything else needs a session
 * (acceptance 1) and, under /l/:locationId, a membership at that location
 * (acceptance 4).
 */
export const routes: RouteObject[] = [
  { path: '/', element: <RootRedirect /> },
  { path: '/login', element: <SignInPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/accept-invitation', element: <AcceptInvitationPage /> },
  // Block B28a: self-registration (public, before any session).
  { path: '/signup', element: <SignUpPage /> },
  { path: '/signup/verify', element: <VerifyRegistrationPage /> },
  { path: '/pin', element: <PinSwitchPage /> },
  {
    element: (
      <RequireSession>
        <Outlet />
      </RequireSession>
    ),
    children: [
      { path: '/select-location', element: <LocationSelectPage /> },
      {
        path: '/l/:locationId',
        element: (
          <LocationGate>
            <StaffLayout />
          </LocationGate>
        ),
        children: [
          { index: true, element: <Navigate to="reservations" replace /> },
          { path: 'today', element: <TodayPage /> },
          { path: 'guests', element: <GuestsPage /> },
          { path: 'messages', element: <MessagesPage /> },
          // FEAT-025 P1 slice 3b: gift cards and packages (giftcard.read).
          { path: 'gift-cards', element: <GiftCardsPage /> },
          // FEAT-026 P1: campaigns, audiences (and automations with P3).
          { path: 'marketing', element: <MarketingPage /> },
          { path: 'reservations', element: <BookingsRoute /> },
          // FEAT-040: the printed day lists of another system (import.execute).
          { path: 'reservations/import', element: <ServiceListImportPage /> },
          { path: 'assign', element: <AssignPage /> },
          { path: 'floor', element: <FloorPage /> },
          { path: 'waitlist', element: <WaitlistPage /> },
          // Block B21a: reports (register DR-88); the server decides who may read them.
          { path: 'reports', element: <ReportsPage /> },
          // FEAT-016: Reports → Log, the activity log (audit.activity_read).
          { path: 'reports/log', element: <ReportsPage tab="log" /> },
          // FEAT-039: Reports → Booking analysis (report.read).
          { path: 'reports/analysis', element: <ReportsPage tab="analysis" /> },
          { path: 'settings', element: <SettingsPage /> },
          { path: 'settings/:section', element: <SettingsPage /> },
          { path: 'account', element: <AccountPage /> },
          // Block B22c: the HQ area (register DR-75 f); the server decides every read and write.
          { path: 'hq', element: <HqOverviewPage /> },
          { path: 'hq/locations', element: <HqLocationsPage /> },
          { path: 'hq/siblings', element: <HqSiblingsPage /> },
          { path: 'hq/reports', element: <HqReportsPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
      { path: '/org/*', element: <AreaPlaceholder area="org" /> },
      // Block B27a: the Guestit Admin console (platform memberships only; register DR-79).
      {
        path: '/admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <OrganisationsPage /> },
          { path: 'links', element: <LinksPage /> },
          { path: 'pos', element: <PosPage /> },
          { path: 'sms-usage', element: <SmsUsagePage /> },
          { path: 'imports', element: <ImportsPage /> },
          { path: 'payments', element: <PaymentsPage /> },
          { path: 'support', element: <SupportAccessPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
