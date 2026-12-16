## MODIFIED Requirements

### Requirement: ProcessWorkflowActionUseCase maps the four-action command onto WorkflowInstance's real transition methods

`ProcessWorkflowActionUseCase.execute(command)` SHALL accept a
`ProcessWorkflowActionCommand` discriminated union on `action` (`'submit-validation' |
'validate' | 'publish' | 'return'`). It MUST load the `WorkflowInstance` via
`IWorkflowRepository.findByEntity(command.entityId, command.entityType)`, call the
corresponding entity transition method(s) with a single internally-computed `now = new
Date()` and `userId: command.actingUserId`, persist the result via
`IWorkflowRepository.update(transitioned, existing.updatedAt)` — passing the `updatedAt`
of the instance it loaded via `findByEntity`, before any transition was applied — and
return a `WorkflowInstanceDto` derived from `update()`'s resolved value. `action:
'reject'` and any transition producing or consuming the `REJECTED` status MUST NOT be
supported by this use case (DEF-022). The `{ action: "submit-validation" }` variant MUST
additionally carry `validatorUserIds: readonly string[]`, `recordDisplayName: string`, and
`recordDate: string`. The `{ action: "return" }` variant MUST additionally carry
`rejectionComments: string` (required, non-empty) and MAY carry `assigneeUserIds?: readonly
string[]`. The `validate`, `publish` and `return` variants MUST also carry `actingUserRole`
(see "validate, publish and return require the data-validator or admin role" below). The
`validate` variant MAY carry `alsoPublish: true` together with `alsoApprove: true`, which adds
`publish()` to the in-memory composition (see "validate with alsoPublish composes validate(),
approve() and publish() into one write" below); `alsoApprove` and `alsoPublish` are the only
command fields that change which transition methods are called. The other additional fields
affect only the role and comment checks and the notification payload `execute()` builds (see
"execute() passes return/submit-validation command fields and the saved instance's
submittedByUserId through to the notification payload" below). Scenarios in this specification
that omit `actingUserRole` or `rejectionComments` from a `validate`, `publish` or `return`
command assume an authorized role (`data-validator` or `admin`) and a valid comment.

#### Scenario: submit-validation calls submit() from DRAFT

- **GIVEN** an existing `WorkflowInstance` with `status: "DRAFT"`
- **WHEN** `execute({ action: "submit-validation", entityId, entityType, actingUserId,
validatorUserIds: ["validator-1"], recordDisplayName: "Flood", recordDate: "2026-10-01" })`
  is called
- **THEN** `IWorkflowRepository.update` SHALL be called exactly once with an instance whose
  `status` is `"SUBMITTED"` and `submittedByUserId` equals `actingUserId`, and
  `expectedUpdatedAt` equal to the `updatedAt` of the instance `findByEntity` resolved
- **AND** the returned `WorkflowInstanceDto.status` SHALL be `"SUBMITTED"`

#### Scenario: submit-validation calls submit() from REVISION_REQUESTED

- **GIVEN** an existing `WorkflowInstance` with `status: "REVISION_REQUESTED"`
- **WHEN** `execute({ action: "submit-validation", entityId, entityType, actingUserId,
validatorUserIds: ["validator-1"], recordDisplayName: "Flood", recordDate: "2026-10-01" })`
  is called
- **THEN** the persisted instance's `status` SHALL be `"SUBMITTED"`

#### Scenario: validate with alsoApprove false validates only, status unchanged

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"`
- **WHEN** `execute({ action: "validate", alsoApprove: false, entityId, entityType,
actingUserId })` is called
- **THEN** `IWorkflowRepository.update` SHALL be called exactly once with an instance whose
  `status` is still `"SUBMITTED"` and `validatedByUserId` equals `actingUserId`
- **AND** `approvedByUserId` on the persisted instance SHALL remain `null`

#### Scenario: validate with alsoApprove true composes validate() then approve()

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"`
- **WHEN** `execute({ action: "validate", alsoApprove: true, entityId, entityType,
actingUserId })` is called
- **THEN** `IWorkflowRepository.update` SHALL be called exactly once (not twice — the
  composition happens in memory before the single `update` call) with an instance whose
  `status` is `"APPROVED"`, `validatedByUserId` equals `actingUserId`, and
  `approvedByUserId` equals `actingUserId`
- **AND** `validatedAt` and `approvedAt` on the persisted instance SHALL be equal (both stamped
  from the same internally-computed `now`)

#### Scenario: publish calls publish() from APPROVED

- **GIVEN** an existing `WorkflowInstance` with `status: "APPROVED"`
- **WHEN** `execute({ action: "publish", entityId, entityType, actingUserId })` is called
- **THEN** the persisted instance's `status` SHALL be `"PUBLISHED"` and `publishedByUserId`
  SHALL equal `actingUserId`

#### Scenario: return calls requestRevision() from SUBMITTED

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"`
- **WHEN** `execute({ action: "return", entityId, entityType, actingUserId })` is called
- **THEN** the persisted instance's `status` SHALL be `"REVISION_REQUESTED"`

#### Scenario: return calls requestRevision() from APPROVED and PUBLISHED

- **GIVEN** an existing `WorkflowInstance` with `status` `"APPROVED"` or `"PUBLISHED"`
- **WHEN** `execute({ action: "return", entityId, entityType, actingUserId, actingUserRole:
"admin", rejectionComments: "Recheck" })` is called
- **THEN** the persisted instance's `status` SHALL be `"REVISION_REQUESTED"`

### Requirement: An audit row is written for every processed workflow action

`ProcessWorkflowActionUseCase.execute()` SHALL write one `audit_logs` row for every one of its
seven actions (`submit-validation`/`validate`/`publish`/`return`/`submit-draft`/
`direct-validate`/`direct-publish`) after `workflowRepository.update()` resolves successfully —
`tableName` resolved from `command.entityType` to its legacy table name (`"hazardous_event"` for
`"HE"`), `recordId: command.entityId`, `userId: command.actingUserId`, `action` the command's own
action literal, `oldValues: { status: fromStatus }`, `newValues: { status: saved.status }`,
`countryAccountsId: command.tenantId`. For a `return` command only, `newValues` SHALL also carry
`rejectionComments` exactly as the command supplied it, so the comment is kept durably (legacy
stores it in `entity_validation_rejection`; this change does not write that legacy table).

#### Scenario: Each of the seven actions writes its own audit row

- **WHEN** `execute()` is called with any one of the seven supported actions and the transition
  succeeds
- **THEN** exactly one `audit_logs` row is written
- **AND** its `action` equals the command's own action string, its `tableName` equals the legacy
  table name for `command.entityType`, and its `recordId` equals `command.entityId`
- **AND** its `oldValues.status` equals the instance's status before this call, and its
  `newValues.status` equals `saved.status` (the instance's status after this call resolves,
  including a `validate` call with `alsoApprove: true`, which reflects the final `APPROVED`
  status in one row, not two, and a `validate` call with `alsoPublish: true`, which reflects the
  final `PUBLISHED` status in one row, not three)

#### Scenario: A return's audit row records its comment

- **GIVEN** an existing `WorkflowInstance` with `status: "PUBLISHED"`
- **WHEN** `execute({ action: "return", actingUserRole: "data-validator", rejectionComments:
"Wrong date", assigneeUserIds: ["a1"], ... })` succeeds
- **THEN** the one `audit_logs` row written has `oldValues` equal to `{ status: "PUBLISHED" }`
  and `newValues` equal to `{ status: "REVISION_REQUESTED", rejectionComments: "Wrong date" }`

#### Scenario: A non-return action's audit row carries status only

- **WHEN** `execute()` succeeds for any action other than `return`
- **THEN** the audit row's `newValues` has exactly one key, `status`

#### Scenario: A failed transition writes no audit row

- **WHEN** `workflowRepository.update()` throws (e.g. `ConcurrentModificationError` or the
  entity's own `ConflictError` on an invalid transition)
- **THEN** no `audit_logs` row is written for that call

## ADDED Requirements

### Requirement: validate, publish and return require the data-validator or admin role, enforced authoritatively inside ProcessWorkflowActionUseCase

The `validate`, `publish` and `return` variants of `ProcessWorkflowActionCommand` SHALL carry
`actingUserRole: string | undefined`. `ProcessWorkflowActionUseCase.execute()` MUST reject the
command with `AuthorizationError` unless `actingUserRole` is `"data-validator"` or `"admin"` —
the roles legacy shows the reviewer buttons to (`View.tsx`). This is a security fix: legacy's
route accepted these actions from any `EditData` role. The check MUST use the same predicate
(`isWorkflowActionAuthorized`) as the presentation layer's fail-fast guard, and MUST run before
`IWorkflowRepository.findByEntity`, so a refused command reads, writes, notifies and audits
nothing. `submit-validation` stays available to every caller, as today.

#### Scenario: A data-collector cannot validate, publish or return

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"`
- **WHEN** `execute()` is called with `action` `"validate"` (`alsoApprove: true`), `"publish"` or
  `"return"` (non-empty comment) and `actingUserRole: "data-collector"`
- **THEN** it MUST reject with `AuthorizationError` in every case
- **AND** `findByEntity`, `update`, `notify` and the audit `record` MUST NOT have been called

#### Scenario: A data-viewer, an unknown role or no role cannot run a reviewer action

- **WHEN** `execute()` is called with `action: "return"` and `actingUserRole` equal to
  `"data-viewer"`, `"super_admin"`, `"anything-else"` or `undefined`
- **THEN** it MUST reject with `AuthorizationError` in every case, before any read

#### Scenario: A data-validator or an admin can run each reviewer action

- **GIVEN** an existing `WorkflowInstance` in the action's allowed source status
- **WHEN** `execute()` is called with `action` `"validate"`, `"publish"` or `"return"` and
  `actingUserRole` `"data-validator"` or `"admin"`
- **THEN** the transition MUST be persisted as for any other authorized call

#### Scenario: The role check is reported before a missing instance

- **GIVEN** `findByEntity` would resolve `null`
- **WHEN** `execute({ action: "validate", alsoApprove: true, actingUserRole: "data-collector",
... })` is called
- **THEN** it MUST reject with `AuthorizationError`, not `WorkflowInstanceNotFoundError`

#### Scenario: Two concurrent reviewer actions on the same snapshot — exactly one commits

- **GIVEN** a `WorkflowInstance` with `status: "SUBMITTED"` and `submittedByUserId:
"submitter-1"`, persisted once
- **WHEN** a data-validator's `execute({ action: "validate", alsoApprove: true, ... })` and an
  admin's `execute({ action: "return", rejectionComments: "Fix it", ... })` are started at the
  same time, both before either resolves, and both read the same `SUBMITTED` snapshot (a return
  that reads after a validate committed is legal from `APPROVED` and succeeds; design.md Q10)
- **THEN** exactly one call MUST resolve and the other MUST reject with
  `ConcurrentModificationError`, because its `update()` carries the `updatedAt` of a snapshot that
  is no longer current
- **AND** the persisted status MUST be the winner's target status (`APPROVED` or
  `REVISION_REQUESTED`), never a mix of both
- **AND** `notify` MUST have been called exactly once and exactly one audit row written, both
  for the winner

### Requirement: return requires a non-empty rejection comment of at most 500 characters, checked before any read

`ProcessWorkflowActionUseCase.execute()` MUST reject a `return` command with `ValidationError`
when `rejectionComments`, after trimming, is empty, or when it is longer than 500 characters
(legacy's comment box limit). The check MUST run before `findByEntity`, so a refused command
changes no status. Legacy changed the status first and only then refused the empty comment; this
order closes that gap. A valid comment MUST reach the notification and the audit row unchanged
(not trimmed).

#### Scenario: An empty or whitespace-only comment is refused with no side effect

- **WHEN** `execute()` is called with `action: "return"`, an authorized role and
  `rejectionComments` equal to `""` or `"   "`
- **THEN** it MUST reject with `ValidationError`
- **AND** `findByEntity`, `update`, `notify` and the audit `record` MUST NOT have been called

#### Scenario: A comment over 500 characters is refused

- **WHEN** `execute()` is called with `action: "return"`, an authorized role and a 501-character
  `rejectionComments`
- **THEN** it MUST reject with `ValidationError` before any read

#### Scenario: A comment of exactly 500 characters is accepted

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"`
- **WHEN** `execute()` is called with `action: "return"`, an authorized role and a 500-character
  `rejectionComments`
- **THEN** the status MUST become `REVISION_REQUESTED`

### Requirement: validate with alsoPublish composes validate(), approve() and publish() into one write

The `validate` variant SHALL accept `alsoPublish: true` together with `alsoApprove: true`. Such a
call MUST apply `validate()`, `approve()` and `publish()` to the loaded instance in memory, then
call `IWorkflowRepository.update()` exactly once, then notify exactly once with
`action: "validate"` and `toStatus: "PUBLISHED"`, then write exactly one audit row. This is
legacy's "Validate and publish record" from a record waiting for validation, which is one status
write and one "published" email. A call with `alsoPublish: true` and `alsoApprove: false` MUST be
rejected with `ValidationError` before any read.

#### Scenario: validate with alsoPublish from SUBMITTED publishes in one write

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"` and `submittedByUserId:
"submitter-1"`
- **WHEN** `execute({ action: "validate", alsoApprove: true, alsoPublish: true, actingUserRole:
"data-validator", actingUserId: "validator-1", ... })` is called
- **THEN** `update` MUST have been called exactly once, with an instance whose `status` is
  `"PUBLISHED"` and whose `validatedByUserId`, `approvedByUserId` and `publishedByUserId` all
  equal `"validator-1"`, stamped with the same `now`
- **AND** `submittedByUserId` MUST still be `"submitter-1"`
- **AND** `notify` MUST have been called exactly once with `action: "validate"`, `fromStatus:
"SUBMITTED"` and `toStatus: "PUBLISHED"`

#### Scenario: validate with alsoPublish from APPROVED propagates ConflictError

- **GIVEN** an existing `WorkflowInstance` with `status: "APPROVED"`
- **WHEN** `execute({ action: "validate", alsoApprove: true, alsoPublish: true, actingUserRole:
"admin", ... })` is called
- **THEN** it MUST reject with the entity's own `ConflictError`, and `update` and `notify` MUST
  NOT have been called

#### Scenario: alsoPublish without alsoApprove is refused

- **WHEN** `execute({ action: "validate", alsoApprove: false, alsoPublish: true, actingUserRole:
"admin", ... })` is called
- **THEN** it MUST reject with `ValidationError`, and `findByEntity` MUST NOT have been called

### Requirement: return moves an APPROVED or PUBLISHED instance to REVISION_REQUESTED

`execute({ action: "return", ... })` SHALL succeed from `SUBMITTED`, `APPROVED` and `PUBLISHED`,
the statuses `WorkflowInstance.requestRevision()` accepts, and MUST propagate the entity's own
`ConflictError` from any other status.

#### Scenario: return from PUBLISHED notifies the picked assignees

- **GIVEN** an existing `WorkflowInstance` with `status: "PUBLISHED"` and `submittedByUserId:
"submitter-1"`
- **WHEN** `execute({ action: "return", actingUserRole: "admin", actingUserId: "admin-1",
rejectionComments: "Wrong date", assigneeUserIds: ["collector-1"], ... })` is called
- **THEN** the persisted instance MUST have `status: "REVISION_REQUESTED"` and null `validated`,
  `approved` and `published` pairs
- **AND** `notify` MUST have been called exactly once with `action: "return"`, `fromStatus:
"PUBLISHED"`, `toStatus: "REVISION_REQUESTED"`, `actingUserId: "admin-1"`, `rejectionComments:
"Wrong date"` and `assigneeUserIds: ["collector-1"]`

#### Scenario: return from APPROVED reached by direct-validate succeeds with no submitter

- **GIVEN** an existing `WorkflowInstance` with `status: "APPROVED"` and null `submitted` pair
  (created by `direct-validate`)
- **WHEN** `execute({ action: "return", actingUserRole: "data-validator", rejectionComments:
"Recheck", assigneeUserIds: ["collector-1"], ... })` is called
- **THEN** the persisted instance MUST have `status: "REVISION_REQUESTED"` and every attribution
  pair `null`
- **AND** a later `findByEntity` for it MUST resolve the instance, not reject as corrupt

#### Scenario: return from DRAFT or REVISION_REQUESTED propagates ConflictError

- **GIVEN** an existing `WorkflowInstance` with `status` `"DRAFT"` or `"REVISION_REQUESTED"`
- **WHEN** an authorized `execute({ action: "return", rejectionComments: "x", ... })` is called
- **THEN** it MUST reject with `ConflictError`, and `update` and `notify` MUST NOT have been called

### Requirement: A tolerated notify or audit-write failure is logged without the return comment

When `notify()` or the audit write fails after a successful update, `execute()` SHALL still resolve.
The WARN line's context SHALL be an allow-list of ids and statuses, including the recipient ids
(`submittedByUserId`, and `assigneeUserIds` or `validatorUserIds`), never `rejectionComments`, the
record title or other user-entered text; the error itself goes to `ILogger` as `err`, whose serializer strips a
query error's params. The `console.error` fallback (used when the logger itself throws) SHALL log
only the error's name, never its message, stack or params.

#### Scenario: A failed notify and audit write on a return log no comment

- **GIVEN** both `notify()` and the audit write reject
- **WHEN** `execute()` processes a `return` with a comment
- **THEN** two WARN lines SHALL be logged, carrying the entity id, action and acting user
- **AND** neither line SHALL contain the comment, nor SHALL the `console.error` fallback when the
  logger throws
