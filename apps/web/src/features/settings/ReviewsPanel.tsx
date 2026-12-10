import { pickLocale, REVIEW_TEXT_MAX, type Review, type ReviewList } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { formatBusinessDate } from '../../lib/i18n';
import { DockedLayout } from '../../ui/Docked';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { number } from '../reports/format';
import { useScope } from '../reservations/queries';
import { Problems, settingsProblem } from './controls';
import { NotYet } from './parts';
import { useReviews, useSettingsKey } from './queries';

/** Stars for a score, read out as "4 of 5". */
export function Stars({ score }: { score: number }) {
  const { t } = useTranslation();
  return (
    <span className="stars" role="img" aria-label={t('settings.reviews.outOf', { score })}>
      {[1, 2, 3, 4, 5].map((n) => (
        <i key={n} className={n <= score ? 'on' : undefined} aria-hidden="true">
          ★
        </i>
      ))}
    </span>
  );
}

const initials = (name: string | null) =>
  (name ?? '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('') || '?';

/**
 * Settings → Reviews (FEAT-024 P10, prototype v48 `SCR.reviews` and
 * `reviewEditor`; register DR-161 af): the reviews guests left through the
 * review request, with the average, the distribution and the topics, and a
 * reply per review. The reply is stored with the review and shown to the
 * guest on their review page; nothing is posted to Google or another portal
 * (integrations are inbound only), so "Report to Google" is not available.
 */
export function ReviewsPanel({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const locale = pickLocale([i18n.language]) ?? 'nl';
  const query = useReviews();
  const [selected, setSelected] = useState<string | null>(null);
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { items, summary } = query.data;
  const current = items.find((v) => v.id === selected) ?? null;
  const max = Math.max(1, ...summary.distribution);

  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.reviews.title')}</h1>
          <p className="sub">{t('settings.reviews.sub')}</p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void navigate(`/l/${location.id}/settings/emails`)}
        >
          <Icon name="mail" /> {t('settings.reviews.adjust')}
        </button>
      </div>
      <DockedLayout id="set-reviews" empty={{ title: t('dock.reviews.title'), body: t('dock.reviews.body') }}>
        <div className="stack">
          <div className="card">
            <div className="rowflex revsum">
              <div>
                <div className="revavg">{summary.average === null ? '–' : number(summary.average, locale, 1)}</div>
                {summary.average === null ? null : <Stars score={Math.round(summary.average)} />}
                <p className="t-sm ink3" style={{ marginTop: 4 }}>
                  {t('settings.reviews.count', { count: summary.count })}
                </p>
              </div>
              <div className="revdist" aria-label={t('settings.reviews.distribution')}>
                {[5, 4, 3, 2, 1].map((n) => {
                  const count = summary.distribution[n - 1]!;
                  return (
                    <div className="rowflex" key={n}>
                      <span className="t-sm ink3 mono" style={{ width: 10 }}>
                        {n}
                      </span>
                      <span className="srcbar">
                        <i style={{ width: `${(count / max) * 100}%` }} />
                      </span>
                      <span className="t-sm ink3 mono" style={{ width: 18, textAlign: 'right' }}>
                        {count}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="revtopics">
                {summary.topics.map((topic) => (
                  <div className="spread" key={topic.topic}>
                    <span className="t-sm">{t(`settings.reviews.topics.${topic.topic}`)}</span>
                    <span className="rowflex" style={{ gap: 4 }}>
                      {topic.liked ? (
                        <span className="pill pos" title={t('settings.reviews.liked')}>
                          {t('settings.reviews.likedCount', { count: topic.liked })}
                        </span>
                      ) : null}
                      {topic.disliked ? (
                        <span className="pill cau" title={t('settings.reviews.disliked')}>
                          {t('settings.reviews.dislikedCount', { count: topic.disliked })}
                        </span>
                      ) : null}
                      {!topic.liked && !topic.disliked ? <span className="t-sm ink3">–</span> : null}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="card flush listscroll">
            {items.length === 0 ? (
              <div className="empty">
                <b>{t('settings.reviews.emptyTitle')}</b>
                {t('settings.reviews.empty')}
              </div>
            ) : (
              items.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className={`rev${selected === v.id ? ' on' : ''}`}
                  aria-label={t('settings.reviews.open', { name: v.guestName ?? t('settings.reviews.anonymous') })}
                  onClick={() => setSelected(v.id)}
                >
                  <span className="rowflex" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
                    <span className="av">{initials(v.guestName)}</span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <b style={{ fontSize: 14 }}>{v.guestName ?? t('settings.reviews.anonymous')}</b>
                      <span className="rowflex" style={{ gap: 8, marginTop: 2 }}>
                        <Stars score={v.score} />
                        <span className="t-sm ink3">{formatBusinessDate(v.visitDate, locale)}</span>
                      </span>
                    </span>
                    {v.reply ? (
                      <span className="pill pos">{t('settings.reviews.replied')}</span>
                    ) : v.redacted ? (
                      <span className="pill neu">{t('settings.reviews.redactedPill')}</span>
                    ) : (
                      <span className="pill cau">{t('settings.reviews.noReply')}</span>
                    )}
                  </span>
                  {v.body ? <span className="t-sm ink2 revtxt">{v.body}</span> : null}
                  {v.reply ? (
                    <span className="secguide revreply">
                      <b>{t('settings.reviews.yourReply')}</b>
                      <br />
                      {v.reply}
                    </span>
                  ) : null}
                </button>
              ))
            )}
          </div>
        </div>
        {current ? (
          <SlideOver label={t('settings.reviews.title')} onClose={() => setSelected(null)}>
            <ReviewEditor key={current.id} review={current} readOnly={readOnly} onClose={() => setSelected(null)} />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

function ReviewEditor({ review, readOnly, onClose }: { review: Review; readOnly: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { location } = useCurrent();
  const scope = useScope();
  const key = useSettingsKey('reviews');
  const queryClient = useQueryClient();
  const locale = pickLocale([i18n.language]) ?? 'nl';
  // The prototype's draft: a thank-you, or an apology for a low score.
  const [draft, setDraft] = useState(
    review.reply ?? (review.score <= 3 ? t('settings.reviews.draftLow') : t('settings.reviews.draftHigh')),
  );
  const save = useMutation({
    mutationFn: (reply: string | null) => api.replyToReview(scope, review.id, { reply, version: review.version }),
    onSuccess: (next, reply) => {
      queryClient.setQueryData<ReviewList>(key, (list) =>
        list ? { ...list, items: list.items.map((v) => (v.id === next.id ? next : v)) } : list,
      );
      toast.show(reply === null ? t('settings.reviews.removedToast') : t('settings.reviews.postedToast'));
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
  const text = draft.trim();
  const name = review.guestName ?? t('settings.reviews.anonymous');
  const canWrite = !readOnly && !review.redacted;

  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved" aria-live="polite">
          {save.isPending
            ? t('settings.autosave.saving')
            : review.reply
              ? t('settings.reviews.statusReplied')
              : t('settings.reviews.statusOpen')}
        </span>
        {canWrite ? (
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending || text === '' || text === review.reply}
            onClick={() => save.mutate(text)}
          >
            {review.reply ? t('settings.reviews.update') : t('settings.reviews.post')}
          </button>
        ) : null}
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2>{name}</h2>
            <p className="meta">
              {t('settings.reviews.meta', { date: formatBusinessDate(review.visitDate, locale), score: review.score })}
            </p>
          </div>
          <Stars score={review.score} />
        </div>
      </div>
      <div className="pbody">
        <Problems messages={save.error ? settingsProblem(save.error, t) : []} />
        <div className="edsec">
          <h3>{t('settings.reviews.s1')}</h3>
          <p className="sub">{t('settings.reviews.s1sub')}</p>
          {review.redacted ? (
            <p className="t-sm ink3">{t('settings.reviews.redacted')}</p>
          ) : review.body ? (
            <p className="t-sm ink2" style={{ lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
              {review.body}
            </p>
          ) : (
            <p className="t-sm ink3">{t('settings.reviews.noText')}</p>
          )}
          {review.liked.length || review.disliked.length ? (
            <div className="rowflex" style={{ gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
              {review.liked.map((topic) => (
                <span key={topic} className="pill pos">
                  {t('settings.reviews.goodTopic', { topic: t(`settings.reviews.topics.${topic}`) })}
                </span>
              ))}
              {review.disliked.map((topic) => (
                <span key={topic} className="pill cau">
                  {t('settings.reviews.badTopic', { topic: t(`settings.reviews.topics.${topic}`) })}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="edsec">
          <h3>
            {t('settings.reviews.s2')} <span className="pill sig">{t('settings.reviews.forGuest')}</span>
          </h3>
          <p className="sub">{t('settings.reviews.s2sub')}</p>
          <div className="field" style={{ margin: 0 }}>
            <textarea
              aria-label={t('settings.reviews.s2')}
              style={{ minHeight: 150 }}
              maxLength={REVIEW_TEXT_MAX}
              placeholder={t('settings.reviews.placeholder')}
              value={review.redacted ? '' : draft}
              disabled={!canWrite}
              onChange={(e) => setDraft(e.target.value)}
            />
          </div>
          {canWrite && review.reply ? (
            <button
              type="button"
              className="btn-quiet"
              style={{ marginTop: 8 }}
              disabled={save.isPending}
              onClick={() => save.mutate(null)}
            >
              {t('settings.reviews.remove')}
            </button>
          ) : null}
        </div>
        <div className="edsec">
          <h3>{t('settings.reviews.s3')}</h3>
          <p className="sub">{t('settings.reviews.s3sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.reviews.profile')}</b>
              <span>{t('settings.reviews.profileSub')}</span>
            </span>
            <button
              type="button"
              className="btn-secondary"
              disabled={!review.guestId}
              onClick={() => void navigate(`/l/${location.id}/guests?g=${review.guestId}`)}
            >
              {t('settings.reviews.openBtn')}
            </button>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.reviews.report')}</b>
              <span>{t('settings.reviews.reportSub')}</span>
            </span>
            <NotYet />
          </div>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.reviews.source')}</span>
      </div>
    </div>
  );
}
