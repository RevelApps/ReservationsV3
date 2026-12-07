import { pickLocale } from '@guestit/contracts';
import type { IssuedPosSecret, PosConnection, PosEvent, PosEventStatus } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatDateTime } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { useScope } from '../reservations/queries';
import { invalidFields, TextInput } from './controls';
import { useSettingsKey } from './queries';

/** The event status pill's colour. */
const TONE: Record<PosEventStatus, string> = {
  seated: 'pos',
  unassigned: 'cau',
  refused: 'neg',
  rejected: 'neg',
  processing: 'neu',
};

const KNOWN = ['POS_CONNECTION_EXISTS', 'POS_CONNECTION_REMOVED', 'POS_WALKINS_UNAVAILABLE', 'STALE_VERSION'] as const;

function usePosError() {
  const { t } = useTranslation();
  const toast = useToast();
  return (error: unknown) => {
    if (error instanceof StepUpCancelled || isCode(error, 'VALIDATION_FAILED')) return;
    const known = KNOWN.find((code) => isCode(error, code));
    toast.show(known ? t(`settings.pos.errors.${known}`) : t(errorKey(error)));
  };
}

/**
 * Settings → Integrations → POS (block B35; POS-001; DR-03, DR-99): the
 * location's POS connections, the signing secret (shown once when issued),
 * and the log of walk-in events with what became of each. The POS only
 * sends to Guestit; nothing is written to it. Everything needs
 * integration.manage, changes a step-up; the server checks both.
 */
export function PosPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const connections = useQuery({ queryKey: useSettingsKey('pos'), queryFn: () => api.posConnections(scope) });
  const [issued, setIssued] = useState<IssuedPosSecret | null>(null);
  if (connections.isPending) return <LoadingState />;
  if (connections.error || !connections.data) {
    return <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />;
  }
  const items = connections.data.items.filter((c) => c.status !== 'removed');
  return (
    <div className="setstack">
      <div className="screenhead">
        <div>
          <h1>{t('settings.pos.title')}</h1>
          <p className="sub">{t('settings.pos.sub')}</p>
        </div>
        {readOnly ? <span className="pill neu">{t('settings.readOnly')}</span> : null}
      </div>
      <div className="secguide" role="note">
        {t('settings.pos.note')}
      </div>
      {issued ? <SecretCard issued={issued} onDone={() => setIssued(null)} /> : null}
      <section className="edcard setcard" aria-labelledby="pos-connections">
        <div className="edtitle">
          <h2 id="pos-connections">{t('settings.pos.connections')}</h2>
          <p className="meta">{t('settings.pos.connectionsMeta')}</p>
        </div>
        <div className="pbody">
          {items.length === 0 ? (
            <EmptyState title={t('settings.pos.empty')} />
          ) : (
            <ul className="poslist">
              {items.map((c) => (
                <ConnectionRow key={c.id} connection={c} readOnly={readOnly} onIssued={setIssued} />
              ))}
            </ul>
          )}
          {readOnly ? null : <AddForm />}
        </div>
      </section>
      <EventLog />
    </div>
  );
}

function ConnectionRow({
  connection: c,
  readOnly,
  onIssued,
}: {
  connection: PosConnection;
  readOnly: boolean;
  onIssued: (issued: IssuedPosSecret) => void;
}) {
  const { t, i18n } = useTranslation();
  const scope = useScope();
  const { location } = useCurrent();
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = useSettingsKey('pos');
  const submit = useSubmitKey();
  const onError = usePosError();
  const { guard, panel } = useStepUp();
  const locale = pickLocale([i18n.language]) ?? 'nl';
  const when = (value: string) => formatDateTime(value, locale, location.timezone);
  const issue = useMutation({
    mutationFn: () => guard(() => api.issuePosSecret(scope, c.id, c.version, { idempotencyKey: submit.current() })),
    onSuccess: async (issued) => {
      submit.renew();
      onIssued(issued);
      await queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  const remove = useMutation({
    mutationFn: () => guard(() => api.removePosConnection(scope, c.id)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
      toast.show(t('settings.pos.removedDone', { provider: c.provider }));
    },
    onError,
  });
  return (
    <li className="posrow" data-testid="pos-connection">
      <div className="posmain">
        <b>{c.provider}</b>
        <span className={`pill ${c.status === 'active' ? 'pos' : 'cau'}`}>{t(`settings.pos.status.${c.status}`)}</span>
        <div className="t-sm ink3">
          {c.secretIssuedAt
            ? t('settings.pos.secretSince', { when: when(c.secretIssuedAt) })
            : t('settings.pos.noSecret')}
          {' · '}
          {c.lastEventAt ? t('settings.pos.lastEvent', { when: when(c.lastEventAt) }) : t('settings.pos.noEvents')}
        </div>
      </div>
      {readOnly ? null : (
        <div className="rowflex">
          <button
            type="button"
            className="btn-secondary"
            disabled={issue.isPending}
            onClick={() => submit.once(() => issue.mutateAsync())}
          >
            <Icon name="lock" /> {c.secretIssuedAt ? t('settings.pos.rotate') : t('settings.pos.issue')}
          </button>
          <button
            type="button"
            className="btn-text"
            disabled={remove.isPending}
            aria-label={t('settings.pos.removeLabel', { provider: c.provider })}
            onClick={() => remove.mutate()}
          >
            <Icon name="trash" /> {t('settings.pos.remove')}
          </button>
        </div>
      )}
      {panel}
    </li>
  );
}

/** The secret and the address, this once (DR-99 b): Guestit cannot show the secret again. */
function SecretCard({ issued, onDone }: { issued: IssuedPosSecret; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const endpoint = `${window.location.origin}${issued.endpoint}`;
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.show(t('settings.pos.copied'));
    } catch {
      toast.show(t('settings.pos.copyFailed'));
    }
  };
  const box = (value: string, label: string) => (
    <div className="gurl">
      <input className="mono" readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn-secondary" onClick={() => void copy(value)}>
        {t('settings.pos.copy')}
      </button>
    </div>
  );
  return (
    <section className="edcard setcard possecret" aria-labelledby="pos-secret" data-testid="pos-secret">
      <div className="edtitle">
        <h2 id="pos-secret">{t('settings.pos.secretTitle', { provider: issued.connection.provider })}</h2>
        <p className="meta">{t('settings.pos.secretMeta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.pos.endpoint')}</h3>
          {box(endpoint, t('settings.pos.endpoint'))}
          <h3>{t('settings.pos.secret')}</h3>
          {box(issued.secret, t('settings.pos.secret'))}
          <p className="t-sm ink3">{t('settings.pos.signing')}</p>
        </div>
      </div>
      <div className="pfoot">
        <span />
        <button type="button" className="btn-primary" onClick={onDone}>
          {t('settings.pos.saved')}
        </button>
      </div>
    </section>
  );
}

function AddForm() {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = useSettingsKey('pos');
  const submit = useSubmitKey();
  const onError = usePosError();
  const { guard, panel } = useStepUp();
  const [provider, setProvider] = useState('');
  const create = useMutation({
    mutationFn: () =>
      guard(() => api.createPosConnection(scope, { provider: provider.trim() }, { idempotencyKey: submit.current() })),
    onSuccess: async () => {
      submit.renew();
      await queryClient.invalidateQueries({ queryKey: key });
      toast.show(t('settings.pos.addedDone', { provider: provider.trim() }));
      setProvider('');
    },
    onError: (error) => {
      submit.renew();
      onError(error);
    },
  });
  const bad = invalidFields(create.error);
  return (
    <div className="edsec posadd">
      <h3>{t('settings.pos.add')}</h3>
      <div className="rowflex wrap">
        <TextInput
          label={t('settings.pos.provider')}
          required
          maxLength={60}
          value={provider}
          invalid={bad.has('provider') || isCode(create.error, 'POS_CONNECTION_EXISTS')}
          onChange={setProvider}
        />
        <button
          type="button"
          className="btn-primary"
          disabled={create.isPending || provider.trim().length < 2}
          onClick={() => submit.once(() => create.mutateAsync())}
        >
          {t('settings.pos.addButton')}
        </button>
      </div>
      {panel}
    </div>
  );
}

function EventLog() {
  const { t, i18n } = useTranslation();
  const scope = useScope();
  const { location } = useCurrent();
  const events = useQuery({ queryKey: useSettingsKey('pos-events'), queryFn: () => api.posEvents(scope) });
  const locale = pickLocale([i18n.language]) ?? 'nl';
  return (
    <section className="edcard setcard" aria-labelledby="pos-events">
      <div className="edtitle">
        <h2 id="pos-events">{t('settings.pos.events')}</h2>
        <p className="meta">{t('settings.pos.eventsMeta')}</p>
      </div>
      <div className="pbody admscroll">
        {events.isPending ? (
          <LoadingState />
        ) : events.error || !events.data ? (
          <ErrorState error={events.error} onRetry={() => void events.refetch()} />
        ) : events.data.items.length === 0 ? (
          <EmptyState title={t('settings.pos.noEventsYet')} />
        ) : (
          <table className="tbl" aria-label={t('settings.pos.events')}>
            <thead>
              <tr>
                <th>{t('settings.pos.col.when')}</th>
                <th>{t('settings.pos.col.party')}</th>
                <th>{t('settings.pos.col.table')}</th>
                <th>{t('settings.pos.col.result')}</th>
                <th className="admhide">{t('settings.pos.col.provider')}</th>
              </tr>
            </thead>
            <tbody>
              {events.data.items.map((e) => (
                <EventRow key={e.id} event={e} when={formatDateTime(e.receivedAt, locale, location.timezone)} />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function EventRow({ event: e, when }: { event: PosEvent; when: string }) {
  const { t } = useTranslation();
  return (
    <tr data-testid="pos-event">
      <td className="t-sm">{when}</td>
      <td>{e.partySize ?? '–'}</td>
      <td>{e.seatLabel ?? e.tableRef ?? '–'}</td>
      <td>
        <span className={`pill ${TONE[e.status]}`}>{t(`settings.pos.result.${e.status}`)}</span>
        {e.reason ? <div className="t-sm ink3">{t(`settings.pos.reason.${e.reason}`)}</div> : null}
      </td>
      <td className="t-sm admhide">{e.provider}</td>
    </tr>
  );
}
