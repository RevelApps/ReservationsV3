import type { ShellNavItem } from '../../vendor/guestit-one/react/shell-model';
import { groupItems, type NavigationGroup } from './workspace-navigation';

/**
 * Book's menu for the guestit. one shell (OS-002, the product owner's navigation design of 20-12-2026): the existing routes and
 * permission rules of useWorkspaceNavigation, regrouped into Vandaag, Planning, Gasten, Inzichten and Beheer. Nothing
 * is decided here that useWorkspaceNavigation did not already decide: a route missing there (no right) is missing
 * here, so the search under Help and the menu always agree. Labels arrive translated, so the shell gets `t = same`.
 * The ids are stable (favourites refer to them); never rename one.
 */
export interface BookMenuLabels {
  planning: string;
  guests: string;
  guestList: string;
  insights: string;
  hq: string;
}

export function bookMenu(groups: NavigationGroup[], labels: BookMenuLabels): ShellNavItem[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const leaf = (id: string, shortLabel?: string): ShellNavItem[] => {
    const group = byId.get(id);
    if (!group) return [];
    const [item] = groupItems(group);
    if (!item) return [];
    return [
      {
        id,
        labelKey: shortLabel ?? item.label,
        icon: group.icon,
        to: item.to,
        ...(group.count ? { count: group.count, countLabel: group.countLabel } : {}),
      },
    ];
  };
  const today = byId.get('today');
  const menu: ShellNavItem[] = [];
  if (today) menu.push({ ...leaf('today')[0]!, id: 'today' });
  const planning = [...leaf('reservations'), ...leaf('assign'), ...leaf('floor'), ...leaf('waitlist')];
  if (planning.length) menu.push({ id: 'planning', labelKey: labels.planning, icon: 'calendar', children: planning });
  const guests = [...leaf('guests', labels.guestList), ...leaf('messages'), ...leaf('giftcards'), ...leaf('marketing')];
  const unread = byId.get('messages');
  if (guests.length)
    menu.push({
      id: 'guests-group',
      labelKey: labels.guests,
      icon: 'users',
      children: guests,
      ...(unread?.count ? { count: unread.count, countLabel: unread.countLabel } : {}),
    });
  // Insights: Reports (or only its Log, for who may read just that) and head office's pages under their own heading.
  const insights: ShellNavItem[] = [...leaf('reports')];
  const hq = byId.get('hq');
  if (hq)
    insights.push(
      ...groupItems(hq).map((item) => ({
        id: `hq:${item.to.split('/').slice(3).join('/')}`,
        labelKey: item.label,
        sectionKey: labels.hq,
        to: item.to,
        match: 'exact' as const,
      })),
    );
  if (insights.length) menu.push({ id: 'insights', labelKey: labels.insights, icon: 'chart', children: insights });
  // Beheer: every settings page the user may open, under the settings' own group headings.
  const settings = byId.get('settings');
  if (settings)
    menu.push({
      id: 'settings',
      labelKey: settings.label,
      icon: settings.icon,
      placement: 'admin',
      ...(settings.count ? { count: settings.count, countLabel: settings.countLabel } : {}),
      children: settings.sections.flatMap((section) =>
        section.items.map((item) => ({
          id: `settings:${item.to.split('/').pop()!}`,
          labelKey: item.label,
          ...(section.label ? { sectionKey: section.label } : {}),
          to: item.to,
          ...(item.count ? { count: item.count, countLabel: item.countLabel } : {}),
        })),
      ),
    });
  return menu;
}
