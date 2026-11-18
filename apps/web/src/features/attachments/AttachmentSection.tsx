import { ATTACHMENT_LIMITS, type Attachment, type AttachmentLink, type Locale } from '@guestit/contracts';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { API_BASE, ApiError } from '../../lib/api/client';
import { errorKey } from '../../lib/api/messages';
import { formatDateTime } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { useAttachmentLink, useAttachments, useDeleteAttachment, useUploadAttachment } from './queries';

/**
 * The Attachments section of the reservation details (block B30; FEAT-005
 * P4, P9; register DR-91). Paste first (Ctrl/Cmd+V anywhere in the open
 * details, or the button), then the drop zone that is also the file picker
 * (on a phone it offers the camera). A file waits for the malware scan;
 * only a clean file can be viewed — inside the panel, or in a new tab.
 * Viewing needs reservation.read; adding and deleting reservation.modify.
 * The server decides everything again: type, size, limits, scan, access.
 */

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf';
const MB = 1024 * 1024;
/** Codes the section explains itself; anything else uses the common error messages. */
const OWN_CODES = new Set([
  'ATTACHMENT_TOO_LARGE',
  'ATTACHMENT_TYPE',
  'ATTACHMENT_EMPTY',
  'ATTACHMENT_MALFORMED',
  'ATTACHMENT_LIMIT_RESERVATION',
  'ATTACHMENT_LIMIT_LOCATION',
  'ATTACHMENTS_UNAVAILABLE',
  'ATTACHMENT_SCANNING',
  'ATTACHMENT_BLOCKED',
]);

type Notice = { tone: 'ok' | 'fout'; text: string } | null;

export function AttachmentSection({ reservationId }: { reservationId: string }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const mayChange = can('reservation.modify');
  const list = useAttachments(reservationId);
  const upload = useUploadAttachment(reservationId);
  const remove = useDeleteAttachment(reservationId);
  const link = useAttachmentLink();
  const [notice, setNotice] = useState<Notice>(null);
  const [open, setOpen] = useState<{ id: string; link: AttachmentLink } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputId = useId();
  const section = useRef<HTMLDivElement>(null);

  const explain = (error: unknown) => {
    if (error instanceof ApiError && OWN_CODES.has(error.code)) return t(`attach.error.${error.code}`);
    return t(errorKey(error));
  };

  const send = async (files: { file: Blob; filename?: string }[]) => {
    setNotice(null);
    for (const item of files) {
      // Refused before sending, with the limit stated (FEAT-005 § 7); the server checks again.
      if (item.file.size > ATTACHMENT_LIMITS.fileBytes) {
        setNotice({ tone: 'fout', text: t('attach.error.ATTACHMENT_TOO_LARGE') });
        continue;
      }
      try {
        const result = await upload.mutateAsync(item);
        setNotice({
          tone: 'ok',
          text: result.duplicate ? t('attach.duplicate') : t('attach.added', { name: result.attachment.filename }),
        });
      } catch (error) {
        setNotice({ tone: 'fout', text: explain(error) });
      }
    }
  };
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  // Ctrl/Cmd+V with an image attaches it while the details are open; text pastes are left alone (P4).
  useEffect(() => {
    if (!mayChange) return;
    const onPaste = (event: ClipboardEvent) => {
      const images = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith('image/'));
      const target = event.target;
      const typing = target instanceof Element && !!target.closest('input, textarea, [contenteditable="true"]');
      if (images.length === 0) {
        if (!typing && section.current?.isConnected) setNotice({ tone: 'fout', text: t('attach.noImage') });
        return;
      }
      event.preventDefault();
      void sendRef.current(images.map((file) => ({ file })));
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [mayChange, t]);

  const pasteButton = async () => {
    setNotice(null);
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((candidate) => candidate.startsWith('image/'));
        if (type) {
          await send([{ file: await item.getType(type) }]);
          return;
        }
      }
      setNotice({ tone: 'fout', text: t('attach.noImage') });
    } catch {
      // No clipboard permission (or no API): the keyboard always works.
      setNotice({ tone: 'fout', text: t('attach.pasteHint') });
    }
  };

  const view = async (attachment: Attachment) => {
    if (open?.id === attachment.id) {
      setOpen(null);
      return;
    }
    try {
      setOpen({ id: attachment.id, link: await link.mutateAsync(attachment.id) });
    } catch (error) {
      setNotice({ tone: 'fout', text: explain(error) });
    }
  };

  const confirmDelete = async (attachment: Attachment) => {
    try {
      await remove.mutateAsync(attachment.id);
      setConfirming(null);
      if (open?.id === attachment.id) setOpen(null);
      setNotice({ tone: 'ok', text: t('attach.deleted', { name: attachment.filename }) });
    } catch (error) {
      setNotice({ tone: 'fout', text: explain(error) });
    }
  };

  const items = list.data?.items ?? [];
  return (
    <div className="edsec attachments" ref={section} data-testid="attachments" data-info="attachments">
      <h3>
        {t('attach.title')}
        <span className="pill neu">
          {t('attach.count', { count: items.length, max: ATTACHMENT_LIMITS.perReservation })}
        </span>
      </h3>
      <p className="sub">{mayChange ? t('attach.subChange') : t('attach.subRead')}</p>

      {mayChange ? (
        <div className="attach-add">
          <button type="button" className="btn-primary" onClick={() => void pasteButton()} disabled={upload.isPending}>
            <Icon name="clip" /> {t('attach.paste')}
          </button>
          <label
            htmlFor={inputId}
            className={`dropzone${dragging ? ' on' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void send([...event.dataTransfer.files].map((file) => ({ file, filename: file.name })));
            }}
          >
            <span>{t('attach.drop')}</span>
            <span className="hint">{t('attach.limits', { mb: ATTACHMENT_LIMITS.fileBytes / MB })}</span>
          </label>
          <input
            id={inputId}
            type="file"
            className="sr-only"
            accept={ACCEPT}
            multiple
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              void send(files.map((file) => ({ file, filename: file.name })));
            }}
          />
        </div>
      ) : null}

      {upload.isPending ? (
        <p className="t-sm ink3" role="status">
          {t('attach.uploading')}
        </p>
      ) : null}
      {notice ? (
        <div className={`vmsg ${notice.tone}`} role={notice.tone === 'fout' ? 'alert' : 'status'}>
          <Icon name={notice.tone === 'ok' ? 'check' : 'x'} />
          <span>{notice.text}</span>
        </div>
      ) : null}

      {list.isPending ? (
        <p className="t-sm ink3">{t('common.loading')}</p>
      ) : list.isError ? (
        <p className="t-sm ink3">{explain(list.error)}</p>
      ) : items.length === 0 ? (
        <p className="t-sm ink3">{t('attach.empty')}</p>
      ) : (
        <ul className="attach-list">
          {items.map((attachment) => (
            <li key={attachment.id} className="linkrow" data-testid="attachment-row">
              <Icon name={attachment.contentType === 'application/pdf' ? 'file' : 'eye'} />
              <span className="tx">
                <b title={attachment.filename}>{attachment.filename}</b>
                <span>
                  {size(attachment.sizeBytes, locale)} · {attachment.uploadedBy?.name ?? t('attach.unknownUploader')} ·{' '}
                  {formatDateTime(attachment.createdAt, locale, location.timezone)}
                </span>
              </span>
              {attachment.scanStatus === 'clean' ? (
                <button type="button" className="btn-quiet" onClick={() => void view(attachment)}>
                  {open?.id === attachment.id ? t('attach.hide') : t('attach.view')}
                </button>
              ) : (
                <span className={`pill ${attachment.scanStatus === 'quarantined' ? 'neu' : 'neg'}`}>
                  {t(`attach.status.${attachment.scanStatus}`)}
                </span>
              )}
              {mayChange ? (
                confirming === attachment.id ? (
                  <span className="attach-confirm" role="group" aria-label={t('attach.confirmLabel')}>
                    <button
                      type="button"
                      className="btn-danger"
                      disabled={remove.isPending}
                      onClick={() => void confirmDelete(attachment)}
                    >
                      {t('attach.confirmDelete')}
                    </button>
                    <button type="button" className="btn-quiet" onClick={() => setConfirming(null)}>
                      {t('common.cancel')}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="icbtn"
                    aria-label={t('attach.delete', { name: attachment.filename })}
                    onClick={() => setConfirming(attachment.id)}
                  >
                    <Icon name="trash" />
                  </button>
                )
              ) : null}
              {open?.id === attachment.id ? (
                <div className="attach-view">
                  {attachment.contentType === 'application/pdf' ? (
                    <iframe title={attachment.filename} src={`${API_BASE}${open.link.url}`} />
                  ) : (
                    <img alt={attachment.filename} src={`${API_BASE}${open.link.url}`} />
                  )}
                  <a href={`${API_BASE}${open.link.url}`} target="_blank" rel="noopener noreferrer">
                    {t('attach.newTab')}
                  </a>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function size(bytes: number, locale: Locale): string {
  const format = (value: number, digits: number) =>
    new Intl.NumberFormat(locale === 'nl' ? 'nl-NL' : 'en-GB', { maximumFractionDigits: digits }).format(value);
  if (bytes < 1024 * 1024) return `${format(Math.max(1, Math.round(bytes / 1024)), 0)} kB`;
  return `${format(bytes / (1024 * 1024), 1)} MB`;
}
