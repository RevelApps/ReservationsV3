import type { RouteObject } from 'react-router';
import { ManagePage } from '../features/manage/ManagePage';
import { BookingPage, PublicNotFound } from '../features/public-booking/BookingPage';

/** The routes of the public entry point (block B37; ADR 0012). */
export const publicRoutes: RouteObject[] = [
  { path: '/book/:slug', element: <BookingPage /> },
  // FEAT-021 part (b): the page restaurants embed on their own site (DR-146, DR-158).
  { path: '/embed/:slug', element: <BookingPage embed /> },
  { path: '/manage/:token', element: <ManagePage /> },
  { path: '*', element: <PublicNotFound /> },
];
