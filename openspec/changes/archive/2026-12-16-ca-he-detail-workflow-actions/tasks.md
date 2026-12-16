## 0. Human decisions (before any code)

- [x] 0.1 Human decisions recorded. On 2026-12-15 the human approved Q1–Q14 as recommended and
      accepted O1/O2 as proposed, with two amendments:
  - (a) the no-new-files rule is relaxed for the reviewer dialogs and for
    `FindReturnAssigneesUseCase`, each in its own file with its own test, as the repo's placement
    conventions call for (design.md Q11);
  - (b) a side-by-side behaviour validation against legacy is added, done by the main session
    (section 12).

  The artifacts were updated to match, and `openspec validate ca-he-detail-workflow-actions --strict`
  passes.

- [x] 0.2 Baseline: before any code change, run `yarn test:run2` on this branch and save the
      failing test names. At that point the branch is identical in code to `dev` at `5fd45d90`. Later tasks use this list to tell new failures from pre-existing ones.
      **Verify:** the list is saved in the change folder as `evidence/baseline-test-run2.txt`.

## 1. Entity: wider `requestRevision`, relaxed invariant (TDD)

- [x] 1.1 Red: in `app/domains/validation-workflow/domain/WorkflowInstance.test.ts`, add the
      `workflow-instance-entity` delta scenarios:
  - `requestRevision` from `SUBMITTED` (it clears a validator set by `validate()`), from
    `APPROVED` and from `PUBLISHED` (normal and direct-publish shapes, with the result's props
    passing `create()`);
  - `ConflictError` from `DRAFT`, `REVISION_REQUESTED` and `REJECTED`, with context;
  - `create()` accepting `REVISION_REQUESTED` with no submitter, and still refusing it with an
    approved or published pair.

  Replace the old "requestRevision from ... APPROVED ... PUBLISHED throws" case.
  **Verify:** `yarn vitest run app/domains/validation-workflow/domain/WorkflowInstance.test.ts`
  fails on the new cases only.

- [x] 1.2 Green: in `WorkflowInstance.ts`, set `requestRevision`'s `allowedFrom` to
      `["SUBMITTED", "APPROVED", "PUBLISHED"]` and null the validated, approved and published pairs.
      Set `REQUIRED_SET.REVISION_REQUESTED` to `[]`. Update the method's docstring (one WHY line,
      citing 6m and legacy needs-revision). **Verify:** 1.1's command passes.
- [x] 1.3 Red then green: in `tests/unit/scripts/checkWorkflowIntegrity.test.ts`, change "flags
      SUBMITTED and REVISION_REQUESTED missing submitted pair" so that only `SUBMITTED` is flagged
      and `REVISION_REQUESTED` with no submitter is valid. Then mirror the relaxation in
      `scripts/check-workflow-integrity.ts` (`REQUIRED_SET_BY_STATUS`). **Verify:**
      `yarn vitest run tests/unit/scripts/checkWorkflowIntegrity.test.ts` passes.

## 2. Reviewer-role rule (TDD)

- [x] 2.1 Red: in `app/domains/validation-workflow/application/isWorkflowActionAuthorized.test.ts`,
      add a role × action table for `validate`/`publish`/`return`:
  - `data-validator` and `admin` give `true`;
  - `data-collector`, `data-viewer`, `super_admin`, `"other"` and `undefined` give `false`.

  Update the "everything else unrestricted" cases so that only `submit-validation` stays
  unrestricted.
  **Verify:** `yarn vitest run app/domains/validation-workflow/application/isWorkflowActionAuthorized.test.ts`
  fails on the new cases only.

- [x] 2.2 Green: add the `REVIEWER_ROLES` branch (design.md D2) and update the docstring.
      **Verify:** 2.1's command passes.

## 3. `ProcessWorkflowActionUseCase` (TDD)

- [x] 3.1 Red: in `app/domains/validation-workflow/application/use-cases/ProcessWorkflowAction.test.ts`,
      add `actingUserRole` to every existing `validate`/`publish`/`return` fixture (an authorized
      role). Add the `process-workflow-action` delta scenarios:
  - role refusal before the read, for each of the three actions and for each refused role, with no
    `findByEntity`, `update`, `notify` or `record` call;
  - the role refusal outranks a missing instance;
  - empty, whitespace-only and 501-character comments are refused before the read; a
    500-character comment is accepted;
  - `alsoPublish` from `SUBMITTED`: one `update`, all three reviewer pairs equal to the actor with
    the same `now`, one notify with `toStatus` `PUBLISHED`, one audit row;
  - `alsoPublish` from `APPROVED` gives `ConflictError`;
  - `alsoPublish` without `alsoApprove` gives `ValidationError` before the read;
  - return from `PUBLISHED` and from a direct-validated `APPROVED`;
  - the return audit row carries `rejectionComments`; other actions carry `status` only;
  - **concurrent callers:** two `execute` calls started with `Promise.allSettled` before either
    resolves, both reading the same `SUBMITTED` snapshot from a fake whose `update` enforces
    `expectedUpdatedAt`. Assert exactly one fulfilled, one `ConcurrentModificationError`, one
    notify and one audit row.

  **Verify:**
  `yarn vitest run app/domains/validation-workflow/application/use-cases/ProcessWorkflowAction.test.ts`
  fails on the new cases only, and type errors appear only where fixtures lack the new field.

- [x] 3.2 Green: change `ProcessWorkflowActionCommand` (design.md D2), add the role and comment
      checks next to the existing pre-read checks, compose `alsoPublish` in `applyTransition`, and
      add `rejectionComments` to the return audit row's `newValues`. Add
      `actingUserRole: "admin"` to the `return` seeding call in
      `tests/integration/domains/hazardous-events/routes/HazardousEventEditRoute.test.ts` (~L229),
      the only other caller found. **Verify:** 3.1's command passes,
      `yarn vitest run tests/integration/domains/hazardous-events/routes/HazardousEventEditRoute.test.ts`
      still passes, and `yarn tsc` shows no error outside files later tasks change.
- [x] 3.3 Refactor: keep one short WHY comment per new check, and update the class docstrings that
      name "four actions" or "unrestricted". **Verify:** 3.1's command still passes.

## 4. Email adapter (TDD)

- [x] 4.1 Red: in `app/domains/validation-workflow/infrastructure/EmailNotificationAdapter.test.ts`,
      add the `email-notification-adapter` delta scenarios:
  - `validate` with `toStatus: "PUBLISHED"` sends only the published email, or nothing when there
    is no submitter;
  - the assignee email shows the returner, not the submitter;
  - the returner is named when the record has no submitter;
  - when the returner lookup rejects, every assignee is still emailed with an empty name.

  **Verify:** `yarn vitest run app/domains/validation-workflow/infrastructure/EmailNotificationAdapter.test.ts`
  fails on the new cases only.

- [x] 4.2 Green: implement design.md D3 in `EmailNotificationAdapter.server.ts`, and rename the
      parameter in `EmailNotificationTemplates.ts`. **Verify:** 4.1's command passes.

## 5. Return-assignee list (TDD)

- [x] 5.1 Red: add `findReturnAssignees` to the fake in
      `app/domains/validation-workflow/application/ports/IValidatorCandidateRepository.test.ts`
      (filter: tenant, role not viewer, self excluded), and a `findReturnAssignees` stub to the fake
      in `FindValidatorCandidates.test.ts` (its existing tests unchanged). Create
      `app/domains/validation-workflow/application/use-cases/FindReturnAssignees.test.ts` (new) with
      the `find-return-assignees` scenarios. **Verify:**
      `yarn vitest run app/domains/validation-workflow/application/use-cases/FindReturnAssignees.test.ts`
      fails only because the use case does not exist yet.
- [x] 5.2 Red: in `tests/integration/domains/validation-workflow/DrizzleValidatorCandidateRepository.test.ts`,
      add the `validator-candidate-repository-port` delta scenarios against PGlite:
  - collector, validator and admin included, ordered by name;
  - viewer, unverified user, self and other tenant excluded;
  - empty result.

  **Verify:** `yarn vitest run tests/integration/domains/validation-workflow/DrizzleValidatorCandidateRepository.test.ts`
  fails on the new cases only.

- [x] 5.3 Red: in `tests/integration/domains/validation-workflow/ValidationWorkflowModule.test.ts`,
      add the `validation-workflow-module-wiring` delta scenarios: it resolves with the repository
      singleton, and a second module injects it strictly. Also update "exports exactly the seven
      use cases" (~L283) to the eight in the MODIFIED requirement. **Verify:** that file fails on the new
      cases only.
- [x] 5.4 Green: add the port method, the Drizzle query (design.md D5), the
      `FindReturnAssigneesUseCase` class in the new
      `app/domains/validation-workflow/application/use-cases/FindReturnAssignees.ts`, and its
      provider and export in `ValidationWorkflowModule.server.ts`. **Verify:** 5.1–5.3's commands pass.

## 6. Presentation helpers (TDD)

- [x] 6.1 Red: in `app/domains/hazardous-events/presentation/web/formDataMappers.test.ts`, test
      `parseDetailWorkflowActionForm`:
  - the four legacy action names map to themselves; anything else, a missing value or a
    non-string value gives `action: null`;
  - `rejection-comments` is passed through untrimmed, and missing gives `""`;
  - `assignedToUserIds` is split on commas, trimmed and has empties dropped; missing gives `[]`.

  **Verify:** `yarn vitest run app/domains/hazardous-events/presentation/web/formDataMappers.test.ts`
  fails on the new cases only.

- [x] 6.2 Red: in `requestAuthorizationGuards.server.test.ts`, test
      `requireValidReturnAssigneeIds`:
  - posted ids are filtered to the valid set, in posted order and de-duplicated;
  - when none remain, it throws `ValidationError`, not a Response;
  - the lookup is called once.

  **Verify:** that file fails on the new cases only.

- [x] 6.3 Red: in `composeWorkflowAction.server.test.ts`, test `processDetailWorkflowAction`:
  - each of the four actions builds the exact single command from the route-adapter delta's
    mapping, including `actingUserRole`, `tenantId` and `entityType: "HE"`;
  - `submit-reject` sends no `assigneeUserIds`;
  - errors propagate unchanged.

  Test `mapDetailWorkflowActionError` for each row of design.md D7, including
  `ConcurrentModificationError` giving `status_changed` and `WorkflowInstanceCorruptedError` or a
  plain `Error` giving `null`. The existing `composeWorkflowAction` tests stay unchanged.
  **Verify:** that file fails on the new cases only.

- [x] 6.4 Green: implement design.md D6/D7. The shared types live in `formDataMappers.ts`.
      **Verify:** 6.1–6.3's commands pass.

## 7. Detail route loader and action (TDD, PGlite)

- [x] 7.1 Red: in `tests/integration/domains/hazardous-events/routes/HazardousEventDetailRoute.test.ts`,
      add the `hazardous-event-route-adapter` delta scenarios.
  - **Loader:** `canReview` and `returnAssignees` by role × status; no `role` and no `email` in
    the result; no user query when not needed.
  - **Action:** each of the four successful transitions, with the persisted `workflow_instance`
    status and attribution, the notify payload (fake `NOTIFICATION_PORT` or mocked `sendEmail`)
    and the audit row; 403 for collector and viewer; 409 for a disallowed status; 404 for a
    foreign tenant (tenant B's row unchanged); 422 for an empty comment, an unknown action and no
    valid assignee; tampered assignees filtered; a returned published event then passing the edit
    route's status-aware check; and an unauthenticated redirect.
  - **Concurrent reviewers:** two action calls via `Promise.allSettled`, `submit-validate` and
    `submit-publish`. Exactly one is 200 and one 409, with one email and one workflow audit row.

  **Verify:** `yarn vitest run tests/integration/domains/hazardous-events/routes/HazardousEventDetailRoute.test.ts`
  fails on the new cases only.

- [x] 7.2 Green: implement the loader and `action` in `app/routes/$lang+/_authenticated+/he-preview+/$id.tsx`
      per design.md D6, then run the existing route tests unchanged. **Verify:** 7.1's command
      passes, and so do `HazardousEventEditRoute.test.ts` and `HazardousEventDeleteRoute.test.ts`.

## 8. Detail page UI (TDD, DOM and SSR)

- [x] 8.1 Red: create `app/domains/hazardous-events/presentation/web/HazardousEventReviewActions.dom.test.tsx`
      (new) for the `HazardousEventReviewActions` component (`hazardous-event-detail-page` delta).
      Cover the gated buttons, both dialogs, the confirmation and the error toast; mock the
      fetcher as `HazardousEventDeleteButton.dom.test.tsx` does.
  - **Validate or Return:** the defaults, the label changes, the Publish checkbox, the Return
    option clearing Publish and enabling the comment, a blank comment disabling submit, and the
    posted payload for each choice.
  - **Return:** a comment and a user are both required, the empty-assignee hint and disabled
    picker, and the comma-joined ids.
  - **Counter:** red above 450.
  - **Confirmation:** the copy per action, and the two buttons.

  - **Result:** an error response shows a toast with the key's message and keeps the dialog open
    with its comment; a success response opens the confirmation.

  **Verify:** `yarn vitest run app/domains/hazardous-events/presentation/web/HazardousEventReviewActions.dom.test.tsx`
  fails only because the component does not exist yet.

- [x] 8.2 Red: in `HazardousEventDetailPage.test.tsx` (SSR), add the role × status visibility
      matrix: "Validate or Return" only for `canReview` + `SUBMITTED`; "Return" only for
      `canReview` + `APPROVED`/`PUBLISHED`; none otherwise, including `null`; still no Edit link;
      the action row before the back link. Update its fixture builder to the new page data type.
      **Verify:** `yarn vitest run app/domains/hazardous-events/presentation/web/HazardousEventDetailPage.test.tsx`
      fails on the new cases only.
- [x] 8.3 Green: implement design.md D8: the new `HazardousEventReviewActions.tsx` (buttons,
      dialogs, fetcher, toast, confirmation); the action row rendering it in
      `HazardousEventDetailPage.tsx`; strings in
      `locales/en/hazardous-events.json` and `locales/fr/hazardous-events.json`. Mirror any new
      keys into each test file's inline locale. **Verify:** 8.1 and 8.2 pass, and `yarn tsc` is
      clean.

## 9. Playwright E2E

- [x] 9.1 In `tests/e2e/hazardous-events/he-preview.spec.ts`, add:
  - (a) a data-validator (or the seeded admin) opens a `SUBMITTED` event's detail page, chooses
    Validate with Publish, sees "Successfully validated", and the status label shows published;
  - (b) an admin opens a `PUBLISHED` event, opens Return, sees "Return record" disabled until a
    comment and a user are given, submits, sees "Returned with comments", and the page then shows
    no reviewer button;
  - (c) a data-collector sees no reviewer button on a `SUBMITTED` event.

  Seed and clean up through the spec's existing helpers. Restore any role changed, in `finally`.
  **Verify:** `yarn test:e2e tests/e2e/hazardous-events/he-preview.spec.ts` passes with
  `PORT=4000`.

## 10. Test quality

- [x] 10.1 Invoke `test-quality-auditor` scoped to the changed `app/domains/**` logic files:
      `WorkflowInstance.ts`, `isWorkflowActionAuthorized.ts`, `ProcessWorkflowAction.ts`,
      `FindReturnAssignees.ts`, `EmailNotificationAdapter.server.ts`, `formDataMappers.ts`,
      `requestAuthorizationGuards.server.ts` and `composeWorkflowAction.server.ts`. Resolve any
      real gap with a test. Note Stryker tooling limits in design.md; do not register a new DEF
      item for them. **Verify:** the auditor's report is summarised in this task with every gap
      fixed or reasoned.
  - **Result (2026-12-15):** Stryker 10.0.0 was scoped to the diff hunks and run against the unit
    tests.
    - Scores: `WorkflowInstance.ts` 100%, `formDataMappers.ts` 100%, `ProcessWorkflowAction.ts`
      85.71% and `isWorkflowActionAuthorized.ts` 100%, the last two after excluding message
      strings and static-mutant artifacts. `FindReturnAssignees.ts` had no valid mutant.
    - The instrumenter crashed on three files (design.md, "Test quality"); they were reviewed by
      hand.
  - **Real gaps, both fixed with a test:**
    - `ProcessWorkflowAction.ts`: a non-string `rejectionComments` must give `ValidationError`,
      not `TypeError`.
    - `EmailNotificationAdapter.server.ts`: an unknown returner gives an empty "Returned by" name.
  - **Survivors left as they are:**
    - error-message strings, which the route never shows because it maps on the error type;
    - static `REVIEWER_ROLES` mutants, a runner artifact the existing tests would kill;
    - two equivalent mutants in the adapter's name lookup.

## 11. Quality gates

- [x] 11.1 Quality gate 1 of 10: tests still green after refactor. **Verify:** every test file
      named in sections 1–8 passes with `yarn vitest run <files>`, and 9.1 passes.
- [x] 11.2 Quality gate 2 of 10: `yarn tsc` reports zero TypeScript errors.
- [x] 11.3 Quality gate 3 of 10: Prettier clean, scoped with
      `npx prettier --check <every changed file>` (never a repo-wide `yarn format`). Never run
      Prettier `--write` on the HE roadmap; it already fails on `dev`, and `--write` corrupts its
      underscores. For any other file, preview `--write` on a copy first. **Verify:** each changed
      file passes, or its failure is shown to be pre-existing and unchanged.
  - **Result:** every changed file passes, except `formDataMappers.ts`. Its only Prettier
    difference is the `MappedWorkflowAction` union at lines 1–5, which fails identically on `dev`
    (`git show HEAD:` checked) and was left untouched.
- [x] 11.4 Quality gate 4 of 10: anti-pattern review against
      `.github/skills/anti-pattern-check/SKILL.md`. Record findings and resolutions here.
  - **No P0 anti-pattern reproduced:**
    - every Drizzle call is awaited;
    - no catch swallows: the route either returns a typed `{ ok: false }` or rethrows through
      `throwHazardousEventLoaderError`;
    - no sentinel strings, no `any`, no `!`.
  - **Auth and tenancy:**
    - The loader and action use `requireUser`, `resolveTenantId` and the role from the session,
      the HE CA route pattern (6a D1/D2; delete route precedent), not `authLoaderWithPerm`.
    - The assignee query filters `countryAccountsId` from the session.
    - The action checks the event's tenant before any workflow call.
  - **Constants:** 500, 450 and 8000 ms are named constants.
  - **UI (legacy-exempt, DEF-068):**
    - Legacy-parity inline layout and sibling margins (the 5px button margin, textarea sizing,
      the right-aligned row) are kept as legacy has them.
    - Colours are Tailwind palette classes, as in `HazardousEventSaveSubmitModal`.
    - Legacy's `#999` grey and `red` counter were raised to `text-gray-500`/`text-red-600`,
      because axe flagged `#999` (2.84:1). This follows the 6b B1 precedent.
    - No em dash in new copy, and no PrimeReact.
    - The new internal link uses the design-system `Link` with a lang-prefixed href (the
      `BackLink` precedent).
- [x] 11.5 Quality gate 5 of 10: SOLID review. Invoke the `solid-reviewer` agent on the changed
      domain, application, infrastructure and presentation files. Report findings to the human
      with reasoning; fix-vs-defer is a joint decision.
  - **Result:** no blockers; LSP and DIP are clean. Every finding is pending a human
    fix-vs-defer decision.
  - **Should-fix:**
    1. The route's form-action → use-case-action ternary duplicates
       `processDetailWorkflowAction`'s switch and is not exhaustive.
    2. A third role-check block in `execute()`; `isWorkflowActionAuthorized` is an allow-by-default
       if-chain (a table would make it exhaustive).
    3. `execute()`'s pre-read validation keeps growing; extract `assertAuthorized` and
       `assertValidCommand`.
    4. `HazardousEventReviewActions` is one ~285-line function; split it into non-exported dialog
       parts with their own state.
    5. Narrow each candidate use case to `Pick<IValidatorCandidateRepository, …>` (ISP).
  - **Nitpicks:**
    - (6) The reviewer-status rule is written twice (loader and component).
    - (7) The name mapper is written twice.
    - (8) The 500 limit has two sources (client and use case).
- [x] 11.6 Quality gate 6 of 10: documentation review, done by a fresh subagent. Comments explain
      WHY, not WHAT, compacted where possible without losing meaning. Run one full-diff sweep before
      the final report, not only each round's delta.
  - **Result:** one full-diff sweep; 74 comment blocks reviewed, 17 flagged.
  - **Fixed:**
    - inaccurate comments: a "null role" note (the column is NOT NULL), the split `alsoApprove`
      docs, the comment-length wording, the colour note, a test helper doc, and a stale
      "Decision 11" pointer, now D6;
    - "(6m … fix)" history wording;
    - the shortened `isWorkflowActionAuthorized` and guard JSDoc;
    - a history-worded test title.
  - **Left as accurate within the 100-word allowance:** the adapter's name-lookup JSDoc.
- [x] 11.7 Quality gate 7 of 10: project conventions review against
      `.github/copilot-instructions.md`. Check `*.test.ts` naming, no `node:test`, no `as any`,
      tenant scoping on the new query, and no new files other than the four approved in Q11 and
      this change folder's own files.
  - **Result:**
    - New tests are `*.test.ts` / `*.dom.test.tsx` on Vitest, with no `node:test` and no
      `as any`.
    - `findReturnAssignees` filters `countryAccountsId` from the session.
    - The only untracked files are the four approved in Q11 plus this change folder.
  - **Accepted deviations (existing CA HE precedent):**
    - The route uses `requireUser` + `requireViewDataPermission`/session role instead of
      `authLoaderWithPerm` (6a D1/D2, and the delete route).
    - Strings use react-i18next (ADR-001) instead of `ctx.t`.
    - The internal link is the design-system `Link` with a lang-prefixed href (the `BackLink`
      precedent) instead of `LangLink`.
- [x] 11.8 Quality gate 8 of 10: code review. Run `.github/skills/code-review/SKILL.md` in full
      through a fresh subagent. Focus on the concurrent-reviewer path, the tenant check before the
      workflow call, assignee filtering, and the error-to-key mapping.
  - **Result:** no blockers; all four focus areas verified correct.
  - **Fixed:**
    - S1: the detail-page spec no longer promises a toast for a network failure. That case
      renders the error boundary, as legacy's fetcher and the 6l delete route do.
    - S2: the route-level concurrent test now ties the persisted status, the email subject and
      the audit row to the request that won.
    - N1: the Return dialog drops picked users that a refreshed list no longer offers. This is
      legacy parity (`View.tsx` effect); DOM test, Red then Green.
    - N3: the use-case concurrency scenario is scoped to a shared snapshot, cross-referenced to
      Q10.
    - N4: route cases added for no workflow instance (404) and an over-long comment (422).
  - **Deferred to Gate 9 (O1):** N2, the spec's counter text "n/500 characters" against the
    implemented legacy "n/500characters".
- [x] 11.9 Quality gate 9 of 10: design system, accessibility and parity (required; this change
      touches `app/domains/hazardous-events/presentation/` and `app/routes/`).
  - **9a:** `yarn check:design-system` and `.github/skills/design-system-check/SKILL.md`. The
    legacy-exempt classification is recorded.
  - **9b:** axe-core and keyboard checks via `tests/e2e/helpers/a11y.ts` on both dialogs and the
    confirmation.
  - **9c:** invoke the `visual-parity-reviewer` agent against legacy `/{lang}/hazardous-event/{id}`
    for a validator and an admin, on `waiting-for-validation`, `validated` and `published`
    records. Check item by item against design.md D9, including open questions O1/O2. Save
    screenshots to `test-results/gate-9/ca-he-detail-workflow-actions/` and the report to
    `openspec/changes/ca-he-detail-workflow-actions/evidence/gate-9-report.md`, audited by a fresh
    subagent.
  - **Result 9a:** `yarn check:design-system` passes with the legacy-exempt classification, run
    with `--change ca-he-detail-workflow-actions --verify-spec` and the six presentation and route
    files passed explicitly. (The
    default diff mode skips untracked files, so the files were passed explicitly.)
  - **Result 9b:**
    - axe WCAG 2.2 AA runs in the E2E spec on both dialogs and the confirmation. It now waits for
      CSS transitions first (F11); 0 violations.
    - Escape closes the dialog (E2E).
    - The reviewer found focus trapped and returned to the opener, and every control labelled.
  - **Result 9c:** no blockers; 168 screenshots. The fresh audit rated the report reliable with
    corrections (appended to the report). Applied: F11 and F13 (the spec counter text, O1).
  - **Human decision (2026-12-15):**
    - Accepted: the DS Dialog chrome and styling differences, including F5–F8, the picker
      styling and the "Select users" placeholder. They are recorded in design.md and the report,
      and the spec was aligned.
    - Fixed: F3, the disabled comment box (`disabled:opacity-60`, DOM test Red then Green).
  - **Still pending (behaviour, usability or a11y):**
    - F1: the Notify list collapses when several users match.
    - F2: outside clicks close the dialogs; legacy ignores them.
    - F4: keyboard selection moves focus to Close.
    - F9: the toast has no "Error" summary line.
    - F10: no list until the user types.
    - F12: focus goes to body after a refused submit (legacy does the same).
    - F14: the focused option is barely visible.
    - F15: text inputs show focus only by a faint border change.
  - **O1:** keep the no-space counter, as in legacy (applied to the spec). **O2:** accept the
    top-center toast.
- [x] 11.10 Quality gate 10 of 10: independent second-opinion review (Claude Code only). Run Claude
      Code's built-in `code-review` at `high` effort through a second, separate fresh subagent.
      Resolve its findings with the human before archiving.

  - **Result:** an independent fresh subagent at high effort. It reviewed by hand at built-in
    depth and found no blockers; authorization, tenancy, error mapping and transitions are sound.
  - **Pending human decision:**
    - **Should-fix:** the reviewer component has no `key={data.id}`, so its state (comment,
      picked users, an in-flight result) carries over when navigating between events through a
      linked-event link.
    - **Nitpicks:**
      - `submit-reject` is accepted on APPROVED/PUBLISHED with no assignees, which emails nobody
        for a direct-* record;
      - a stale dialog stays open after a 409;
      - the return comment can reach WARN logs on a tolerated audit or notify failure;
      - a malformed body gives 500.
    - **Test notes:** the "double activation" test clicks again only after the button is
      disabled; the port conformance case tests its own fake.

- [x] 11.11 Review round 2 (human decisions 2026-12-16). Apply the human's fix list from 11.9
      ("Still pending") and 11.10 ("Pending human decision"), TDD where behaviour changes, then
      re-verify. The 11.9/11.10 text above is kept as it was. This box covers what was done; the
      rest is 11.12.
  - **Fixed (Red then Green unless noted):**
    - Gate 10 should-fix, the per-event state: `HazardousEventDetailPage` renders the reviewer
      component with `key={data.id}`. DOM test "opens a fresh Validate or Return dialog after
      moving to another event" (it rendered the page across two events and failed with the
      carried-over comment).
    - F2: the three dialogs pass `outsideClickDismissDisabled`; Escape and Close still close
      them. DOM dismissal tests (three failed before) and the E2E test "an outside click keeps the
      Validate or Return dialog, and Escape closes it".
    - F9: the error toast's first line is "Error" (`workflow_actions.error_toast_summary`, en/fr),
      then the message. It is plain text: a bold summary needs a title slot in the shared
      `Toast.tsx` (outside the file plan).
    - 409: a `status_changed` refusal closes the stale dialog and toasts; other refusals keep the
      dialog and the comment. The test that relied on a 409 keeping the dialog now uses a 422.
      Open: the entered values survive the 409 close (as after Escape), so the comment pre-fills
      the Return dialog once the page shows `APPROVED`; pending a human decision.
    - Logs: tolerated notify and audit failures log an allow-list of ids and statuses. The
      `console.error` fallback logs only the error's name, because a query error's message
      carries the insert's params, the comment included (Gate 8/10 re-run, S1). Use-case tests
      with a comment-bearing error.
    - Malformed body: a body `request.formData()` cannot parse returns 400 `invalid_request`
      before the `try` (it was a 500). PGlite route test.
    - Double activation: the DOM test clicks twice inside one `act`, before the button can
      render disabled. It posted twice; a `useRef` guard in `submit()` fixes it. A second test
      proves the guard resets after a refusal (Gate 8/10 re-run, S2; it fails with the reset
      removed).
    - Port conformance: the fake-only `findReturnAssignees` case was removed. The real adapter is
      covered on PGlite by `DrizzleValidatorCandidateRepository.test.ts` (viewers, the acting
      user, unverified users and other tenants excluded).
    - F1: the Notify block is wrapped in `[&_.dts-select-popover]:shrink-0`, the rule Gate 9's
      audit injected. jsdom has no layout, so there is no DOM Red. The E2E now seeds a second
      candidate and asserts both matches show unclipped, but that assertion also passed with the
      wrapper removed: the collapse does not reproduce in the E2E setup (admin, 1280x720). So the
      fix is unproven; it needs a browser check (Gate 9's 1280x900 validator case).
  - **Not done in round 2; done in 11.12 after human approval:**
    - F4 (focus after a keyboard pick) and F10 (list on open without typing) need the shared
      `MultiSelectCombobox.tsx`.
    - F14 (visible focused option) belongs in the shared `app/styles/all.css` rule
      `.dts-select-popover [data-focused]`.
  - **Accepted by the human 2026-12-16 (no code):** F12, F15, and `submit-reject` accepted on
    `APPROVED`/`PUBLISHED` with no assignees (design.md "Accepted by the human 2026-12-16").
  - **Artifacts:** design.md (D6 step 1, D8, D9 items 7 and 8, the logging note, and the accepted
    items), the detail-page, route-adapter and process-workflow-action spec deltas, and
    `evidence/gate-9-report.md`.
  - **Verification:**
    - The focused unit, DOM and PGlite set passes (339): 4 of 5 parallel runs passed before the
      dismissal test was hardened; it failed once, on a focus-restore race. After hardening, the
      DOM file passed 10 of 10 runs.
    - `yarn tsc` is clean, and scoped Prettier passes on every touched file.
    - `yarn test:e2e tests/e2e/hazardous-events`: 63/63 before the post-gate edits. The final
      run was 61/63 (17.5 min against 8.1). Its two failures were in specs this round did not
      touch, the error-boundary clipboard test and the filters "Clear" timeout, and both specs
      passed when re-run alone (19/19). Every `he-preview.spec.ts` test passed.
    - Gates 8 and 10 were re-run on this round's diff by fresh subagents: no blockers. S1 and S2
      were fixed afterwards and not re-reviewed. The other findings went to the human.
- [x] 11.12 Final round (human decisions 2026-12-16): F4, F10, F14, N1 and DEF-080.
  - **F4 + F10:** the shared `MultiSelectCombobox.tsx` (approved) is a `combobox` with an
    open/closed list.
    - A click, typing or ArrowDown lists every unpicked option.
    - A second ArrowDown focuses the list. After a pick, focus returns to the input and the list
      stays open.
    - Escape closes only a visible list; Tab or a completed outside click closes it.
    - `MultiSelectCombobox.dom.test.tsx` gains 11 tests, each Red then Green.
    - Notify queries in the HE DOM test and the E2E moved from `textbox` to `combobox`.
  - **F14:** a scoped 2px `#004f91` outline on the keyboard-focused option, in the Notify wrapper
    (`NOTIFY_CLASS`). `all.css` is unchanged; the app-wide fix is a design-system follow-up
    (design.md D9 item 4).
  - **N1:** the notify WARN context carries `submittedByUserId` plus `assigneeUserIds` or
    `validatorUserIds` (ids only). Two use-case tests, Red then Green; the record title and
    comment stay out.
  - **DEF-080:** one register row for recipient email addresses in WARN logs (`app/utils/email.ts`).
  - **Accepted, recorded in design.md:** the S1 trade-off, N4 and N2.
  - **Regressions found by the re-run gates, fixed (Red then Green):**
    - R1 (Gate 8): Escape was swallowed while no list showed (everything picked, or no match), so
      the dialog didn't close. Now only a visible list consumes Escape.
    - R2 (Gate 8): closing the list on blur moved a button below it between mouse-down and
      mouse-up, so the click could be lost. It now closes on Tab or a completed outside click.
      That also stops Tab from stepping into the list (Gate 8 finding 3).
    - R3 (Gate 9): a double-click on the empty input picked a user, because the opening list
      pushes the centred dialog up. A pick within 500 ms of a click that opened the list is now
      ignored; typing clears the guard.
    - R1–R3 were fixed after the gates and not re-reviewed. Gate 9 checked the R2 fix in the
      browser (first-click submit with the list open, both pickers).
  - **Gate 9 (validator 1280x900, admin, 375px; disposable DB, dropped):**
    - F10, F4, F14, F1 and F2 match. F1 also has a discriminating browser check.
    - axe with the list open: 0 violations.
    - The save-submit validator picker works.
    - Screenshots: `test-results/gate-9/ca-he-detail-workflow-actions/final-round/`.
  - **Verification:**
    - Focused DOM/unit tests pass (257 in the touched files), and `yarn tsc` is clean.
    - Scoped Prettier is clean.
    - E2E `tests/e2e/hazardous-events`: 63/63 before R1–R3 and 63/63 after R1/R2. After R3 it
      was 62/63: the outside-click E2E hit the same focus-restore race as the round-2 DOM test
      (Escape landed on `<body>`). It now waits for focus inside the dialog first; it then passed
      8/8 repeats, and the final full run passed 63/63.
  - **Other re-run findings, decided by the human 2026-12-16:**
    - [x] Three combobox tests: the disabled guard on opening, focus back on the input after
          Escape from an option, and `aria-controls` only while the list shows. All pass on the
          current code; the disabled-guard test fails with the guard removed.
    - [x] `specs/design-system-components/spec.md`, a MODIFIED delta for the `MultiSelectCombobox`
          requirement. Its three scenarios are unchanged and six are added. It is listed in
          proposal.md. `openspec validate ca-he-detail-workflow-actions --strict` passes.
    - [x] A page-level DOM test: the Notify list shows both users on click, without typing.
    - [x] A `DEF-068` note for the save-submit description contrast (4.44:1) and the Dialog close
          button's axe "incomplete" (`label-content-name-mismatch`).
    - [x] Accepted and recorded in design.md: the named colour utility, Escape closing the list
          first, and the 500 ms guard window.

- [x] 11.13 Chip-row gap, found in the side-by-side layout check (human decision 2026-12-16).
  - **Finding:** in the Return dialog the Notify control to "Return record" gap measured 31px,
    against 16px in legacy (validated record, admin, 1536x674). The shared `MultiSelectCombobox`
    always rendered its chip row, and the empty row's `margin-top` plus the column gap added the
    space. Legacy shows chips inside the control and reserves none.
  - **Fix:** `MultiSelectCombobox.tsx` renders the chip row only while at least one option is
    picked. `all.css` is unchanged. The panel's top and bottom padding stay as accepted DS chrome.
  - **Tests (Red then Green):** two `MultiSelectCombobox.dom.test.tsx` tests, one for no chip row
    while empty, one for the row appearing on a pick and going with the last chip. The combobox,
    `HazardousEventReviewActions` and `HazardousEventSaveSubmitModal` DOM tests pass (62).
  - **Checks:** a type-check of the touched files is clean, and scoped Prettier passes.
  - **E2E:** `he-preview.spec.ts` + `he-preview-form.spec.ts` pass, 20/20 including setup and
    teardown. The main session re-measures the gap in the browser.
  - **Follow-up (human decision 2026-12-16): input to chips gap.**
    - With one user picked, the Notify input to chip row gap was about 15px: the combobox's
      0.57rem column gap plus the shared row's `margin-top: 0.5rem`.
    - `MultiSelectCombobox.tsx` now zeroes that margin, leaving one 0.57rem (about 8px) gap. It
      was inline at first, and is `mt-0!` since 11.14.
    - It needed more than a plain `mt-0`, because the shared `.dts-multiselect-chips` rule is
      unlayered and would beat that utility.
    - It is fixed in the combobox, not in a scoped HE class, because the stacking is internal to
      the combobox, so the save-submit picker gets the same spacing. `all.css` is unchanged.
    - The chips to "Return record" and empty-state spacings are unchanged.
    - One DOM test (Red then Green) asserts the inline zero margin. The three DOM test files pass
      (63), the type-check is clean and scoped Prettier passes. E2E: the two specs pass (20/20).

- [x] 11.14 Style cleanup: classes only (human decision 2026-12-16).
  - **Scope:** this change's own additions under `app/`, found by grepping the branch diff against
    `origin/dev` plus untracked files for `style=`, hex colours, `px` values and arbitrary values.
    Tailwind is 4.3.3, so the important modifier is the `!` suffix.
  - **Replaced (before → after):**
    - `MultiSelectCombobox.tsx` chip row `style={CHIP_ROW_STYLE}` (`marginTop: 0`) → `mt-0!`.
      `!` is needed because the shared `.dts-multiselect-chips` rule is unlayered.
    - `HazardousEventDetailPage.tsx` action row `style={{ textAlign: "right" }}` → `text-right`.
    - In `HazardousEventReviewActions.tsx`:
      - Textarea `style={{ width: "100%", minHeight: "100px" }}` → `min-h-28` (98px, -2px). The
        width is dropped: `.dts-text-input` already sets `width: 100%`.
      - Option rows `style={OPTION_ITEM_STYLE}` (`justify-content: left`) → `justify-start!`
        (`OPTION_ITEM_CLASS`). `!` beats `style-dts.css`'s unlayered `space-between`. `start`
        also mirrors in RTL, where `left` did not.
      - Reviewer buttons `m-[5px]` → `m-1.5` (5.25px on the 14px root).
      - Dialog body `w-[50rem]` → `w-200` (exactly 50rem).
      - Return column `w-[90%]` → `w-9/10`.
      - F14 outline colour `outline-(--color-dts-input-border-hover)` → `outline-dts-input-border-hover`
        (the `@theme` token's named utility).
  - **Kept, with the reason:**
    - `max-w-[calc(100vw-5rem)]` on the dialog body: the mobile cap. No scale class expresses
      "viewport minus the panel chrome", and `Dialog` has no width option.
    - `style={status.style}` on the confirmation's status dot: it comes from the pre-existing
      shared `workflowStatusDisplay` helper (on dev, also used by the detail page) and is set
      only for the `null` status. Removing it means changing that helper; I have not.
    - The arbitrary variants `[&_.dts-select-popover]:` and `[&_.dts-select-popover_[data-focus-visible]]:`:
      selectors, not values. They reach into the shared combobox, which has no class prop; the
      values they apply are scale and token classes.
    - `gap-[0.57rem]` in `MultiSelectCombobox.tsx`: pre-existing on dev, only re-indented here.
  - **Tests:** the chip-row test now asserts the `mt-0!` class and no `style` attribute. The SSR
    action-row test asserts `class="text-right"`. Both failed first.
  - **Verification:**
    - The MultiSelectCombobox, HazardousEventReviewActions, HazardousEventSaveSubmitModal and
      HazardousEventDetailPage tests pass (152).
    - The type-check of the touched files is clean, and scoped Prettier passes.
    - `yarn check:design-system --change ca-he-detail-workflow-actions --verify-spec` passes on
      the three presentation files. E2E (`he-preview.spec.ts` + `he-preview-form.spec.ts`): 20/20.

## 12. Side-by-side behaviour validation (performed by the MAIN session, not the implementer)

- [x] 12.1 The main session runs this in the browser through Claude in Chrome, after Gate 9
      (11.9), on a local dev server. Use test users only (for example `test.admin@india.gov.in`
      and a data-validator test user); never use the real account `delta.admin@india.gov.in`.
  - **Setup:** for a data-validator and an admin, prepare matching pairs of records: a legacy HE
    record at `/{lang}/hazardous-event/{id}` and an equivalent CA record at
    `/{lang}/he-preview/{id}`, in waiting-for-validation/`SUBMITTED`, validated/`APPROVED` and
    published/`PUBLISHED`. Q12 limitation: the two sides are separate records, because legacy
    writes `hazardous_event.approval_status` and CA writes `workflow_instance`. The comparison is
    of behaviour, not of shared data.
  - **Actions, on both sides:**
    - validate;
    - validate-and-publish;
    - return from waiting-for-validation/`SUBMITTED`, from validated/`APPROVED` and from
      published/`PUBLISHED`;
    - try to submit with an empty comment, and try a Return with no user picked;
    - as a data-collector and a data-viewer, confirm that no reviewer button shows.
  - **Compare for each action:** buttons shown, dialog content, toast and confirmation text, the
    resulting status badge, and whether the record becomes editable after a return.
  - **Evidence:** screenshots or GIFs, and a report in
    `openspec/changes/ca-he-detail-workflow-actions/evidence/side-by-side.md`.
  - **Deviations:** any deviation not already approved in Q1–Q14 or O1/O2 goes to the human.

  **Verify:** `evidence/side-by-side.md` lists every action × role with a match or deviation
  verdict, and every unapproved deviation has a human decision recorded.
  - **Result (2026-12-16):** done on `dts_development` with test users and a test API key. Every
    action × role matches; the validated and published returns work on the new page. API: v2 GET
    and list follow each action, PUT is 403 before and 200 after a return, the legacy list agrees.
    No unapproved deviation. The `evidence/` reports were kept out of the archive (2026-12-16);
    screenshots are in the git-ignored
    `test-results/gate-9/ca-he-detail-workflow-actions/side-by-side/`.

## 13. Regression

- [x] 13.1 Run `yarn test:run2` (full PGlite suite). **Verify:** no failure outside 0.2's baseline
      list. Any failure on that list is confirmed pre-existing by name, not assumed.
  - **Result (2026-12-15):** 324/324 files and 5701 tests passed, 1 todo, 0 failed (1073 s). The
    baseline had 1 failure, a load-only timeout in `HazardousEventDivisionListDialog.dom.test.tsx`;
    it passes in this run. No regression.

## 14. Roadmap and register housekeeping (by hand, no Prettier `--write`)

- [x] 14.1 In `_docs/refactoring-plan/hazardous-events/hazardous-events-refactoring-roadmap.md`:
  - mark `6m` complete (✅) with the OpenSpec change name and branch;
  - list the decisions recorded in 0.1;
  - replace the "Check at propose time ... `DEF-022` ... `DEF-049` ... may constrain or split this
    intent" paragraph with design.md's "why neither blocks" note;
  - record the in-transaction check (Q3) as a follow-up;
  - **Verify:** `git diff` of the file shows only those lines changed, and the changed lines pass
    a Prettier check of a temporary copy holding only the edited sections.
- [x] 14.2 In the same file, mark `6g` out of scope permanently (decided 2026-12-14: analytics is
      not upgraded in any domain). Keep its section as history and state the decision. Update the
      Phase 6 Gate: record its status and that the 6n release prerequisites were fixed by a
      colleague. Mark Hazardous Events complete once this change merges. **Verify:** `git diff`
      shows these edits only.
- [x] 14.3 In `_docs/refactoring-plan/deferred-items-register.md`, delete `DEF-053`'s row (register
      rows resolve by deletion, not by annotation). Leave `DEF-022` and `DEF-049` open and
      unchanged. **Verify:** `git diff` shows exactly one removed row.

## 15. Archive

- [x] 15.1 Present the final state to the human (gate results, the side-by-side report, open findings,
      the 0.1 decisions)
      and get explicit approval to archive. Then tick every checkbox in this file, including this
      one and 15.2, and run `opsx:archive` for `ca-he-detail-workflow-actions` on this branch
      before raising the PR to `dev`. **Verify:** the change is under `openspec/changes/archive/`,
      and the synced main specs pass `openspec validate --strict`.
  - **Approved by the human (2026-12-16)** after the side-by-side, layout and style-cleanup results; housekeeping 14.1–14.3 done by hand.
- [x] 15.2 After archive, hand the human a single-line commit message and a PR description for
      `dev`. The human runs every commit and push. **Verify:** the human confirms receipt.
