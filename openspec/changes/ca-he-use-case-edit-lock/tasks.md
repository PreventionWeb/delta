## 1. Decisions confirmed with the human (2026-12-02)

- [x] 1.1 Q1 decided: keep two status reads in `UpdateHazardousEventUseCase`, one before the
      transaction (fail-fast) and one inside it (authoritative). Recorded in design.md D3 and Q1.
- [x] 1.2 The other decisions, all recorded in design.md:
  - Q2: fold the CSV race code into 6n (D11).
  - Q3: defer `FOR SHARE`, recorded as a known limitation (D4).
  - Q7: put the lock check inside `RecordSpatialObservationUseCase` in 6n (D10).
  - Q4: record only.

## 2. Domain rule `isEditLocked` (TDD)

- [x] 2.1 Red: write `app/domains/validation-workflow/domain/EditLock.test.ts`.
      **Verify:** `yarn vitest run app/domains/validation-workflow/domain/EditLock.test.ts` fails
      because the module is missing. Cases:
  - SUBMITTED, APPROVED and PUBLISHED return `true`;
  - DRAFT, REVISION_REQUESTED and REJECTED return `false`;
  - `null` returns `false`;
  - an `it.each` over `STATUS_VALUES` asserts that every status has a defined boolean result;
  - calling it twice with the same argument gives the same result.
- [x] 2.2 Green: implement `EditLock.ts` per design.md D1:
  - an exhaustive private `Record<Status, boolean>` table;
  - `isEditLocked(status: Status | null)`;
  - only a type import of `Status`.

  **Verify:** the 2.1 test passes, and `yarn tsc` is clean.

## 3. Shared refusal `assertNotEditLocked` (TDD)

- [x] 3.1 Red: write `app/domains/hazardous-events/application/assertNotEditLocked.test.ts`.
      **Verify:**
      `yarn vitest run app/domains/hazardous-events/application/assertNotEditLocked.test.ts` fails
      because the module is missing. Cases:
  - `it.each` over SUBMITTED, APPROVED and PUBLISHED: the helper throws `AuthorizationError` with:
    - the message "Record cannot be edited in its current workflow status";
    - `code` `FORBIDDEN`;
    - `context` exactly `{ reason: EDIT_LOCKED, hazardousEventId, workflowStatus }`.
  - DRAFT, REVISION_REQUESTED, REJECTED and a `null` workflow: the helper does not throw.
  - `EDIT_LOCKED` equals `"EDIT_LOCKED"`.
- [x] 3.2 Green: implement `assertNotEditLocked.ts` per design.md D5. **Verify:** the 3.1 test
      passes.

## 4. `isStatusAwareEditBlocked` delegates its status part (TDD)

- [x] 4.1 Characterization: extend `app/domains/hazardous-events/application/editPolicy.test.ts`
      with these cases:
  - the full role × status table: every key of `roles`, plus `null` and `undefined`, × every
    `STATUS_VALUES` entry plus `null`, with the expected values from the
    `hazardous-event-edit-policy` spec;
  - the parity test (design.md D7): for every role holding `EditData`,
    `roleHasPermission(R, "EditData") && !isEditLocked(S) === !isStatusAwareEditBlocked(R, S)`;
  - the assertion that the `EditData` holders, sorted, are exactly
    `["admin", "data-collector", "data-validator"]`;
  - for every role except data-viewer, `isStatusAwareEditBlocked(R, S) === isEditLocked(S)`.

  **Verify:** `yarn vitest run app/domains/hazardous-events/application/editPolicy.test.ts` passes
  against the current code. These tests pin the behaviour before the refactor, so they are
  expected to pass already; say so in the handback.

- [x] 4.2 Refactor: in `editPolicy.ts`, replace `BLOCKED_STATUSES` with
      `isEditLocked(workflowStatus)`. Keep the `data-viewer` clause and the signature (design.md
      D2). **Verify:** these all still pass unchanged:
  - `yarn vitest run app/domains/hazardous-events/application/editPolicy.test.ts`;
  - `yarn vitest run app/domains/hazardous-events/presentation/web/isStatusAwareEditBlocked.test.ts`;
  - `yarn vitest run app/domains/hazardous-events/application/csv/importRowPolicy.test.ts`.

## 5. `UpdateHazardousEventUseCase` enforces the lock (TDD, unit)

- [x] 5.1 Correct two existing tests in
      `app/domains/hazardous-events/application/use-cases/UpdateHazardousEvent.test.ts`
      (design.md D8):
  - "returns a HazardousEventDto reflecting the merged, persisted state and the existing,
    unmodified workflowStatus" (~L1938). Seed `REVISION_REQUESTED` instead of `SUBMITTED`, built
    via `WorkflowInstance.create` with the submitted pair set, and expect
    `workflowStatus: "REVISION_REQUESTED"`.
  - "reads the WorkflowInstance by entityType HE" (~L1971). Expect two
    `{ entityId: "event-A", entityType: "HE" }` lookups, not one (D3). Extend
    `FakeWorkflowRepository` to record `tx`.

  **Verify:** the reseeded test passes against the current code. The two-lookup expectation fails
  until 5.4 (Red).

- [x] 5.2 Red: add a `describe("UpdateHazardousEventUseCase: workflow edit lock (6n)")` block in
      the same file. **Verify:**
      `yarn vitest run app/domains/hazardous-events/application/use-cases/UpdateHazardousEvent.test.ts`
      fails on the new cases only. Cases:
  - `it.each(["SUBMITTED", "APPROVED", "PUBLISHED"])`:
    - it rejects with `AuthorizationError`, with the message "Record cannot be edited in its
      current workflow status" and context
      `{ reason: "EDIT_LOCKED", hazardousEventId, workflowStatus }`;
    - it makes no repository `update`, no audit `record` and no crosswalk `stamp`;
    - it makes no `replaceCauseEdge` and no spatial `execute`;
    - it makes no attachment `promote` or `delete`;
    - it emits no `hazardous_event.updated` log.
  - A PUBLISHED event with a command adding a new File attachment: `promote` is not called.
  - A SUBMITTED event with a `spatialObservation` and a new `causeId`: neither is recorded.
  - `it.each(["DRAFT", "REVISION_REQUESTED", "REJECTED"])` plus no instance: the update persists,
    and the result's `workflowStatus` equals the status, or `null`.
  - The command carries no role, and a SUBMITTED event is still refused.
- [x] 5.3 Red: precedence and transaction-read cases in the same block. **Verify:** the new cases
      fail.

  Precedence:
  - a SUBMITTED event with a `causeId` that does not exist rejects with `AuthorizationError`, not
    `NotFoundError`, and neither `findValidHazardDriverIds` nor `hipCrosswalkPort.resolve` is
    called;
  - a foreign-tenant id rejects with `NotFoundError`;
  - an empty `tenantId` still rejects with `ValidationError` first.

  Transaction reads, using the workflow fake extended to return a sequence of instances:
  - first lookup DRAFT, second SUBMITTED: rejects with `AuthorizationError`, nothing is written, and
    the second lookup received the transaction's `tx`;
  - both lookups DRAFT: the update commits, and the result's `workflowStatus` comes from the second
    (in-transaction) lookup;
  - the race, as deterministic interleavings:
    - the second read sees SUBMITTED: refused, nothing written;
    - the second read sees DRAFT: committed;
  - two concurrent `execute` calls on a PUBLISHED event, run with `Promise.allSettled`: both reject
    with `AuthorizationError`, and zero writes are recorded.

- [x] 5.4 Green: implement per design.md D3 and D5 in `UpdateHazardousEvent.ts`.
  - Call `assertNotEditLocked(existingWorkflow, existingEvent.id)` right after the existing
    pre-transaction read.
  - As the first statement inside the `transactionRunner.run` callback, re-read with `tx` and call
    the helper again. This must come before `resolveAttachmentsForWrite`.
  - Return the in-transaction instance from the callback. Use it for the result's
    `workflowStatus` and the `workflowStatusMissing` log flag.

  **Verify:** all of `UpdateHazardousEvent.test.ts` passes.

- [x] 5.5 Refactor: keep comments to one short WHY line each, citing 6n and design.md D3/D4. Make
      no other change to the use case. **Verify:** 5.4's command still passes.

## 6. `RecordSpatialObservationUseCase` enforces the lock (TDD, unit and wiring)

- [x] 6.1 Harness: in `app/domains/hazardous-events/application/use-cases/RecordSpatialObservation.test.ts`,
      add a workflow-lookup fake that records `{ entityId, entityType, tx }`. It defaults to "no
      instance", can be seeded with a status, and can return a sequence of instances. Pass it as
      the third constructor argument (L283). **Verify:** after 6.4 adds the parameter, every
      existing test in the file passes unchanged.
- [x] 6.2 Red: add `describe("RecordSpatialObservationUseCase: workflow edit lock (6n)")`.
      **Verify:**
      `yarn vitest run app/domains/hazardous-events/application/use-cases/RecordSpatialObservation.test.ts`
      fails on the new cases only. Cases:
  - `it.each(["SUBMITTED", "APPROVED", "PUBLISHED"])`:
    - it rejects with `AuthorizationError`, with the same message and the context
      `{ reason: "EDIT_LOCKED", hazardousEventId, workflowStatus }`;
    - none of `findValidDivisionIds`, `findSpatialObservationByTime` or `saveSpatialObservation`
      is called.
  - A PUBLISHED event, with an existing observation at the same time and `confirmReplace: true`:
    refused, and no save.
  - DRAFT, REVISION_REQUESTED, REJECTED and no instance: saved and returned as before.
  - A command with no role anywhere in the call is still refused on a PUBLISHED event.

  Precedence:
  - a foreign-tenant id on a PUBLISHED event gives `NotFoundError`;
  - a SUBMITTED event with an invalid `observationTime` gives `AuthorizationError`;
  - an APPROVED event with a duplicate time and no `confirmReplace` gives `AuthorizationError`;
  - an empty `hazardousEventId` still gives `ValidationError` first.

  Transaction reads and races:
  - with `command.tx`, the workflow lookup receives that same `tx`; without it, it receives
    `undefined`;
  - the race, as deterministic interleavings:
    - the lookup returns SUBMITTED: refused, no save;
    - the lookup returns DRAFT: saved;
  - two concurrent calls on a PUBLISHED event, run with `Promise.allSettled`: both rejected, zero
    saves.

- [x] 6.3 Red: update the wiring test in
      `tests/integration/domains/hazardous-events/HazardousEventsModule.test.ts`, "RecordSpatialObservationUseCase
      resolves with its two dependencies correctly positioned (no logger)" (~L282). Also assert
      `getWorkflowInstanceByEntityUseCase` is `module.get(GetWorkflowInstanceByEntityUseCase)`. Keep
      the test title, matching the spec scenario title. **Verify:**
      `yarn vitest run tests/integration/domains/hazardous-events/HazardousEventsModule.test.ts`
      fails on that assertion only.
- [x] 6.4 Green: implement per design.md D10.
  - In `RecordSpatialObservation.ts`, add the third constructor parameter
    `getWorkflowInstanceByEntityUseCase: Pick<GetWorkflowInstanceByEntityUseCase, "execute">`.
  - Right after `findById`, look up the instance on `command.tx` and call
    `assertNotEditLocked(workflow, command.hazardousEventId)`.
  - In `HazardousEventsModule.server.ts`, add `GetWorkflowInstanceByEntityUseCase` to the
    provider's factory and `inject` list.
  - In `tests/integration/domains/hazardous-events/hazardousEventCsvTestHarness.ts` (L198), pass
    `new GetWorkflowInstanceByEntityUseCase(workflowRepository)`.

  **Verify:** 6.2 and 6.3 pass, and `yarn tsc` is clean.

- [x] 6.5 Refactor: comments stay one WHY line each. Update the stale "its only current caller"
      doc line in `RecordSpatialObservation.ts` only if it is touched anyway. It is inaccurate
      today, because `CreateHazardousEventUseCase` also calls the use case; mention it in the
      handback rather than widening the diff. **Verify:** 6.4's commands still pass.

## 7. CSV maps a write-raised lock refusal to `not_editable` (TDD)

- [x] 7.1 Red: in `app/domains/hazardous-events/application/csv/importRowPolicy.test.ts`, under the
      existing `describe("AuthorizationError")` (~L1650), add these cases:
  - an `AuthorizationError` with `context.reason === EDIT_LOCKED` maps to `{ code: "not_editable" }`,
    with no column;
  - an `AuthorizationError` with a different `reason` keeps `status_not_permitted` /
    `approvalStatus`;
  - the existing no-context case also keeps `status_not_permitted` / `approvalStatus`.

  **Verify:** `yarn vitest run app/domains/hazardous-events/application/csv/importRowPolicy.test.ts`
  fails on the `EDIT_LOCKED` case only.

- [x] 7.2 Green: in `rowErrorForDomainError` (`importRowPolicy.ts` ~L348), add the `EDIT_LOCKED`
      branch at the top of the `AuthorizationError` case, importing `EDIT_LOCKED` from
      `../assertNotEditLocked` (design.md D11). **Verify:** the 7.1 command passes.

## 8. PGlite integration (real transactions)

- [x] 8.1 Red/Green: in `tests/integration/domains/hazardous-events/UpdateHazardousEventUseCase.test.ts`,
      add `describe("UpdateHazardousEventUseCase workflow edit lock (6n)")` using the file's
      existing real-adapter wiring. **Verify:**
      `yarn vitest run tests/integration/domains/hazardous-events/UpdateHazardousEventUseCase.test.ts`
      passes. Cases:
  - each of SUBMITTED, APPROVED and PUBLISHED rejects with `AuthorizationError`. Afterwards:
    - the event row's `description` and `updated_at` are unchanged;
    - there is no new `audit_logs` row for the event.
  - With a caller transaction, inside `dr.transaction(async (tx) => …)`:
    - move the event's instance to SUBMITTED via `DrizzleWorkflowRepository.update(…, tx)`;
    - call `execute({ …, tx })` and expect `AuthorizationError`;
    - roll the outer transaction back.
  - A DRAFT event and an event with no instance both update successfully (regression).
  - Another tenant's PUBLISHED event gives `NotFoundError`.
- [x] 8.2 Red/Green: create `tests/integration/domains/hazardous-events/RecordSpatialObservationUseCase.test.ts`
      using the same `../../db/setup` import pattern as its sibling files. Wire it with real
      adapters: `DrizzleHazardousEventRepository`, `DrizzleDivisionRepository`,
      `GetWorkflowInstanceByEntityUseCase(DrizzleWorkflowRepository)`, and
      `DrizzleTransactionRunner` where needed. **Verify:**
      `yarn vitest run tests/integration/domains/hazardous-events/RecordSpatialObservationUseCase.test.ts`
      passes. Cases:
  - Each locked status is refused, and no `spatial_observation` row is added.
  - A caller `tx` in which the instance was moved to SUBMITTED is refused, and the outer
    transaction is then rolled back.
  - A DRAFT event and a no-instance event are recorded.
  - A real `CreateHazardousEventUseCase` with a `spatialObservation` records it: the nested check
    sees DRAFT.
  - A real `UpdateHazardousEventUseCase`, wired to the real `RecordSpatialObservationUseCase`, with
    a `spatialObservation` on a DRAFT event records it: the nested check passes.
  - Another tenant's PUBLISHED event gives `NotFoundError`.
- [x] 8.3 Red/Green: stage the CSV race. In `hazardousEventCsvTestHarness.ts`, give
      `buildCsvHarness` an optional override for the import use case's own workflow lookup. The
      default behaviour is unchanged.

  Then, in `tests/integration/domains/hazardous-events/ImportHazardousEventsCsvReviewFixes.test.ts`:
  - add a case whose override delegates to the real lookup, then moves event E's instance to
    SUBMITTED on the same `tx` (design.md D8);
  - an update-mode row changing E's `description` must report `not_editable` on E's line, with no
    column;
  - nothing is written, and the file is rolled back.

  **Verify:**
  `yarn vitest run tests/integration/domains/hazardous-events/ImportHazardousEventsCsvReviewFixes.test.ts`
  passes, and the new case fails if 7.2 is reverted.

- [x] 8.4 Confirm the callers are unchanged by running these as-is:
  - `yarn vitest run tests/integration/domains/hazardous-events/routes/HazardousEventEditRoute.test.ts`;
  - every other CSV import suite built on `hazardousEventCsvTestHarness.ts`
    (`ImportHazardousEventsCsvUseCase.test.ts`, `HazardousEventCsvRoundTrip.test.ts`,
    `ExportHazardousEventsCsvUseCase.test.ts`);
  - `yarn vitest run app/domains/hazardous-events/application/use-cases/CreateHazardousEvent.test.ts`.

  **Verify:** all pass without any test edits beyond those listed in tasks 5–8. If one fails, stop
  and report it: it would be a visible behaviour change, which this change must not make.

## 9. First-round quality gates (2026-12-02, history)

These ran on the diff of tasks 2 to 8. Section 17 runs every gate again on the full final diff.

- [x] 9.1 Gate 1: every test file touched in tasks 2 to 8 was green.
- [x] 9.2 Gate 2: `yarn tsc` was clean.
- [x] 9.3 Gate 3: Prettier, scoped to the changed files, was clean.
- [x] 9.4 Gate 4: anti-pattern review.
- [x] 9.5 Gate 7: project conventions review.

Not carried as open boxes here:

- Gates 5, 6, 8 and 10 move to section 17.
- Gate 9 was skipped as non-visual. That is no longer true, so it moves to section 17.
- **Test quality (mutation testing) is skipped for the rest of 6n, new files included, approved by the
  human on 2026-12-03.** On 2026-12-02 the human said to skip it if the scope is too large. The
  coordinating session reduced it to three files, and that run's initial Stryker dry run timed out
  after about 7 minutes, so there is no score (design.md, "Mutation testing"). The gate is skipped, not
  passed. Do not retry it.

## 10. Corrupt workflow rows: decisions and Gate 9 pre-check

- [x] 10.1 The human approved the recommendations of Q8 to Q11 and Q13 to Q17, and decided Q12
      separately (log once, where handled), all on 2026-12-03. Recorded in design.md; the metadata
      block's `exception-reason` cites the Q8 approval, and the Q11 specs are widened.
- [x] 10.2 Gate 9 classification check. **Verify:**
      `yarn check:design-system --verify-spec --change ca-he-use-case-edit-lock --base origin/dev`
      passes with `legacy-exempt`.
- [x] 10.3 Q18 and Q19 answered by the human on 2026-12-03: Q18 is A, with the DTO flag dropped
      (replacing decision 4's mechanism); Q19 is accepted. Recorded in design.md.

## 11. `findByEntity` fails closed (TDD)

- [x] 11.1 Red: create
      `app/domains/validation-workflow/application/errors/WorkflowInstanceErrors.test.ts`. **Verify:**
      `yarn vitest run app/domains/validation-workflow/application/errors/WorkflowInstanceErrors.test.ts`
      fails. Cases for `WorkflowInstanceCorruptedError`:
  - is a `DomainError`, and not a `ValidationError`, `ConflictError`, `NotFoundError` or
    `AuthorizationError`;
  - `code`, `statusHint` 500, `context` and `i18nKey`;
  - the message contains neither the id nor a status;
  - `cause` is kept, and `LOG_SERIALIZERS.err` output contains the cause's message.

  Also Red in `tests/unit/shared/errors/DomainError.test.ts`: `cause` kept when given, no own `cause`
  otherwise.

- [x] 11.2 Red: correct the 4b29f63c tests in
      `tests/integration/domains/validation-workflow/DrizzleWorkflowRepository.test.ts` (design.md
      D19) and add cases. **Verify:**
      `yarn vitest run tests/integration/domains/validation-workflow/DrizzleWorkflowRepository.test.ts`
      fails on these only. Cases:
  - rejects with the new error, and not a `ValidationError`;
  - its `cause` is the original error, and nothing is logged at any level;
  - a non-`ValidationError` propagates as the same object, with nothing logged;
  - no row still resolves `null`;
  - on a `tx`, a statement after the caught rejection succeeds;
  - two reads at once both reject and the row is unchanged;
  - another entity's row still resolves;
  - `findByEntityIds` still skips and warns (unchanged).
- [x] 11.3 Green: add `DomainError`'s `options`, the class, map the error in `findByEntity` without logging, and update
      `IWorkflowRepository.findByEntity`'s doc comment (design.md D12). **Verify:** 11.1 and 11.2
      pass, and `yarn tsc` is clean.
- [x] 11.4 Red: in `tests/integration/nestjs/DomainErrorFilter.test.ts`, and in
      `app/domains/hazardous-events/presentation/web/throwHazardousEventLoaderError.server.test.ts`
      (create it; none exists). **Verify:** `yarn vitest run` on both fails on the logging cases only.
      Cases for each:
  - `WorkflowInstanceCorruptedError` with a cause: status 500, the code, no `details`, no id and no
    cause text in the body; the filter's translated text with a translator;
  - exactly one line, at `error`, with `err` and the body's `traceId` (helper: with and without a
    request context; filter: the response's id), and the serialized line contains the cause's message;
  - 403, 404, 409 and 422: nothing logged;
  - two failures at once keep their own trace ids;
  - unchanged: a plain `Error`, an `HttpException` and a thrown `Response`.

  Characterization in `mapRouteErrorToView.test.ts`: kind `unexpected` (passes already).

- [x] 11.5 Green: implement design.md D13 in both files. Do not touch the filter's `console.error`
      branch. **Verify:** 11.4 passes, and `yarn vitest run` on `HttpServerBootstrap.test.ts` and the
      HE route suites stays green.

## 12. Use cases refuse a corrupt workflow (TDD)

- [x] 12.1 Add cases to `GetWorkflowInstanceByEntity.test.ts`, `ProcessWorkflowAction.test.ts` and
      `tests/integration/domains/validation-workflow/ApplyImportedWorkflowStatusUseCase.test.ts`.
      **Verify:** `yarn vitest run` on those files; say which pass already, because propagation needs
      no new code. Cases:
  - the same error object propagates with its `cause`, with and without `tx`, and nothing is logged;
  - `it.each` over the seven actions: no `update`, `notify` or audit, and no processed line;
  - a role refusal still comes first, before the read;
  - import: instance and audit unchanged, and the caller's earlier write rolled back;
  - two calls at once both reject.
- [x] 12.2 Add cases to `UpdateHazardousEvent.test.ts` and `RecordSpatialObservation.test.ts`.
      **Verify:** `yarn vitest run` on both. Cases:
  - Update: corrupt on the first read, on the second read only: nothing written, stamped or
    promoted, and no log line at all; in the nested spatial call: the same error, and no log line;
  - Spatial: none of the three downstream calls;
  - a foreign event is `NotFoundError` with no workflow read; a corrupt event with an invalid cause or
    `observationTime` reports corruption;
  - two calls at once both reject.
- [x] 12.3 Add PGlite cases with a real corrupt row to
      `tests/integration/domains/hazardous-events/UpdateHazardousEventUseCase.test.ts` and
      `RecordSpatialObservationUseCase.test.ts`. **Verify:** `yarn vitest run` on both passes, and the
      refusal cases fail when 11.3 is temporarily reverted (Red proof). Cases: refused with rows and
      audit unchanged; a nested spatial refusal rolls the field change back; a caller `tx` rolls back;
      a tenant T2 corrupt event is `NotFoundError`.

## 13. Detail, edit and delete (TDD)

- [x] 13.1 Red: `GetHazardousEventById.test.ts`. **Verify:** `yarn vitest run` on it fails on the new cases. Cases:
  - corrupt: null status, all other lookups made; exactly one `warn` with `err`, one `info`
    with the log field `workflowInstanceCorrupted` and neither `err` nor `workflowStatusMissing`, no `error`;
  - a later lookup failure: rejects with it, after the one `warn`;
  - `onCorruptWorkflow: "reject"`: the same error propagates and nothing is logged; missing and valid workflows resolve as with
    the default;
  - the DTO has the same properties as for a missing workflow, and neither the error nor its cause;
  - any other lookup error propagates;
  - foreign event: `NotFoundError`, no workflow read;
  - a corrupt and a valid read at once do not mix.
- [x] 13.2 Green: implement design.md D14. `HazardousEventDetailDto.ts` does not change. **Verify:** 13.1 and `yarn tsc` pass.
- [x] 13.3 Red: route cases in `HazardousEventEditRoute.test.ts`, with a real corrupt row. **Verify:**
      `yarn vitest run tests/integration/domains/hazardous-events/routes/HazardousEventEditRoute.test.ts`
      fails on them. Cases:
  - loader and action: 500, the code, a `traceId`, no `details`; no form options, no Update, no
    ProcessWorkflowAction; exactly one line, at `error`, with the cause and the envelope's `traceId`, and
    no `warn`; no cause or id in the body;
  - no `EditData`: 403; foreign corrupt event: the same 404 as an unknown id, in loader and action;
  - a row that becomes corrupt after the guard: the same envelope, nothing written;
  - two posts at once: both refused;
  - an event with no workflow row still opens (existing test, unchanged).
- [x] 13.4 Green: implement design.md D15 in `requireEditableEvent`, the only caller with `"reject"`. **Verify:** 13.3 passes.
- [x] 13.5 Characterization: `HazardousEventDetailRoute.test.ts` (one `warn` only, null status, same properties
      as for a missing workflow; foreign is 404; the existing null-status page test covers the indicator), `HazardousEventDeleteRoute.test.ts`
      (data-collector 403, admin and data-validator delete, one `warn` and no `error` in each, foreign is as unknown, two deletes at
      once) and the `composeWorkflowAction` suite (partial failure, one `warn`, no `error`;
      `submit-validation` with a corrupt name lookup, one `warn` from each read), and
      `HazardousEventNewRoute.test.ts` (corrupt parent prefill: opens, one `warn`). **Verify:**
      `yarn vitest run` on each passes. The delete cases must fail if D14's catch is removed.

## 14. CSV import skips, or rolls back (TDD)

- [x] 14.1 Red: in `importRowPolicy.test.ts`, the new error maps to `{ code: "workflow_corrupted" }`
      with no column, never `validation` or `not_editable`. **Verify:**
      `yarn vitest run app/domains/hazardous-events/application/csv/importRowPolicy.test.ts` fails on
      that case.
- [x] 14.2 Green: the row code and the mapping branch. **Verify:** 14.1 passes.
- [x] 14.3 Red: import cases with real corrupt rows, in
      `tests/integration/domains/hazardous-events/ImportHazardousEventsCsvReviewFixes.test.ts`. Add
      the harness hook from design.md D19. **Verify:**
      `yarn vitest run tests/integration/domains/hazardous-events/ImportHazardousEventsCsvReviewFixes.test.ts`
      fails on them. Cases, one per scenario of the spec's skip requirement:
  - skip in the middle of a file; status-only; upsert match; precedence over another rule (Q9);
  - an attachment removal on a skipped row deletes no file;
  - unchanged corrupt row; corrupt record not named; all rows skipped;
  - corruption between the import's read and the write, and after the field write: rollback of every
    row, `workflow_corrupted`, no success log; one `csv_import_rejected` at `error` with `err` and its cause,
    and none at `info`;
  - skip, then a write, then a failing row: rollback, no skipped rows reported, the skip's
    `warn` remains and the rejection is `info`;
  - a skipped event as `parent`: linked when stored values allow, else `cause_after_effect` or
    `conflict`;
  - a T2 corrupt event is `not_found`;
  - two imports at once with the same corrupt record;
  - 250 skipped rows: 200 listed, `skippedCount` 250, 250 `warn` lines;
  - `csv_imported` carries `skipped`; one `warn` per skipped row with `err`, and no `error`;
  - the result contains no error, cause or event id.
- [x] 14.4 Green: implement design.md D17 in `ImportHazardousEventsCsv.ts` and
      `HazardousEventCsvImportResult.ts`; update the typed result literals (D19). **Verify:** 14.3,
      `ImportHazardousEventsCsvUseCase.test.ts`, `HazardousEventCsvRoundTrip.test.ts` and
      `HazardousEventCsvImportRoute.test.ts` pass, and `yarn tsc` is clean.
- [x] 14.5 Red: in `exportRowCells.test.ts`, an invalid `Date` in each workflow timestamp gives an empty
      cell and does not throw. Then Green in `timestampCell` (Q11). Characterization: in
      `ExportHazardousEventsCsvUseCase.test.ts`, a tenant with a corrupt (attribution) row exports in
      full. PGlite accepts an `infinity` timestamptz, so the failure is tested there too, Red first: the
      tenant's export succeeds, and an unchanged row for that record in
      `ImportHazardousEventsCsvReviewFixes.test.ts` is `unchanged`. **Verify:** `yarn vitest run` on the touched files
      fails on the new cases before Green and passes after.

## 15. CSV import page (TDD)

- [x] 15.1 Red: `csvLocales.test.ts` (`ROW_CODES`, key parity, no em dash) and
      `HazardousEventCsvImportPage.dom.test.tsx`. **Verify:**
      `yarn vitest run app/domains/hazardous-events/presentation/web/csv/csvLocales.test.ts` and
      `yarn vitest run` on the page's file fail on the new cases. Cases: one and several skipped rows in
      EN and FR, inside `role="status"`; none skipped shows no list; all skipped; more than 200;
      ignored columns after the list; focus not moved; the file input cleared.
- [x] 15.2 Green: the page and both locale files (design.md D18). Do not run bulk formatting on the
      locale files. **Verify:** 15.1 passes, and `yarn i18n:check-missing-keys` reports nothing new.

## 16. E2E evidence

- [x] 16.1 Extend `tests/e2e/hazardous-events/he-preview-csv.spec.ts`: a file with one skipped row
      (EN and FR). The corrupt row is a raw `dr.insert(workflowInstanceTable)`, which the spec file already
      has at hand; clean it up with the file's other seeds. Cover axe on the result, and screenshots at desktop and 375 px. **Verify:**
      `yarn test:e2e tests/e2e/hazardous-events/he-preview-csv.spec.ts` passes.

## 17. Quality gates on the full final diff

Scope of every gate: the whole change against `origin/dev`, tasks 2 to 16, tests included. Report
findings with reasoning to the human before deciding fix or defer. Add no deferred-items-register
entry.

- [x] 17.1 Gate 1: `yarn vitest run` on every test file touched in tasks 2 to 15, including the
      page's `*.dom.test.tsx`. **Verify:** all green.
- [x] 17.2 Gate 2: `yarn tsc`. **Verify:** zero errors.
- [x] 17.3 Gate 3: `npx prettier --check <changed files>`, the scoped form of `yarn format:check`.
      **Verify:** clean.
- [x] 17.4 Gate 4: anti-pattern review against `.github/skills/anti-pattern-check/SKILL.md`.
      **Verify:** no listed anti-pattern.
- [x] 17.5 Gate 5: SOLID review by the `solid-reviewer` agent. **Verify:** findings resolved or decided
      by the human.
- [x] 17.6 Gate 6: documentation review by a fresh subagent, one full-diff sweep; comments explain WHY
      and are compact. **Verify:** findings resolved.
- [x] 17.7 Gate 7: project conventions review against `.github/copilot-instructions.md`. **Verify:** no
      convention violated.
- [x] 17.8 Gate 8: run `.github/skills/code-review/SKILL.md` in full via a fresh subagent, with
      attention to design.md D4, D12 and D17. **Verify:** findings resolved or decided by the human.
- [x] 17.9 Gate 9 (`legacy-exempt`), retained in
      `test-results/gate-9/ca-he-use-case-edit-lock/` and
      `openspec/changes/ca-he-use-case-edit-lock/evidence/gate-9-report.md`:
  - 9a: `yarn check:design-system --verify-spec --change ca-he-use-case-edit-lock --base origin/dev`,
    `yarn check:design-system --change ca-he-use-case-edit-lock`, and the applicable
    `.github/skills/design-system-check/SKILL.md` items;
  - 9b: `runWcag22A11yCheck` on the skipped result in EN and FR, and the page's keyboard order;
  - 9c: parity with design.md D18's checklist at desktop and 375 px, audited by a fresh
    `visual-parity-reviewer`.

  **Verify:** the report exists and its findings are resolved or decided by the human.

- [x] 17.10 Gate 10: one fresh, independent reviewer subagent on the final diff, including the tests
      added after the first Gate 8. It is not given earlier findings. It substitutes for the built-in
      `code-review`, which cannot be launched here. **Verify:** findings resolved before archiving.

Test quality: skipped for the whole change (section 9).

## 18. Regression and archive

- [ ] 18.1 Run `yarn test:run2` once, in full, after section 17. The Stryker sandbox was removed, so
      no leftover copies are collected. **Verify:** no new failures. Any failure must be confirmed as
      pre-existing by running the same suite on `feature/he-ca-phase6` and comparing, not assumed.
- [ ] 18.2 Present the final state to the human and get approval for the archive. **Verify:** the
      approval is recorded.
- [ ] 18.3 Run `opsx:archive` for `ca-he-use-case-edit-lock` on this branch before raising the PR. Tick
      every checkbox first. **Verify:** the change has moved under `openspec/changes/archive/`, and
      every capability under its `specs/` folder has been updated in `openspec/specs/`.
