import type { MarketingSender } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { useLocationSender } from './queries';

/**
 * Who the guest sees as sender, and what happens to a reply (DR-175): from
 * Guestit's no-reply address a reply is lost unless a reply-to is set; with a
 * reply-to it goes there; a verified own address needs no warning.
 */
export function SenderNotice({ sender }: { sender: MarketingSender }) {
  const { t } = useTranslation();
  const from = `${sender.fromName} <${sender.fromAddress}>`;
  return (
    <div
      className="alert alert-info mkt-sender"
      role="status"
      data-testid="mkt-sender-warning"
      data-warning={sender.warning}
    >
      <p style={{ margin: 0 }}>
        <b>{t('mkt.sender.from', { from })}</b>
      </p>
      <p style={{ margin: 0 }}>
        {sender.warning === 'no_reply'
          ? t('mkt.sender.noReply', { address: sender.fromAddress })
          : sender.warning === 'replies_to'
            ? t('mkt.sender.repliesTo', { replyTo: sender.replyTo ?? '' })
            : t('mkt.sender.own')}
      </p>
    </div>
  );
}

/** The location's sender, for the composer and the test send. */
export function SenderWarning() {
  const sender = useLocationSender();
  if (!sender.data) return null;
  return <SenderNotice sender={sender.data.sender} />;
}
