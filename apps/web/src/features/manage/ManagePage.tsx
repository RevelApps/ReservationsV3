import type { Locale, ManageView } from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { ApiError, NetworkError } from '../../lib/api/client';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatBusinessDate, formatDateTime } from '../../lib/i18n';
import { uiLocale } from '../../lib/session/browser-memory';
import { LoadingState } from '../../ui/States';
import { publicApi } from '../public-booking/api';
import { AgreedExperience } from '../public-booking/ExperienceCard';
import { LocationInfo } from '../public-booking/LocationInfo';
import { PublicShell } from '../public-booking/PublicShell';
import { ManageChange } from './ManageChange';

/**
 * The guest's own page, /manage/<token> (block B37; RES-013; register DR-67 b):
 * the reservation, a change of date, time and party size (FEAT-022), and a
 * free cancellation up to and including exactly `cancelHours` before arrival. After that the page shows the restaurant's
 * contact details instead. The server decides (`canCancel`, `cancelUntil`);
 * the token is the only key and is never stored or logged by the page.
 */
export function ManagePage() {
  const { t, i18n } = useTranslation();
  const { token = '' } = useParams();
  const queryClient = useQueryClient();
  const view = useQuery({
    queryKey: ['pub', 'manage', token],
    queryFn: () => publicApi.manageView(token),
    retry: false,
  });

  // The language of the booking, unless this browser chose one (decision B7).
  const reservationLanguage = view.data?.reservation.language;
  useEffect(() => {
    if (reservationLanguage && !uiLocale.get() && i18n.resolvedLanguage !== reservationLanguage) {
      void i18n.changeLanguage(reservationLanguage);
    }
  }, [reservationLanguage, i18n]);
  useEffect(() => {
    document.title = t('pub.manage.title');
  }, [t]);

  if (view.isPending) {
    return (
      <PublicShell>
        <LoadingState label={t('pub.manage.loading')} />
      </PublicShell>
    );
  }
  if (view.isError) {
    const status = view.error instanceof ApiError ? view.error.status : 0;
    const kind = status === 410 ? 'expired' : status === 404 ? 'invalid' : null;
    return (
      <PublicShell>
        <div className="pub-state" role={kind ? undefined : 'alert'}>
          {kind ? (
            <>
              <h1>{t(`pub.manage.${kind}.title`)}</h1>
              <p>{t(`pub.manage.${kind}.body`)}</p>
            </>
          ) : (
            <>
              <h1>{t('pub.loadFailed')}</h1>
              <button type="button" className="pub-cta" onClick={() => void view.refetch()}>
                {t('pub.retry')}
              </button>
            </>
          )}
        </div>
      </PublicShell>
    );
  }
  return (
    <PublicShell location={view.data.location}>
      <ManageDetails
        token={token}
        data={view.data}
        onChanged={(next) => queryClient.setQueryData(['pub', 'manage', token], next)}
        onStale={() => void view.refetch()}
      />
      <LocationInfo openingHours={view.data.location.openingHours} />
    </PublicShell>
  );
}

function ManageDetails({
  token,
  data,
  onChanged,
  onStale,
}: {
  token: string;
  data: ManageView;
  onChanged: (view: ManageView) => void;
  onStale: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const key = useSubmitKey();
  // ZC item 1 (Codex): the confirmation belongs to the eligibility the guest saw when asked (late or free).
  // A refresh that flips lateCancel (the deadline passed while the page was open) closes it, so the
  // guest is asked again with the right text and an old button can never send acceptLate.
  const late = data.lateCancel === true;
  const [askedLate, setAskedLate] = useState<boolean | null>(null);
  // A stale confirmation is dropped (adjusting state while rendering), so it never comes back by itself.
  if (askedLate !== null && askedLate !== late) setAskedLate(null);
  const confirming = askedLate === late;
  const setConfirming = (on: boolean) => setAskedLate(on ? late : null);
  const acceptKey = useSubmitKey();
  const [accepting, setAccepting] = useState(false);
  const [acceptFailed, setAcceptFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<'cancelled' | 'failed' | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { reservation, location } = data;
  const cancelUntil = formatDateTime(data.cancelUntil, locale, location.timeZone);
  const open = reservation.bookingStatus === 'confirmed' || reservation.bookingStatus === 'request';
  const contact = location.phone ? t('pub.manage.contactPhone', { phone: location.phone }) : t('pub.manage.contact');

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  // FEAT-022: the e-mail's Cancel button (#cancel) brings the guest to the cancel button; it still asks first.
  useEffect(() => {
    if (window.location.hash !== '#cancel') return;
    cancelRef.current?.scrollIntoView?.({ block: 'center' });
    cancelRef.current?.focus();
  }, []);

  const cancel = () =>
    key.once(async () => {
      setBusy(true);
      try {
        // ZC item 1: a late cancellation only when the guest saw the warning; else 409 and they are asked again.
        const next = await publicApi.manageCancel(token, key.current(), late);
        key.renew();
        setConfirming(false);
        setMessage('cancelled');
        setAcceptFailed(false);
        onChanged(next);
      } catch (error) {
        if (!(error instanceof NetworkError)) key.renew();
        setConfirming(false);
        // 409 CANCEL_WINDOW_CLOSED or LATE_CANCEL_NOT_CONFIRMED: the deadline passed while the page was
        // open; show the fresh state (the late warning, to confirm again).
        if (error instanceof ApiError && error.status === 409) onStale();
        else setMessage('failed');
      } finally {
        setBusy(false);
      }
    });

  // ZC item 6: the restaurant proposed another time for this request; accepting moves and confirms it.
  // The proposal as shown: the server refuses it when staff replaced it meanwhile.
  const shown = data.proposal;
  const accept = () =>
    acceptKey.once(async () => {
      if (!shown) return;
      setAccepting(true);
      setAcceptFailed(false);
      try {
        const next = await publicApi.manageAcceptProposal(
          token,
          { date: shown.date, time: shown.time },
          acceptKey.current(),
        );
        acceptKey.renew();
        onChanged(next);
      } catch (error) {
        if (!(error instanceof NetworkError)) acceptKey.renew();
        // 409 NO_PROPOSAL or CAPACITY_CHANGED: the proposal no longer stands; show the fresh state.
        if (error instanceof ApiError && error.status === 409) onStale();
        setAcceptFailed(true);
      } finally {
        setAccepting(false);
      }
    });
  // The note stays when the fresh state no longer shows the proposal (Codex: e.g. staff locked the table).
  const acceptNote =
    acceptFailed && reservation.bookingStatus === 'request' ? (
      <p className="pub-note pub-warn" role="alert">
        {t('pub.manage.proposal.failed')} {contact}
      </p>
    ) : null;
  const proposal = data.proposal ? (
    <div className="pub-confirm" role="group" aria-label={t('pub.manage.proposal.title')}>
      <p>
        {t('pub.manage.proposal.body', {
          when: `${formatBusinessDate(data.proposal.date, locale)} · ${data.proposal.time}`,
        })}
      </p>
      {acceptNote}
      <button type="button" className="pub-cta" disabled={accepting} onClick={accept}>
        {accepting ? t('pub.details.busy') : t('pub.manage.proposal.accept')}
      </button>
    </div>
  ) : (
    acceptNote
  );

  let action;
  if (reservation.bookingStatus === 'cancelled') {
    action = (
      <p className="pub-note" role="status">
        {message === 'cancelled' ? t('pub.manage.cancelled') : t('pub.manage.alreadyCancelled')}
      </p>
    );
  } else if (data.canCancel) {
    action = (
      <>
        {/* ZC item 1: past the deadline the restaurant still allows it; the guest is told it counts as late. */}
        {late ? (
          <p className="pub-note pub-warn" role="status">
            {t('pub.manage.lateCancel', { when: cancelUntil })}
          </p>
        ) : (
          <p>{t('pub.manage.cancelUntil', { when: cancelUntil })}</p>
        )}
        {message === 'failed' ? (
          <p className="pub-note pub-warn" role="alert">
            {t('pub.manage.failed')}
          </p>
        ) : null}
        {confirming ? (
          <div className="pub-confirm" role="group" aria-label={t('pub.manage.confirmCancel')}>
            <p>{t('pub.manage.confirmCancel')}</p>
            <button ref={confirmRef} type="button" className="pub-cta pub-danger" disabled={busy} onClick={cancel}>
              {busy ? t('pub.details.busy') : t('pub.manage.yesCancel')}
            </button>
            <button type="button" className="pub-back" onClick={() => setConfirming(false)}>
              {t('pub.manage.keep')}
            </button>
          </div>
        ) : (
          <button
            ref={cancelRef}
            id="cancel"
            type="button"
            className="pub-cta pub-danger"
            onClick={() => setConfirming(true)}
          >
            {t('pub.manage.cancel')}
          </button>
        )}
      </>
    );
  } else if (open && reservation.visitStatus === 'expected') {
    action = (
      <p className="pub-note" role="status">
        {t('pub.manage.windowClosed', { when: cancelUntil })} {contact}
      </p>
    );
  } else {
    action = (
      <p className="pub-note" role="status">
        {t('pub.manage.notCancellable')} {contact}
      </p>
    );
  }

  return (
    <div className="pub-flow">
      <h1>{t('pub.manage.title')}</h1>
      <dl className="pub-sum">
        {reservation.guestName ? (
          <div>
            <dt>{t('pub.manage.name')}</dt>
            <dd>{reservation.guestName}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('pub.manage.when')}</dt>
          <dd>
            {formatBusinessDate(reservation.date, locale)} · {reservation.time}
          </dd>
        </div>
        <div>
          <dt>{t('pub.manage.guests')}</dt>
          <dd>{t('pub.party.guests', { count: reservation.partySize })}</dd>
        </div>
        {reservation.reservationType ? (
          <div>
            <dt>{t('pub.type.summary')}</dt>
            <dd>{reservation.reservationType}</dd>
          </div>
        ) : null}
        {/* Block B32 (FEAT-007 P4): what the guest was promised. */}
        {reservation.experience ? <AgreedExperience experience={reservation.experience} /> : null}
        <div>
          <dt>{t('pub.manage.where')}</dt>
          <dd>
            {location.name}, {location.town}
          </dd>
        </div>
        <div>
          <dt>{t('pub.manage.statusLabel')}</dt>
          <dd>{t(`pub.manage.status.${reservation.bookingStatus}`)}</dd>
        </div>
      </dl>
      {proposal}
      <ManageChange token={token} data={data} onChanged={onChanged} onStale={onStale} contact={contact} />
      {action}
    </div>
  );
}
