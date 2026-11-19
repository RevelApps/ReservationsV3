# 0008 — Booking Experience caps under the experience row lock

- **Status:** Proposed (block B32; to be accepted with the B32 pull request) · **Date:** 2026-11-19 · **Owner:** Product Owner + Architecture
- **Affects:** block B32 (Booking Experiences); the reservation write path (blocks B13, B15) and the public booking (block B37)
- **Relates to:** 0003 (shared lock domain for overlapping services), 0016 (time model); decisions B14, B16; FEAT-007 § 6.5; register DR-04, DR-95

## Context
A Booking Experience (FEAT-007) gives a guest a reward for coming at a time
that suits the restaurant better. Each experience has a **daily cap** and an
optional **campaign-wide cap** (decision B14, FEAT-007 O1): the number of live
reservations — confirmed or request (O10) — that carry it on one booked date,
and in total. Two guests on the booking page can confirm the last place at the
same moment; the build plan's acceptance 1 demands that exactly one agreement
is created. The capacity engine already serialises bookings per service with
`capacity_lock` rows (ADR 0003), but two bookings for the same experience can
fall in different services (lunch and dinner, or two days), so the capacity
lock alone does not serialise them.

## Decision
- **Count, don't store.** Usage is counted from the agreements
  (`reservation_experience` joined to a live reservation), never kept in a
  counter. A cancellation or no-show frees the place without any maintenance;
  there is no counter that can drift.
- **One extra lock, after the capacity lock.** Inside the booking transaction,
  after `CapacityService.lockAndCheck` has taken the capacity rows of ADR 0003
  and accepted the seat, the write path locks the `booking_experience` row
  `FOR UPDATE`, re-runs the offer rule for that one experience and time
  (status, validity, party size, lead time — FEAT-007 P5), counts the live
  agreements for the booked date and in total, refuses with
  `409 EXPERIENCE_UNAVAILABLE` (`details.reason`: `inactive`, `not_valid`,
  `cap_reached`, `capacity`, `lead_time`, `time_mismatch`) when the rule or a
  cap fails, and otherwise inserts the frozen agreement. Nothing is created on
  a refusal: the whole transaction rolls back.
- **Fixed lock order: capacity rows, then the experience.** Every path that
  takes both locks takes them in this order, so two bookings cannot deadlock;
  a booking without an experience takes no experience lock. Editing, pausing
  or deleting an experience locks the same row (`version` check), so a pause
  that commits first is seen by every booking that waits for the row.
- **Paths that make an agreement live again re-check the cap.** Restoring a
  cancelled or no-show reservation that carries an agreement takes the
  experience lock after the capacity lock and is refused with
  `409 EXPERIENCE_UNAVAILABLE` (`cap_reached`) when the cap is full. Moving a
  reservation to another date keeps its agreement and its booked date (the
  agreement was made for that moment; staff decide, O2), so it changes no
  count.
- **Volume.** One experience row is a narrow lock: it serialises only the
  bookings that chose that experience, which are few per location and day.

## Consequences
- Acceptance 1 holds with real parallel connections; the concurrency suite
  races real transactions for the last place and expects exactly one `201`.
- No migration is needed when a cap changes: usage is a query.
- A booking with an experience holds one more row lock for the remainder of
  its transaction (milliseconds).
- If a future path makes an agreement live or creates one, it must take the
  experience lock after the capacity lock; the concurrency suite covers create
  and restore.

## Alternatives considered
- **A counter column per experience and day** — needs maintenance on cancel,
  no-show, restore and date moves, and can drift.
- **An advisory lock keyed by the experience** — the same effect without a
  visible row, but the row lock also orders bookings against edits and pauses
  of that experience.
- **Serializable isolation** — retries under load with no gain over one
  narrow, explicit lock.
