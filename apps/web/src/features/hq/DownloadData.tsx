import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { useHqCan } from '../../lib/session/permissions';
import { useToast } from '../../ui/Toast';
import { StepUpCancelled, useStepUp } from '../auth/StepUp';

/**
 * Download the organisation's data as a ZIP of CSV files (block B28b;
 * decision B9; register DR-83 c): for an organisation-wide guest.export, after
 * the password (step-up). Available in trial, grace and read-only and to
 * every customer; the server builds the file on request and stores nothing.
 */
export function DownloadData({ className = 'btn', label }: { className?: string; label?: React.ReactNode }) {
  const { t } = useTranslation();
  const can = useHqCan();
  const { location } = useCurrent();
  const toast = useToast();
  const { guard, panel } = useStepUp();
  const run = useMutation({
    mutationFn: () => guard(() => api.exportOrganisation(location.organisationId)),
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.show(t('export.done'));
    },
    onError: (error) => {
      if (error instanceof StepUpCancelled) return;
      toast.show(t(errorKey(error)));
    },
  });
  if (!can('guest.export')) return null;
  return (
    <>
      <button type="button" className={className} disabled={run.isPending} onClick={() => run.mutate()}>
        {run.isPending ? t('export.preparing') : (label ?? t('export.download'))}
      </button>
      {panel}
    </>
  );
}

/** The HQ settings card (every organisation, DR-83 c). */
export function DownloadDataCard() {
  const { t } = useTranslation();
  const can = useHqCan();
  if (!can('guest.export')) return null;
  return (
    <section className="edcard setcard" aria-labelledby="export-title">
      <h2 id="export-title">{t('export.title')}</h2>
      <p className="t-sm ink3">{t('export.body')}</p>
      <DownloadData />
    </section>
  );
}
