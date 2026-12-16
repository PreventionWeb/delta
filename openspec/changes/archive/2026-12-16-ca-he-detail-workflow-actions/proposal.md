## Why

The CA hazardous-event detail page (`he-preview/$id`) has none of legacy's reviewer actions. Legacy
offers "Validate or Return" on a record waiting for validation and "Return" on a validated or
published record. Until the CA page has them, a record cannot be edited across every status
(`DEF-053`). There is also urgent user feedback (2026-12-14): validated (`APPROVED`) and published
(`PUBLISHED`) records MUST be returnable for revision, as in legacy. The CA domain refuses this
today, because `WorkflowInstance.requestRevision()` only allows `SUBMITTED`. This is roadmap intent
`6m`. After it merges, Hazardous Events is marked complete. Analytics (`6g`) is out of scope
permanently.

## What Changes

- **Domain:** `WorkflowInstance.requestRevision()` is allowed from `SUBMITTED`, `APPROVED` and
  `PUBLISHED`. Like legacy's needs-revision write, it clears the validated, approved and published
  attribution and keeps the submitted attribution. `REVISION_REQUESTED` no longer requires
  submitted attribution, because a record that reached `APPROVED`/`PUBLISHED` through
  `directValidate`/`directPublish` has none (open decision Q1).
- **Use case:** `ProcessWorkflowActionUseCase` changes in three ways:
  - Only `data-validator` and `admin` may run `validate`, `publish` and `return`. The check is in
    the shared `isWorkflowActionAuthorized` (security fix, Q2). The three command variants gain
    `actingUserRole`.
  - `return` requires a non-empty comment, checked before any read or write.
  - A new `validate` option, `alsoPublish`, gives legacy's "Validate and publish record" from
    `SUBMITTED`: one write, one "published" email.
- **Notifications:** `EmailNotificationAdapter` sends the "published" email when `validate` ends in
  `PUBLISHED`. The returned-record email names the user who returned the record on its
  "Returned by" line, as legacy does; today it shows the record's submitter (parity bug).
- **Return assignee list:** a tenant-scoped query of non-viewer users (legacy
  `getReturnAssigneeUsers`: verified email, role not `data-viewer`, acting user excluded, ordered by
  name). It is added to the existing validator-candidate port and repository, with a new
  `FindReturnAssigneesUseCase` in its own file, registered in `ValidationWorkflowModule`.
- **Detail route (`he-preview+/$id.tsx`):**
  - The loader returns `canReview`. It returns `returnAssignees` only when the Return action can
    show. It still returns no raw `role`.
  - A new route `action` checks the event belongs to the session tenant before any workflow call.
  - It checks the posted assignee ids against the tenant assignee list (security fix: legacy emails
    any posted id).
  - It calls `ProcessWorkflowActionUseCase` through a new export in
    `composeWorkflowAction.server.ts`.
  - It returns expected failures as data for a toast, like the 6l delete route.
- **Detail page UI:** HE legacy-exempt components (`LegacyButton`, `Dialog`, `Checkbox`,
  `MultiSelectCombobox`, `Toast`) show the following, matching legacy `View.tsx` (Gate 9 against
  legacy's detail view):
  - the "Validate or Return" button and dialog (`SUBMITTED`);
  - the "Return" button and dialog with comment and "Notify" user picker (`APPROVED`/`PUBLISHED`);
  - the success confirmation dialog and error toasts.
- **Integrity script:** `scripts/check-workflow-integrity.ts` mirrors the entity's `REQUIRED_SET`
  table and gets the same `REVISION_REQUESTED` relaxation.
- **Housekeeping at archive:**
  - In the roadmap, mark `6m` complete, mark `6g` out of scope (with the decision), and record the
    Phase 6 Gate and HE-completion status.
  - Replace the "`DEF-022`/`DEF-049` may constrain" note with why neither blocks.
  - Delete `DEF-053`'s register row.
- **No new files, with two approved exceptions.** By human constraint (2026-12-14), every code
  and test change goes into an existing file. The human approved two exceptions on 2026-12-15,
  because the repo's placement conventions call for them (design.md Q11):
  - `FindReturnAssigneesUseCase` gets its own file, `FindReturnAssignees.ts`, and its own test.
    Every use case under `validation-workflow/application/use-cases/` is one class per file with a
    co-located test.
  - The reviewer UI gets its own component file, `HazardousEventReviewActions.tsx`, and its own
    `HazardousEventReviewActions.dom.test.tsx`. Every presentation file under
    `hazardous-events/presentation/web/` exports one component, and interactive components have
    their own jsdom test.

  The other new files are this change's own artifacts under
  `openspec/changes/ca-he-detail-workflow-actions/`. The working evidence (`evidence/` baseline,
  Gate 9 report and side-by-side report) was kept out of the archive by decision on 2026-12-16;
  each result is summarised in tasks.md. Gate 9 screenshots go under the git-ignored
  `test-results/gate-9/ca-he-detail-workflow-actions/`, as for every earlier change.

## Capabilities

### New Capabilities

- `find-return-assignees`: the use case that resolves the Return dialog's tenant assignee list.

### Modified Capabilities

- `workflow-instance-entity`: `requestRevision()` gains `APPROVED`/`PUBLISHED` as source statuses
  and clears validated/approved/published attribution. The factory's `REVISION_REQUESTED`
  `REQUIRED_SET` becomes empty.
- `process-workflow-action`: the reviewer-role rule for `validate`/`publish`/`return`, the
  non-empty `return` comment, the `validate` `alsoPublish` composition, and returning an
  `APPROVED`/`PUBLISHED` instance.
- `email-notification-adapter`: the "published" email for a `validate` that ends in `PUBLISHED`,
  and the returner's name on the "Returned by" line.
- `validator-candidate-repository-port`: a return-assignee query.
- `validation-workflow-module-wiring`: the return-assignee use case is resolvable and exported.
  The stale "exactly five exports" requirement is brought up to the eight that will exist.
- `hazardous-event-route-adapter`: the detail loader returns `canReview`/`returnAssignees` on top of
  the DTO, which modifies the "plain data" and "acting role" requirements. The detail route gets a
  workflow-action `action`.
- `hazardous-event-detail-page`: reviewer buttons, dialogs, confirmation and error toast, gated by
  role and status.
- `design-system-components`: `MultiSelectCombobox` becomes a `combobox` with an open/closed list
  (opens on click, typing or ArrowDown; keyboard and Escape handling; Tab or outside-click close;
  a double-click guard). Approved by the human 2026-12-16 (Gate 9 F4/F10).

## Impact

**Security-sensitive (auth and multi-tenancy):**

- A server-side reviewer-role check (legacy hid the buttons only; any `EditData` role could POST).
- A tenant-ownership check before the workflow call. `workflow_instance` has no tenant column.
- A tenant-scoped membership check on return assignees.
- The assignee list is no longer sent to users who cannot review.

**DB migration:** none. No schema change. `workflow_instance` has only `entity_type` and `status`
enum CHECK constraints (`20260902120000_add_workflow_tables.sql`; no later migration adds one), so
a `REVISION_REQUESTED` row with no submitter is accepted by the database. The relaxation only
loosens a domain invariant, and rows that are valid today stay valid.

**Test approach:**

- Unit (Vitest, node): entity, authorization predicate, use case, adapter, mappers, guards,
  integrity script.
- DOM (`*.dom.test.tsx`, jsdom): the reviewer dialogs.
- PGlite integration (`yarn test:run2`): the detail route loader and action for each transition,
  permission-denied, invalid status, foreign tenant, tampered assignees and concurrent reviewers;
  the assignee query; module wiring.
- Playwright E2E (`yarn test:e2e`): validate-and-publish of a submitted record, and return of a
  published record.
- Gate 9 screenshots against legacy's detail view.

**Files changed (existing files modified; the four marked (new) are the approved exceptions):**

| File                                                                                           | Reason                                                                                   |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `app/domains/validation-workflow/domain/WorkflowInstance.ts`                                   | `requestRevision` source statuses and clearing; `REVISION_REQUESTED` `REQUIRED_SET`      |
| `app/domains/validation-workflow/domain/WorkflowInstance.test.ts`                              | Entity tests for the above                                                               |
| `app/domains/validation-workflow/application/isWorkflowActionAuthorized.ts`                    | Reviewer-only rule for `validate`/`publish`/`return`                                     |
| `app/domains/validation-workflow/application/isWorkflowActionAuthorized.test.ts`               | Role × action table                                                                      |
| `app/domains/validation-workflow/application/use-cases/ProcessWorkflowAction.ts`               | `actingUserRole` on three variants, role check, comment check, `alsoPublish`             |
| `app/domains/validation-workflow/application/use-cases/ProcessWorkflowAction.test.ts`          | Use-case tests incl. concurrent callers                                                  |
| `app/domains/validation-workflow/application/ports/IValidatorCandidateRepository.ts`           | `findReturnAssignees` port method                                                        |
| `app/domains/validation-workflow/application/ports/IValidatorCandidateRepository.test.ts`      | Fake implements the new method                                                           |
| `app/domains/validation-workflow/application/use-cases/FindReturnAssignees.ts` (new)           | `FindReturnAssigneesUseCase`, one class per file like its siblings                       |
| `app/domains/validation-workflow/application/use-cases/FindReturnAssignees.test.ts` (new)      | Its co-located unit tests                                                                |
| `app/domains/validation-workflow/application/use-cases/FindValidatorCandidates.test.ts`        | Its fake implements the new port method (existing tests unchanged)                       |
| `app/domains/validation-workflow/infrastructure/DrizzleValidatorCandidateRepository.server.ts` | Tenant-scoped assignee query (legacy `getReturnAssigneeUsers` parity)                    |
| `app/domains/validation-workflow/infrastructure/ValidationWorkflowModule.server.ts`            | Provide and export `FindReturnAssigneesUseCase`                                          |
| `app/domains/validation-workflow/infrastructure/EmailNotificationAdapter.server.ts`            | Published email for `validate`→`PUBLISHED`; returner name                                |
| `app/domains/validation-workflow/infrastructure/EmailNotificationTemplates.ts`                 | Rename the "Returned by" parameter to what it carries                                    |
| `app/domains/validation-workflow/infrastructure/EmailNotificationAdapter.test.ts`              | Adapter tests                                                                            |
| `app/domains/hazardous-events/presentation/web/formDataMappers.ts`                             | Parse and map the detail-page action form (legacy field names)                           |
| `app/domains/hazardous-events/presentation/web/formDataMappers.test.ts`                        | Mapper tests                                                                             |
| `app/domains/hazardous-events/presentation/web/requestAuthorizationGuards.server.ts`           | `requireValidReturnAssigneeIds` membership check                                         |
| `app/domains/hazardous-events/presentation/web/requestAuthorizationGuards.server.test.ts`      | Guard tests                                                                              |
| `app/domains/hazardous-events/presentation/web/composeWorkflowAction.server.ts`                | `processDetailWorkflowAction` + failure-to-message-key mapping                           |
| `app/domains/hazardous-events/presentation/web/composeWorkflowAction.server.test.ts`           | Its tests                                                                                |
| `app/domains/hazardous-events/presentation/web/HazardousEventReviewActions.tsx` (new)          | Reviewer buttons, both dialogs, fetcher, toast and confirmation (one component per file) |
| `app/domains/hazardous-events/presentation/web/HazardousEventReviewActions.dom.test.tsx` (new) | Its jsdom interaction tests                                                              |
| `app/design-system/components/MultiSelectCombobox.tsx`                                         | Open/closed list, keyboard and focus (F4/F10, approved 2026-12-16)                       |
| `app/design-system/components/MultiSelectCombobox.dom.test.tsx`                                | Its jsdom tests                                                                          |
| `app/domains/hazardous-events/presentation/web/HazardousEventDetailPage.tsx`                   | New page data type; renders `HazardousEventReviewActions` in the action row              |
| `app/domains/hazardous-events/presentation/web/HazardousEventDetailPage.test.tsx`              | Role × status visibility (SSR)                                                           |
| `app/routes/$lang+/_authenticated+/he-preview+/$id.tsx`                                        | Loader `canReview`/`returnAssignees`; workflow `action`                                  |
| `locales/en/hazardous-events.json`, `locales/fr/hazardous-events.json`                         | Reviewer dialog, confirmation and error strings                                          |
| `scripts/check-workflow-integrity.ts`                                                          | Mirror the `REVISION_REQUESTED` relaxation                                               |
| `tests/unit/scripts/checkWorkflowIntegrity.test.ts`                                            | Its rule test                                                                            |
| `tests/integration/domains/hazardous-events/routes/HazardousEventDetailRoute.test.ts`          | Loader and action, PGlite                                                                |
| `tests/integration/domains/hazardous-events/routes/HazardousEventEditRoute.test.ts`            | Its `return` seeding call gains `actingUserRole`                                         |
| `tests/integration/domains/validation-workflow/DrizzleValidatorCandidateRepository.test.ts`    | Assignee query, PGlite                                                                   |
| `tests/integration/domains/validation-workflow/ValidationWorkflowModule.test.ts`               | Wiring of the new use case                                                               |
| `tests/e2e/hazardous-events/he-preview.spec.ts`                                                | Validate-and-publish and return-of-published journeys                                    |
| `_docs/refactoring-plan/hazardous-events/hazardous-events-refactoring-roadmap.md`              | 6m complete, 6g out of scope, Phase 6/HE status (edit by hand, never Prettier `--write`) |
| `_docs/refactoring-plan/deferred-items-register.md`                                            | Delete `DEF-053`'s row; add `DEF-080` (approved 2026-12-16)                              |

**Not affected (checked):**

- 6c's create/edit form never sends `validate`/`publish`/`return`. `mapTempActionToWorkflowAction`
  maps the form's `submit-validate`/`submit-publish` to `direct-validate`/`direct-publish`.
- CSV import (`ApplyImportedWorkflowStatus`) reaches `REVISION_REQUESTED` through
  `submit().requestRevision()`, from `SUBMITTED`, so it is unaffected.
- The REST controller (6f) does not call `ProcessWorkflowActionUseCase`.
- The Form-CSV-API `fieldsDef` pipeline is not touched.
