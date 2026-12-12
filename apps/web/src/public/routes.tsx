import type { RouteObject } from 'react-router';
import { ManagePage } from '../features/manage/ManagePage';
import { ReviewPage } from '../features/manage/ReviewPage';
import { BookingPage, PublicNotFound } from '../features/public-booking/BookingPage';
import { ShopOrderPage } from '../features/public-booking/ShopOrderPage';
import { ShopPage } from '../features/public-booking/ShopPage';
import { UnsubscribePage } from '../features/public-booking/UnsubscribePage';
import { VoucherPage } from '../features/public-booking/VoucherPage';

/** The routes of the public entry point (block B37; ADR 0012). */
export const publicRoutes: RouteObject[] = [
  { path: '/book/:slug', element: <BookingPage /> },
  // FEAT-021 part (b): the page restaurants embed on their own site (DR-146, DR-158).
  { path: '/embed/:slug', element: <BookingPage embed /> },
  { path: '/manage/:token', element: <ManagePage /> },
  // FEAT-024 P10 (DR-161 af): the review request's "Rate your visit" page.
  { path: '/manage/:token/review', element: <ReviewPage /> },
  // FEAT-025 § 4 (slice 3c): the public voucher page the e-mail, PDF and QR link to.
  { path: '/bon/:token', element: <VoucherPage /> },
  // FEAT-025 P2 (ADR 0020, Proposed): the online shop and the return page the payment provider sends back to.
  { path: '/shop/:slug', element: <ShopPage /> },
  { path: '/shop/:slug/order/:token', element: <ShopOrderPage /> },
  // FEAT-026 (DR-166; DR-175 i): the unsubscribe link of every campaign message; the guest confirms with a button.
  { path: '/unsubscribe/:token', element: <UnsubscribePage /> },
  // FEAT-026 P2 (DR-176): the short opt-out link of a campaign SMS; the same page, the same confirm button.
  { path: '/u/:token', element: <UnsubscribePage /> },
  { path: '*', element: <PublicNotFound /> },
];
