import { type ExperienceOffer, fillGuestText, rewardCount, rewardPhrase, translated } from '@guestit/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

/** The reward as the guest reads it on the booking page: "een gratis welkomstdrankje per persoon". */
export function useRewardPhrase() {
  const { t } = useTranslation();
  return (reward: ExperienceOffer['reward']) => rewardPhrase(reward, { perPerson: t('pub.experience.perPerson') });
}

/** FEAT-019 item 4: an offer with the restaurant's texts in the guest's language, where it wrote them. */
export function localOffer(offer: ExperienceOffer, locale: string): ExperienceOffer {
  const tr = offer.translations;
  return {
    ...offer,
    title: translated(offer.title, tr, locale, 'guestTitle'),
    text: translated(offer.text, tr, locale, 'guestText'),
    reward: { ...offer.reward, label: translated(offer.reward.label, tr, locale, 'rewardLabel') },
    conditions: offer.conditions === null ? null : translated(offer.conditions, tr, locale, 'guestConditions'),
  };
}

/**
 * The Booking Experience card below the time list (block B32; FEAT-007 P4):
 * at most two alternatives, then the guest's own time as a regular
 * reservation, which is pre-selected — no default pushes the guest. A
 * labelled group; every option exposes `aria-pressed` and is at least 44 px
 * high (public.css). The texts are the restaurant's own; the placeholders are
 * filled in here.
 */
export function ExperienceCard({
  offers: stored,
  chosenTime,
  picked,
  onPick,
  onContinue,
  busy,
}: {
  offers: ExperienceOffer[];
  chosenTime: string;
  /** The picked offer, or null for the regular reservation. */
  picked: ExperienceOffer | null;
  onPick: (offer: ExperienceOffer | null) => void;
  onContinue: () => void;
  busy: boolean;
}) {
  const { t, i18n } = useTranslation();
  const phrase = useRewardPhrase();
  const titleId = useId();
  const offers = stored.map((offer) => localOffer(offer, i18n.resolvedLanguage ?? 'nl'));
  const first = offers[0]!;
  const isPicked = (offer: ExperienceOffer) =>
    picked?.experienceId === offer.experienceId && picked.alternativeTime === offer.alternativeTime;
  return (
    <div className="pub-bx" role="group" aria-labelledby={titleId}>
      <p className="pub-bx-kicker">
        <GiftIcon />
        <span>{t('pub.experience.label')}</span>
      </p>
      <h2 className="pub-bx-title" id={titleId}>
        {first.title}
      </h2>
      <p className="pub-bx-text">
        {fillGuestText(first.text, {
          alternative: first.alternativeTime,
          chosen: chosenTime,
          reward: phrase(first.reward),
        })}
      </p>
      <div className="pub-bx-opts">
        {offers.map((offer) => (
          <button
            key={`${offer.experienceId}-${offer.alternativeTime}`}
            type="button"
            className={`pub-bx-opt${isPicked(offer) ? ' on' : ''}`}
            aria-pressed={isPicked(offer)}
            disabled={busy}
            onClick={() => onPick(offer)}
          >
            <GiftIcon />
            <span>
              <b>{offer.alternativeTime}</b> – {t('pub.experience.including', { reward: phrase(offer.reward) })}
            </span>
          </button>
        ))}
        <button
          type="button"
          className={`pub-bx-opt${picked === null ? ' on' : ''}`}
          aria-pressed={picked === null}
          disabled={busy}
          onClick={() => onPick(null)}
        >
          <span>
            <b>{chosenTime}</b> – {t('pub.experience.regular')}
          </span>
        </button>
      </div>
      {(offers.find(isPicked) ?? first).conditions ? (
        <p className="pub-bx-cond">{(offers.find(isPicked) ?? first).conditions}</p>
      ) : null}
      <button type="button" className="pub-cta" disabled={busy} onClick={onContinue}>
        {t('pub.experience.continue')}
      </button>
    </div>
  );
}

/** "Booking Experience — 2× gratis welkomstdrankje" and the conditions, on the confirmation and the manage page (P4). */
export function AgreedExperience({
  experience,
}: {
  experience: { rewardLabel: string; total: number; conditions: string | null; active: boolean };
}) {
  const { t } = useTranslation();
  return (
    <div>
      <dt>{t('pub.experience.agreed')}</dt>
      <dd>
        {experience.active ? (
          <>
            <span className="pub-bx-agreed">
              <GiftIcon /> {rewardCount(experience.rewardLabel, experience.total)}
            </span>
            {experience.conditions ? (
              <span className="pub-hint">{t('pub.experience.conditions', { conditions: experience.conditions })}</span>
            ) : null}
          </>
        ) : (
          <span className="pub-hint">{t('pub.experience.dropped')}</span>
        )}
      </dd>
    </div>
  );
}

export function GiftIcon() {
  return (
    <svg className="pub-gift" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path d="M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z" />
    </svg>
  );
}
