import {
  type Locale,
  MARKETING_PLACEHOLDERS,
  MARKETING_SMS_MAX_BUDGET_CENTS,
  type MarketingSmsContentByLanguage,
  type MarketingSmsSettings,
  SMS_FIRSTNAME_SAMPLE,
  SMS_LIMITS,
  SMS_SENDER_PATTERN,
  smsCostCents,
  smsCount,
  SUPPORTED_LOCALES,
} from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatMoney } from '../../lib/i18n/format';
import { useCan } from '../../lib/session/permissions';
import { useScope } from '../reservations/queries';
import { marketingProblem } from './problem';
import { useMarketingSms, useRefreshMarketing } from './queries';

/**
 * The SMS of a campaign as the guest gets it (FEAT-026 P2; DR-176), for the
 * composer's live counter: from the shared number the text starts with the
 * restaurant's name; the placeholders are filled with a 10-letter first name
 * and the restaurant; the opt-out line (with STOP only from the shared number)
 * is added and counted. The server counts the same way and has the last word.
 */
export function composeSms(text: string, sender: string | null, language: Locale, sms: MarketingSmsSettings): string {
  const values: Record<string, string> = {
    firstname: SMS_FIRSTNAME_SAMPLE,
    restaurant: sms.restaurant,
    location: sms.restaurant,
  };
  const body = text.replace(/\{([a-z]+)\}/g, (match, name: string) => values[name] ?? match).trim();
  const named = sender ? body : `${sms.restaurant}: ${body}`;
  const line = (sender ? sms.optOutLinesNamed : sms.optOutLines)[language] ?? '';
  return `${named}\n${line}`;
}

const money = (cents: number, locale: Locale) => formatMoney(cents, 'EUR', locale);

/** What is left of the month's SMS budget, in cents (never below 0). */
export function remainingCents(sms: MarketingSmsSettings): number {
  return Math.max(0, sms.budgetCents - sms.usedCents - sms.reservedCents);
}

/**
 * The SMS part of the composer: the sender name (optional, 1-11 letters,
 * digits or spaces), the text per language with the live character and
 * segment counter (GSM-7 160/153, Unicode 70/67), and the cost estimate —
 * reachable guests × segments × price per segment — against what is left of
 * the location's monthly budget.
 */
export function SmsComposerFields({
  sender,
  onSender,
  content,
  onContent,
  language,
  onLanguage,
  defaultLanguage,
  onDefaultLanguage,
  reachable,
}: {
  sender: string;
  onSender: (value: string) => void;
  content: MarketingSmsContentByLanguage;
  onContent: (next: MarketingSmsContentByLanguage) => void;
  language: Locale;
  onLanguage: (language: Locale) => void;
  defaultLanguage: Locale;
  onDefaultLanguage: (language: Locale) => void;
  reachable: number | null;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const id = useId();
  const sms = useMarketingSms();
  const text = content[language]?.text ?? null;
  const senderValue = sender.trim();
  const senderOk = senderValue === '' || SMS_SENDER_PATTERN.test(senderValue);
  const count = sms.data && text !== null ? smsCount(composeSms(text, senderValue || null, language, sms.data)) : null;
  const tooLong = count !== null && count.segments > SMS_LIMITS.maxSegments;
  const cost =
    sms.data && count && reachable !== null ? smsCostCents(reachable * count.segments, sms.data.priceMillis) : null;
  return (
    <>
      {sms.data && !sms.data.available ? (
        <p className="alert alert-error" role="note">
          {t('mkt.sms.unavailable')}
        </p>
      ) : null}
      {sms.data && sms.data.budgetCents === 0 ? (
        <p className="alert alert-error" role="note" data-testid="mkt-sms-nobudget">
          {t('mkt.sms.noBudget')}
        </p>
      ) : null}
      <div className="edsec mkt-sms">
        <h3>{t('mkt.sms.sender')}</h3>
        <div className="field">
          <label htmlFor={`${id}-sender`}>{t('mkt.sms.senderLabel')}</label>
          <input
            id={`${id}-sender`}
            maxLength={SMS_LIMITS.senderLength}
            value={sender}
            aria-invalid={!senderOk}
            onChange={(e) => onSender(e.target.value)}
          />
          <span className={senderOk ? 'hint' : 'field-error'}>
            {senderOk ? t(senderValue ? 'mkt.sms.senderNamed' : 'mkt.sms.senderShared') : t('mkt.sms.senderInvalid')}
          </span>
        </div>
      </div>
      <div className="edsec mkt-sms">
        <h3>{t('mkt.sms.text')}</h3>
        <div className="pivot" role="tablist" aria-label={t('mkt.composer.languages')} style={{ marginBottom: 10 }}>
          {SUPPORTED_LOCALES.map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              aria-selected={language === l}
              className={language === l ? 'on' : undefined}
              onClick={() => onLanguage(l)}
            >
              {t(`language.${l}`)}
              {content[l] ? ' ✓' : ''}
            </button>
          ))}
        </div>
        {text !== null ? (
          <>
            <div className="field">
              <label htmlFor={`${id}-text`}>
                {t('mkt.sms.textLabel')}
                <span className="req">*</span>
              </label>
              <textarea
                id={`${id}-text`}
                rows={5}
                maxLength={SMS_LIMITS.text}
                value={text}
                onChange={(e) => onContent({ ...content, [language]: { text: e.target.value } })}
              />
              <span className="hint">
                {t('mkt.composer.placeholders', {
                  list: MARKETING_PLACEHOLDERS.map((p) => '{' + p + '}').join(' · '),
                })}
              </span>
            </div>
            {count ? (
              <p
                className={tooLong ? 'field-error' : 'hint'}
                role="status"
                aria-live="polite"
                data-testid="mkt-sms-counter"
              >
                {t(count.encoding === 'gsm7' ? 'mkt.sms.counterGsm' : 'mkt.sms.counterUnicode', {
                  characters: count.characters,
                  segments: count.segments,
                  per: count.perSegment,
                })}
                {tooLong ? ` ${t('mkt.sms.tooLong', { max: SMS_LIMITS.maxSegments })}` : ''}
              </p>
            ) : null}
            {sms.data ? (
              <p className="hint" data-testid="mkt-sms-optout">
                {t('mkt.sms.optOutAdded')}{' '}
                <span className="mono">{composeSms('', senderValue || null, language, sms.data).split('\n')[1]}</span>
              </p>
            ) : null}
            <div className="rowflex" style={{ gap: 8, flexWrap: 'wrap' }}>
              {language !== defaultLanguage ? (
                <>
                  <button type="button" className="btn-secondary" onClick={() => onDefaultLanguage(language)}>
                    {t('mkt.composer.makeDefault')}
                  </button>
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() => {
                      const next = { ...content };
                      delete next[language];
                      onContent(next);
                    }}
                  >
                    {t('mkt.composer.removeLanguage')}
                  </button>
                </>
              ) : (
                <span className="pill neu">{t('mkt.composer.defaultLanguage')}</span>
              )}
            </div>
          </>
        ) : (
          <div className="empty">
            <b>{t('mkt.composer.noText')}</b>
            {t('mkt.composer.noTextBody')}
            <button
              type="button"
              className="btn-secondary"
              style={{ marginTop: 8 }}
              onClick={() => onContent({ ...content, [language]: { text: content[defaultLanguage]?.text ?? '' } })}
            >
              {t('mkt.composer.addLanguage')}
            </button>
          </div>
        )}
      </div>
      {sms.data && count ? (
        <div className="edsec mkt-sms" data-testid="mkt-sms-cost">
          <h3>{t('mkt.sms.cost')}</h3>
          <p>
            {cost !== null
              ? t('mkt.sms.costLine', {
                  reachable,
                  segments: count.segments,
                  price: money(sms.data.priceMillis / 10, locale),
                  total: money(cost, locale),
                })
              : t('mkt.count.loading')}
          </p>
          <p className="hint">
            {t('mkt.sms.budgetLeft', {
              left: money(remainingCents(sms.data), locale),
              budget: money(sms.data.budgetCents, locale),
            })}
          </p>
          {cost !== null && cost > remainingCents(sms.data) ? (
            <p className="field-error" role="alert">
              {t('mkt.errors.smsBudget')}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** The sender name is valid: empty (the shared number) or 1-11 letters, digits or spaces with a letter. */
export const smsSenderOk = (sender: string) => sender.trim() === '' || SMS_SENDER_PATTERN.test(sender.trim());

/**
 * The location's monthly SMS budget (FEAT-026 P2; DR-176): what is used and
 * reserved this month and the price per segment; editable with
 * marketing.settings, version-checked. 0 = no SMS campaigns.
 */
export function SmsBudgetPanel() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const scope = useScope();
  const can = useCan();
  const key = useSubmitKey();
  const refresh = useRefreshMarketing();
  const id = useId();
  const sms = useMarketingSms();
  const [euros, setEuros] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (budgetCents: number) =>
      api.updateMarketingSmsBudget(
        scope,
        { budgetCents, version: sms.data?.version ?? 0 },
        { idempotencyKey: key.current() },
      ),
    onSuccess: () => {
      key.renew();
      setProblem(null);
      setEuros(null);
      setSaved(true);
    },
    onError: (error) => {
      key.renew();
      setSaved(false);
      setProblem(marketingProblem(error, t));
    },
    onSettled: refresh,
  });
  if (!sms.data) return <p className="hint">{t('mkt.count.loading')}</p>;
  const data = sms.data;
  const value = euros ?? (data.budgetCents / 100).toFixed(2);
  const cents = Math.round(Number(value.replace(',', '.')) * 100);
  const valid = /^\d+([.,]\d{1,2})?$/.test(value.trim()) && cents >= 0 && cents <= MARKETING_SMS_MAX_BUDGET_CENTS;
  return (
    <div className="card" style={{ padding: 16 }} data-testid="mkt-sms-budget">
      <h2>{t('mkt.sms.budgetTitle')}</h2>
      <p className="sub">{t('mkt.sms.budgetSub', { month: data.month })}</p>
      {!data.available ? (
        <p className="alert alert-error" role="note">
          {t('mkt.sms.unavailable')}
        </p>
      ) : null}
      <dl className="mkt-envelope">
        <div>
          <dt>{t('mkt.sms.used')}</dt>
          <dd className="mono">
            {money(data.usedCents, locale)} · {t('mkt.sms.segments', { count: data.usedSegments })}
          </dd>
        </div>
        <div>
          <dt>{t('mkt.sms.reserved')}</dt>
          <dd className="mono">
            {money(data.reservedCents, locale)} · {t('mkt.sms.segments', { count: data.reservedSegments })}
          </dd>
        </div>
        <div>
          <dt>{t('mkt.sms.left')}</dt>
          <dd className="mono">{money(remainingCents(data), locale)}</dd>
        </div>
        <div>
          <dt>{t('mkt.sms.price')}</dt>
          <dd className="mono">{money(data.priceMillis / 10, locale)}</dd>
        </div>
      </dl>
      {can('marketing.settings') ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) key.once(() => save.mutateAsync(cents));
          }}
        >
          <div className="field">
            <label htmlFor={`${id}-budget`}>{t('mkt.sms.budgetLabel')}</label>
            <input
              id={`${id}-budget`}
              inputMode="decimal"
              value={value}
              aria-invalid={!valid}
              onChange={(e) => {
                setSaved(false);
                setEuros(e.target.value);
              }}
            />
            <span className="hint">{t('mkt.sms.budgetHint')}</span>
          </div>
          <button type="submit" className="btn-primary" disabled={!valid || save.isPending}>
            {t('mkt.sms.budgetSave')}
          </button>
          {saved ? (
            <p className="hint" role="status">
              {t('mkt.sms.budgetSaved')}
            </p>
          ) : null}
        </form>
      ) : (
        <p className="hint">{t('mkt.sms.budgetReadOnly', { budget: money(data.budgetCents, locale) })}</p>
      )}
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The staff member's own mobile number for SMS tests (DR-176): a test never
 * goes to any other number. Saved on their own account; shown masked.
 */
export function SmsTestNumber() {
  const { t } = useTranslation();
  const scope = useScope();
  const key = useSubmitKey();
  const refresh = useRefreshMarketing();
  const id = useId();
  const sms = useMarketingSms();
  const [phone, setPhone] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.updateMarketingTestNumber(scope, phone.trim(), { idempotencyKey: key.current() }),
    onSuccess: () => {
      key.renew();
      setProblem(null);
      setPhone('');
    },
    onError: (error) => {
      key.renew();
      setProblem(marketingProblem(error, t));
    },
    onSettled: refresh,
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (phone.trim()) key.once(() => save.mutateAsync());
      }}
    >
      <p className="hint" data-testid="mkt-sms-testnumber">
        {sms.data?.testNumberMasked
          ? t('mkt.sms.testNumber', { number: sms.data.testNumberMasked })
          : t('mkt.sms.testNumberNone')}
      </p>
      <div className="field">
        <label htmlFor={`${id}-phone`}>{t('mkt.sms.testNumberLabel')}</label>
        <input
          id={`${id}-phone`}
          type="tel"
          autoComplete="tel"
          placeholder="+31 6 12345678"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>
      <button type="submit" className="btn-secondary" disabled={!phone.trim() || save.isPending}>
        {t('mkt.sms.testNumberSave')}
      </button>
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
    </form>
  );
}
