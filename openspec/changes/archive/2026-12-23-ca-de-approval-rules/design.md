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
  exception-reason: "Two domain functions and a type-only port; no UI."
```

## Context

See proposal.md for the motivation. What shapes the design:

- **Event approval rule, two copies.**
  - Edit form: `ensureDisasterEventHasApprovedDisasterRecords`
    (`app/backend.server/services/approvalWorkflowService.ts:17-39`), called on `submit-validate`
    and `submit-publish` (`:303-309`, `:336-342`).
  - Detail page: `hasApprovedDisasterRecordsForEvent` with its check in
    `updateDisasterEventStatusService` (`app/services/disasterEventService.ts:15-35`, `:72-83`).
- **Last-approved-record rule, three copies.**
  - DR status change on the detail page: `updateDisasterRecordStatusService`
    (`app/services/disasterRecordService.ts:16-54`, `:91-116`).
  - DR delete: `deleteAllDataByDisasterRecordId` (`app/backend.server/models/disaster_record.ts:970-1018`),
    which the web delete and the API delete both call.
  - Dead copy: `disasterRecordsDeleteById` (`:847-895`). It has no production caller; only the
    orphaned `node:test` file `app/backend.server/models/disaster_record_test.ts:425` uses it.
- **Approval writes, two families.**
  - Edit form: `handleApprovalWorkflowService` writes through the form's `tx`, by id only
    (`approvalWorkflowService.ts:233-382`). Its assignment writes run on the global `dr` connection,
    outside that transaction (`:230`, `:287`, `:325`, `:360`;
    `entity_validation_assignment.ts:83`, `:94`).
  - Detail page: `processApprovalStatusActionService` calls the per-entity updaters
    (`event.ts:2207-2264`, `disaster_record.ts:647-734`) and the rejection insert
    (`entity_validation_rejection.ts:9-18`), all id-only on `dr`.
- `approvalStatus` is a `text` column with no database check (`app/utils/drizzleUtil.ts:47-61`), so
  stored values are not limited to the five legacy ones.
- `entity_validation_assignment` and `entity_validation_rejection` have no tenant column
  (`app/drizzle/schema/entityValidationAssignmentTable.ts:11-35`, `entityValidationRejectionTable.ts:11-30`).
- HE is the reference: `ConflictError` for a state of related data that forbids an operation
  (`DeleteHazardousEvent.ts:174-180`), and a `context.reason` constant as in 3c (`parentRecordAccess.ts`).

## Goals / Non-Goals

**Goals:** one home for each rule with today's exact result for every input, and a writer contract
that reproduces today's column effects per transition, tenant-scoped and on the caller's transaction.

**Non-Goals:** deciding which entry points call the rules (4e, 4f), the role and lock checks, the
adapter (5d), and any behaviour change.

## Types and functions

In `domain/EventApprovalRule.ts`:

- `type LegacyApprovalStatus = "draft" | "waiting-for-validation" | "needs-revision" | "validated" | "published"`
- `isApprovedStatus(status: string): boolean`
- `interface EventApprovalInput { readonly disasterEventId: string; readonly targetStatus: LegacyApprovalStatus; readonly linkedRecordStatuses: readonly string[] }`
- `assertEventMayBeApproved(input: EventApprovalInput): void`
- `const EVENT_REQUIRES_APPROVED_RECORD = "EVENT_REQUIRES_APPROVED_RECORD"`

In `domain/LastApprovedRecordRule.ts`:

- `interface LinkedRecordStatus { readonly id: string; readonly status: string }`
- `interface LastApprovedRecordInput { readonly disasterRecordId: string; readonly recordStatus: string; readonly linkedEventStatus: string | null; readonly linkedRecords: readonly LinkedRecordStatus[] }`
- `type RecordApprovalOperation = { readonly kind: "delete" } | { readonly kind: "status-change"; readonly targetStatus: LegacyApprovalStatus }`
- `assertNotLastApprovedRecord(input: LastApprovedRecordInput, operation: RecordApprovalOperation): void`
- `const LAST_APPROVED_RECORD = "LAST_APPROVED_RECORD"`

In `application/ports/IApprovalStateWriter.ts`:

- `type ApprovalEntityType = "disaster_event" | "disaster_records"`
- `type ApprovalTransition = "submit-for-validation" | "reset-to-draft" | "validate" | "validate-from-form" | "publish" | "return"`
- `interface IApprovalStateWriter` with the four methods in D6 and D7.

Every interface has property signatures only, except the port (D12). No Drizzle schema change. No
`fieldsDef` impact: nothing in the Form-CSV-API pipeline changes.

## Decisions

### D1. Both rules keep the result all their copies share

All copies of each rule agree on the rule itself:

| Point                                | Event approval                                                                              | Last approved record                                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Approved set                         | `validated`, `published` (`approvalWorkflowService.ts:29`, `disasterEventService.ts:26-29`) | Same, for the record, the event and the others (`disasterRecordService.ts:24,44-47,92-93`; `disaster_record.ts:972-973,983-986,1002-1005`) |
| Letter case                          | Exact: SQL `IN` / `inArray`                                                                 | Exact: `===` and `inArray`                                                                                                                 |
| Tenant                               | Only records of the caller's tenant count (`:28`, `:25`)                                    | Event and other records filtered by the caller's tenant                                                                                    |
| Event's own current status           | Not read                                                                                    | Must be approved, or the rule does not apply                                                                                               |
| Missing or other-tenant linked event | Not reached: the event is loaded first                                                      | Treated as not approved, so the rule does not apply                                                                                        |
| Moving between approved statuses     | Not relevant                                                                                | Allowed: `published` to `validated` is not "away from approval" (`disasterRecordService.ts:96-97`)                                         |

The copies differ only in how the result is delivered. These are entry-point differences, and the
presentation intents keep them:

- **Connection.** The edit-form event copy reads through the form's `tx`, after the save has synced
  its linked records (`disaster-event+/edit.$id.tsx:1771-1772`). The other copies read on `dr`,
  outside any transaction.
- **Error shape.** The edit form throws a plain `Error`, so the whole save rolls back and shows the
  raw English text as a form error (`approval-workflow.test.ts:240-262`). The detail page returns
  `{ ok: false, message: ctx.t(code) }`. The web delete returns `{ ok: false, error }`, and the API
  delete maps the text to 409 (`api+/disaster-record+/delete.$id.ts:70-76`).
- **Messages.** The record rule ends "It cannot be deleted." on delete (`disaster_record.ts:1014`)
  and "It cannot be returned for edit." on a status change (`disasterRecordService.ts:112`).

Which entry point uses which copy:

| Entry point                                           | Rule applied today                                          |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| DE edit form, `submit-validate` / `submit-publish`    | Event approval, form copy                                   |
| DE detail page, validate / publish                    | Event approval, detail copy                                 |
| DR detail page, return / reject (to `needs-revision`) | Last approved record, status copy                           |
| DR web delete and API delete                          | Last approved record, `deleteAllDataByDisasterRecordId`     |
| DR edit form, `submit-draft` / `submit-return`        | **None** (`approvalWorkflowService.ts:266-288`, `:363-383`) |
| DE / DR API and CSV writing `approvalStatus` (G23)    | None; 4a-1, 4d and 7e refuse the field                      |
| Unlinking or moving an approved record                | None (DEF-079, preserved)                                   |

The DR edit form gap is not reachable through the UI. Its two actions only matter on a locked record,
and the edit loaders refuse those (`disaster-record+/edit.$id.tsx:176`, `disaster-event+/edit.$id.tsx:1910`).
Once 7a and 7c check the lock in the action too (G15), a crafted POST is refused as well. 4f may
apply the record rule only on the detail page's return, as today, or before every DR transition away
from approval. On every path that is reachable once the action checks the lock, both give the same
result. The roadmap note says so (task 4.1).

### D2. Plain inputs, with the approved set in the domain

The rules take stored legacy status strings, exactly as `IApprovalStateReader` returns them, not
pre-computed booleans. With booleans, the approved set would live in adapter queries, and the truth
tables and mutation run would test nothing.

- **Exact match, letter case included.** `isApprovedStatus` is true only for `validated` and
  `published`, so `Validated` does not count, as in every copy today. This differs on purpose from
  3c's lock, which lower-cases before mapping: the lock and approval are different rules, and each
  keeps its own behaviour.
- **A target is one of the five legacy statuses** (decided 2026-12-23). Stored values stay `string`,
  because the column has no constraint, but the target a caller passes is `LegacyApprovalStatus`.
  A transition name such as `publish` then fails the type-check instead of skipping the event rule.
- **The record's own entry is matched ignoring letter case** (decided 2026-12-23). Routes accept ids
  in any case, and the database compares the `uuid` column case-insensitively, as today's copies do.
- **No mapping to `Status`.** `legacyApprovalStatusToStatus` lives in validation-workflow's
  application layer, which a domain file must not import. The set has two values, so a local check is
  simpler.
- **Linked records as `{ id, status }`.** The record rule ignores the entry whose id is its own
  record. A caller can then pass the event's full linked list, and one read shape serves both rules
  (D9). The event rule takes the statuses only.
- **`linkedEventStatus: null`** covers three cases: no linked event, a missing event, and another
  tenant's event. All three leave the rule inactive today.
- **Tenant is the caller's contract.** The pure functions cannot check it. The read that loads the
  inputs (D9) must return only the caller's tenant's records, as today.

**Alternative rejected:** a rule object holding repository ports. That is a use case, not a domain
rule, and 4e and 4f already own the loading.

### D3. The rules throw `ConflictError` with today's English text

Both follow 3a's `assert*` style and throw:

- `ConflictError("A validated or published disaster event must have at least one associated published or validated disaster record.", { reason: EVENT_REQUIRES_APPROVED_RECORD, disasterEventId })`;
- `ConflictError("This is the only published or validated disaster record linked to a validated or published disaster event. It cannot be deleted.", { reason: LAST_APPROVED_RECORD, disasterRecordId, operation: "delete" })`;
- the same with "It cannot be returned for edit." and `operation: "status-change"`.

Why:

- **`ConflictError`** is HE's type when the state of related data forbids an operation, and its 409
  equals what the API delete answers today.
- **Exact text** keeps the API body and the form error unchanged when 7a, 7c and 7d pass the message
  through.
- **`reason`** lets 7g map the refusal to today's `ctx.t` codes `common_err_msg.event_requires_linked_record`
  and `common_err_msg.record_requires_linked_event`, without matching on text.
- **No `i18nKey`.** That field is for the NestJS i18n catalog, HE's domain errors pass none, and the
  two `ctx.t` codes are in the legacy catalog (`locales/app/*.json`).
- **The context leaks nothing.** It has ids the caller already owns, and no tenant id.

### D4. Unlinking stays unguarded, pinned by the operation type

A pure function has no unlink path, so a runtime "unlink is allowed" test would prove nothing.
`RecordApprovalOperation` has exactly two kinds. The test file has a `@ts-expect-error` line passing
`{ kind: "unlink" }`, as 3a pins read-only fields, so adding an unlink kind fails `yarn tsc`.
The behavioural pin stays where unlinking happens: 4d (`LinkDisasterRecordUseCase`) and 4a-3 keep
today's unguarded result (DEF-079).

### D5. No REJECTED transition

`ApprovalTransition` names transitions, not statuses, and has no reject. So
`statusToLegacyApprovalStatus("REJECTED")`, which returns `""`, can never reach the status column
(the "From 3c" note, DEF-022).

### D6. One `setStatus` for DE and DR, with today's column effects

`setStatus(entityId, entityType, tenantId, transition, actingUserId, tx): Promise<void>`.

DE and DR share one method because their effects are the same. The form path is one function for
both tables (`approvalWorkflowService.ts:399-410`). The detail updaters are column-for-column copies
(`event.ts:2207-2264`, `disaster_record.ts:647-734`), and `CURRENT_TIMESTAMP` and `NOW()` are the
same value in PostgreSQL. The only difference is that DR reports zero updated rows and DE does not;
the port refuses both with `NotFoundError` (D7).

Every transition also sets `updated_at`. "Now" is the database clock, as today's `CURRENT_TIMESTAMP`
and `NOW()`, not an application `Date`, and it is one value per call. "Actor" is `actingUserId`.

| Transition              | Today                                                                       | Status                   | Submitted by / at | Validated by / at                                    | Published by / at |
| ----------------------- | --------------------------------------------------------------------------- | ------------------------ | ----------------- | ---------------------------------------------------- | ----------------- |
| `submit-for-validation` | form `submit-validation` (`approvalWorkflowService.ts:233-242`)             | `waiting-for-validation` | actor, now        | unchanged                                            | unchanged         |
| `reset-to-draft`        | form `submit-draft` (`:273-285`)                                            | `draft`                  | cleared           | cleared                                              | cleared           |
| `validate`              | detail validate (`event.ts:2226-2244`, `disaster_record.ts:676-704`)        | `validated`              | unchanged         | actor, now                                           | cleared           |
| `validate-from-form`    | form `submit-validate` (`:315-323`)                                         | `validated`              | unchanged         | actor, now                                           | unchanged         |
| `publish`               | both paths (`:348-358`; `event.ts:2246-2264`; `disaster_record.ts:706-734`) | `published`              | unchanged         | actor, now (overwritten by the publisher, preserved) | actor, now        |
| `return`                | detail return / reject (`event.ts:2207-2224`, `disaster_record.ts:647-674`) | `needs-revision`         | unchanged         | cleared                                              | cleared           |

`actingUserId` is unused by `reset-to-draft` and `return`: no column records who did them (the
rejection row does, D7). HE's `requestRevision` has the same unused argument.

The row writes that go with each transition today, which 4f calls in the same transaction (D7):

| Transition                                           | Today's row writes                                                                                                                                  |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `submit-for-validation`                              | create one assignment per validator (`approvalWorkflowService.ts:222-230`)                                                                          |
| `reset-to-draft`, `validate-from-form`, form publish | delete the entity's assignments (`:287`, `:325`, `:360`)                                                                                            |
| `validate`, detail publish                           | delete the entity's assignments (`disasterEventService.ts:95,98`, `disasterRecordService.ts:128,131`)                                               |
| `return`                                             | insert the rejection, then delete the assignments (`validationWorkflowRejectionService.ts:67-75`); today both are skipped when the comment is empty |

**Not modelled, because no live CA path can reach them:**

- the detail updaters' draft / waiting branch (`event.ts:2185-2205`, `disaster_record.ts:615-645`).
  The detail action map produces only `validated`, `published` and `needs-revision`
  (`approvalStatusWorkflowService.ts:73-78`);
- the status-only `disasterEventUpdateApprovalStatus` and `disasterRecordsUpdateApprovalStatus`,
  which have no callers.

**Decided 2026-12-23: the form's `submit-return` is not modelled.** Its effects differ from the
detail return: it sets submitted by / at to the returning user, keeps validated and published by /
at, and writes no rejection and deletes no assignment (`approvalWorkflowService.ts:374-382`). It only
runs on a validated or published record (`:125-129`), which the edit loaders refuse, so the UI cannot
reach it. Once 7a and 7c check the lock in the action before the workflow step, a crafted POST is
refused too. So it is left out, and the 4f note records that it becomes unreachable. The
0c pin `approval-workflow.test.ts:212-230` (a data-validator's form return ends in `needs-revision`)
then flips at 7a and 7c with the G15 lock, not because of this port. The rejected alternative was a
seventh transition, `return-from-form`, with the effects above.

**Decided 2026-12-23: two validate transitions.** The two paths differ only in published
by / at: the detail page clears them, the form leaves them. From the form's start states (draft,
needs-revision) they are already empty, unless a G23 write (API or CSV setting the status field) left
them set. Two transitions keep today's columns exactly. The rejected alternative was one `validate`
that clears, which would have changed those rows.

### D7. Assignments and rejections, scoped through the owning entity

- `createValidationAssignments(entityId, entityType, tenantId, assignedByUserId, validatorUserIds, tx)`:
  one row per validator id, with `assigned_by` the actor, as `approvalWorkflowService.ts:222-230`.
- `deleteValidationAssignments(entityId, entityType, tenantId, tx)`: every assignment row of the
  entity. For a record that includes rows stored with the legacy type `disaster_record`, as
  `entity_validation_assignment.ts:96-99` matches today.
- `insertRejection(entityId, entityType, tenantId, rejectedByUserId, rejectionMessage, tx)`: one row
  with the message as given, as `validationWorkflowRejectionService.ts:67-72`.

**Tenant scoping.** Neither table has a tenant column, so each method first requires the entity to
belong to `tenantId`. Otherwise it rejects with `NotFoundError` and writes nothing. That error is the
same for a missing entity and for another tenant's. `setStatus` follows the same rule.

**`ApprovalEntityType` uses the stored values** (`disaster_event`, `disaster_records`), which both
paths write today. The 5d adapter then needs no mapping for new rows, only the extra spelling on
delete.

**Invalid validator ids.** Today `entityValidationAssignmentCreate` validates the ids and, on a bad
one, writes no row and returns `{ ok: false }`, which its caller ignores. The status still changes and
the e-mail is still sent (`entity_validation_assignment.ts:78-81`, `approvalWorkflowService.ts:230`).
The port validates nothing: an id the database refuses makes the call reject, which rolls back the
caller's transaction. Only a crafted POST can send a bad id, because the picker offers real users.
4f decides whether to check the ids first; the roadmap note says so (task 4.1).

### D8. Argument order, a required `tx`, and where §10.5 closes

3e's rule for DE/DR ports is ids, then `tenantId`, then `tx` last. This port adds two details:

- the entity's type follows its id, as in HE's `findByEntity(entityId, entityType, tx?)`. The roadmap's
  `setStatus(entity, id, ...)` is corrected (task 4.1);
- the write's data (transition, actor, validators, message) goes between `tenantId` and `tx`.
  `actingUserId` is data written to a column, not a lookup key.

Every method is a write, so `tx` is required, and `tenantId` is required too. With both, the port's
part of §10.5 is closed by its contract. The types cannot enforce the transaction fully: `Tx` also
accepts the global `Dr` connection (`db.server.ts:7-11`), so each caller's spec requires its own `tx`. Each live path closes when it moves onto 4f with the 5d adapter:

| Live path                             | Today                                                               | Closes at           |
| ------------------------------------- | ------------------------------------------------------------------- | ------------------- |
| DE detail validate / publish / return | id-only updaters, rejection and assignments on `dr`                 | 7g                  |
| DR detail validate / publish / return | Same                                                                | 7g                  |
| DE edit-form workflow step            | id-only status write on `tx`; assignments on `dr`                   | 7a                  |
| DR edit-form workflow step            | Same                                                                | 7c                  |
| DE delete (validation rows)           | on `tx`, by entity id only (`disaster-event+/delete.$id.tsx:80-85`) | 7b (4c)             |
| DR delete (validation rows)           | on `tx`, by entity id only (`disaster_record.ts:1056-1065`)         | 7c web, 7d API (4e) |

The roadmap lists §10.5 (write) only under 4f and 7g, and its security table closes §10.5 at 7b,
7c and 7g. Task 4.1 adds 7a, 7c and 7d to the "Closes" lines and 7a and 7d to the table.

### D9. The reads behind the rule inputs, and the rejection delete, come with their first caller

The rules need two reads that no port has yet:

1. the statuses of the caller's tenant's records linked to an event, as `{ id, status }`;
2. the status of a record's linked event within the tenant, or `null` (D2).

Following 3a, a method arrives with the intent that first calls it (3a moved `findAll` to 4b and
`findIdByApiImportId` to 7d). So whichever of 4e and 4f is built first adds both reads to
`IApprovalStateReader`, and 5d implements them.

The delete use cases (4c, 4e) also remove rejection rows, which 3d's writer does not cover. They use
`deleteValidationAssignments`, and the first of them adds a `deleteRejections` method to this port.
This port owns the legacy approval tables, so those tables stay behind one port.

**Alternative rejected:** adding the reads now. Their exact signatures depend on how 4e and 4f load
the record and event, and nothing in 3d would call or test them.

### D10. What the writer does not check

The writer writes what it is told, within the tenant. Before calling it, 4f must check:

- **the rules:** `assertEventMayBeApproved` before `validate`, `validate-from-form` and `publish` of an
  event; `assertNotLastApprovedRecord` before a DR `return`, and before a delete (4e);
- **the role (G22):** validator or admin for detail validate / publish / return; admin for the form's
  publish (`approvalWorkflowService.ts:121-124`);
- **that the user belongs to the tenant** (`approvalWorkflowService.ts:88-98`);
- **the from-status preconditions** of the form path (`shouldProcess`, `:112-129`). The detail path
  has none today;
- **a non-empty comment** before `return`, refused before any write (approved change);
- **at least one validator** for `submit-for-validation`, and whether the ids are valid (D7).

The writer does not check the edit lock either, and nor should 4f before a transition: validating or
returning a waiting-for-validation record is how a locked record moves on. The lock guards edits,
and 7a and 7c check it before the save.

The writer does not read the current status, so it cannot enforce any of these. Putting them in the
adapter would split one decision across two layers. HE keeps them in `ProcessWorkflowAction` too.

### D11. Concurrency: last commit wins; DEF-085 is extended

- **The writer.** Each method is a plain write in the caller's transaction, with no row lock and no
  expected-status condition, as today. Of two transactions that change the same entity, the one that
  commits last sets the columns. The port spec states that guarantee and no more.
- **DEF-085** (a status change committing between a lock check and an edit): the writer adds no
  locking read and moves no check, so that race is unchanged. Its trigger names "the next change to the workflow-transition
  transactions": that is 4f, which must decide it there.
- **Check-then-write races on the rules.** Two transactions could each return one of an event's two
  approved records. Each sees the other still approved, so both pass, and the event keeps none. An event
  can likewise be validated while its only approved record is being returned. Today's copies have the
  same race, wider, because they read outside the transaction. It is the same class as DEF-085 and
  needs the same `FOR SHARE` decision, so DEF-085 was extended to cover it (decided 2026-12-23).
- **Isolation level.** These outcomes assume PostgreSQL's default, READ COMMITTED. 5d must not
  change it without revisiting them.
- **The rules.** They are pure functions with no shared state, so they need no concurrency scenario
  (as 3a D15).

### D12. Tests, and a mutation scope that avoids DEF-041

- **`EventApprovalRule.test.ts`:** the truth table of target status × linked statuses (see spec),
  plus the error's message and whole context (`toStrictEqual`).
- **`LastApprovedRecordRule.test.ts`:** the truth table of record status × event status × other
  records × operation. It covers the record's own entry being ignored, a non-approved other, a
  mixed-case status, and `published` to `validated`. Plus both messages and contexts, and the
  `@ts-expect-error` unlink pin (D4).
- **The port:** no test, as in 3b, 3c and 3e. `yarn tsc` checks its shape. Its scenarios are a
  contract on 5d, which tests them first against PGlite.
- **Mutation testing:** `test-quality-auditor` on the two rule files only. Stryker crashes on a class
  `implements` clause and on an interface method signature (DEF-041), and on a generic type-parameter
  declaration (3a D13). So neither rule file has any of the three, and the port, which is all method
  signatures, is out of scope and has no runtime code. Any further Stryker limitation is noted here,
  not registered.

### D13. Sizing: one intent

The change is two small rule files with tests and one type-only port, about 200 lines of production
code, so one reviewer can take it.

### D14. Register rows

None of these rows is assigned to 3d, and 3d changes none of them:

- **DEF-022** (no REJECTED): kept. The writer has no reject transition (D5).
- **DEF-049** (no CA validator assignment): unaffected. Assignments stay in the legacy table
  (decision 6), so the gap stays where the row places it.
- **DEF-077** (no guard on DE delete): unaffected. Neither rule covers an event delete, and 4c keeps
  the delete unguarded.
- **DEF-079** (unlink unguarded): kept, and pinned by type (D4).
- **DEF-085** (lock-check race): extended by 3d to name the rules' race; trigger unchanged, it fires at
  4f (D11).

The writer also does not check that the validators belong to the tenant. Neither does today's code
(`approvalWorkflowService.ts:222-230`), so a crafted POST can assign another tenant's user, who then
gets the e-mail. That is 4f's to decide with D10's other checks. It is reported, not fixed here.

## Risks / Trade-offs

- [A loader returns another tenant's records] → the rule cannot see it. D2 and D9 state the contract,
  and 5d tests it.
- [4f applies the record rule on the form path] → stricter than today only on paths the lock makes
  unreachable (D1), so either choice keeps behaviour.
- [`validate-from-form` looks like a duplicate] → its doc comment names the one column it keeps, so a
  reviewer does not merge it by accident.
- [The port validates no ids] → a crafted bad id fails loudly instead of being skipped. 4f decides
  (D7).

## Open Questions

None. Decided by the human on 2026-12-23:

- **D6:** keep both validate transitions, `validate` and `validate-from-form`.
- **D6:** the form's `submit-return` is not modelled; 7a and 7c refuse it through the lock (G15).
- **D11:** the rules' check-then-write race is added to DEF-085 now, not when its trigger fires.
- **4d** does not depend on 3d; the roadmap drops it from 4d's "Depends on".
- **4f** gets two notes: check that every validator belongs to the tenant (a security fix, D10), and
  decide what an unknown validator id does, since the port rejects where today's code skips it (D7).
