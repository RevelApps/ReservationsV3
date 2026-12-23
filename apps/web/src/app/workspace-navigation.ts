import { useTranslation } from 'react-i18next';
import { useCanChangeHq, useSetupSteps } from '../features/settings/queries';
import { canManage, HQ_SECTION, SETTINGS_GROUPS } from '../features/settings/sections';
import { useCan, useHqCan } from '../lib/session/permissions';
import type { IconName } from '../ui/Icon';
import { useCurrent } from './LocationContext';

export interface NavigationItem {
  to: string;
  label: string;
  count?: number;
  countLabel?: string;
}
export interface NavigationGroup {
  id: string;
  label: string;
  icon: IconName;
  /** A badge on the module (Messages: unread texts). */
  count?: number;
  countLabel?: string;
  /** FEAT-024 P1: false keeps the group out of the rail (head office and My account live in the user menu). */
  rail?: boolean;
  sections: { label?: string; items: NavigationItem[] }[];
}

/**
 * The existing routes and permission rules as the prototype v48's navigation
 * (FEAT-024 P1, DR-161): one flat rail — Today, Bookings, Assign, Tables,
 * Waiting list, Guests, Messages, Reports, Settings — with badges; a second
 * level only for Settings (and head office, reached from the user menu).
 */
export function useWorkspaceNavigation(toAssign: number, unreadMessages = 0, waiting = 0): NavigationGroup[] {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const can = useCan();
  const hqCan = useHqCan();
  const hq = useCanChangeHq();
  const manages = canManage(can);
  const setup = useSetupSteps(can('settings.modify'));
  const base = `/l/${location.id}`;
  const item = (route: string, key: string): NavigationItem => ({ to: `${base}/${route}`, label: t(key) });
  const module = (
    id: string,
    route: string,
    key: string,
    icon: IconName,
    badge?: { count: number; label: string },
  ): NavigationGroup => ({
    id,
    label: t(key),
    icon,
    ...(badge ? { count: badge.count, countLabel: badge.label } : {}),
    sections: [{ items: [item(route, key)] }],
  });
  const groups: NavigationGroup[] = [
    // FEAT-014 item 4, FEAT-017 (DR-144): Today, the reference's first module.
    module('today', 'today', 'shell.nav.today', 'today'),
    module('reservations', 'reservations', 'shell.nav.reservations', 'calendar'),
    module('assign', 'assign', 'shell.nav.assign', 'clipboard', {
      count: toAssign,
      label: t('shell.nav.assignCount', { count: toAssign }),
    }),
    module('floor', 'floor', 'shell.nav.floor', 'layout'),
    module('waitlist', 'waitlist', 'shell.nav.waitlist', 'clock', {
      count: waiting,
      label: t('shell.nav.waitingCount', { count: waiting }),
    }),
  ];
  // FEAT-014 item 6 (DR-145): Guests, with New guest; the reference's module after the waitlist.
  if (can('guest.read'))
    groups.push({
      id: 'guests',
      label: t('shell.nav.guests'),
      icon: 'users',
      sections: [{ items: [item('guests', 'shell.nav.guests')] }],
    });
  // FEAT-014 item 7, FEAT-017 (DR-145): Messages, with the number of unread texts.
  if (can('guest.read'))
    groups.push({
      id: 'messages',
      label: t('shell.nav.messages'),
      icon: 'bubble',
      count: unreadMessages,
      countLabel: t('messages.unread', { count: unreadMessages }),
      sections: [{ items: [item('messages', 'shell.nav.messages')] }],
    });
  // FEAT-025 § 4 (P1 slice 3b): Gift cards, after Messages.
  if (can('giftcard.read'))
    groups.push({
      id: 'giftcards',
      label: t('shell.nav.giftCards'),
      icon: 'gift',
      sections: [{ items: [item('gift-cards', 'shell.nav.giftCards')] }],
    });
  // FEAT-026 P1: Marketing, after Gift cards; Campaigns is its first tab.
  if (can('marketing.read'))
    groups.push({
      id: 'marketing',
      label: t('shell.nav.marketing'),
      icon: 'mail',
      sections: [{ items: [item('marketing', 'shell.nav.campaigns')] }],
    });
  // FEAT-016: Overview and Log are tabs of one Reports page (the reference's Rapportage); a
  // user who may only view the activity log opens Reports on the Log.
  const reportsAt = can('report.read') ? 'reports' : can('audit.activity_read') ? 'reports/log' : null;
  if (reportsAt)
    groups.push({
      id: 'reports',
      label: t('shell.nav.reportsModule'),
      icon: 'chart',
      sections: [{ items: [item(reportsAt, 'shell.nav.reports')] }],
    });
  const hqItems = [
    ...(hqCan('reservation.read') ? [item('hq', 'shell.nav.hqOverview')] : []),
    ...(hqCan('location.read') ? [item('hq/locations', 'shell.nav.hqLocations')] : []),
    ...(hqCan('report.read') ? [item('hq/reports', 'shell.nav.hqReports')] : []),
    ...(hqCan('settings.modify') ? [item('hq/siblings', 'shell.nav.hqSiblings')] : []),
  ];
  if (hqItems.length)
    groups.push({
      id: 'hq',
      label: t('shell.nav.hq'),
      icon: 'users',
      rail: false,
      sections: [{ label: t('shell.nav.hq'), items: hqItems }],
    });
  // FEAT-024 P10 (DR-161 ad): the open setup steps as a badge on Settings and on Getting started.
  const open = setup.data ? setup.data.total - setup.data.done : 0;
  const openLabel = t('settings.setup.openCount', { count: open });
  const settings = SETTINGS_GROUPS.map(({ group, sections }) => ({
    label: t(`settings.groups.${group}`),
    items: sections
      .filter((s) => manages && can(s.read))
      .map((s) => ({
        ...item(`settings/${s.key}`, `settings.nav.${s.key}`),
        ...(s.key === 'setup' && open ? { count: open, countLabel: openLabel } : {}),
      })),
  })).filter((section) => section.items.length > 0);
  if (hq) {
    // Head office's defaults sit with Staff under Organisation.
    const organisation = settings.find((section) => section.label === t('settings.groups.organisation'));
    const hqItem = item(`settings/${HQ_SECTION.key}`, 'settings.nav.hq');
    if (organisation) organisation.items.push(hqItem);
    else settings.push({ label: t('settings.groups.organisation'), items: [hqItem] });
  }
  if (settings.length)
    groups.push({
      id: 'settings',
      label: t('shell.nav.management'),
      icon: 'gear',
      ...(open ? { count: open, countLabel: openLabel } : {}),
      sections: settings,
    });
  groups.push({
    id: 'account',
    label: t('shell.nav.account'),
    icon: 'user',
    rail: false,
    sections: [{ items: [item('account', 'shell.nav.account')] }],
  });
  return groups;
}

export const groupItems = (group: NavigationGroup) => group.sections.flatMap((section) => section.items);

/** Exact path segments: /hq must not also select /hq/reports or another location. */
export function currentNavigation(groups: NavigationGroup[], pathname: string) {
  return groups
    .flatMap((group) => groupItems(group).map((item) => ({ group, item })))
    .filter(({ item }) => pathname === item.to || pathname.startsWith(`${item.to}/`))
    .sort((a, b) => b.item.to.length - a.item.to.length)[0];
}
