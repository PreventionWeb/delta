# Proposal

## Why

The Phase 4 use cases that create, update, read and delete a disaster event (4a-1, 4b, 4c), and the
parent-event checks of the DE sub-entity slices (6g–6i), need a domain type for the event and a
tenant-scoped port to load and save it. The `disaster-events` context has neither.

This is DE/DR roadmap intent **3a**, the last entity of Phase 3 before 3d.

## Sizing: one PR, after trimming the port

The roadmap's 3a text asks for the entity, an 11-method port and two DTOs. Read against the code,
the entity is 46 scalar fields plus four collections (the table has 57 columns; the approval and
`*_calc` columns stay off the entity). DE has no model-level validation to port (design.md D1), so
the entity is mostly a typed field carrier. The size risk is in the port and the DTOs.

**Recommendation: one PR, with the port trimmed to the methods a specified consumer calls.** The
rest moves to the intent that first calls it:

| Moved out of 3a                            | Goes to | Why not now                                                                   |
| ------------------------------------------ | ------- | ----------------------------------------------------------------------------- |
| `findAll`, `countAll` and the list filters | 4b      | A list row needs the approval status, which is not on the entity (decision 6) |
| `findIdByApiImportId`                      | 7d      | Its consumer, the upsert flow, decides the empty-import-id rule; 7e reuses it |
| `findExportRows`, `DisasterEventExportRow` | 7e      | The export column set is 7e's to keep; nothing reads it before then           |
| `DisasterEventDto`                         | 4a-1    | No 3a code returns data; HE's entity intent had no DTO either. 4b extends it  |
| `findByIdForUpdate`                        | 4a-1    | No intent names a consumer; 4a-1 adds it if it takes a row lock (design.md)   |

**What the trim costs:** 4b runs before 5a, so its list methods reach the adapter at no extra cost.
7d and 7e run after 5a, so each must extend the port and the 5a adapter, and its PR grows by that
much. That is how HE's 6d-1 grew too big for one reviewer. The roadmap notes record each addition
(task 6.1), so 7d and 7e can size it when they are proposed.

**Decided by the human on 2026-12-22:** the trimmed single PR. The alternative was a split into 3a-1
(entity and the five methods below) and 3a-2 (the moved methods and DTOs).

## What Changes

- Add the `DisasterEvent` entity: private constructor, `create()` and `rehydrate()`, read-only
  getters. It carries the root fields, the spatial footprint (division ids and geometries), the root
  attachments and the URL links. No framework, database or other bounded-context dependency.
- `rehydrate()` checks structure only, so every stored row loads (3b D1). Both factories also refuse
  duplicate division ids, which mirrors the table's unique constraint. Other field-format rules stay
  at each entry point, where they differ today (design.md D1).
- Add one date rule, in `DisasterEventDates.ts` beside the entity (design.md D2; option B, decided
  by the human on 2026-12-22):
  - format is DE's current rule, ported unchanged: `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, years
    0000–9999, real calendar days only;
  - order is HE's comparison: the start's first day must not be after the end's last day, and equal
    dates pass;
  - an empty date is allowed.

  `create()` applies the rule; `rehydrate()` never does. An update (4a-1) applies it only to the
  dates the command sets, so an old stored pair never blocks an update.

- Add the `IDisasterEventRepository` port with five methods: `findById`, `existsInTenant`, `insert`,
  `update` and `delete`, following the 3e argument rule (ids, then `tenantId`, then `tx`; required
  `tx` for writes). `insert` also writes the empty `event` row; `delete` leaves it (DEF-075).
  `update` touches attachments and links only when the caller asks, because many saves leave them
  untouched today (design.md D10).
- No running code uses these files yet, so application behaviour does not change in this PR.

**Approved behaviour change, applied by each slice when it repoints its path (7a, 7d, 7e):**

- (a) The web form, CSV create and CSV upsert start accepting valid mixed-precision ranges they
  wrongly refuse today, such as `"2026-05"` to `"2026"` and `"2026-05-20"` to `"2026-05"`.
- (b) The JSON API (add, upsert and update) and CSV update start refusing an end before the start
  when they set the dates. Today they accept it.

Stored data cannot break. Stored rows load without the rule, and an update that sets no date skips
it. On the form, the new order rule is strictly looser than today's (design.md D2). 4d (DR) is not
part of this change.

Not in this change: the Drizzle adapter (5a), any use case (Phase 4), the items moved out above,
causal links (event-causality, 4a-2 and 5c), the declaration, response and assessment sub-entities
(6g–6i), and any route, API, CSV or UI change.

## Capabilities

### New Capabilities

- `disaster-events/disaster-event-entity`: the `DisasterEvent` aggregate root, its parts and what its
  two factories accept and refuse.
- `disaster-events/disaster-event-repository-port`: the contract for loading, checking, inserting,
  updating and deleting a disaster event within one tenant.

### Modified Capabilities

None.

## Impact

**Files**

| File                                                                                    | Reason                                            |
| --------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `app/domains/disaster-events/domain/DisasterEvent.ts` (new)                             | The entity and its part types                     |
| `app/domains/disaster-events/domain/DisasterEvent.test.ts` (new)                        | Its unit tests, co-located as in HE and 3b        |
| `app/domains/disaster-events/domain/DisasterEventDates.ts` (new)                        | The date format and order rule                    |
| `app/domains/disaster-events/domain/DisasterEventDates.test.ts` (new)                   | Its unit tests                                    |
| `app/domains/disaster-events/application/ports/IDisasterEventRepository.ts` (new)       | The port                                          |
| `_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md` | 3a marked done; notes on 4a-1, 4b, 5a, 7a, 7d, 7e |

**Database migration:** none, and no schema change.

**Test approach:** unit tests only, run by `yarn test:run2`. No database, DOM or E2E test. The port is
type-only; its scenarios are first tested against PGlite in 5a.

**Security (multi-tenancy):** security-sensitive, because the port defines how an event is scoped to a
tenant on every read and write. This change only states the contract; nothing here queries a database,
so the scoping is not proven until 5a.
