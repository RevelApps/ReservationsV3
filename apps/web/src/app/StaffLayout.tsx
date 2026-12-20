import type { Locale } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ComponentType, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import {
  GuestitShell,
  readPreferences,
  type ShellLanguage,
  type ShellLayout,
  type ShellLinkProps,
  type ShellPreferences,
  writePreferences,
} from '../../vendor/guestit-one/react/GuestitShell';
import { periodRange } from '../features/assignments/model';
import { useWorkList } from '../features/assignments/queries';
import { useConversations } from '../features/messages/queries';
import { GettingStarted } from '../features/signup/GettingStarted';
import { trialNotice } from '../features/signup/model';
import { TrialBanner } from '../features/signup/TrialBanner';
import { api } from '../lib/api/endpoints';
import { businessDate } from '../lib/i18n';
import { layoutMode, useLayoutMode, useOverlayNavigation, usePhoneLayout } from '../lib/layout/layout-mode';
import { useCan } from '../lib/session/permissions';
import { ME_KEY } from '../lib/session/session';
import { Icon, type IconName } from '../ui/Icon';
import { LanguageMenuItems } from '../ui/LanguageSwitch';
import { useToast } from '../ui/Toast';
import { useMedia } from '../ui/useMedia';
import { bookMenu } from './book-menu';
import { useCurrent } from './LocationContext';
import { NavigationSearch } from './NavigationSearch';
import { productLinks } from './products';
import { useWorkspaceNavigation } from './workspace-navigation';

/** Saves a language change for the signed-in user (PUT /auth/locale, register DR-50). */
export function useSaveLocale() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (locale: Locale) => api.setLocale(locale),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ME_KEY }),
    onError: () => toast.show(t('language.saveFailed')),
  });
}

/** The router's link in the shape the guestit. one shell asks for (it passes href). */
const ShellLink: ComponentType<ShellLinkProps> = ({ href, ...rest }) => <RouterLink to={href} {...rest} />;
const icon = (token: string) => <Icon name={token as IconName} />;
const same = (text: string) => text;
const LANGUAGES: ShellLanguage[] = ['nl', 'en', 'de', 'fr'];
const PHONE_TABS = ['today', 'reservations', 'messages', 'reports'];

/** Codex 6bcbabab: a browser that blocks site storage throws on window.localStorage itself; the shell then keeps
    the panel choice and favourites for this visit only instead of failing to open. */
function siteStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * The staff shell: the guestit. one shell (OS-002, the product owner's navigation design of 20-12-2026) with Book's menu —
 * Vandaag, Planning, Gasten, Inzichten and Beheer apart at the bottom — the location chooser, Help with the page
 * search, the bell (unread messages) and the user menu. Every route and right is the one useWorkspaceNavigation
 * already decided; the shell only shows them. On a phone (FEAT-017, DR-142) only Today, Bookings, Messages and
 * Reports are offered; another deep link opens Today.
 */
export function StaffLayout() {
  const { t, i18n } = useTranslation();
  const phoneBar = useMedia('(width <= 560px)');
  const { me, location, locations } = useCurrent();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const saveLocale = useSaveLocale();
  const overlay = useOverlayNavigation();
  const layout = useLayoutMode();
  const phone = usePhoneLayout();
  const can = useCan();
  const base = `/l/${location.id}`;
  const pathname = useLocation().pathname;
  const atHome = pathname === `${base}/reservations` || pathname === `${base}/today`;
  const today = businessDate(new Date(), location.timezone);
  const workList = useWorkList(periodRange('today', today));
  const conversations = useConversations();
  const waitlist = useQuery({
    queryKey: ['waitlist', location.id, today],
    queryFn: () => api.waitlist({ organisationId: location.organisationId, locationId: location.id }, today),
    staleTime: 30_000,
  });
  const waiting = (waitlist.data?.items ?? []).filter((e) => e.status === 'waiting' || e.status === 'offered').length;
  const unread = conversations.data?.unread ?? 0;
  const groups = useWorkspaceNavigation(workList.data?.items.length ?? 0, unread, waiting);
  const main = useRef<HTMLElement>(null);

  const fullMenu = useMemo(
    () =>
      bookMenu(groups, {
        planning: t('shell.nav.planning'),
        guests: t('shell.nav.guests'),
        guestList: t('shell.nav.guestList'),
        insights: t('shell.nav.insights'),
        hq: t('shell.nav.hq'),
      }),
    [groups, t],
  );
  // FEAT-017: the phone offers four places; its menu holds only those, so no choice leads to a redirect.
  const menu = useMemo(
    () =>
      phone
        ? fullMenu
            .map((item) =>
              item.children ? { ...item, children: item.children.filter((c) => PHONE_TABS.includes(c.id)) } : item,
            )
            .filter((item) => (item.children ? item.children.length > 0 : PHONE_TABS.includes(item.id)))
        : fullMenu,
    [fullMenu, phone],
  );
  // Codex 6bcbabab: on a phone a page is offered only when the permission-aware menu offers it (Today always), so a
  // deep link without its right goes to Today instead of a screen that never loads.
  const phoneAreas = [
    `${base}/today`,
    ...menu
      .flatMap((item) => item.children ?? [item])
      .filter((item) => PHONE_TABS.includes(item.id) && item.to)
      .map((item) => item.to!),
  ];
  const offeredOnPhone = phoneAreas.some((area) => pathname === area || pathname.startsWith(`${area}/`));

  // The panel choice and favourites per user and organisation (a local fallback until a central preference
  // service exists, OS-002; ids only). An operational screen starts compact, so the day view is as wide as it can be.
  const scope = useMemo(
    () => ({ product: 'book', tenantId: location.organisationId, userId: me.user.id }),
    [location.organisationId, me.user.id],
  );
  const [prefs, setPrefs] = useState<ShellPreferences>(() =>
    readPreferences(siteStorage(), scope, { compact: true, favourites: [] }),
  );
  const [prefsScope, setPrefsScope] = useState(scope);
  if (prefsScope !== scope) {
    setPrefsScope(scope);
    setPrefs(readPreferences(siteStorage(), scope, { compact: true, favourites: [] }));
  }
  const update = useCallback(
    (next: Partial<ShellPreferences>) =>
      setPrefs((current) => {
        const merged = { ...current, ...next };
        writePreferences(siteStorage(), scope, merged);
        return merged;
      }),
    [scope],
  );
  const onCompactChange = useCallback((compact: boolean) => update({ compact }), [update]);
  const onFavouritesChange = useCallback((favourites: string[]) => update({ favourites }), [update]);

  const membership =
    me.memberships.find((m) => m.locationId === location.id) ??
    me.memberships.find((m) => m.scope === 'organisation' && m.organisationId === location.organisationId) ??
    me.memberships[0];
  const roleName = membership
    ? t(`settings.staff.roles.${membership.role.key}`, { defaultValue: membership.role.name })
    : '';
  const trial = me.trials?.find((item) => item.organisationId === location.organisationId);
  const trialText = trial
    ? t(`${trialNotice(trial, new Date()).key}Badge`, { count: trialNotice(trial, new Date()).days })
    : null;
  const hqGroup = groups.find((g) => g.id === 'hq');

  useEffect(() => {
    document.title = `${location.name} · ${t('app.documentTitle')}`;
  }, [location.name, t]);

  const signOut = async () => {
    try {
      await api.logout();
    } finally {
      queryClient.clear();
      await navigate('/login?reason=signed-out', { replace: true });
    }
  };
  const initials = me.user.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
  const lang = (LANGUAGES as string[]).includes(i18n.language) ? (i18n.language as ShellLanguage) : 'nl';
  const layoutChoice: ShellLayout = phone ? 'phone' : overlay ? 'narrow' : 'wide';

  return (
    <div className={`shell g1-book-shell${phone ? ' phone-shell' : ''}`}>
      {/* FEAT-017 item 4: a phone held sideways asks to be held upright; the screen underneath keeps its state. */}
      <div className="upright" role="status">
        <Icon name="mobile" />
        <p>{t('phone.upright')}</p>
      </div>
      <GuestitShell
        app={{ id: 'book', name: 'Book' }}
        apps={[
          { id: 'book', name: 'Book' },
          ...productLinks().map((p) => ({ id: p.key, name: p.label, href: p.url, icon: <Icon name={p.icon} /> })),
        ]}
        lang={lang}
        texts={{
          navigation: t('shell.nav.label'),
          account: t('shell.user.menu'),
          help: t('shell.help.button'),
          expand: t('shell.nav.expand'),
          collapse: t('shell.nav.collapse'),
          context: t('shell.location.switch'),
          home: t('shell.toToday'),
          apps: t('shell.products.label'),
          skip: t('app.skipToContent'),
        }}
        menu={menu}
        t={same}
        access={{}}
        pathname={pathname}
        link={ShellLink}
        icon={icon}
        homeHref={`${base}/today`}
        context={{
          current: { id: location.id, name: location.name },
          options: locations.map((l) => ({ id: l.id, name: l.name })),
          onSelect: (id) => void navigate(`/l/${id}/reservations`),
        }}
        extra={trialText && !phoneBar ? <span className="pill sig cms-trial">{trialText}</span> : undefined}
        help={(close) => (
          <div className="g1-book-help">
            <p className="t">{t('shell.help.title')}</p>
            <p className="ink2">{t('shell.help.text')}</p>
            <NavigationSearch key={location.id} groups={groups} onNavigate={close} />
          </div>
        )}
        notifications={{
          href: `${base}/messages`,
          count: unread,
          label: unread ? t('shell.bell.unread', { count: unread }) : t('shell.bell.none'),
        }}
        account={{
          name: me.user.name,
          initials,
          detail: [roleName, me.session.authMethod === 'pin' ? t('shell.user.pinSession') : me.user.email]
            .filter(Boolean)
            .join(' · '),
          menu: (
            <>
              {can('user.manage') && !phone ? (
                <button type="button" role="menuitem" onClick={() => void navigate(`${base}/settings/staff`)}>
                  {t('shell.user.manageStaff')}
                </button>
              ) : null}
              {hqGroup && !phone ? (
                <button type="button" role="menuitem" onClick={() => void navigate(hqGroup.sections[0]!.items[0]!.to)}>
                  {t('shell.nav.hq')}
                </button>
              ) : null}
              {phone ? null : (
                <button type="button" role="menuitem" onClick={() => void navigate(`${base}/account`)}>
                  {t('shell.user.account')}
                </button>
              )}
              {phone ? null : (
                <button type="button" role="menuitem" onClick={() => void navigate(`${base}/account#sessions`)}>
                  {t('shell.user.sessions')}
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => void navigate('/pin')}>
                {t('shell.user.switchUser')}
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                className="layout-choice"
                aria-checked={layout === 'touch'}
                onClick={() => layoutMode.set(layout === 'touch' ? 'desktop' : 'touch')}
              >
                {t('shell.user.touchLayout')}
              </button>
              <LanguageMenuItems onChange={(locale) => saveLocale.mutate(locale)} />
              <div className="menu-label menu-version" role="presentation">
                {t('shell.user.version')}
              </div>
              <button type="button" role="menuitem" className="danger" onClick={() => void signOut()}>
                {t('shell.user.signOut')}
              </button>
            </>
          ),
        }}
        compact={prefs.compact}
        onCompactChange={onCompactChange}
        favourites={prefs.favourites}
        onFavouritesChange={onFavouritesChange}
        layout={layoutChoice}
        phoneTabs={PHONE_TABS}
        mainRef={main}
        mainId="main"
        banner={
          <>
            {/* The trial itself is a badge in the top bar; grace and read-only keep the banner with the data download (B28b). */}
            {trial && (trial.state !== 'trial' || phoneBar) ? <TrialBanner /> : null}
            {atHome && !phone ? <GettingStarted /> : null}
          </>
        }
      >
        <div className="work-main">
          {phone && !offeredOnPhone ? <Navigate to={`${base}/today`} replace /> : <Outlet />}
        </div>
      </GuestitShell>
    </div>
  );
}
