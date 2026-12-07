import { usePhoneLayout } from '../../lib/layout/layout-mode';
import { PhoneBookings } from './PhoneBookings';
import { ReservationsPage } from './ReservationsPage';

/** The reservations route: the day planner, or Bookings on a phone (FEAT-017 item 3). */
export function BookingsRoute() {
  return usePhoneLayout() ? <PhoneBookings /> : <ReservationsPage />;
}
