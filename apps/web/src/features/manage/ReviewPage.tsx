import { type Locale, type ManageReview, REVIEW_TEXT_MAX, REVIEW_TOPICS, type ReviewTopic } from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { ApiError, NetworkError } from '../../lib/api/client';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatBusinessDate } from '../../lib/i18n';
import { LoadingState } from '../../ui/States';
import { publicApi } from '../public-booking/api';
import { PublicShell } from '../public-booking/PublicShell';

/**
 * The guest's review page, /manage/<token>/review (FEAT-024 P10; register
 * DR-161 af), opened from the review request's "Rate your visit" button. Once
 * the visit is over the guest leaves one review: a score, what was good and
 * what could be better, and an optional text. Afterwards the page shows the
 * review, the restaurant's reply when there is one, and the restaurant's own
 * review page (for example Google) as a link. The server decides.
 */
export function ReviewPage() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const queryClient = useQueryClient();
  const view = useQuery({
    queryKey: ['pub', 'review', token],
    queryFn: () => publicApi.manageReview(token),
    retry: false,
  });
  useEffect(() => {
    document.title = t('pub.review.title');
  }, [t]);

  if (view.isPending) {
    return (
      <PublicShell>
        <LoadingState label={t('pub.manage.loading')} />
      </PublicShell>
    );
  }
  if (view.isError) {
    const status = view.error instanceof ApiError ? view.error.status : 0;
    const kind = status === 410 ? 'expired' : status === 404 ? 'invalid' : null;
    return (
      <PublicShell>
        <div className="pub-state" role={kind ? undefined : 'alert'}>
          {kind ? (
            <>
              <h1>{t(`pub.review.${kind}.title`)}</h1>
              <p>{t(`pub.review.${kind}.body`)}</p>
            </>
          ) : (
            <>
              <h1>{t('pub.loadFailed')}</h1>
              <button type="button" className="pub-cta" onClick={() => void view.refetch()}>
                {t('pub.retry')}
              </button>
            </>
          )}
        </div>
      </PublicShell>
    );
  }
  return (
    <PublicShell>
      <ReviewFlow
        token={token}
        data={view.data}
        onSaved={(next) => queryClient.setQueryData(['pub', 'review', token], next)}
        onStale={() => void view.refetch()}
      />
    </PublicShell>
  );
}

function ReviewFlow({
  token,
  data,
  onSaved,
  onStale,
}: {
  token: string;
  data: ManageReview;
  onSaved: (next: ManageReview) => void;
  onStale: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const key = useSubmitKey();
  const [score, setScore] = useState(0);
  const [liked, setLiked] = useState<ReviewTopic[]>([]);
  const [disliked, setDisliked] = useState<ReviewTopic[]>([]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sent, setSent] = useState(false);
  const visit = t('pub.review.visit', {
    restaurant: data.restaurant,
    date: formatBusinessDate(data.visitDate, locale),
  });

  // A topic is either good or could be better: choosing it on one side clears the other.
  const toggle = (topic: ReviewTopic, good: boolean) => {
    const [mine, setMine, setOther] = good ? [liked, setLiked, setDisliked] : [disliked, setDisliked, setLiked];
    setMine(mine.includes(topic) ? mine.filter((x) => x !== topic) : [...mine, topic]);
    setOther((other) => other.filter((x) => x !== topic));
  };
  const submit = () =>
    key.once(async () => {
      setBusy(true);
      setFailed(false);
      try {
        const next = await publicApi.submitReview(
          token,
          { score, liked, disliked, body: body.trim() || null },
          key.current(),
        );
        key.renew();
        setSent(true);
        onSaved(next);
      } catch (error) {
        if (!(error instanceof NetworkError)) key.renew();
        // 409 / 422: already reviewed or not open; show the fresh state.
        if (error instanceof ApiError && (error.status === 409 || error.status === 422)) onStale();
        else setFailed(true);
      } finally {
        setBusy(false);
      }
    });

  if (data.review) {
    const review = data.review;
    return (
      <div className="pub-flow">
        <h1>{t(sent ? 'pub.review.thanks' : 'pub.review.yours')}</h1>
        <p>{visit}</p>
        <dl className="pub-sum">
          <div>
            <dt>{t('pub.review.score')}</dt>
            <dd>
              <span className="pub-stars" role="img" aria-label={t('pub.review.outOf', { score: review.score })}>
                {'★'.repeat(review.score)}
                <span className="pub-dim">{'★'.repeat(5 - review.score)}</span>
              </span>
            </dd>
          </div>
          {review.liked.length ? (
            <div>
              <dt>{t('pub.review.good')}</dt>
              <dd>{review.liked.map((x) => t(`pub.review.topics.${x}`)).join(', ')}</dd>
            </div>
          ) : null}
          {review.disliked.length ? (
            <div>
              <dt>{t('pub.review.better')}</dt>
              <dd>{review.disliked.map((x) => t(`pub.review.topics.${x}`)).join(', ')}</dd>
            </div>
          ) : null}
          {review.body ? (
            <div>
              <dt>{t('pub.review.text')}</dt>
              <dd style={{ whiteSpace: 'pre-wrap' }}>{review.body}</dd>
            </div>
          ) : null}
          {review.reply ? (
            <div>
              <dt>{t('pub.review.reply', { restaurant: data.restaurant })}</dt>
              <dd style={{ whiteSpace: 'pre-wrap' }}>{review.reply}</dd>
            </div>
          ) : null}
        </dl>
        {data.reviewLink ? (
          <p className="pub-note">
            {t('pub.review.shareIntro')}{' '}
            <a className="pub-link" href={data.reviewLink} target="_blank" rel="noopener noreferrer">
              {t('pub.review.share')}
            </a>
          </p>
        ) : null}
      </div>
    );
  }
  if (!data.allowed) {
    return (
      <div className="pub-flow">
        <h1>{t('pub.review.title')}</h1>
        <p>{visit}</p>
        <p className="pub-note" role="status">
          {t('pub.review.notYet')}
        </p>
      </div>
    );
  }
  const topicChoice = (good: boolean) => (
    <fieldset className="pub-fieldset">
      <legend>{t(good ? 'pub.review.good' : 'pub.review.better')}</legend>
      <div className="pub-opts">
        {REVIEW_TOPICS.map((topic) => {
          const on = (good ? liked : disliked).includes(topic);
          return (
            <button key={topic} type="button" className="pub-opt" aria-pressed={on} onClick={() => toggle(topic, good)}>
              {t(`pub.review.topics.${topic}`)}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
  return (
    <form
      className="pub-flow"
      onSubmit={(e) => {
        e.preventDefault();
        if (score > 0) submit();
      }}
    >
      <h1>{t('pub.review.title')}</h1>
      <p>{visit}</p>
      <fieldset className="pub-fieldset">
        <legend>
          {t('pub.review.score')} <span className="pub-req">{t('pub.type.required')}</span>
        </legend>
        <div className="pub-opts pub-rate">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              className="pub-opt"
              aria-pressed={score === n}
              aria-label={t('pub.review.outOf', { score: n })}
              onClick={() => setScore(n)}
            >
              <span aria-hidden="true">{'★'.repeat(n)}</span>
            </button>
          ))}
        </div>
      </fieldset>
      {topicChoice(true)}
      {topicChoice(false)}
      <label className="pub-fieldset" style={{ display: 'block' }}>
        <span style={{ display: 'block', fontWeight: 600, marginBottom: 6 }}>{t('pub.review.text')}</span>
        <textarea
          rows={5}
          maxLength={REVIEW_TEXT_MAX}
          value={body}
          placeholder={t('pub.review.placeholder')}
          onChange={(e) => setBody(e.target.value)}
          style={{ width: '100%' }}
        />
      </label>
      {failed ? (
        <p className="pub-note pub-warn" role="alert">
          {t('pub.review.failed')}
        </p>
      ) : null}
      <button type="submit" className="pub-cta" disabled={busy || score === 0}>
        {busy ? t('pub.details.busy') : t('pub.review.send')}
      </button>
    </form>
  );
}
