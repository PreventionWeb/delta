## Metadata

```yaml
ui-classification: legacy-exempt
design-system:
  repository: https://github.com/unisdr/delta-design
  version-or-tag: v0.7.5
  commit: 6a4628c
feature-prototype:
  status: not-required
  exception-reason: "Hazardous Events stays legacy-exempt until its one-iteration UI upgrade (DEF-068, option b). The reviewer buttons and dialogs reuse the HE legacy-parity components and match legacy's own detail view (View.tsx), which is the reference for Gate 9."
```

## Context

See proposal.md for why. The current state that shapes the approach:

- `WorkflowInstance.requestRevision()` allows only `SUBMITTED` and writes no attribution.
  `REQUIRED_SET.REVISION_REQUESTED` is `["submitted"]`.
- `scripts/check-workflow-integrity.ts` keeps its own copy of the `REQUIRED_SET`/`REQUIRED_NULL`
  tables (L206-222).
- `ProcessWorkflowActionUseCase` already has `validate` (with `alsoApprove`), `publish` and
  `return` (with `rejectionComments`/`assigneeUserIds`), but no production caller uses them:
  - 6c's form maps legacy `submit-validate`/`submit-publish` to `direct-validate`/`direct-publish`
    (`formDataMappers.ts`).
  - CSV import uses `ApplyImportedWorkflowStatus`.
  - The 6f REST controller does not call it.
  - `isWorkflowActionAuthorized` leaves these three unrestricted. `execute()` does not check
    that `rejectionComments` is non-empty, although the spec says "required, non-empty".
- The use case makes no tenant check, and `workflow_instance` has no tenant column (process-workflow-action spec,
  "A corrupt WorkflowInstance refuses every action": tenant ownership is the caller's check).
- `EmailNotificationAdapter.notifyReturn` puts the record's submitter on the assignee email's
  "Returned by" line. Legacy `emailAssigneesNotificationService` puts the returning user there
  (`returnedByUserId`).
- Legacy (minimum requirement):
  - The detail route's action only requires `EditData`.
  - `processApprovalStatusActionService` has no from-status check. It writes the status and then
    saves the comment to `entity_validation_rejection`, which rejects an empty comment only after
    the status write. Nothing reads that table back except country-account cloning.
  - The return path emails the picked assignees; every other path emails the submitter.
  - `hazardousEventUpdateApprovalStatusNeedRevision` clears validated and published attribution,
    whatever the prior status.
- The CA detail loader deliberately returns no `role` (route-adapter spec). The page has no role
  input today.
- **Human constraint (2026-12-14): no new files**, with two exceptions approved on 2026-12-15
  where the repo's placement conventions call for them: `FindReturnAssignees.ts` (+ test) and
  `HazardousEventReviewActions.tsx` (+ `.dom.test.tsx`) (Q11). Every other code and test change
  goes into an existing file. Working evidence files are not archived (2026-12-16).

## Goals / Non-Goals

**Goals:** legacy parity for the four reviewer actions on the he-preview detail page. Security
fixes where legacy trusts the client:

- the role check;
- the tenant check;
- assignee membership;
- the comment check before the write.

**Non-Goals:**

- Moving the status-aware authorization check inside the use-case transaction, or a `FOR SHARE`
  lock (6l/6n known limitation; Q3).
- A Publish button for `APPROVED` records (legacy has none).
- Designing `REJECTED` (`DEF-022`) or validator assignments (`DEF-049`).
- Syncing `hazardous_event.approval_status` from CA writes. 6c's transitions do not sync it
  either; cutover is Phase 7.
- Analytics (`6g`, out of scope permanently).

## Why DEF-022 and DEF-049 do not block 6m (main session verified)

- **DEF-022 (`REJECTED` unreachable):** legacy has no rejected state. Its "reject"
  (`submit-reject`, in Validate or Return) and "Return" (`submit-return`) both write
  `needs-revision`, which is `REVISION_REQUESTED`. They differ only in who is emailed. `REJECTED`
  stays unreachable, and the row stays open for its own question: what `REJECTED` should mean.
- **DEF-049 (no CA validator-assignment concept):** the Return dialog's "Notify" picker writes no
  assignment rows. It only chooses whom to email, from `getReturnAssigneeUsers`. No CA assignment
  concept is needed. The row stays open for its own reason: the validator branch of
  `pendingMyAction`.

## Decisions

### D1. Entity: wider `requestRevision`, relaxed `REVISION_REQUESTED` invariant (Q1)

- `requestRevision` is allowed from `SUBMITTED`, `APPROVED` and `PUBLISHED`. It nulls the
  validated, approved and published pairs and leaves the submitted pair as it is.
- Clearing applies from `SUBMITTED` too, where `validate()` without `approve()` can have set the
  validated pair. This is legacy parity (needs-revision always clears).
- `REQUIRED_SET.REVISION_REQUESTED` becomes `[]`: a record created by `directValidate` or
  `directPublish` has no submitter, and after a return it must still load.
- `REQUIRED_NULL` is unchanged. Validated is not added to it, so existing rows cannot become
  invalid.
- `scripts/check-workflow-integrity.ts` mirrors the relaxation. Its test currently expects
  `REVISION_REQUESTED` with no submitter to be flagged; that expectation moves to `SUBMITTED` only.

### D2. Use case: reviewer role, comment rule, `alsoPublish` (Q2, Q4, Q5)

**Command type changes.** The type is `ProcessWorkflowActionCommand`, in
`ProcessWorkflowAction.ts`:

- `validate` becomes
  `{ action: "validate"; actingUserRole: string | undefined } & ({ alsoApprove: false } | { alsoApprove: true; alsoPublish?: boolean })`.
- `publish` gains `actingUserRole: string | undefined`.
- `return` gains `actingUserRole: string | undefined`.

**Role check.** `isWorkflowActionAuthorized` gets a `REVIEWER_ROLES = {"data-validator",
"admin"}` branch for `validate`/`publish`/`return`. These are exactly the holders of the
`ValidateData` permission (`app/frontend/user/roles.ts`), the permission DE/DR decision G22 names.
The set is a local constant, following `EDIT_CAPABLE_ROLES`, so the application layer does not
import from `~/frontend`. `execute()` calls it before the read, next to
the existing direct-* and submit-draft checks. Its docstring ("Everything else: unrestricted") is
updated.

**Comment check.** It runs before the read: trimmed non-empty, and at most 500 characters
(legacy's textarea `maxLength`).

**Logs never carry the comment (review round 2, 2026-12-16).** The tolerated notify and audit-write
failures log an allow-list of ids and statuses (instance, entity, action, statuses, acting user and
the recipient ids, `submittedByUserId`, `assigneeUserIds` or `validatorUserIds`, so an operator can
re-notify; for the audit write: table, record, user, action, tenant). Neither the WARN line nor the
`console.error` fallback includes the return comment or any other user text. The fallback logs only
the error's name, because a query error's message carries the insert's params; the WARN line passes
`err` to `ILogger`, whose Pino serializer already strips a `DrizzleQueryError`'s params.

**`alsoPublish`.** `alsoPublish` composes `validate().approve().publish()` in memory. That gives
one `update`, one notify and one audit row (D3), the same pattern as `alsoApprove` (process-workflow-action
"validate with alsoApprove true composes..."). `publish()` keeps its validator because `validate()`
just set it.

Alternatives considered for validate-and-publish:

- (a) Widen `publish()` to accept `SUBMITTED`. This changes a second entity requirement and leaves
  `approved` null.
- (b) Call the use case twice from the route. That is non-atomic, and sends two emails and two
  audit rows where legacy has one write and one email.

**Callers affected by the role check:** none in production (see Context). Only
`ProcessWorkflowAction.test.ts` and `isWorkflowActionAuthorized.test.ts` change their fixtures
and the "unrestricted" expectations. TypeScript enforces the new required field at every call
site.

### D3. Notifications

`EmailNotificationAdapter.notify`, case `validate`:

- `toStatus === "PUBLISHED"` sends the "published" email to the submitter;
- `APPROVED` sends "validated", as today;
- anything else sends nothing.

The notification's `action` stays `"validate"`, mirroring the command, as the port's discriminated
union requires.

`notifyReturn` resolves the "Returned by" name from `notification.actingUserId`, with the same
tolerant lookup that degrades to `""`. `buildReturnAssigneeEmail`'s parameter
`submitterDisplayName` is renamed `returnedByDisplayName`. No port change is needed:
`actingUserId` is already on the notification base. Q8.

### D4. Comment kept in the audit row (Q6)

For `return`, the audit row's `newValues` is `{ status, rejectionComments }`. This keeps the
comment durably, as legacy's `entity_validation_rejection` insert does, without a CA write to a
legacy table. No UI shows `newValues`, and legacy never showed the comment either.

Alternatives considered:

- (a) Write `entity_validation_rejection` from CA. This couples the CA domain to a legacy table
  slated for retirement.
- (b) `workflow_history.comment`. Nothing writes `workflow_history` today; this would start a
  history feature.
- (c) Email only. This loses data legacy keeps.

### D5. Return-assignee list (no-new-files placement)

- **Port.** `IValidatorCandidateRepository` gains
  `findReturnAssignees(tenantId: string, excludingUserId: string): Promise<readonly ValidatorCandidate[]>`.
  `DrizzleValidatorCandidateRepository` implements it with legacy's exact filter: tenant,
  `role <> 'data-viewer'`, `email_verified`, `id <> excludingUserId`, ordered by first name then
  last name.
- **Use case.** `FindReturnAssigneesUseCase` (`execute({ tenantId, excludingUserId })`, with its
  own `FindReturnAssigneesQuery`) lives in the new
  `validation-workflow/application/use-cases/FindReturnAssignees.ts`, with a co-located
  `FindReturnAssignees.test.ts`. All seven existing files in that folder hold one use-case class
  each, with a co-located test (Q11). It is provided and exported by
  `ValidationWorkflowModule.server.ts` with `VALIDATOR_CANDIDATE_REPOSITORY`. Its spec is the new
  `find-return-assignees` capability, following the one-spec-per-use-case layout (for example
  `find-validator-candidates`).
- **Alternative.** Importing legacy `getReturnAssigneeUsers` into the CA route. It was rejected:
  no he-preview route or HE presentation file imports `~/db/queries` today.

### D6. Detail route (`he-preview+/$id.tsx`)

**Loader.**

- `canReview = isWorkflowActionAuthorized("return", role)`, using the role that
  `requireViewDataPermission` returns. The loader now captures it but still does not return it.
- `returnAssignees` is loaded only when `canReview` is true and the status is `APPROVED` or
  `PUBLISHED`. It is mapped to `{ id, name }`, with no emails.
- The page's data type is `HazardousEventDetailPageData`, declared in
  `HazardousEventDetailPage.tsx`. It is `HazardousEventDetailDto` plus `canReview: boolean` and
  `returnAssignees: readonly { id: string; name: string }[]`.

**Action.** It follows the 6l delete route (`delete.$id.tsx`): expected failures are returned as
data, not thrown, because a thrown Response from a fetcher replaces the page with its error
boundary. Steps:

1. `requireUser`, `resolveTenantId` and `getUserRoleFromSession` run outside the `try`, so their
   redirects propagate. Then a body that `request.formData()` cannot parse returns
   `{ ok: false, messageKey: "workflow_actions.errors.invalid_request" }` with status 400 directly
   (review round 2, 2026-12-16). It is a malformed request, not a domain rule, so it is not a
   `ValidationError` (422).
2. `parseDetailWorkflowActionForm(formData)` (new export in `formDataMappers.ts`) returns
   `{ action: DetailWorkflowAction | null; rejectionComments: string; assigneeUserIds: string[] }`.
   `DetailWorkflowAction = "submit-validate" | "submit-publish" | "submit-reject" | "submit-return"`.
   Legacy field names are kept.
3. Inside the `try`:
   - an unknown action throws `ValidationError`;
   - the role check throws `AuthorizationError`, through `isWorkflowActionAuthorized`;
   - the tenant check is `GetHazardousEventByIdUseCase.execute({ id, tenantId })`, which throws
     `NotFoundError` for a foreign or missing id. This is the same lookup 6c's
     `buildWorkflowComposerCallbacks` uses. No lighter tenant-scoped use case exists, and adding
     one would mean a new file.
   - for `submit-return`, `requireValidReturnAssigneeIds` (new export in
     `requestAuthorizationGuards.server.ts`) filters the posted ids against
     `FindReturnAssigneesUseCase`. It throws `ValidationError` when none remain. It throws a
     domain error, not a Response, unlike `requireValidValidatorIds`, so the action can return it
     as data.
   - `processDetailWorkflowAction` runs (D7).
4. In the `catch`, `mapDetailWorkflowActionError(err)` returns a `DetailWorkflowActionMessageKey`.
   A null result goes to `throwHazardousEventLoaderError`. Otherwise the action returns
   `data({ ok: false, messageKey }, { status: err.statusHint })`.

The client-shared types `DetailWorkflowAction`, `DetailWorkflowActionMessageKey` and
`DetailWorkflowActionResult = { ok: true; action: DetailWorkflowAction } | { ok: false; messageKey:
DetailWorkflowActionMessageKey }` live in `formDataMappers.ts`. It is isomorphic, so the page
never imports a `.server` file.

### D7. `composeWorkflowAction.server.ts` gets a second export

`composeWorkflowAction` cannot be reused as-is:

- it takes `ParsedHazardousEventFormData`;
- it maps the form's `submit-validate` to `direct-validate`, which is wrong from `SUBMITTED`;
- it swallows every failure into `outcome: "failed"`, a post-commit partial-success contract that
  does not fit a primary action.

The file therefore gains:

- `processDetailWorkflowAction(args): Promise<void>`. Its `args` are
  `processWorkflowActionUseCase` (a `Pick<ProcessWorkflowActionUseCase, "execute">`), `action`
  (a `DetailWorkflowAction`), `entityId`, `tenantId`, `actingUserId`, `actingUserRole`,
  `rejectionComments` and `assigneeUserIds`. It builds the single command per the route-adapter
  spec's mapping and lets errors propagate.
- `mapDetailWorkflowActionError(err: unknown): DetailWorkflowActionMessageKey | null`, keyed on
  error type only, never `err.message` (6l precedent). The mapping:
  - `AuthorizationError` gives `forbidden`;
  - `NotFoundError` gives `not_found`;
  - `ConflictError`, including `ConcurrentModificationError`, gives `status_changed`;
  - `ValidationError` gives `invalid_request`;
  - anything else, including `WorkflowInstanceCorruptedError`, gives null.

The existing `composeWorkflowAction` and its spec are unchanged. Four new error keys are added
(Q13). Legacy showed the server's message or "Something went wrong.".

### D8. UI placement

- **Reviewer actions component.** The new `HazardousEventReviewActions.tsx` exports one component,
  `HazardousEventReviewActions` (props: `canReview`, `workflowStatus`, `returnAssignees`). It owns:
  - the gated button(s) (`LegacyButton`);
  - the Validate or Return and Return dialogs, as non-exported parts of the same file;
  - a `useFetcher` POST to the current route;
  - a `createToastQueue` + `ToastRegion` for errors;
  - the confirmation dialog after `{ ok: true }`. The fetcher's revalidation refreshes the data.

  This follows `HazardousEventDeleteButton.tsx`: one exported component that owns its button,
  dialog, fetcher and toast, tested in its own `.dom.test.tsx`. No file in
  `hazardous-events/presentation/web/` exports more than one component (Q11). Its jsdom tests go
  in the new `HazardousEventReviewActions.dom.test.tsx`. `HazardousEventSaveSubmitModal.tsx` is
  not changed. Its Validate/Publish option card is not exported, so the reviewer dialog renders
  the same legacy markup itself; it is a small duplication, accepted rather than widening the form
  modal's API.

- **Detail page.** `HazardousEventDetailPage.tsx` gets the new page data type and renders
  `HazardousEventReviewActions` in a right-aligned action row above the back link, with
  `key={data.id}`, so a draft comment, picked users or an in-flight result never follow a
  linked-event link to another event (review round 2, 2026-12-16). Its SSR test covers button
  visibility by role and status; the key is covered in the component's `.dom.test.tsx`.
- **Form submit trap.** The page's content sits inside `<form className="dts-form">`. The new
  buttons MUST be `type="button"` (or prevent default, as legacy's `onClick` does) so that they never
  submit that form. The fetcher posts its own `FormData`.
- **Comment box.** It is a native `<textarea>` with legacy classes. `TextField` has no multiline
  mode, and changing a shared design-system primitive is out of scope (DEF-068).
- **Components.** `Dialog`, `LegacyButton`, `Checkbox`, `MultiSelectCombobox`, `Toast`. There is
  no PrimeReact.
- **Strings.** They go under a new `workflow_actions` block in `locales/en/hazardous-events.json`
  and `locales/fr/hazardous-events.json`, following each file's existing precedent for untranslated
  keys.

### D9. Gate 9 ground truth (reference type (a): a real existing page)

The reference is legacy `/{lang}/hazardous-event/{id}` (`HazardousEventView` →
`ViewComponentMainDataCollection`, `app/frontend/components/data-collection/View.tsx`). It is
rendered live for a validator and an admin, on records in `waiting-for-validation`, `validated`
and `published`. The checklist the parity reviewer checks item by item:

1. **Layout.** The page sits inside `MainContainer` with the title "Hazardous events" (already
   true). Above the back link is a right-aligned action row. Buttons are primary
   (`mg-button mg-button-primary`) with a 5px margin. Then come the "Back to Hazardous events"
   outlined button, then the content. Navigation: the back link is unchanged, and there is still
   no Edit link (detail-page spec).
2. **Visibility.** It follows the role × status matrix in the detail-page delta.
3. **Validate or Return dialog.** Wide dialog (legacy 50rem), titled "Validate or Return".
   - Instruction paragraph: "Select an option below to either validate or reject the data record.
     Once selected, the status of the record will be updated in the list."
   - Option list in legacy's attachment-list styling (`dts-attachments`).
   - Validate option: radio + "Validate" + grey description + Publish checkbox block (label
     "Publish to UNDRR instance" + grey description).
   - Return option: radio + "Return with comments" + grey description + textarea (min-height
     100px, full width) + right-aligned counter.
   - Full-width primary submit with the dynamic label.
4. **Return dialog.** Titled "Return".
   - One checked radio + "Return with comments" + grey description "This will be returned with a
     comment to make changes and re-submit for approval."
   - Textarea + counter.
   - "Notify" label above a chip-style multi-select with filtering. Legacy's placeholder "Select
     users" is not shown (accepted 2026-12-15, see "Accepted deviations").
   - Final round (2026-12-16): the shared `MultiSelectCombobox` is a `combobox` with an open/closed
     list, like legacy's MultiSelect. A click, typing or ArrowDown opens the list of every unpicked
     user; a second ArrowDown moves focus into it. After a pick, focus returns to the input and the
     list stays open. Escape closes only a visible list; otherwise it still closes the dialog. Tab
     or a completed click outside closes the list. It is not closed on blur: the inline list
     vanishing at mouse-down would move a button below it before the mouse-up lands. A pick within
     500 ms of the click that opened the list is ignored, because the list pushes the centred
     dialog up and a double-click's second click would land on an option.
     Its other user, `HazardousEventSaveSubmitModal`, gets the same behaviour.
   - The keyboard-focused option shows a 2px `#004f91` outline, scoped to this dialog's Notify
     block (F14). The shared `#f5f5f5` focus background (`app/styles/all.css`,
     `.dts-select-popover [data-focused]`, about 1.1:1) stays for every other dropdown: an app-wide
     design-system follow-up.
   - When there are no users: disabled, plus the grey hint.
   - Full-width "Return record".
5. **Counter.** It reads `{n}/500` followed by "characters". Legacy renders it with no space
   ("0/500characters"), and it turns red above 450 characters. Whether to keep the missing space
   is open question O1.
6. **Confirmation dialog.**
   - Header and text per the detail-page delta.
   - Status line: bold "Status:", the `dts-status` indicator and the label.
   - Two full-width buttons stacked: "View this event" (primary, closes) and "View all events"
     (outline, goes to the list).
   - Legacy also has record title, date and recipient lines, which the HE view never fills, so
     they do not show.
7. **States.**
   - In flight: the submit is disabled, and a second activation before it renders disabled posts
     nothing.
   - Error: an error toast (legacy 8s life) whose first line is legacy's summary "Error", followed
     by the message. Legacy positions it top-right, or top-left for Arabic; HE's `ToastRegion` is
     top-center (O2, accepted). A `status_changed` (409) refusal also closes the open dialog, which
     no longer matches the record; any other refusal keeps the dialog open with what was entered
     (review round 2, 2026-12-16).
   - Success: the confirmation.
   - Empty assignees: the hint.
   - Loading: no spinner in legacy.
8. **Keyboard and accessibility.** The dialogs trap focus and close with Escape or the close
   control (`Dialog`). An outside click does not close them, as legacy's dialogs have no
   dismissable mask (`outsideClickDismissDisabled`, review round 2, 2026-12-16). Radios and the
   checkbox are keyboard operable. Every control has a label.

## Decisions confirmed by the human (2026-12-15)

| #   | Question                                                                                   | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Alternative and its cost                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Attribution on return from `APPROVED`/`PUBLISHED`                                          | Legacy parity: clear validated, approved and published; keep submitted. Relax `REQUIRED_SET.REVISION_REQUESTED` to `[]` (entity and integrity-script mirror). Also clear validated on return from `SUBMITTED` (legacy always clears).                                                                                                                                                                                                                                                                                                                    | Backfill `submitted` from the returner. No invariant or script change, but it records a false submitter, and later submitter emails go to the returner. |
| Q2  | Server-side role check                                                                     | Reviewer actions only for `data-validator`/`admin`, in `isWorkflowActionAuthorized`, shared by the use case and the loader's `canReview`. No production caller is affected (D2). Consistent with DE/DR G22.                                                                                                                                                                                                                                                                                                                                              | Keep legacy's `EditData`-only server check. A data-collector could validate or publish by POSTing.                                                      |
| Q3  | Move the status-aware authorization check into the use-case transaction (6l/6n limitation) | Out of scope; keep as a follow-up. Optimistic `updatedAt` already makes concurrent transitions safe.                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Fold in a `FOR SHARE` design, which touches edit, delete and every transition.                                                                          |
| Q4  | Validate-and-publish from `SUBMITTED`                                                      | `validate` + `alsoPublish`, one write and one "published" email (D2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Widen `publish()` to `SUBMITTED`, or make two calls (non-atomic, two emails).                                                                           |
| Q5  | Comment rules                                                                              | Required (trimmed non-empty) for both return kinds, at most 500 characters, enforced server-side before any write. Legacy enforced it client-side and server-side after the status write.                                                                                                                                                                                                                                                                                                                                                                | Non-empty only, no length cap.                                                                                                                          |
| Q6  | Where the return comment is kept                                                           | In the workflow audit row's `newValues` (D4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Legacy table, `workflow_history`, or email only.                                                                                                        |
| Q7  | Return assignees on the server                                                             | Filter posted ids to the tenant list; refuse `submit-return` when none remain (legacy's dialog requires at least one; its server emails any id).                                                                                                                                                                                                                                                                                                                                                                                                         | Trust the client, as legacy does.                                                                                                                       |
| Q8  | "Returned by" name in the assignee email                                                   | The returner (legacy parity; fixes a CA bug).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Keep the submitter.                                                                                                                                     |
| Q9  | Confirmation copy after a return                                                           | "Returned with comments" for both returns. Legacy shows "Successfully validated" after `submit-return`, which looks like an oversight. Keep legacy's validated copy for publish.                                                                                                                                                                                                                                                                                                                                                                         | Exact legacy, including the oversight.                                                                                                                  |
| Q10 | Stale view: a reviewer who saw `SUBMITTED` returns after someone else validated            | Accept: return from `APPROVED` is now legal, and legacy has no expected-status check either.                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Post the status the page saw and refuse a mismatch with 409 (new behaviour).                                                                            |
| Q11 | Placement of new code under the no-new-files rule                                          | **Amended by the human on 2026-12-15:** two exceptions, chosen because the repo's conventions call for them. `FindReturnAssigneesUseCase` gets its own `FindReturnAssignees.ts` + `.test.ts` (one use case per file with a co-located test, as all seven siblings). The reviewer UI is one component, `HazardousEventReviewActions.tsx` + `.dom.test.tsx` (one exported component per file; the `HazardousEventDeleteButton` pattern). Everything else stays in existing files, and the detail action helpers live in `composeWorkflowAction.server.ts`. | The original plan: a second class in `FindValidatorCandidates.ts`, and dialogs exported from `HazardousEventSaveSubmitModal.tsx`.                       |
| Q12 | Legacy `hazardous_event.approval_status` is not updated by CA transitions                  | Out of scope, same as 6c; he-preview is direct-URL only until cutover. A record returned in he-preview still shows `published` to legacy screens until then.                                                                                                                                                                                                                                                                                                                                                                                             | Sync the legacy column from the CA action (a cross-cutting change, also needed for 6c).                                                                 |
| Q13 | Error messages                                                                             | Four keys (forbidden, not found, status changed, invalid request), with "Something went wrong." as the fallback.                                                                                                                                                                                                                                                                                                                                                                                                                                         | Legacy's single generic message.                                                                                                                        |
| Q14 | Publish from `APPROVED` on the detail page                                                 | No Publish button. Legacy's detail view offers only Return for a validated record. The use case's `publish` action stays available (reviewer-only) but has no UI caller.                                                                                                                                                                                                                                                                                                                                                                                 | Add a Publish button for `APPROVED` (a new feature beyond legacy).                                                                                      |

**Recorded 2026-12-15:** the human approved Q1–Q14 as recommended and accepted O1/O2 as proposed, with two amendments: Q11 as amended above, and a side-by-side behaviour validation against legacy, done by the main session in the browser (tasks.md section 12).

## Risks / Trade-offs

- [Relaxed `REVISION_REQUESTED` invariant hides a genuinely missing submitter] → Only a returned
  direct-* record can reach that shape. `submit()` sets the submitter again on resubmission, and
  the integrity report still flags it for `SUBMITTED`.
- [`GetHazardousEventByIdUseCase` loads more than the tenant check needs] → One extra read per
  reviewer action, the same cost 6c already accepts. A lighter lookup would need a new file.
- [The Validate/Publish option markup appears in both `HazardousEventSaveSubmitModal.tsx` and
  `HazardousEventReviewActions.tsx`] → Both copy legacy markup that DEF-068 will replace in one
  iteration. Extract a shared part then, not now.
- [The E2E email path has no SMTP] → A notify failure is tolerated and logged (existing
  behaviour). E2E asserts status and UI, and unit tests assert the email contents.

## Accepted deviations (human, 2026-12-15)

Accepted by the human 2026-12-15 — DS Dialog chrome; restyled at the HE UI upgrade (DEF-068).
These come from using the design-system `Dialog` instead of legacy's PrimeReact dialog, and are not
pixel-matched:

- title size, weight and colour; the close control; body text colour;
- dialog width, padding and bottom space; mobile width;
- submit label weight; description colour; Publish checkbox styling; option gaps;
- comment box padding, border, focus glow and width;
- the Notify user-picker's styling, including the absent "Select users" placeholder.

Fixed instead of accepted: the disabled comment box now looks disabled (legacy `.p-disabled`
opacity 0.6, `disabled:opacity-60`).

### Accepted by the human 2026-12-16 (review round 2)

- **S1 trade-off:** the logger-failed `console.error` fallback logs only the error's name, losing
  its message and stack, so no query parameters (the comment included) can leak.
- **N4:** a 409 close keeps the entered draft, as an Escape close does.
- **N2:** the duplicated detail fixture (DOM test) and `postAs`-style request (route test) stay;
  sharing them would need a new test helper file.
- **F14 colour syntax:** accepted as `outline-(--color-dts-input-border-hover)`, then replaced
  by the named `outline-dts-input-border-hover` utility in the classes-only cleanup (tasks.md
  11.14). Both generate the same CSS.
- **Escape order:** with the Notify list showing, the first Escape closes only the list, and a
  second closes the dialog. Legacy's first Escape closes the dialog. This is the D9 item 4 design.
- **Double-click guard:** a pick within 500 ms of the click that opened the list is ignored. A
  deliberate pick that fast is also ignored, which is a rare case.

- **F12:** after a refused keyboard submit, focus lands on `<body>`. Legacy does the same.
- **F15:** the comment box and the Notify input show focus only by a border-colour change. That is
  the design-system shared text-input focus style, a design-system follow-up, not this change.
- **`submit-reject` on `APPROVED`/`PUBLISHED`:** the action accepts it with no assignees, so nobody
  is emailed for a record that was validated directly. The UI never sends it there (only the
  Validate or Return dialog posts it, and only on `SUBMITTED`).

## Test quality (tasks.md 10.1)

Stryker's instrumenter (bundled `@babel/generator` 8 against the repo's `@babel/parser` 7) crashes
on three of the eight in-scope files. These are tooling limits, not test gaps, and they get no new
deferred-register entry.

- `EmailNotificationAdapter.server.ts` crashes on the `UserLookup` interface's method signature.
  That is `DEF-041` itself.
- `composeWorkflowAction.server.ts` and `requestAuthorizationGuards.server.ts` crash on
  function-type members of parameter types. That is the same root cause with a different trigger
  node.

Those three files were checked by hand against their tests.

## Migration Plan

No schema or data migration. Rollback is reverting the change. Rows returned while it was live
are valid `REVISION_REQUESTED` rows (possibly with no submitter), which the old invariant would
refuse to load. Revert the entity and script relaxation only together with a repair of those rows.

## Open Questions

- **O1.** Gate 9 decides whether to keep legacy's missing space in the counter ("0/500characters").
  The recommendation is to keep parity unless the reviewer flags it.
- **O2.** Gate 9 decides whether HE's top-center `ToastRegion` is accepted against legacy's
  top-right toast on this page. HE's list page already uses top-center.
