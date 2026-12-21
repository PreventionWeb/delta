# Design

## Metadata

```yaml
ui-classification: non-visual
design-system:
  repository: https://github.com/unisdr/delta-design
  version-or-tag: v0.7.5
  commit: 6a4628c
feature-prototype:
  repository: https://github.com/unisdr/delta-feature-prototypes
  path: not-applicable
  commit: not-applicable
  status: not-required
  exception-reason: "Domain entity and port only; no UI."
```

## Context

See proposal.md for the motivation. The constraints that shape the design:

- `disaster_records.country_accounts_id` and `disaster_event_id` are both nullable `uuid` columns
  (`app/drizzle/schema/disasterRecordsTable.ts:34`, `:40`).
- Hazardous Events (HE) is the reference for structure, naming and errors.

## Goals / Non-Goals

**Goals:**

- An entity and port that 3c can use as they are and 4d/4e can extend.

**Non-Goals:**

- Anything listed under "Not in this change" in proposal.md.
- No effect on the Form-CSV-API pipeline: `fieldsDef` is untouched.

## Types added

- `DisasterRecordProps` (interface): `readonly id: string`, `readonly tenantId: string`,
  `readonly disasterEventId: string | null`.
- `DisasterRecord` (class): private constructor, `static rehydrate(props: DisasterRecordProps)`, and
  one getter per field. Its only import is `ValidationError` from `~/shared/errors`.
- `IDisasterRecordRepository` (interface): `findById`. It imports `DisasterRecord` and `Tx` as types
  only, as HE's port does (`IHazardousEventRepository.ts:3`).

## Decisions

### D1. `rehydrate()` checks structure, not business rules

HE has no `rehydrate()` on its entities: its adapter rebuilds a stored row through
`HazardousEvent.create()` (`DrizzleHazardousEventRepository.server.ts:470-485`). This is a deliberate
difference from HE, and HE shows why: a stored row that breaks a creation rule cannot be loaded at all.
HE rows without a `specific_hazard_id` return 422 on the detail and edit pages (DEF-065). Copying that
here could make existing disaster records impossible to open, which would break the same-behaviour rule
(roadmap decision 3).

`rehydrate()` still checks structure (D2), because a record without a tenant must never reach a tenant
comparison.

When 4d adds `create()`, its business rules (date order, HIP triplet) belong there. Putting them in
`rehydrate()` would make older rows that break them impossible to load.

### D2. An invalid `id` or `tenantId` throws `ValidationError`

The check and message are HE's `assertNonEmptyString`: not a string, or empty after `trim()`, gives
"`<field>` must not be empty" (`HazardousEvent.ts:106-110`). The `typeof` test comes first, so a
non-string gives `ValidationError` and not a `TypeError`.

- `HazardousEvent.create()` checks `tenantId` but not `id` (`HazardousEvent.ts:317-323`). We check
  both, as the roadmap asks and as `SpatialObservation` does for its own `id`
  (`SpatialObservation.ts:74-80`).
- The helper is private to HE's file. We redefine it locally, as HE's own entities do, rather than
  import across bounded contexts.
- UUID format is not checked, as in HE's entities. HE handles malformed ids in the adapter
  (see Risks).

### D3. An absent `disasterEventId` is `null`

`null`, `undefined` and `""` all become `null`; any other value is kept as given. This is HE's
`normalizeAttribution` rule for optional ids (`HazardousEvent.ts:79-81`).

It also matches legacy, which turns `""` into `null` before writing:

- `disasterRecordsUpdate` (`app/backend.server/models/disaster_record.ts:555-557`), pinned by
  `tests/integration-realdb/routes/disaster-record/dr-create-update.test.ts:263`;
- the form and CSV parser for `uuid` fields (`app/frontend/form/validate.ts:578-581`).

A `uuid` column cannot hold `""`, so this only guards callers that do not read from the database.
For the same reason, whitespace-only and non-string values are not checked, as in HE. Rejecting them
was considered, but it would guard against a value the column cannot return.

### D4. Immutability comes from a private copy and getters

As in HE (`HazardousEvent.ts:284-286`): `private readonly props`, getters and no setters. All three
fields are strings or `null`, so no value needs cloning. `Object.freeze` is not used, as in HE.

One difference: `rehydrate()` copies the three fields by name instead of spreading the input.
TypeScript accepts an object with extra properties, so a spread would carry a full database row,
approval status included, into the entity.

### D5. No test for the port

The port is a type-only interface with no runtime code, and `yarn tsc` checks its shape. HE is mixed:
some ports have a test against an in-memory fake, others have none (for example
`ISpecificHazardTaxonomyRepository.ts`). A fake written for the test would only prove that the fake
follows the contract.

The `findById` scenarios in the port spec are therefore a contract on whoever implements the port. No
test runs them in this change; 5b runs them first, against PGlite. The scenario on omitting `tenantId`
is covered by the type of the signature.

### D6. A stored record with no tenant counts as not found

`country_accounts_id` is nullable, while the entity's `tenantId` is not. The port hides the
difference: a row with no tenant belongs to no caller, so `findById` rejects with `NotFoundError`.
An equality filter on the tenant gives this result without extra code in 5b.

### D7. No concurrency scenario

Neither file holds shared mutable state, so the project's concurrent-callers rule does not apply.

## Risks / Trade-offs

- [The tenant contract is written down but not proven until 5b] → proposal.md and tasks.md say so,
  and 5b's test list already covers the same-tenant, other-tenant and missing cases.
- [HE's port treats a malformed id as `NotFoundError` before sending a query
  (`openspec/specs/hazardous-events/hazardous-event-repository-port/spec.md:1005`), and the roadmap's
  5b text did not mention it] → decided: 5b does the same, and the roadmap now says so. 5b's proposal
  specifies the check, because it depends on how the adapter's database parses ids. The no-tenant case
  (D6) is specified here because it follows from the tenant rule itself, whatever the storage.
