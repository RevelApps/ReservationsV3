import { type CaptchaSettings, TEST_CAPTCHA_TOKEN } from '@guestit/contracts';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { TurnstileWidget } from '../../lib/captcha/Turnstile';

interface Props {
  captcha: CaptchaSettings;
  phone: string | null;
  /** The provider's answer; the page repeats the refused request with it (header X-Captcha-Token). */
  onSolved: (token: string) => void;
  onBack: () => void;
  /** DR-77: the server refused answers more often than the one automatic retry; the guest starts the widget. */
  waits?: boolean;
}

/**
 * The captcha step (decision B10; register DR-67 a, DR-77 a). It appears only
 * when the server answered 403 CAPTCHA_REQUIRED, never for an ordinary
 * booking. `turnstile` renders Cloudflare's widget with the site key the
 * server sent; `unconfigured` (or Turnstile without a site key) refers the
 * guest to the restaurant; `test` is the test double of the end-to-end tests.
 */
export function CaptchaChallenge({ captcha, phone, onSolved, onBack, waits = false }: Props) {
  const { t, i18n } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const unavailable = phone ? t('pub.captcha.unconfiguredPhone', { phone }) : t('pub.captcha.unconfigured');
  return (
    <section className="pub-captcha" aria-labelledby="pub-captcha-title">
      <h2 id="pub-captcha-title" ref={heading} tabIndex={-1}>
        {t('pub.captcha.title')}
      </h2>
      {captcha.provider === 'test' ? (
        <>
          <p>{t('pub.captcha.body')}</p>
          <button type="button" className="pub-cta" onClick={() => onSolved(TEST_CAPTCHA_TOKEN)}>
            {t('pub.captcha.test')}
          </button>
        </>
      ) : captcha.provider === 'turnstile' && captcha.siteKey ? (
        <>
          <p>{t('pub.captcha.body')}</p>
          <TurnstileWidget
            siteKey={captcha.siteKey}
            language={i18n.resolvedLanguage}
            onSolved={onSolved}
            failedText={unavailable}
            {...(waits
              ? { waiting: { text: t('pub.captcha.refused'), retry: t('pub.captcha.retry'), className: 'pub-cta' } }
              : {})}
          />
        </>
      ) : (
        <p role="alert">{unavailable}</p>
      )}
      <button type="button" className="pub-back" onClick={onBack}>
        {t('pub.captcha.back')}
      </button>
    </section>
  );
}
