## Why

The approval lock on hazardous events is enforced only by the callers of HE's write use cases, not
by the use cases themselves. The lock means an event in SUBMITTED, APPROVED or PUBLISHED cannot be
edited. `UpdateHazardousEventUseCase` already loads the event's `WorkflowInstance`
(`UpdateHazardousEvent.ts` L250) but never checks it. Today two callers apply the rule:

- the `he-preview` edit route, through `requireStatusAwareEditPermission`;
- the CSV import, through `importRowPolicy.ts` `checkUpdateRow`.

`RecordSpatialObservationUseCase`, which changes an event's spatial footprint, does not check the
lock either.

Any new entry point skips the lock unless it remembers to add the check. 6f's REST controller adds
two such entry points: `PUT /api/v2/hazardous-events/:id` and `POST /:id/spatial-observations`. Both
authenticate with an API key, and the current rule `isStatusAwareEditBlocked(role, status)` needs a
role, which an API key does not have.

Roadmap intent: `6n`. It must land before 6f ships either endpoint, and before DE/DR refactoring
starts. The research basis is the DE/DR roadmap, section 3c. It places tenant ownership at the
resource load, the role permission (`EditData`) at the edge, and the approval lock in the domain,
where every caller gets the same answer.

**Corrupt workflow rows (added 2026-12-03).** `DrizzleWorkflowRepository.findByEntity` returns `null`
for a stored row that breaks `WorkflowInstance`'s invariants. Commit 4b29f63c introduced this and
changed the test but not the spec, which requires a rejection. `null` means "no instance, editable"
(DEF-031), so the lock this change adds fails open on such a row. The human decided to resolve it
here.

## What Changes

- **New domain rule in validation-workflow.** `app/domains/validation-workflow/domain/EditLock.ts`
  adds `isEditLocked(status: Status | null): boolean`, placed next to `WorkflowInstance` (which owns
  `Status`).
  - SUBMITTED, APPROVED and PUBLISHED are locked.
  - DRAFT, REVISION_REQUESTED, REJECTED and `null` (no workflow instance) are not.
  - It takes no role input and has no framework or server import.
- **One shared refusal.** `app/domains/hazardous-events/application/assertNotEditLocked.ts` throws
  an `AuthorizationError` with the message "Record cannot be edited in its current workflow
  status" and the context `{ reason: EDIT_LOCKED, hazardousEventId, workflowStatus }`.
  - The message is the one HE's edit-route guard already uses.
  - Both write use cases use this helper, so the message and context shape cannot drift.
- **`UpdateHazardousEventUseCase` enforces the lock for every caller.**
  - **Early check:** the existing workflow read before the transaction now refuses a locked event,
    so the lock is reported before any taxonomy or cause validation error (decided: Q1).
  - **Authoritative check:** the first step inside the write transaction (the caller's transaction,
    when one is given) re-reads the status and refuses a locked event. This runs before any
    attachment promotion or write.
  - A refused call promotes no file, writes no row, records no audit entry and records no spatial
    observation. One exception: if only the nested spatial read sees the lock, every database write
    rolls back but a newly promoted file may stay (design.md D4).
- **`RecordSpatialObservationUseCase` enforces the lock for every caller** (decided: Q7).
  - It reads the event's workflow status on `command.tx` when one is given. The read comes after
    the tenant-scoped event load and before any validation, lookup or write.
  - A locked event is refused with the same shared `AuthorizationError`.
  - It gets `GetWorkflowInstanceByEntityUseCase` injected, the same way
    `UpdateHazardousEventUseCase` does. The module wiring changes to match.
  - It always checks, including when nested inside `UpdateHazardousEventUseCase` (design.md D10).
  - Its current callers are unaffected:
    - `CreateHazardousEventUseCase` calls it after `InitializeWorkflowInstanceUseCase` creates the
      DRAFT instance on the same transaction, so a new event is never locked.
    - `UpdateHazardousEventUseCase` has already refused locked events before it delegates.
- **CSV import reports a lock refusal raised by the write as `not_editable`** (decided: Q2).
  - `rowErrorForDomainError` maps an `AuthorizationError` whose context `reason` is `EDIT_LOCKED` to
    `not_editable`. This is the code `checkUpdateRow` already reports for a locked event.
  - Any other `AuthorizationError` still maps to `status_not_permitted` / `approvalStatus`.
  - This case is reachable only when a status change commits between `checkUpdateRow`'s read and
    the write. That race would previously have written the row.
- **`application/editPolicy.ts`** `isStatusAwareEditBlocked(role, status)` keeps its signature and
  result. It is still used by:
  - the list page's Edit link;
  - the edit route's guard;
  - the CSV import.

  It now delegates its status part to `isEditLocked`. Its role part (`data-viewer`) stays. The
  `EditData` gate stays at the route edge (`requireEditDataPermission`).

- **Parity test** over every role × every `Status` and `null`. For each role holding `EditData`,
  `roleHasPermission(role, "EditData") && !isEditLocked(status)` equals
  `!isStatusAwareEditBlocked(role, status)`. A second assertion checks that exactly data-collector,
  data-validator and admin hold `EditData`, which is what makes the split safe.
- **No visible behaviour change from the lock itself** for the web edit route or the list page, and
  none for the CSV import outside the race above (a corrupt workflow row is different, see below). Their own guards still run first, with the same messages and
  codes. The use-case checks are a backstop for them, and the only check for new callers.
- **Narrows the edit half of 6l's known limitation C.** The use case no longer acts on a status read
  made before its transaction. A transition that commits after the in-transaction read is a
  recorded known limitation. The outcome is a valid serial order ("edit, then transition"). A
  locking read is deferred (decided: Q3; see design.md D4).
- **Corrects existing tests whose expectations encode the bypass or the old shape:**
  - an Update unit test that updates a SUBMITTED event successfully;
  - an Update unit test that asserts exactly one workflow read;
  - the module-wiring test and spec scenario that list two dependencies for
    `RecordSpatialObservationUseCase`;
  - the two test harnesses that construct `RecordSpatialObservationUseCase` by hand.

  See tasks.md for each one.

- **`findByEntity` fails closed** (design.md D12). It rejects with a new
  `WorkflowInstanceCorruptedError` (a direct `DomainError`, 500, client-safe) that keeps the original
  error as its `cause`, and does not log.
  `null` now means only "no row". `findByEntityIds` and the list page are unchanged.
- **The failure is logged exactly once, where it is handled** (ADR-004): `warn` where it is tolerated,
  `error` where it becomes a 500 or rolls a file back. `throwHazardousEventLoaderError` and
  `DomainErrorFilter` now log a `DomainError` only when its `statusHint` is 500 or above.
- **Writes refuse a corrupt workflow.** Update, `RecordSpatialObservation`, `ProcessWorkflowAction` and
  `ApplyImportedWorkflowStatus` let the error propagate and write nothing.
- **The detail page still opens** with the existing missing-status indicator. `GetHazardousEventById`
  degrades to a null status by default, or rejects when the caller asks. Only the edit route asks, and
  its loader and action refuse. Delete behaves as today.
- **The CSV import skips a row that would change a corrupt record**, imports the rest, and lists the
  skipped lines. This is a narrow exception to all-or-nothing. If corruption is first detected by a
  write, the file rolls back with the new row code `workflow_corrupted`.

### Out of scope

- **Delete.** `isStatusAwareDeleteBlocked` depends on role by design: admin and data-validator may
  delete in any status. It stays unchanged. The status-only API-key delete rule decided 2026-12-01
  belongs to 6f, not 6n. That rule refuses anything other than DRAFT, REVISION_REQUESTED and
  REJECTED.
- **6f's REST controller itself**, and any HTTP mapping of `AuthorizationError` for it.
- **Any DE/DR code.** This includes DE/DR's own lock (3c) and lifting
  `legacyApprovalStatusToStatus` out of HE (see design.md Q4).
- **Workflow transitions.** The code and rules of `ProcessWorkflowActionUseCase` and
  `ApplyImportedWorkflowStatusUseCase` are not changed. They inherit the corruption refusal from
  `findByEntity`.
- **Repairing corrupt rows**, and the list page's Edit link on them.
- **A locking read (`SELECT … FOR SHARE`)** on `workflow_instance`. It is deferred, to be decided
  together with delete and 6m's transitions (Q3).

## Capabilities

### New Capabilities

- `workflow-edit-lock`: the status-only approval-lock rule `isEditLocked(status)` in
  validation-workflow's domain. It covers which statuses are locked, the no-instance case, and that
  the rule takes no role.
- `hazardous-event-edit-policy`: HE's role-aware edit predicate `isStatusAwareEditBlocked`.
  - It covers the predicate's full role × status table (unchanged), its delegation of the status
    part to `isEditLocked`, and the parity rule with `roleHasPermission(role, "EditData")`.
  - No current spec owns this predicate directly. `hazardous-event-write-route-adapter`,
    `hazardous-event-csv-import`, `hazardous-event-list-filters` and
    `hazardous-event-presentation-module-boundaries` all reference it, and none of their
    requirements about it change.

### Modified Capabilities

- `update-hazardous-event`:
  - ADDED: a locked event is refused with `AuthorizationError` for every caller, inside the
    transaction, before any side effect.
  - ADDED: the status is read inside the transaction, plus the concurrency guarantee.
  - ADDED: the order in which errors are reported.
  - MODIFIED: "missing WorkflowInstance degrades gracefully". Its "event with a WorkflowInstance is
    unaffected" scenario no longer holds for a locked status, so it is narrowed to unlocked
    statuses.
  - ADDED: a corrupt workflow refuses the update.
- `record-spatial-observation`:
  - ADDED: a locked event is refused with the same `AuthorizationError` for every caller, before any
    validation, lookup or write.
  - ADDED: the status is read on the caller's transaction, plus the concurrency guarantee.
  - ADDED: the nested call from create and update.
  - ADDED: a corrupt workflow refuses the observation.
- `hazardous-event-csv-import`:
  - ADDED: a lock refusal raised by the write itself is reported as `not_editable`.
  - ADDED: any other `AuthorizationError` keeps `status_not_permitted`.
  - ADDED: a row that would change an event whose workflow is corrupt is skipped, or the file rolls
    back once a write has begun.
  - MODIFIED: "An import is all or nothing", "The import page shows a localized result" and "The import
    logs one outcome line after commit".
- `hazardous-events-module-wiring`:
  - MODIFIED: "Each of the six Phase 4 use cases resolves with correctly-wired dependencies".
    `RecordSpatialObservationUseCase` now has three dependencies, including
    `GetWorkflowInstanceByEntityUseCase`.

- `workflow-repository-port`: ADDED the error; MODIFIED both `findByEntity` requirements, so code and
  spec agree again.
- `get-workflow-instance-by-entity`, `process-workflow-action` and `apply-imported-workflow-status`:
  ADDED: the error propagates and nothing is written.
- `get-hazardous-event-by-id`: ADDED the degrade and reject behaviour; MODIFIED the missing-instance and
  logging requirements.
- `hazardous-event-detail-page`: ADDED the missing-status indicator for a corrupt workflow.
- `hazardous-event-write-route-adapter`: ADDED the edit refusal; MODIFIED the status-aware requirement.
- `hazardous-event-delete-action`: ADDED a requirement that pins today's behaviour for a corrupt
  workflow.
- `hazardous-event-csv-export`: ADDED: a corrupt workflow row, including one with an invalid timestamp,
  does not stop the export.
- `domain-error-filter` and `hazardous-event-error-boundary`: ADDED: log a `DomainError` once when its
  status hint is 500 or above.
- `domain-error-hierarchy`: ADDED: an optional `cause`.

## Impact

**Files expected to change:**

- `app/domains/validation-workflow/domain/EditLock.ts` (new): the pure status-only lock rule.
- `app/domains/validation-workflow/domain/EditLock.test.ts` (new): unit table over every `Status`
  and `null`.
- `app/domains/hazardous-events/application/assertNotEditLocked.ts` (new): the shared refusal and
  the `EDIT_LOCKED` reason constant.
- `app/domains/hazardous-events/application/assertNotEditLocked.test.ts` (new): the error's type,
  message and context shape.
- `app/domains/hazardous-events/application/editPolicy.ts`: the status part delegates to
  `isEditLocked`; `BLOCKED_STATUSES` is removed.
- `app/domains/hazardous-events/application/editPolicy.test.ts`: the parity test and the
  `EditData`-holder assertion.
- `app/domains/hazardous-events/application/use-cases/UpdateHazardousEvent.ts`: enforces the lock
  before the transaction (fail-fast) and inside it (authoritative). It returns the in-transaction
  status.
- `app/domains/hazardous-events/application/use-cases/UpdateHazardousEvent.test.ts`: new
  locked-event scenarios, plus two corrected existing tests.
- `app/domains/hazardous-events/application/use-cases/RecordSpatialObservation.ts`: a new injected
  workflow lookup and the lock check.
- `app/domains/hazardous-events/application/use-cases/RecordSpatialObservation.test.ts`: the
  harness gets a workflow fake, plus new locked-event scenarios.
- `app/domains/hazardous-events/application/csv/importRowPolicy.ts`: `rowErrorForDomainError`
  maps an `EDIT_LOCKED` `AuthorizationError` to `not_editable`.
- `app/domains/hazardous-events/application/csv/importRowPolicy.test.ts`: the new mapping branch,
  and the existing `status_not_permitted` case kept.
- `app/domains/hazardous-events/infrastructure/HazardousEventsModule.server.ts`: injects
  `GetWorkflowInstanceByEntityUseCase` into `RecordSpatialObservationUseCase`.
- `tests/integration/domains/hazardous-events/HazardousEventsModule.test.ts`: the
  `RecordSpatialObservationUseCase` wiring assertion now covers three dependencies.
- `tests/integration/domains/hazardous-events/hazardousEventCsvTestHarness.ts`: passes the real
  workflow lookup to `RecordSpatialObservationUseCase`, and gains an optional override for the
  import use case's own lookup (design.md D8).
- `tests/integration/domains/hazardous-events/UpdateHazardousEventUseCase.test.ts`: PGlite
  scenarios with a real transaction, covering locked refusal and a caller `tx`.
- `tests/integration/domains/hazardous-events/RecordSpatialObservationUseCase.test.ts` (new): PGlite
  scenarios for the spatial lock, covering a real `tx`, create and a nested update.
- A CSV PGlite suite built on `hazardousEventCsvTestHarness.ts`: one race scenario where the write
  refuses and the row reports `not_editable`. design.md D8 describes how it is staged.

Added on 2026-12-03:

- `validation-workflow/application/errors/WorkflowInstanceErrors.ts` and a new test: the error class.
- `app/shared/errors/DomainError.ts` and its test: an optional `cause`.
- `app/infrastructure/DomainErrorFilter.server.ts`: log a 5xx `DomainError`.
- `hazardous-events/presentation/web/throwHazardousEventLoaderError.server.ts`: the same.
- `validation-workflow/infrastructure/DrizzleWorkflowRepository.server.ts`: map, keep the cause, no log.
- `validation-workflow/application/ports/IWorkflowRepository.ts`: doc comment only.
- `hazardous-events/application/use-cases/GetHazardousEventById.ts`: `onCorruptWorkflow`, the `warn` and
  the outcome line's field.
- `app/routes/$lang+/_authenticated+/he-preview+/edit.$id.tsx`: the refusal.
- `hazardous-events/application/use-cases/ImportHazardousEventsCsv.ts`,
  `application/dto/HazardousEventCsvImportResult.ts` and `application/csv/importRowPolicy.ts`: skip,
  result type, row code.
- `hazardous-events/application/csv/exportRowCells.ts`: an invalid date exports as an empty cell.
- `hazardous-events/application/csv/exportRowCells.test.ts`: that case.
- `hazardous-events/presentation/web/csv/HazardousEventCsvImportPage.tsx`: the skipped-rows list.
- `locales/en/hazardous-events.json` and `locales/fr/hazardous-events.json`: its copy.
- Tests (tasks 11 to 16): `DrizzleWorkflowRepository.test.ts` (the 4b29f63c tests corrected),
  `DomainErrorFilter.test.ts`, `throwHazardousEventLoaderError.server.test.ts` (new), the
  `mapRouteErrorToView` and `composeWorkflowAction` suites, `GetWorkflowInstanceByEntity.test.ts`,
  `ProcessWorkflowAction.test.ts`, `ApplyImportedWorkflowStatusUseCase.test.ts`,
  `GetHazardousEventById.test.ts`, the edit, detail,
  delete and create (`HazardousEventNewRoute.test.ts`) route tests, the import suites
  (`ImportHazardousEventsCsvUseCase.test.ts` included), export and round-trip suites and their harness,
  `csvLocales.test.ts`, `HazardousEventCsvImportPage.dom.test.tsx` and `he-preview-csv.spec.ts`.

**Existing scenarios stay green; only additions and the typed literals of design.md D19 change:**

- `HazardousEventEditRoute.test.ts`;
- `isStatusAwareEditBlocked.test.ts`;
- the list page tests;
- `CreateHazardousEvent.test.ts`;
- every existing CSV import scenario.

**DB migration:** 6n adds none. Existing migrations `20261015100122` and `20261026185058` can leave rows
that break `WorkflowInstance.create()`, which 6n refuses. **HARD PREREQUISITE before HE cutover or 6f:** a
read-only count per status and broken rule on real data, and a repair agreed with the Phase M owner
(design.md, Migration Plan).

**Test approach:**

- Unit (Vitest, colocated, HE precedent): the domain rule, the parity table, the shared refusal,
  both use cases with in-memory fakes, and the CSV mapping.
- PGlite integration (`yarn test:run2`): both use cases against real adapters and real
  transactions, the module wiring, and the CSV race code.
- DOM (`yarn vitest run`) and E2E (`he-preview-csv.spec.ts`): only for the import page's skipped-rows
  list.

**Security-sensitive:** yes. This change moves an authorization rule (the approval lock) into the
two HE write use cases that change an event's data, so that every entry point enforces it.
Multi-tenancy is unchanged:

- each use case still loads the event with `findById(id, tenantId)`, and a missing or foreign event
  is still `NotFoundError`, reported before the lock;
- the workflow lookup is keyed by the already tenant-checked event id;
- a foreign event whose workflow is corrupt is still `NotFoundError`, so corruption is never revealed.

It also closes a fail-open path (CWE-636): a corrupt workflow row no longer counts as editable.

**ui-classification:** `legacy-exempt` (design.md, metadata and Q8). The CSV import result page
changes, so Gate 9 applies.

**Coordinate with:** 6f's owner. design.md, Migration Plan has the full list, including the hard
prerequisite and the legacy-writer precondition.

- After this change, both `PUT /:id` and `POST /:id/spatial-observations` get the lock from their
  use cases without a role.
- 6f must map `AuthorizationError` to 403.
- 6f should log a refused request at its edge (Q5).
- 6f gets `WORKFLOW_INSTANCE_CORRUPTED` (500) for a corrupt workflow row (design.md D13, Q13).
