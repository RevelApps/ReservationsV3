import type { Locale } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { periodRange } from '../features/assignments/model';
import { useWorkList } from '../features/assignments/queries';
import { useConversations } from '../features/messages/queries';
import { GettingStarted } from '../features/signup/GettingStarted';
import { trialNotice } from '../features/signup/model';
import { TrialBanner } from '../features/signup/TrialBanner';
import { api } from '../lib/api/endpoints';
import { businessDate } from '../lib/i18n';
import {
  layoutMode,
  overlayNavigation,
  useLayoutMode,
  useOverlayNavigation,
  usePhoneLayout,
} from '../lib/layout/layout-mode';
import { useCan } from '../lib/session/permissions';
import { ME_KEY } from '../lib/session/session';
import { Icon, type IconName } from '../ui/Icon';
import { LanguageMenuItems } from '../ui/LanguageSwitch';
import { Menu } from '../ui/Menu';
import { useToast } from '../ui/Toast';
import { useMedia } from '../ui/useMedia';
import { Wordmark } from '../ui/Wordmark';
import { productLinks } from './products';
import { useCurrent } from './LocationContext';
import { NavigationSearch } from './NavigationSearch';
import { currentNavigation, groupItems, type NavigationGroup, useWorkspaceNavigation } from './workspace-navigation';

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

/**
 * The staff shell as the prototype v48 (FEAT-024 P1, register DR-161): a dark
 * top bar (wordmark → Today, the location as text, the trial badge, Help, the
 * bell, the user with name and role) and a flat rail with badges and the other
 * Guestit products at the bottom. Only Settings (and head office) open a
 * second-level menu.
 */
export function StaffLayout() {
  const { t } = useTranslation();
  // A phone hides the trial badge in its one-row top bar; the banner says it there instead.
  const phoneBar = useMedia('(width <= 560px)');
  const { me, location, locations } = useCurrent();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const saveLocale = useSaveLocale();
  // An overlay page menu (narrow window, or the adapted tablet view) starts closed (FEAT-018).
  const overlay = useOverlayNavigation();
  const layout = useLayoutMode();
  const [panelOpen, setPanelOpen] = useState(() => !overlayNavigation());
  const [wasOverlay, setWasOverlay] = useState(overlay);
  if (wasOverlay !== overlay) {
    setWasOverlay(overlay);
    setPanelOpen(!overlay);
  }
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
  const current = currentNavigation(groups, pathname);
  // FEAT-017 (DR-142): a phone offers Today, Bookings, Messages and Reports only; another deep link opens Today.
  const phone = usePhoneLayout();
  const can = useCan();
  const reports = groups.find((g) => g.id === 'reports');
  const phoneItems: { to: string; area: string; label: string; icon: IconName; count?: number }[] = [
    { to: `${base}/today`, area: `${base}/today`, label: t('shell.nav.today'), icon: 'cal' },
    { to: `${base}/reservations`, area: `${base}/reservations`, label: t('phone.bookings'), icon: 'calendar' },
  ];
  if (can('guest.read'))
    phoneItems.push({
      to: `${base}/messages`,
      area: `${base}/messages`,
      label: t('shell.nav.messages'),
      icon: 'chat',
      count: conversations.data?.unread ?? 0,
    });
  if (reports)
    phoneItems.push({
      to: groupItems(reports)[0]!.to,
      area: `${base}/reports`,
      label: t('shell.nav.reportsModule'),
      icon: 'chart',
    });
  const offeredOnPhone = phoneItems.some((i) => pathname === i.area || pathname.startsWith(`${i.area}/`));
  const group = current?.group ?? groups[0]!;
  // A section with one page has no page menu: its rail entry opens that page (My account, Reports).
  const single = (g: NavigationGroup) => groupItems(g).length === 1;
  const showPanel = panelOpen && !single(group);
  const [helpOpen, setHelpOpen] = useState(false);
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
  const lastPages = useRef(new Map<string, string>());
  const panelButton = useRef<HTMLButtonElement>(null);
  const focusContent = useRef(false);
  const focusPanelButton = useRef(false);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    document.title = `${location.name} · ${t('app.documentTitle')}`;
  }, [location.name, t]);
  useEffect(() => {
    if (current) lastPages.current.set(`${base}/${current.group.id}`, current.item.to);
  }, [base, current]);
  useEffect(() => {
    if (focusPanelButton.current && !panelOpen) {
      panelButton.current?.focus();
      focusPanelButton.current = false;
    }
    if (focusContent.current) {
      main.current?.focus();
      focusContent.current = false;
    }
  }, [pathname, panelOpen]);

  const pageChosen = () => {
    if (overlayNavigation()) {
      main.current?.focus();
      focusContent.current = true;
      setPanelOpen(false);
    }
  };
  const closePanel = () => {
    focusPanelButton.current = true;
    setPanelOpen(false);
  };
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

  return (
    <div className={`shell cms-shell${phone ? ' phone-shell' : ''}`}>
      {/* FEAT-017 item 4: a phone held sideways asks to be held upright; the screen underneath keeps its state. */}
      <div className="upright" role="status">
        <Icon name="mobile" />
        <p>{t('phone.upright')}</p>
      </div>
      <a className="skip-link" href="#main">
        {t('app.skipToContent')}
      </a>
      <header className="topbar cms-topbar">
        <Link className="cms-brand" to={`${base}/today`} aria-label={t('shell.toToday')} onClick={pageChosen}>
          <Wordmark product="book" background="dark" width={phoneBar ? 30 : 132} />
        </Link>
        <Menu
          label={t('shell.location.switch')}
          triggerClassName="cms-location"
          trigger={
            <>
              <span className="nm">{location.name}</span>
              <Icon name="chev" />
            </>
          }
        >
          {locations.map((l) => (
            <button
              key={l.id}
              type="button"
              role="menuitemradio"
              aria-checked={l.id === location.id}
              onClick={() => {
                pageChosen();
                void navigate(`/l/${l.id}/reservations`);
              }}
            >
              {l.name}
            </button>
          ))}
        </Menu>
        {trialText ? <span className="pill sig cms-trial">{trialText}</span> : null}
        <div className="cms-utilities">
          <div className="cms-help">
            <button
              type="button"
              className="cms-tbtn"
              aria-expanded={helpOpen}
              aria-controls="cms-help-panel"
              onClick={() => setHelpOpen((open) => !open)}
            >
              <Icon name="help" />
              <span className="tx">{t('shell.help.button')}</span>
            </button>
            {helpOpen ? (
              <div
                className="cms-help-panel"
                id="cms-help-panel"
                role="dialog"
                aria-label={t('shell.help.title')}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setHelpOpen(false);
                }}
              >
                <p className="t">{t('shell.help.title')}</p>
                <p className="ink2">{t('shell.help.text')}</p>
                <NavigationSearch
                  key={location.id}
                  groups={groups}
                  onNavigate={() => {
                    setHelpOpen(false);
                    pageChosen();
                  }}
                />
              </div>
            ) : null}
          </div>
          <Link
            className="cms-tbtn cms-bell"
            to={`${base}/messages`}
            aria-label={unread ? t('shell.bell.unread', { count: unread }) : t('shell.bell.none')}
            onClick={pageChosen}
          >
            <Icon name="bell" />
            {unread ? (
              <span className="badge" aria-hidden="true">
                {unread}
              </span>
            ) : null}
          </Link>
          <Menu
            label={t('shell.user.menu')}
            triggerClassName="cms-who"
            trigger={
              <>
                <span className="av" aria-hidden="true">
                  {initials}
                </span>
                <span className="wt">
                  <b>{me.user.name}</b>
                  <small>{roleName}</small>
                </span>
                <Icon name="chev" />
              </>
            }
          >
            <div className="menu-label" role="presentation">
              <b>{me.user.name}</b>
              <br />
              {me.session.authMethod === 'pin' ? t('shell.user.pinSession') : me.user.email}
            </div>
            {can('user.manage') && !phone ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  pageChosen();
                  void navigate(`${base}/settings/staff`);
                }}
              >
                {t('shell.user.manageStaff')}
              </button>
            ) : null}
            {hqGroup && !phone ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  pageChosen();
                  void navigate(groupItems(hqGroup)[0]!.to);
                }}
              >
                {t('shell.nav.hq')}
              </button>
            ) : null}
            {phone ? null : (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  pageChosen();
                  void navigate(`${base}/account`);
                }}
              >
                {t('shell.user.account')}
              </button>
            )}
            {phone ? null : (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  pageChosen();
                  void navigate(`${base}/account#sessions`);
                }}
              >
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
          </Menu>
        </div>
      </header>
      <div className="cms-body">
        {phone ? (
          <nav className="phone-nav" aria-label={t('shell.nav.label')}>
            {phoneItems.map((i) => (
              <NavLink key={i.to} className="phone-tab" to={i.to}>
                <Icon name={i.icon} />
                <span>{i.label}</span>
                {i.count ? (
                  <span className="cms-module-count" aria-label={t('messages.unread', { count: i.count })}>
                    {i.count}
                  </span>
                ) : null}
              </NavLink>
            ))}
          </nav>
        ) : null}
        {phone ? null : (
          <nav className="cms-rail" aria-label={t('shell.nav.label')}>
            {groups
              .filter((g) => g.rail !== false)
              .map((g) => {
                const active = group.id === g.id;
                if (single(g))
                  return (
                    <NavLink key={g.id} className="cms-module" to={groupItems(g)[0]!.to} onClick={pageChosen}>
                      <Icon name={g.icon} />
                      <span>{g.label}</span>
                      {g.count ? (
                        <span className="cms-module-count" aria-label={g.countLabel}>
                          {g.count}
                        </span>
                      ) : null}
                    </NavLink>
                  );
                return (
                  <button
                    key={g.id}
                    type="button"
                    className="cms-module"
                    aria-current={active ? 'true' : undefined}
                    aria-expanded={active && showPanel}
                    aria-controls={active && showPanel ? 'workspace-pages' : undefined}
                    onClick={() => {
                      if (active) setPanelOpen((open) => !open);
                      else {
                        setPanelOpen(true);
                        const remembered = lastPages.current.get(`${base}/${g.id}`);
                        const items = groupItems(g);
                        void navigate(items.find((i) => i.to === remembered)?.to ?? items[0]!.to);
                      }
                    }}
                  >
                    <Icon name={g.icon} />
                    <span>{g.label}</span>
                  </button>
                );
              })}
            {productLinks().length ? (
              <div className="cms-rail-switch" role="group" aria-label={t('shell.products.label')}>
                <span className="h" aria-hidden="true">
                  {t('shell.products.goTo')}
                </span>
                {productLinks().map((p) => (
                  <a
                    key={p.key}
                    className="cms-module"
                    href={p.url}
                    aria-label={t('shell.products.to', { name: p.brand })}
                  >
                    <Icon name={p.icon} />
                    <span>{p.label}</span>
                  </a>
                ))}
              </div>
            ) : null}
          </nav>
        )}
        {!phone && showPanel ? (
          <nav
            className="cms-panel"
            id="workspace-pages"
            aria-label={t('shell.nav.pages')}
            onKeyDown={(event) => {
              // The settings column stays on a laptop, as in the prototype; Escape closes only the overlay menu.
              if (event.key === 'Escape' && overlay) {
                event.preventDefault();
                closePanel();
              }
            }}
          >
            {/* FEAT-024: the prototype's settings menu starts with its first group; the heading and close button are for the overlay menu only. */}
            {overlay ? (
              <div className="cms-panel-heading">
                <span>{group.label}</span>
                <button
                  className="cms-panel-close"
                  type="button"
                  aria-label={t('shell.nav.collapse')}
                  onClick={closePanel}
                >
                  <Icon name="x" />
                </button>
              </div>
            ) : null}
            {group.sections.map((section, index) => (
              <div key={section.label ?? index} role="group" aria-label={section.label}>
                {section.label ? <p className="cms-group-title">{section.label}</p> : null}
                <ul>
                  {section.items.map((item) => (
                    <li key={item.to}>
                      <NavLink to={item.to} end className="cms-page" onClick={pageChosen}>
                        <span>{item.label}</span>
                        {item.count ? (
                          <span className="cms-count" aria-label={item.countLabel}>
                            {item.count}
                          </span>
                        ) : null}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        ) : null}
        <div className="workspace">
          {phone || single(group) || !overlay ? null : (
            <div className="cms-page-context">
              <button
                ref={panelButton}
                type="button"
                className="cms-panel-toggle"
                aria-expanded={showPanel}
                aria-controls={showPanel ? 'workspace-pages' : undefined}
                disabled={single(group)}
                onClick={() => setPanelOpen((open) => !open)}
              >
                <Icon name="menu" />
                <span>{t('shell.nav.pages')}</span>
              </button>
              <span>
                {group.label}
                {current && current.item.label !== group.label ? ` / ${current.item.label}` : ''}
              </span>
            </div>
          )}
          <div className="work">
            <main ref={main} className="work-main" id="main" tabIndex={-1}>
              {/* The trial itself is a badge in the top bar; grace and read-only keep the banner with the data download (B28b). */}
              {trial && (trial.state !== 'trial' || phoneBar) ? <TrialBanner /> : null}
              {atHome && !phone ? <GettingStarted /> : null}
              {phone && !offeredOnPhone ? <Navigate to={`${base}/today`} replace /> : <Outlet />}
            </main>
          </div>
        </div>
      </div>
    </div>
  );
}
