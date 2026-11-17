import type { ExternalLink } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { useMe } from '../../lib/session/session';
import { Icon } from '../../ui/Icon';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { invalidFields, TextInput } from '../settings/controls';
import { consoleRights, linkableLocations, reasonOk, sortLinks } from './model';
import { ADMIN_KEY, useAdminLocations, useExternalLinks } from './queries';

/** Conflicts this page explains in its own words. */
const LINK_CONFLICTS = ['EXTERNAL_LINK_OPEN', 'EXTERNAL_RECORD_LINKED', 'EXTERNAL_LINK_STATE'];

function useLinkError() {
  const { t } = useTranslation();
  const toast = useToast();
  return (error: unknown) => {
    if (error instanceof StepUpCancelled || isCode(error, 'VALIDATION_FAILED')) return;
    const known = LINK_CONFLICTS.find((code) => isCode(error, code));
    toast.show(known ? t(`admin.links.errors.${known}`) : t(errorKey(error)));
  };
}

/**
 * Guestit Admin → Restaurant links (block B27b; ADM-002; decision B6; register
 * DR-79 c, DR-02): a Guestit Admin links a location to its record in the
 * third-party restaurant system. The record is entered by hand — there is no
 * connection to that system yet — and compared side by side before it is
 * verified. Only verified links will be synchronised (block B34). Every change
 * asks for the password and is audited.
 */
export function LinksPage() {
  const { t } = useTranslation();
  const me = useMe();
  const rights = consoleRights(me.data);
  const links = useExternalLinks(rights.verify);
  const locations = useAdminLocations(rights.verify && rights.read);
  if (!rights.verify) return <EmptyState title={t('admin.links.noAccess')} />;
  if (links.isPending || locations.isPending) return <LoadingState />;
  if (links.error || !links.data) return <ErrorState error={links.error} onRetry={() => void links.refetch()} />;
  if (locations.error || !locations.data) {
    return <ErrorState error={locations.error} onRetry={() => void locations.refetch()} />;
  }
  const items = sortLinks(links.data.items);
  const free = linkableLocations(locations.data.items, items);
  return (
    <div className="resscreen admpage">
      <div className="screenhead">
        <div>
          <h1>{t('admin.links.title')}</h1>
          <p className="sub">{t('admin.links.sub')}</p>
        </div>
      </div>
      <div className="setstack">
        <div className="secguide" role="note">
          {t('admin.links.pending')}
        </div>
        <ProposeForm locations={free} />
        {items.length === 0 ? (
          <div className="edcard setcard">
            <EmptyState title={t('admin.links.empty')} />
          </div>
        ) : (
          items.map((link) => <LinkCard key={link.id} link={link} />)
        )}
      </div>
    </div>
  );
}

interface Draft {
  locationId: string;
  externalRestaurantId: string;
  externalName: string;
  externalTown: string;
  externalAddress: string;
}

const blank: Draft = {
  locationId: '',
  externalRestaurantId: '',
  externalName: '',
  externalTown: '',
  externalAddress: '',
};

function ProposeForm({
  locations,
}: {
  locations: { id: string; name: string; organisationName: string; town: string }[];
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const id = useId();
  const queryClient = useQueryClient();
  const submit = useSubmitKey();
  const onError = useLinkError();
  const { guard, panel } = useStepUp();
  const [draft, setDraft] = useState<Draft>(blank);
  const optional = (value: string) => (value.trim() ? value.trim() : undefined);
  const propose = useMutation({
    mutationFn: () =>
      guard(() =>
        api.proposeExternalLink(
          {
            locationId: draft.locationId,
            externalRestaurantId: draft.externalRestaurantId.trim(),
            externalName: draft.externalName.trim(),
            ...(optional(draft.externalTown) ? { externalTown: optional(draft.externalTown) } : {}),
            ...(optional(draft.externalAddress) ? { externalAddress: optional(draft.externalAddress) } : {}),
          },
          { idempotencyKey: submit.current() },
        ),
      ),
    onSuccess: async () => {
      submit.renew();
      await queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
      toast.show(t('admin.links.proposedDone'));
      setDraft(blank);
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  const bad = invalidFields(propose.error);
  const complete =
    draft.locationId !== '' && draft.externalRestaurantId.trim() !== '' && draft.externalName.trim() !== '';
  return (
    <div className="edcard setcard">
      <div className="edtitle">
        <h2>{t('admin.links.new')}</h2>
        <p className="meta">{t('admin.links.newMeta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <div className="field">
            <label htmlFor={`${id}-location`}>
              {t('admin.links.location')}
              <span className="req">*</span>
            </label>
            <select
              id={`${id}-location`}
              value={draft.locationId}
              aria-invalid={bad.has('locationId') || undefined}
              onChange={(e) => setDraft({ ...draft, locationId: e.target.value })}
            >
              <option value="">{t('admin.links.chooseLocation')}</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.organisationName} · {l.name} ({l.town})
                </option>
              ))}
            </select>
            {locations.length === 0 ? <p className="t-sm ink3">{t('admin.links.allLinked')}</p> : null}
          </div>
          <div className="setgrid">
            <TextInput
              label={t('admin.links.externalId')}
              required
              maxLength={100}
              value={draft.externalRestaurantId}
              invalid={bad.has('externalRestaurantId') || isCode(propose.error, 'EXTERNAL_RECORD_LINKED')}
              onChange={(v) => setDraft({ ...draft, externalRestaurantId: v })}
            />
            <TextInput
              label={t('admin.links.externalName')}
              required
              maxLength={200}
              value={draft.externalName}
              invalid={bad.has('externalName')}
              onChange={(v) => setDraft({ ...draft, externalName: v })}
            />
            <TextInput
              label={t('admin.links.externalTown')}
              maxLength={100}
              value={draft.externalTown}
              invalid={bad.has('externalTown')}
              onChange={(v) => setDraft({ ...draft, externalTown: v })}
            />
            <TextInput
              label={t('admin.links.externalAddress')}
              maxLength={300}
              value={draft.externalAddress}
              invalid={bad.has('externalAddress')}
              onChange={(v) => setDraft({ ...draft, externalAddress: v })}
            />
          </div>
        </div>
        {panel}
      </div>
      <div className="pfoot">
        <span />
        <button
          type="button"
          className="btn-primary"
          disabled={propose.isPending || !complete}
          onClick={() => submit.once(() => propose.mutateAsync())}
        >
          {t('admin.links.propose')}
        </button>
      </div>
    </div>
  );
}

const STATUS_PILL: Record<ExternalLink['status'], string> = {
  proposed: 'cau',
  verified: 'pos',
  rejected: 'neu',
  unlinked: 'neu',
};

function LinkCard({ link }: { link: ExternalLink }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const id = useId();
  const queryClient = useQueryClient();
  const submit = useSubmitKey();
  const onError = useLinkError();
  const { guard, panel } = useStepUp();
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');
  const decide = useMutation({
    mutationFn: (action: 'verify' | 'reject' | 'unlink') =>
      guard(() =>
        api.decideExternalLink(
          link.id,
          action,
          action === 'verify' ? { version: link.version } : { version: link.version, reason: reason.trim() },
          { idempotencyKey: submit.current() },
        ),
      ),
    onSuccess: async (_saved, action) => {
      submit.renew();
      await queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
      toast.show(t(`admin.links.done.${action}`));
      setClosing(false);
      setReason('');
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const closeAction = link.status === 'verified' ? 'unlink' : 'reject';
  const open = link.status === 'proposed' || link.status === 'verified';
  return (
    <article className="edcard setcard" aria-label={`${link.location.name} · ${link.external.name}`}>
      <div className="edbar">
        <span className="saved">
          {link.organisationName} · {date.format(new Date(link.createdAt))}
        </span>
        <span className={`pill ${STATUS_PILL[link.status]}`}>{t(`admin.links.status.${link.status}`)}</span>
      </div>
      <div className="pbody">
        <div className="admcompare">
          <section aria-label={t('admin.links.guestitSide')}>
            <h3>{t('admin.links.guestitSide')}</h3>
            <dl>
              <dt>{t('admin.links.name')}</dt>
              <dd>{link.location.name}</dd>
              <dt>{t('admin.links.town')}</dt>
              <dd>{link.location.town}</dd>
              <dt>{t('admin.links.address')}</dt>
              <dd>{link.location.address ?? '—'}</dd>
            </dl>
          </section>
          <section aria-label={t('admin.links.externalSide')}>
            <h3>{t('admin.links.externalSide')}</h3>
            <dl>
              <dt>{t('admin.links.name')}</dt>
              <dd>{link.external.name}</dd>
              <dt>{t('admin.links.town')}</dt>
              <dd>{link.external.town ?? '—'}</dd>
              <dt>{t('admin.links.address')}</dt>
              <dd>{link.external.address ?? '—'}</dd>
              <dt>{t('admin.links.externalId')}</dt>
              <dd className="mono">{link.external.id}</dd>
            </dl>
          </section>
        </div>
        {link.closedReason ? (
          <p className="t-sm ink2">
            {t('admin.links.closedReason')}: {link.closedReason}
          </p>
        ) : null}
        {closing ? (
          <div className="edsec">
            <div className="field">
              <label htmlFor={`${id}-reason`}>
                {t(`admin.links.reason.${closeAction}`)}
                <span className="req">*</span>
              </label>
              <textarea
                id={`${id}-reason`}
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <p className="t-sm ink3">{t('admin.links.reasonHint')}</p>
            </div>
          </div>
        ) : null}
        {panel}
      </div>
      {open ? (
        <div className="pfoot">
          {closing ? (
            <>
              <button type="button" className="btn-secondary" onClick={() => setClosing(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={decide.isPending || !reasonOk(reason)}
                onClick={() => submit.once(() => decide.mutateAsync(closeAction))}
              >
                {t(`admin.links.action.${closeAction}`)}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn-secondary" onClick={() => setClosing(true)}>
                {t(`admin.links.action.${closeAction}`)}
              </button>
              {link.status === 'proposed' ? (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={decide.isPending}
                  onClick={() => submit.once(() => decide.mutateAsync('verify'))}
                >
                  <Icon name="check" /> {t('admin.links.action.verify')}
                </button>
              ) : (
                <span />
              )}
            </>
          )}
        </div>
      ) : null}
    </article>
  );
}
