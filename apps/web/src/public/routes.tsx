import type { RouteObject } from 'react-router';
import { ManagePage } from '../features/manage/ManagePage';
import { BookingPage, PublicNotFound } from '../features/public-booking/BookingPage';

/** The routes of the public entry point (block B37; ADR 0012). */
export const publicRoutes: RouteObject[] = [
  { path: '/book/:slug', element: <BookingPage /> },
  { path: '/manage/:token', element: <ManagePage /> },
  { path: '*', element: <PublicNotFound /> },
];
