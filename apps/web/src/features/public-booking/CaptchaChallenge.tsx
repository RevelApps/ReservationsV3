import { type CaptchaProvider, TEST_CAPTCHA_TOKEN } from '@guestit/contracts';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

interface Props {
  provider: CaptchaProvider;
  phone: string | null;
  /** The provider's answer; the page repeats the refused request with it (header X-Captcha-Token). */
  onSolved: (token: string) => void;
  onBack: () => void;
}

/**
 * The captcha step (decision B10; register DR-67 a, DR-77). It appears only
 * when the server answered 403 CAPTCHA_REQUIRED, never for an ordinary
 * booking. Provider-neutral: each provider renders its own challenge here and
 * hands back a token. No provider is chosen yet, so `unconfigured` refers the
 * guest to the restaurant; `test` is the test double of the end-to-end tests.
 */
export function CaptchaChallenge({ provider, phone, onSolved, onBack }: Props) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="pub-captcha" aria-labelledby="pub-captcha-title">
      <h2 id="pub-captcha-title" ref={heading} tabIndex={-1}>
        {t('pub.captcha.title')}
      </h2>
      {provider === 'test' ? (
        <>
          <p>{t('pub.captcha.body')}</p>
          <button type="button" className="pub-cta" onClick={() => onSolved(TEST_CAPTCHA_TOKEN)}>
            {t('pub.captcha.test')}
          </button>
        </>
      ) : (
        <p role="alert">{phone ? t('pub.captcha.unconfiguredPhone', { phone }) : t('pub.captcha.unconfigured')}</p>
      )}
      <button type="button" className="pub-back" onClick={onBack}>
        {t('pub.captcha.back')}
      </button>
    </section>
  );
}
