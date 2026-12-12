import { type LocationPaymentSettings, PAYNL_SERVICE_ID_PATTERN } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useSubmitKey } from '../../lib/api/submit-key';
import { useMe } from '../../lib/session/session';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';
import { TextInput } from '../settings/controls';
import { consoleRights } from './model';
import { ADMIN_KEY, useAdminLocations, useLocationPaymentSettings } from './queries';

/**
 * Guestit Admin → Payments (FEAT-025; register DR-171 j): a restaurant's own
 * PAY. sales location (`SL-…`), under the platform's PAY. partner account.
 * It decides where guests' money goes, so only a Guestit role with
 * `trial.convert` sees this page; every change asks for the password, is
 * version-checked and audited. Without an own code the platform's default
 * sales location is used. No token or secret is ever shown or entered here.
 */
export function PaymentsPage() {
  const { t } = useTranslation();
  const id = useId();
  const me = useMe();
  const rights = consoleRights(me.data);
  const locations = useAdminLocations(rights.convert && rights.read);
  const [locationId, setLocationId] = useState('');
  if (!rights.convert) return <EmptyState title={t('admin.payments.noAccess')} />;
  if (locations.isPending) return <LoadingState />;
  if (locations.error || !locations.data) {
    return <ErrorState error={locations.error} onRetry={() => void locations.refetch()} />;
  }
  const items = locations.data.items.filter((l) => !l.archived);
  return (
    <div className="resscreen admpage">
      <div className="screenhead">
        <div>
          <h1>{t('admin.payments.title')}</h1>
          <p className="sub">{t('admin.payments.sub')}</p>
        </div>
      </div>
      <div className="setstack">
        <div className="secguide" role="note">
          {t('admin.payments.unconfirmed')}
        </div>
        <div className="edcard setcard">
          <div className="pbody">
            <div className="edsec">
              <div className="field">
                <label htmlFor={`${id}-location`}>{t('admin.links.location')}</label>
                <select id={`${id}-location`} value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                  <option value="">{t('admin.links.chooseLocation')}</option>
                  {items.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.organisationName} · {l.name} ({l.town})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>
        {locationId ? <LocationPayments key={locationId} locationId={locationId} /> : null}
      </div>
    </div>
  );
}

function LocationPayments({ locationId }: { locationId: string }) {
  const query = useLocationPaymentSettings(locationId, true);
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <PaymentForm settings={query.data} key={query.data.version} />;
}

function PaymentForm({ settings }: { settings: LocationPaymentSettings }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const submit = useSubmitKey();
  const { guard, panel } = useStepUp();
  const [code, setCode] = useState(settings.paynlServiceId ?? '');
  const trimmed = code.trim().toUpperCase();
  const valid = trimmed === '' || PAYNL_SERVICE_ID_PATTERN.test(trimmed);
  const save = useMutation({
    mutationFn: (next: string | null) =>
      guard(() =>
        api.updateLocationPaymentSettings(
          settings.locationId,
          { paynlServiceId: next, version: settings.version },
          { idempotencyKey: submit.current() },
        ),
      ),
    onSuccess: async (after) => {
      submit.renew();
      queryClient.setQueryData([...ADMIN_KEY, 'payment-settings', settings.locationId], after);
      await queryClient.invalidateQueries({ queryKey: [...ADMIN_KEY, 'payment-settings', settings.locationId] });
      toast.show(t('admin.payments.saved'));
    },
    onError: (error) => {
      submit.renew();
      if (error instanceof StepUpCancelled || isCode(error, 'VALIDATION_FAILED')) return;
      toast.show(isCode(error, 'STALE_VERSION') ? t('admin.payments.stale') : t(errorKey(error)));
    },
  });
  const unchanged = (trimmed || null) === settings.paynlServiceId;
  return (
    <div className="edcard setcard" data-testid="admin-payments-form">
      <div className="edtitle">
        <h2>{t('admin.payments.salesLocation')}</h2>
        <p className="meta">{t('admin.payments.salesLocationMeta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <p className="t-sm" data-testid="admin-payments-status">
            {settings.provider === 'paynl'
              ? t('admin.payments.providerPaynl')
              : settings.provider === 'simulated'
                ? t('admin.payments.providerSimulated')
                : t('admin.payments.providerNone')}
          </p>
          <p className="t-sm ink3">
            {settings.defaultServiceId ? t('admin.payments.defaultSet') : t('admin.payments.defaultNone')}
          </p>
          {settings.testMode ? <p className="t-sm ink3">{t('admin.payments.testMode')}</p> : null}
          <div className="setgrid">
            <TextInput
              label={t('admin.payments.code')}
              maxLength={12}
              value={code}
              invalid={!valid || isCode(save.error, 'VALIDATION_FAILED')}
              onChange={setCode}
            />
          </div>
          {valid ? null : (
            <p className="field-error" role="alert">
              {t('admin.payments.codeInvalid')}
            </p>
          )}
        </div>
        {panel}
      </div>
      <div className="pfoot">
        {settings.paynlServiceId ? (
          <button
            type="button"
            className="btn-secondary"
            disabled={save.isPending}
            onClick={() => submit.once(() => save.mutateAsync(null))}
          >
            {t('admin.payments.clear')}
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          className="btn-primary"
          disabled={save.isPending || !valid || trimmed === '' || unchanged}
          onClick={() => submit.once(() => save.mutateAsync(trimmed))}
        >
          {t('admin.payments.save')}
        </button>
      </div>
    </div>
  );
}
