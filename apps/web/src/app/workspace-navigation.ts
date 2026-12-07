import { useTranslation } from 'react-i18next';
import { useCanChangeHq } from '../features/settings/queries';
import { HQ_SECTION, SETTINGS_GROUPS } from '../features/settings/sections';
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
  sections: { label?: string; items: NavigationItem[] }[];
}

/** The existing routes and permission rules, presented in the CMS's two navigation levels. */
export function useWorkspaceNavigation(toAssign: number, unreadMessages = 0): NavigationGroup[] {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const can = useCan();
  const hqCan = useHqCan();
  const hq = useCanChangeHq();
  const base = `/l/${location.id}`;
  const item = (route: string, key: string): NavigationItem => ({ to: `${base}/${route}`, label: t(key) });
  const groups: NavigationGroup[] = [
    // FEAT-014 item 4, FEAT-017 (DR-144): Today, the reference's first module.
    {
      id: 'today',
      label: t('shell.nav.today'),
      icon: 'cal',
      sections: [{ items: [item('today', 'shell.nav.today')] }],
    },
    {
      id: 'reservations',
      label: t('shell.nav.reservations'),
      icon: 'calendar',
      sections: [
        {
          items: [
            item('reservations', 'shell.nav.dayPlanner'),
            {
              ...item('assign', 'shell.nav.assign'),
              count: toAssign,
              countLabel: t('shell.nav.assignCount', { count: toAssign }),
            },
            item('floor', 'shell.nav.floor'),
            item('waitlist', 'shell.nav.waitlist'),
          ],
        },
      ],
    },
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
      icon: 'chat',
      count: unreadMessages,
      countLabel: t('messages.unread', { count: unreadMessages }),
      sections: [{ items: [item('messages', 'shell.nav.messages')] }],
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
      sections: [{ label: t('shell.nav.hq'), items: hqItems }],
    });
  const settings = SETTINGS_GROUPS.map(({ group, sections }) => ({
    label: t(`settings.groups.${group}`),
    items: sections.filter((s) => can(s.read)).map((s) => item(`settings/${s.key}`, `settings.nav.${s.key}`)),
  })).filter((section) => section.items.length > 0);
  if (hq)
    settings.push({
      label: t('settings.groups.organisation'),
      items: [item(`settings/${HQ_SECTION.key}`, 'settings.nav.hq')],
    });
  if (settings.length)
    groups.push({ id: 'settings', label: t('shell.nav.management'), icon: 'gear', sections: settings });
  groups.push({
    id: 'account',
    label: t('shell.nav.account'),
    icon: 'user',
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
