import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useParams } from 'react-router';
import { useCan } from '../../lib/session/permissions';
import { NotFoundPage } from '../system/NotFoundPage';
import { BookabilityPanel } from './BookabilityPanel';
import { BookingExperiencesPanel } from './BookingExperiencesPanel';
import { ArrivalPanel } from './ArrivalPanel';
import { RulesPanel } from './RulesPanel';
import { StayPanel } from './StayPanel';
import { EmailsPanel, MessagesPanel } from './EmailsPanel';
import { GeneralPanel } from './GeneralPanel';
import { GooglePanel } from './GooglePanel';
import { HoursPanel } from './HoursPanel';
import { HqPanel } from './HqPanel';
import { OffersPanel } from './OffersPanel';
import { PhasesPanel } from './PhasesPanel';
import { ImportPanel } from './ImportPanel';
import { PosPanel } from './PosPanel';
import { ReservationTypesPanel } from './ReservationTypesPanel';
import { useCanChangeHq, useFirstSection } from './queries';
import { ALL_SECTIONS, canManage, type Section, type SectionKey } from './sections';
import { StaffPanel } from './StaffPanel';
import { TagsPanel } from './TagsPanel';
import { MarketingSenderPanel } from './MarketingSenderPanel';
import { MenusPanel } from './MenusPanel';
import { ProductsPanel } from '../gift-cards/ProductsPanel';
import { SetupPanel } from './SetupPanel';
import { IntegrationsPanel } from './IntegrationsPanel';
import { ReviewsPanel } from './ReviewsPanel';
import { MorePanel } from './MorePanel';
import { WidgetOverview } from './WidgetOverview';
import { WidgetPanel } from './WidgetPanel';
import { ZonesPanel } from './ZonesPanel';

/** The screens that bring their own heading (a list with an editor). */
const OWN_HEADING = new Set<SectionKey>([
  // FEAT-024 P8: as in the prototype, these screens bring their own heading and summary.
  // The widget editor puts its status, Open preview and Publish on the heading's row (DR-161 ao).
  'wed',
  'general',
  'hours',
  'avail',
  'stay',
  'arrival',
  'rules',
  'widget',
  'emails',
  'zones',
  'gtags',
  'rtags',
  'phases',
  'rtypes',
  'offers',
  'bx',
  'menus',
  'google',
  'pos',
  'import',
  'staff',
  'setup',
  'intg',
  'more',
  'reviews',
]);

/**
 * `/l/:locationId/settings/:section` (block B22a): one settings screen. A
 * screen opens with its read permission and is read only without its write
 * permission (register DR-73 d 3); the server checks every request.
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const { section } = useParams();
  const can = useCan();
  const hq = useCanChangeHq();
  const first = useFirstSection();
  const found = ALL_SECTIONS.find((s) => s.key === section);
  const allowed = found ? (found.key === 'hq' ? hq : canManage(can) && can(found.read)) : false;

  useEffect(() => {
    if (found) document.title = `${t(`settings.nav.${found.key}`)} · ${t('app.documentTitle')}`;
  }, [found, t]);

  if (!section && first) return <Navigate to={first} replace />;
  if (!found || !allowed) return <NotFoundPage />;
  const readOnly = found.key === 'hq' ? !hq : !can(found.write);
  return (
    <div className="setpage">
      {OWN_HEADING.has(found.key) ? null : (
        <div className="screenhead">
          <div>
            <h1>{t(`settings.nav.${found.key}`)}</h1>
            <p className="sub">{t(`settings.sub.${found.key}`)}</p>
          </div>
          {readOnly ? <span className="pill neu">{t('settings.readOnly')}</span> : null}
        </div>
      )}
      <Screen section={found} readOnly={readOnly} />
    </div>
  );
}

function Screen({ section, readOnly }: { section: Section; readOnly: boolean }) {
  switch (section.key) {
    case 'general':
      return <GeneralPanel readOnly={readOnly} />;
    case 'hours':
      return <HoursPanel readOnly={readOnly} />;
    case 'avail':
      return <BookabilityPanel readOnly={readOnly} />;
    case 'zones':
      return <ZonesPanel readOnly={readOnly} />;
    case 'stay':
      return <StayPanel readOnly={readOnly} />;
    case 'arrival':
      return <ArrivalPanel readOnly={readOnly} />;
    case 'rules':
      return <RulesPanel readOnly={readOnly} />;
    case 'gtags':
      return <TagsPanel kind="guest" readOnly={readOnly} />;
    case 'rtags':
      return <TagsPanel kind="reservation" readOnly={readOnly} />;
    case 'phases':
      return <PhasesPanel readOnly={readOnly} />;
    case 'rtypes':
      return <ReservationTypesPanel readOnly={readOnly} />;
    case 'offers':
      return <OffersPanel readOnly={readOnly} />;
    case 'bx':
      return <BookingExperiencesPanel readOnly={readOnly} />;
    case 'menus':
      return <MenusPanel readOnly={readOnly} />;
    case 'gcards':
      return <ProductsPanel readOnly={readOnly} />;
    case 'intg':
      return <IntegrationsPanel />;
    case 'more':
      return <MorePanel />;
    case 'reviews':
      return <ReviewsPanel readOnly={readOnly} />;
    case 'setup':
      return <SetupPanel readOnly={readOnly} />;
    case 'widget':
      return <WidgetOverview readOnly={readOnly} />;
    case 'wed':
      return <WidgetPanel readOnly={readOnly} />;
    case 'emails':
      return <EmailsPanel readOnly={readOnly} />;
    case 'messages':
      return <MessagesPanel />;
    case 'google':
      return <GooglePanel readOnly={readOnly} />;
    case 'pos':
      return <PosPanel readOnly={readOnly} />;
    case 'import':
      return <ImportPanel />;
    case 'staff':
      return <StaffPanel readOnly={readOnly} />;
    case 'mkt':
      return <MarketingSenderPanel readOnly={readOnly} />;
    case 'hq':
      return <HqPanel />;
  }
}
