import { ATTACHMENT_LIMITS, type Attachment, type AttachmentLink, type Reservation } from '@guestit/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE, ApiError } from '../../lib/api/client';
import { errorKey } from '../../lib/api/messages';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { ATTACHMENT_ACCEPT, isAttachable } from './files';
import { useAttachmentLink, useAttachments, useUploadAttachment } from './queries';

/**
 * The files on the simple reservation card (DR-205): what is there, open it, add one. Deleting and pasting stay
 * in the full Attachments section. The server takes files from who manages the location only (DR-202), so only
 * they see the add row; without files and without that right there is nothing here at all.
 */
export function ReservationFiles({ reservation: r }: { reservation: Reservation }) {
  const { t } = useTranslation();
  const can = useCan();
  const mayAdd = can('reservation.modify') && can('settings.modify');
  const [added, setAdded] = useState(false);
  const has = r.attachmentCount > 0 || added;
  const list = useAttachments(r.id, has && can('reservation.read'));
  const upload = useUploadAttachment(r.id);
  const link = useAttachmentLink();
  const [open, setOpen] = useState<{ id: string; link: AttachmentLink } | null>(null);
  const [problem, setProblem] = useState('');

  const explain = (error: unknown) =>
    error instanceof ApiError && error.code.startsWith('ATTACHMENT')
      ? t(`attach.error.${error.code}`, { defaultValue: t(errorKey(error)) })
      : t(errorKey(error));
  const add = async (picked: File[]) => {
    setProblem('');
    for (const file of picked) {
      if (!isAttachable(file)) setProblem(t('attach.error.ATTACHMENT_TYPE'));
      else if (file.size > ATTACHMENT_LIMITS.fileBytes) setProblem(t('attach.error.ATTACHMENT_TOO_LARGE'));
      else {
        try {
          await upload.mutateAsync({ file, filename: file.name });
          setAdded(true);
        } catch (error) {
          setProblem(explain(error));
        }
      }
    }
  };
  const view = async (file: Attachment) => {
    setProblem('');
    if (open?.id === file.id) return setOpen(null);
    try {
      setOpen({ id: file.id, link: await link.mutateAsync(file.id) });
    } catch (error) {
      setProblem(explain(error));
    }
  };

  const items = has ? (list.data?.items ?? []) : [];
  if (!has && !mayAdd) return null;
  return (
    <div className="qp-box sr-files" data-testid="reservation-files">
      {items.map((file) => (
        <div key={file.id}>
          <button
            type="button"
            className="qp-line"
            disabled={file.scanStatus !== 'clean'}
            aria-expanded={open?.id === file.id}
            onClick={() => void view(file)}
          >
            <span className="qp-ico">
              <Icon name="file" />
            </span>
            <b className="nm">{file.filename}</b>{' '}
            <span className="r">
              {file.scanStatus === 'clean'
                ? t(open?.id === file.id ? 'attach.hide' : 'attach.view')
                : t(`attach.status.${file.scanStatus}`)}
            </span>
          </button>
          {open?.id === file.id ? (
            <div className="sr-file">
              {file.contentType === 'application/pdf' ? (
                <iframe title={file.filename} src={`${API_BASE}${open.link.url}`} />
              ) : (
                <img alt={file.filename} src={`${API_BASE}${open.link.url}`} />
              )}
              <a href={`${API_BASE}${open.link.url}`} target="_blank" rel="noopener noreferrer">
                {t('attach.newTab')}
              </a>
            </div>
          ) : null}
        </div>
      ))}
      {mayAdd && items.length < ATTACHMENT_LIMITS.perReservation ? (
        <label className="qp-line qp-file">
          <span className="qp-ico">
            <Icon name="clip" />
          </span>
          <b>
            {upload.isPending ? t('attach.uploading') : t(items.length ? 'res.quick.addMore' : 'res.quick.addFile')}
          </b>
          <input
            type="file"
            multiple
            className="sr-only"
            accept={ATTACHMENT_ACCEPT}
            disabled={upload.isPending}
            onChange={(event) => {
              const picked = [...(event.target.files ?? [])];
              event.target.value = '';
              void add(picked);
            }}
          />
        </label>
      ) : null}
      {problem ? (
        <p className="sr-fileproblem" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
