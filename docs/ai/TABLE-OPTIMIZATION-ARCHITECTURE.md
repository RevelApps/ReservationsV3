# Reservation & Table Optimization Engine

Guestit does not only answer "which table is free?", but "which valid table
assignment produces the best plan for the whole service?".

Three strictly separated layers:

```mermaid
flowchart LR
  A[1 Constraint Engine<br/>deterministic, hard] --> B[2 Optimizer<br/>scoring over valid solutions]
  B --> C[3 Prediction Service<br/>statistical signals]
  C -. advises .-> B
  B --> D[Recommendation or assignment]
  D --> E[Staff member decides]
```

**Rule:** the optimizer chooses **only within** the solution space of the
constraint engine. Predictions affect the score only, never validity.

## 1. Constraint Engine (layer 1, deterministic)

The same rules as reservation validation in
`../product/PRODUCT-DECISIONS.md` §4 — one implementation, two consumers
(validation and optimizer). Hard constraints:

| Constraint | Source |
|---|---|
| table capacity and minimum party size | Table |
| allowed combinations; non-combinable tables | TableCombination |
| service capacity (shared across channels) | Service |
| zone/area capacity including overbooking margin | Zone |
| opening hours, services, channel windows | Service, ChannelPolicy |
| closed areas, blocked or archived tables | Zone, Table |
| stay duration and turn time (buffer) | StayRule |
| accessibility and required table attributes | Table.attributes |
| operational blocks (maintenance, private hire) | TableBlock |

Output: `FeasibleSet` — every valid assignment for a reservation or for a
whole service, with the reason anything was discarded (usable for
explanation). Technique: constraint solving, no AI.

## 2. Optimizer (layer 2, mathematical scoring)

Within the valid solutions the optimizer chooses on an **explicit, auditable**
score. No opaque AI call.

```
score(plan) = Σ wᵢ · componentᵢ(plan)
```

| Component | Meaning | Direction |
|---|---|---|
| `seatWaste` | empty seats at occupied tables (party of 2 on a 6-top) | minimise |
| `fragmentation` | scattered remaining capacity that can no longer absorb anything | minimise |
| `futureValue` | preserving scarce tables (e.g. the only 6-top) for expected demand | maximise |
| `combinationCost` | cost of using a combination | minimise |
| `seatUtilization` | seat-hours used | maximise |
| `turnEfficiency` | achievable turns within the service | maximise |
| `walkInBuffer` | space kept free for walk-ins | target value |
| `guestPreference` | preference (window, quiet) and accessibility | maximise |
| `serviceLoad` / `kitchenLoad` | spread of arrivals across the kitchen | even |
| `moveCount` | number of moves relative to the current plan | minimise |

Weights (`wᵢ`) live **per location** in configuration, with an
organisation-wide default; they are visible and adjustable, not hidden in
code. Every score is traceable to its components.

Technique: deterministic scoring plus a search strategy (greedy with local
improvement; for full services optionally a solver). Reproducible for the same
input and the same `optimizerVersion`.

## 3. Prediction Service (layer 3, statistics — later)

Advisory signals, with explicit influence:

| Prediction | Influence | Rule |
|---|---|---|
| **Duration** (expected stay) | may adjust the planned duration within limits | only between the min/max from `StayRule`; visible in the UI |
| **Demand** (expected demand per slot/area/party size) | feeds `futureValue` in the score | never a hard block |
| **No-show** | **advisory only** | a confirmed reservation is **never** automatically ignored, moved or double-booked |
| **Cancellation probability** | advisory only | same rule |

Overbooking based on a no-show prediction is allowed only as explicit, audited
configuration per location, within the existing overbooking margin
(PRODUCT-DECISIONS §4) — and is **off** by default (open decision D10).

Until models exist, the service delivers **baselines**: historical averages
per (location, weekday, time window, party size). Those are enough for the
optimizer to work and later serve as the baseline measurement.

## 4. Keeping four concepts apart

| Concept | Meaning | When |
|---|---|---|
| **Reservation** | the agreement with the guest | always |
| **Capacity allocation** | the claim on service and zone capacity | immediately on booking |
| **Provisional table assignment** | internal, replannable table plan | from booking until the cutoff |
| **Final table assignment** | fixed table | from the cutoff, on arrival, or as soon as a staff member locks it |

So an online booking months ahead claims capacity but gets no final table. The
cutoff is configurable per location (for example `service_start - 120 min`).
Staff always see the current provisional plan and can intervene.

## 5. Replanning in practice

Triggers: early departure, staying longer, cancellation, running late,
no-show, walk-in, table out of service, manual change, new reservation.

Two modes, explicit per location:

| Mode | Behaviour | Allowed for |
|---|---|---|
| **Advice** (default) | the optimizer shows recommendations; nothing changes without a click | all changes |
| **Automatic** | the optimizer replans by itself | only **provisional** assignments before the cutoff, never fixed or locked ones, and never a change that affects the guest (time, party, service) |

A recommendation in plain language:

> Move reservation R1842 from T12 to T7. That keeps T12 + T13 available
> together for a possible party of six at 20:00.

Every recommendation shows the reason, the consequences and a button to apply
or ignore it; ignoring is recorded (learning loop).

## 6. Human override

`manual assignment`, `lock`, `unlock`, `override` with a reason, audit, and
`optimizer rerun`. A **locked** assignment is never moved by the optimizer; it
plans around it and reports when that costs the plan. Permissions:
`table.assign` for assigning, `table.lock` for locking,
`optimizer.configure` for weights and mode.

## 7. Explainability

Every significant decision carries metadata: the candidates, why alternatives
were discarded (constraint or score), the score components with their
contribution, the predictions used with their uncertainty, and the versions of
optimizer and models. The UI shows one sentence plus a detail view; the full
metadata lives in the decision log.

## 8. Decision log and learning loop

Per relevant decision: timestamp, organisation, location, reservation,
candidates, constraints, scores, predicted duration, chosen assignment,
optimizer and model version, confidence, any staff override (with reason), the
eventual real table, and the real arrival, seating, departure, cancellation or
no-show.

That makes it measurable afterwards whether the optimizer performs better than
manual planning. Data stays within the organisation (see 10).

## 9. KPIs

Seat Utilization · Table Fragmentation · Turn Efficiency · Rejected Demand ·
Capacity Utilization · predicted versus actual duration · recommendation
acceptance rate · override rate · incremental capacity unlocked · no-show
prediction calibration.

**RevPASH** (revenue per available seat hour) is computed only when reliable
revenue data exists, for example from the Guestit POS. Reservations works
fully without a POS integration; without that data the screens omit the KPI
rather than inventing an estimate.

## 10. Multi-tenancy and models

- **Organisation level:** shared configuration, weights as defaults, and
  models trained on that organisation's data.
- **Location level:** own stay durations, floor layout, peak times, no-show
  patterns, opening hours and rules; the optimizer always runs with the local
  constraints.
- Data from different organisations is **not** combined uncontrolled. A
  platform-wide model is allowed only on aggregated, anonymised data and with
  explicit consent (open decision D11).

## 11. Failure and fallback

| Component down | Consequence | Fallback |
|---|---|---|
| Prediction Service | no predicted duration/demand | historical baselines; otherwise the configured default duration |
| Optimizer | no recommendations, no replanning | the existing first-fitting-table logic from the prototype (`suggestSeats`) |
| Constraint Engine | — | **no fallback**: without constraints nothing is assigned; the system would rather refuse than pick an invalid table |
| AI interpretation layer (migration) | no automatic mapping | manual mapping (`AI-MIGRATION-ARCHITECTURE.md` §11) |

Booking, changing, cancelling and manual assignment keep working in every
case. **AI is never a single point of failure.**
