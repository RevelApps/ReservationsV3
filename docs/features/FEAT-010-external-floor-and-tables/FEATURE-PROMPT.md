# FEAT-010 — Floors and tables from the restaurant system

**Feature ID:** FEAT-010 — Floors and tables from the external .NET restaurant system
**Version:** 0.1 (draft, 2026-11-20)
**Module:** Floor (zones and tables) · External restaurant data (block B34)
**Handover specification:** `FEATURE-HANDOVER.md` (same directory)

| | |
|---|---|
| Specification status | **Draft** — decisions D1–D5 by the product owner on 2026-11-20; open points O1–O9 to answer |
| Handover status | **Not handed over** (`../../../CLAUDE.md` § 11: handed over only when the product owner says so) |
| Implementation status | **Not started** |
| Previous handover | handover-002 (version 2.0) |

---

## v2.0 decision update (2026-11-20)

> This feature is a change approved **after** handover-002 (`../../handover/HANDOVER-REGISTER.md`; `../../../CLAUDE.md` § 11). It changes one rule of version 2.0: `../../integrations/EXTERNAL-RESTAURANT-DATA.md` § What it does says tables and zones are owned by the reservation system and *never imported*. With this feature, **for a location linked to the .NET restaurant system**, the zones and tables come from that system. Unlinked locations keep managing their floor by hand, unchanged. Everything else in version 2.0 stays as it is: integrations read only and never write back; a reservation is moved only by a staff action; the table-assignment write path stays the only place that assigns tables.

**Decisions of the product owner, 2026-11-20 (in the order asked):**

- **D1 — Source.** The floors and tables come from the external .NET restaurant system, through the existing adapter of block B34 (`packages/backend/src/integrations/external-restaurant/`) as a fifth read method next to `search`, `restaurant`, `products` and `revenue`. Register DR-02 still applies: until the real endpoint, authentication and restaurant identifier are known, the adapter's simulated provider serves the sample below.
- **D2 — Who leads.** While a location's link is verified, the .NET system leads the floors (name, order) and the tables (name, maximum guests, floor, and position and size for drawing). These fields are read-only in the reservation system, like the location's reference fields today (`409 EXTERNALLY_OWNED`). The reservation system's own settings stay editable here: per table the minimum party, online booking, priority, *not proposed automatically*, attributes; per zone online booking, priority, overbooking; and table combinations. A table or floor that disappears from the API is **archived, never deleted**, so existing reservations and their history stay intact.
- **D3 — Which objects are tables.** Only layout objects with **`Shape = 2`** are tables; only they are shown and can be booked. Every other object (other shapes; chairs, plants, walls, exit, kitchen, bar, DJ, POS) is ignored. A table's **`Capacity` is its maximum number of guests** (`seats`).
- **D4 — Table statuses.** `Reserved`, `Lock` and `TemporaryName` are **not read** for now. Availability and the floor overview keep using the reservation system's own reservations only.
- **D5 — Recognising the table.** Every imported table keeps the .NET table `Id` as its external id. A reservation on a table is therefore always traceable to the .NET table (for example table "18" = .NET table `1626`), also after a rename or a resync. **Nothing is sent to the .NET system.**

## 1. What the API sends (sample of 2026-11-20)

One response lists the floors of one restaurant, each with its layout objects:

```text
[ { Id, FloorName, DisplayOrder, BackgroundType, BackgroundData, ObjectColour, SymbolColour, IdOperationType,
    LayoutObjects: [ { Id, IdFloor, TableName, Capacity, Shape, InteriorShapeType,
                       PositionTop, PositionLeft, Width, Height, IdRotationSide, IdTableSize,
                       Reserved, Lock, TemporaryName, IdOperationType } ] } ]
```

The sample has 6 floors (`My zone 2`, `Section One`, `VIP`, `Terrasse`, `Test 2`, `Test 3`). Of its layout objects, **42 have `Shape = 2`** and become tables; 39 other objects look like tables (`InteriorShapeType` 0, a capacity) but have another shape and are ignored by D3 (see O7). The full sample is kept as a test fixture of the simulated provider when the feature is built; it contains no personal data.

## 2. Mapping

| API | Reservation system | Rule |
|---|---|---|
| floor `Id` | `zone.external_id` | key of the upsert, per link |
| `FloorName` | `zone.name` | trimmed; 1–100 characters, else the record is rejected |
| `DisplayOrder` | `zone.sort_order` | |
| object with `Shape = 2`, `Id` | `floor_table.external_id` | key of the upsert, per link (D5) |
| `TableName` | `floor_table.label` | trimmed; 1–50 characters, else rejected. Names are **not unique** in the sample ("41" and "41 (C", "50" and "50 S"): matching is always on `Id`, the name is only a label (`../../product/PRODUCT-DECISIONS.md` § 10) |
| `Capacity` | `floor_table.seats` | 1–100, else rejected (O5). `min_party` stays the reservation system's own and is lowered to `seats` if it would exceed it |
| `IdFloor` | `floor_table.zone_id` | via the zone with that external id; a table whose floor changed moves zone, its reservations stay on it |
| `PositionLeft`, `PositionTop`, `Width`, `Height` | new drawing fields on `floor_table` | for drawing the floor plan (O1) |
| `Shape` (always 2) | `floor_table.shape` | O2 |
| `Reserved`, `Lock`, `TemporaryName` | — | not read (D4) |
| `InteriorShapeType`, `IdTableSize`, `IdRotationSide`, background, colours, `IdOperationType` | — | not read |

## 3. Behaviour

- **Synchronisation** reuses block B34: the floors are a fourth kind in each `external.sync-link` job (after reference, products, revenue), with its own `external_sync_run`, checkpoint and per-record rejections. Upserts keyed on `(link, external id)`; running twice changes nothing. Verifying a link syncs at once (O3 for the cadence).
- **Archive, never delete.** A floor or table missing from a complete response is archived. Its past and future reservations keep their assignment; a future reservation on an archived table is shown to staff as needing another table (O8). A table that comes back is un-archived with the same id.
- **No silent changes to bookings.** A sync never moves, cancels or resizes a reservation. When a table's seats drop below the party of a future reservation on it, or the table is archived, staff see a warning on that reservation; staff decide.
- **Audit.** Each sync change to a zone or table is audited (`floor.external_updated`, with the changed field names), like `location.external_updated`.
- **Unlinked locations** keep today's screens and rules unchanged.

## 4. Out of scope

Writing anything to the .NET system; reading `Reserved`, `Lock` or `TemporaryName` (D4, a later change); drawing decoration, walls or the background image; a floor plan editor in the reservation system.
