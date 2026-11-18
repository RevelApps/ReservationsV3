import type { Locale } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { periodRange } from '../features/assignments/model';
import { useWorkList } from '../features/assignments/queries';
import { useCanChangeHq, useFirstSection } from '../features/settings/queries';
import { HQ_SECTION, SETTINGS_GROUPS } from '../features/settings/sections';
import { GettingStarted } from '../features/signup/GettingStarted';
import { TrialBanner } from '../features/signup/TrialBanner';
import { useCan, useHqCan } from '../lib/session/permissions';
import { api } from '../lib/api/endpoints';
import { businessDate } from '../lib/i18n';
import { ME_KEY } from '../lib/session/session';
import { Icon } from '../ui/Icon';
import { LanguageSwitch } from '../ui/LanguageSwitch';
import { Menu } from '../ui/Menu';
import { useToast } from '../ui/Toast';
import { useCurrent } from './LocationContext';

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
 * The workspace shell (A-00): dark side navigation, top bar with the
 * location switch, language and user menu, and the main area. Collapsing the
 * navigation is remembered for the visit only.
 */
export function StaffLayout() {
  const { t } = useTranslation();
  const { me, location, locations } = useCurrent();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const saveLocale = useSaveLocale();
  const [collapsed, setCollapsed] = useState(false);
  const base = `/l/${location.id}`;
  const can = useCan();
  const hqCan = useHqCan();
  const hq = useCanChangeHq();
  const firstSection = useFirstSection();
  // In settings the navigation shows the settings menu (the prototype's second level, block B22a).
  const pathname = useLocation().pathname;
  const inSettings = pathname.startsWith(`${base}/settings`);
  // The location home shows the getting-started checklist during a trial (block B28a).
  const atHome = pathname === `${base}/reservations`;
  // Today's bookings without a table (the prototype's badge on "Nog toe te wijzen").
  const today = businessDate(new Date(), location.timezone);
  const workList = useWorkList(periodRange('today', today));
  const toAssign = workList.data?.items.length ?? 0;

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

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        {t('app.skipToContent')}
      </a>
      <nav className={`gnav${collapsed ? ' collapsed' : ''}`} aria-label={t('shell.nav.label')}>
        <div className="gnav-brand">
          <span className="gnav-logo" aria-hidden="true">
            G
          </span>
          <span className="gnav-wm">
            <b>Guestit</b>
            <small>{t('day.title')}</small>
          </span>
        </div>
        <div className="gnav-scroll">
          {inSettings ? (
            <>
              <NavLink className="gnav-back" to={`${base}/reservations`}>
                <Icon name="left" />
                <span className="lbl">{t('settings.back')}</span>
              </NavLink>
              {SETTINGS_GROUPS.map(({ group, sections }) => {
                const visible = sections.filter((s) => can(s.read));
                if (visible.length === 0) return null;
                return (
                  <div key={group} role="group" aria-label={t(`settings.groups.${group}`)}>
                    <div className="gnav-grp" aria-hidden="true">
                      {collapsed ? '···' : t(`settings.groups.${group}`)}
                    </div>
                    <ul>
                      {visible.map((s) => (
                        <li key={s.key}>
                          <NavLink className="gnav-item" to={`${base}/settings/${s.key}`}>
                            <Icon name={s.icon} />
                            <span className="lbl">{t(`settings.nav.${s.key}`)}</span>
                          </NavLink>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
              {hq ? (
                <div role="group" aria-label={t('settings.groups.organisation')}>
                  <div className="gnav-grp" aria-hidden="true">
                    {collapsed ? '···' : t('settings.groups.organisation')}
                  </div>
                  <ul>
                    <li>
                      <NavLink className="gnav-item" to={`${base}/settings/${HQ_SECTION.key}`}>
                        <Icon name={HQ_SECTION.icon} />
                        <span className="lbl">{t('settings.nav.hq')}</span>
                      </NavLink>
                    </li>
                  </ul>
                </div>
              ) : null}
            </>
          ) : (
            <ul>
              <li>
                <NavLink className="gnav-item" to={`${base}/reservations`}>
                  <Icon name="calendar" />
                  <span className="lbl">{t('shell.nav.reservations')}</span>
                </NavLink>
              </li>
              <li>
                <NavLink className="gnav-item" to={`${base}/assign`}>
                  <Icon name="seat" />
                  <span className="lbl">{t('shell.nav.assign')}</span>
                  {toAssign ? (
                    <span className="cnt" aria-label={t('shell.nav.assignCount', { count: toAssign })}>
                      {toAssign}
                    </span>
                  ) : null}
                </NavLink>
              </li>
              <li>
                <NavLink className="gnav-item" to={`${base}/floor`}>
                  <Icon name="grid" />
                  <span className="lbl">{t('shell.nav.floor')}</span>
                </NavLink>
              </li>
              <li>
                <NavLink className="gnav-item" to={`${base}/waitlist`}>
                  <Icon name="waitlist" />
                  <span className="lbl">{t('shell.nav.waitlist')}</span>
                </NavLink>
              </li>
              {can('report.read') ? (
                <li>
                  <NavLink className="gnav-item" to={`${base}/reports`}>
                    <Icon name="chart" />
                    <span className="lbl">{t('shell.nav.reports')}</span>
                  </NavLink>
                </li>
              ) : null}
              <li>
                <NavLink className="gnav-item" to={`${base}/account`}>
                  <Icon name="user" />
                  <span className="lbl">{t('shell.nav.account')}</span>
                </NavLink>
              </li>
            </ul>
          )}
          {!inSettings && (hqCan('reservation.read') || hqCan('location.read') || hqCan('report.read')) ? (
            <div role="group" aria-label={t('shell.nav.hq')}>
              <div className="gnav-grp" aria-hidden="true">
                {collapsed ? '···' : t('shell.nav.hq')}
              </div>
              <ul>
                {hqCan('reservation.read') ? (
                  <li>
                    <NavLink className="gnav-item" end to={`${base}/hq`}>
                      <Icon name="matrix" />
                      <span className="lbl">{t('shell.nav.hqOverview')}</span>
                    </NavLink>
                  </li>
                ) : null}
                {hqCan('location.read') ? (
                  <li>
                    <NavLink className="gnav-item" to={`${base}/hq/locations`}>
                      <Icon name="location" />
                      <span className="lbl">{t('shell.nav.hqLocations')}</span>
                    </NavLink>
                  </li>
                ) : null}
                {hqCan('report.read') ? (
                  <li>
                    <NavLink className="gnav-item" to={`${base}/hq/reports`}>
                      <Icon name="chart" />
                      <span className="lbl">{t('shell.nav.hqReports')}</span>
                    </NavLink>
                  </li>
                ) : null}
                {hqCan('settings.modify') ? (
                  <li>
                    <NavLink className="gnav-item" to={`${base}/hq/siblings`}>
                      <Icon name="users" />
                      <span className="lbl">{t('shell.nav.hqSiblings')}</span>
                    </NavLink>
                  </li>
                ) : null}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="gnav-foot">
          {firstSection ? (
            <Link
              className="gnav-item"
              to={`${base}/settings/${firstSection}`}
              aria-current={inSettings ? 'page' : undefined}
            >
              <Icon name="gear" />
              <span className="lbl">{t('settings.title')}</span>
            </Link>
          ) : null}
          <button
            type="button"
            className="gnav-item"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
          >
            <Icon name={collapsed ? 'right' : 'left'} />
            <span className="lbl">{collapsed ? t('shell.nav.expand') : t('shell.nav.collapse')}</span>
            {collapsed ? <span className="sr-only">{t('shell.nav.expand')}</span> : null}
          </button>
        </div>
      </nav>
      <div className="workspace">
        <header className="topbar">
          <Menu
            label={t('shell.location.switch')}
            align="left"
            triggerClassName="locswitch"
            trigger={
              <>
                <Icon name="location" className="chev" />
                <span className="nm">{location.name}</span>
                <Icon name="chev" className="chev" />
              </>
            }
          >
            {locations.map((l) => (
              <button
                key={l.id}
                type="button"
                role="menuitemradio"
                aria-checked={l.id === location.id}
                onClick={() => void navigate(`/l/${l.id}/reservations`)}
              >
                {l.name}
              </button>
            ))}
          </Menu>
          <span className="spacer" />
          <LanguageSwitch onChange={(locale) => saveLocale.mutate(locale)} />
          <Menu label={t('shell.user.menu')} triggerClassName="av" trigger={<span aria-hidden="true">{initials}</span>}>
            <>
              <div className="menu-label" role="presentation">
                <b>{me.user.name}</b>
                <br />
                {me.session.authMethod === 'pin' ? t('shell.user.pinSession') : me.user.email}
              </div>
              <button type="button" role="menuitem" onClick={() => void navigate(`${base}/account`)}>
                {t('shell.user.account')}
              </button>
              <button type="button" role="menuitem" onClick={() => void navigate('/pin')}>
                {t('shell.user.switchUser')}
              </button>
              <button type="button" role="menuitem" className="danger" onClick={() => void signOut()}>
                {t('shell.user.signOut')}
              </button>
            </>
          </Menu>
        </header>
        <div className="work">
          <main className="work-main" id="main" tabIndex={-1}>
            <TrialBanner />
            {atHome ? <GettingStarted /> : null}
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
