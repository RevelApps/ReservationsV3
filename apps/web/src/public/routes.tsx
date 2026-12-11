import type { RouteObject } from 'react-router';
import { ManagePage } from '../features/manage/ManagePage';
import { ReviewPage } from '../features/manage/ReviewPage';
import { BookingPage, PublicNotFound } from '../features/public-booking/BookingPage';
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
  { path: '*', element: <PublicNotFound /> },
];
