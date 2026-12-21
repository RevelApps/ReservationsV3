import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useSaveLocale } from '../../app/StaffLayout';
import { api } from '../../lib/api/endpoints';
import { useMe } from '../../lib/session/session';
import { Icon } from '../../ui/Icon';
import { LanguageMenuItems } from '../../ui/LanguageSwitch';
import { Menu } from '../../ui/Menu';
import { ErrorState, LoadingState } from '../../ui/States';
import { useMedia } from '../../ui/useMedia';
import { Wordmark } from '../../ui/Wordmark';
import { NotFoundPage } from '../system/NotFoundPage';
import { consoleOnly, consoleRights } from './model';

/**
 * The Guestit Admin console shell (block B27a; ADM-001): only for a platform
 * membership — anyone else gets the same page as an unknown address, like the
 * API's 404. Organisations, restaurant links and POS connections (block
 * B27b), the SMS usage report (block B36) and support access; a user who also works in a restaurant can go
 * back to the workspace.
 */
export function AdminLayout() {
  const { t } = useTranslation();
  // Codex 1585c92: the rail is 68 px wide up to 820 px (56 px on a small phone), so the mark becomes the bow there
  const narrowRail = useMedia('(width <= 820px)');
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const saveLocale = useSaveLocale();

  useEffect(() => {
    document.title = `${t('admin.title')} · ${t('app.documentTitle')}`;
  }, [t]);

  if (me.isPending) return <LoadingState />;
  if (me.error || !me.data) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
  const rights = consoleRights(me.data);
  if (!rights.member) return <NotFoundPage />;

  const signOut = async () => {
    try {
      await api.logout();
    } finally {
      queryClient.clear();
      await navigate('/login?reason=signed-out', { replace: true });
    }
  };

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        {t('app.skipToContent')}
      </a>
      <nav className="gnav" aria-label={t('admin.nav.label')}>
        <div className="gnav-brand guestit-admin-brand">
          <Wordmark width={narrowRail ? 30 : 132} />
          <small>{t('admin.title')}</small>
        </div>
        <div className="gnav-scroll">
          <ul>
            {rights.read ? (
              <li>
                <NavLink className="gnav-item" end to="/admin">
                  <Icon name="location" />
                  <span className="lbl">{t('admin.nav.organisations')}</span>
                </NavLink>
              </li>
            ) : null}
            {rights.verify ? (
              <li>
                <NavLink className="gnav-item" to="/admin/links">
                  <Icon name="check" />
                  <span className="lbl">{t('admin.nav.links')}</span>
                </NavLink>
              </li>
            ) : null}
            {rights.integrations ? (
              <li>
                <NavLink className="gnav-item" to="/admin/pos">
                  <Icon name="receipt" />
                  <span className="lbl">{t('admin.nav.pos')}</span>
                </NavLink>
              </li>
            ) : null}
            {rights.usage ? (
              <li>
                <NavLink className="gnav-item" to="/admin/sms-usage">
                  <Icon name="chart" />
                  <span className="lbl">{t('admin.nav.sms')}</span>
                </NavLink>
              </li>
            ) : null}
            {rights.imports ? (
              <li>
                <NavLink className="gnav-item" to="/admin/imports">
                  <Icon name="upload" />
                  <span className="lbl">{t('admin.nav.imports')}</span>
                </NavLink>
              </li>
            ) : null}
            {rights.convert ? (
              <li>
                <NavLink className="gnav-item" to="/admin/payments">
                  <Icon name="receipt" />
                  <span className="lbl">{t('admin.nav.payments')}</span>
                </NavLink>
              </li>
            ) : null}
            {rights.access || rights.manage ? (
              <li>
                <NavLink className="gnav-item" to="/admin/support">
                  <Icon name="lock" />
                  <span className="lbl">{t('admin.nav.support')}</span>
                </NavLink>
              </li>
            ) : null}
          </ul>
        </div>
        {consoleOnly(me.data) ? null : (
          <div className="gnav-foot">
            <Link className="gnav-item" to="/select-location">
              <Icon name="left" />
              <span className="lbl">{t('admin.nav.workspace')}</span>
            </Link>
          </div>
        )}
      </nav>
      <div className="workspace">
        <header className="topbar">
          <span className="locswitch" aria-hidden="true">
            <Icon name="lock" className="chev" />
            <span className="nm">{t('admin.title')}</span>
          </span>
          <span className="spacer" />
          <Menu
            label={t('shell.user.menu')}
            triggerClassName="av"
            trigger={<span aria-hidden="true">{initialsOf(me.data.user.name)}</span>}
          >
            <>
              <div className="menu-label" role="presentation">
                <b>{me.data.user.name}</b>
                <br />
                {me.data.user.email}
              </div>
              <LanguageMenuItems onChange={(locale) => saveLocale.mutate(locale)} />
              <button type="button" role="menuitem" className="danger" onClick={() => void signOut()}>
                {t('shell.user.signOut')}
              </button>
            </>
          </Menu>
        </header>
        <div className="work">
          <main className="work-main" id="main" tabIndex={-1}>
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
