# process-workflow-action Specification

## Purpose

Defines the single, entity-type-agnostic use case that processes a validation-workflow
action (`submit-validation`/`validate`/`publish`/`return`) for a `WorkflowInstance`,
replacing today's two independently-duplicated generic services
(`handleApprovalWorkflowService`, `processApprovalStatusActionService`).

## Requirements

### Requirement: ProcessWorkflowActionUseCase maps the four-action command onto WorkflowInstance's real transition methods

`ProcessWorkflowActionUseCase.execute(command)` SHALL accept a
`ProcessWorkflowActionCommand` discriminated union on `action` (`'submit-validation' |
'validate' | 'publish' | 'return'`). It MUST load the `WorkflowInstance` via
`IWorkflowRepository.findByEntity(command.entityId, command.entityType)`, call the
corresponding entity transition method(s) and persist the result via
`IWorkflowRepository.update(transitioned, existing.updatedAt)`.

#### Scenario: Every action uses one internal now, the acting user, and the previously-read updatedAt

- **WHEN** `execute(command)` runs any action
- **THEN** it MUST call the corresponding entity transition method(s) with a single
  internally-computed `now = new Date()` and `userId: command.actingUserId`
- **AND** it MUST pass to `IWorkflowRepository.update(transitioned, existing.updatedAt)` the
  `updatedAt` of the instance it loaded via `findByEntity`, before any transition was applied
- **AND** it MUST return a `WorkflowInstanceDto` derived from `update()`'s resolved value

#### Scenario: REJECTED is never produced or consumed

- **WHEN** `execute(command)` processes any command
- **THEN** `action: 'reject'` and any transition producing or consuming the `REJECTED` status MUST
  NOT be supported by this use case (DEF-022)

#### Scenario: Command variants carry their action-specific fields

- **WHEN** a `ProcessWorkflowActionCommand` is constructed
- **THEN** the `{ action: "submit-validation" }` variant MUST additionally carry
  `validatorUserIds: readonly string[]`, `recordDisplayName: string`, and `recordDate: string`
- **AND** the `{ action: "return" }` variant MUST additionally carry `rejectionComments: string`
  (required, non-empty) and MAY carry `assigneeUserIds?: readonly string[]`
- **AND** the `validate`, `publish` and `return` variants MUST also carry `actingUserRole` (see
  "validate, publish and return require the data-validator or admin role")
- **AND** the `validate` variant MAY carry `alsoPublish: true` together with `alsoApprove: true`,
  which adds `publish()` to the in-memory composition (see "validate with alsoPublish composes
  validate(), approve() and publish() into one write")
- **AND** `alsoApprove` and `alsoPublish` are the only command fields that change which
  transition methods are called; the other additional fields affect only the role and comment
  checks and the notification payload `execute()` builds (see "execute() passes
  return/submit-validation command fields and the saved instance's submittedByUserId through to
  the notification payload")
- **AND** scenarios in this specification that omit `actingUserRole` or `rejectionComments` from a
  `validate`, `publish` or `return` command assume an authorized role (`data-validator` or
  `admin`) and a valid comment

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

### Requirement: An invalid transition propagates the entity's own ConflictError unmodified

`ProcessWorkflowActionUseCase` MUST NOT add its own status-guard logic. When the entity
method invoked for a given `action` throws `ConflictError` (the current status is not in
that method's `allowedFrom` set), `execute()` MUST reject with that same `ConflictError`
instance, and MUST NOT call `IWorkflowRepository.update()` or `INotificationPort.notify()`.

#### Scenario: publish from DRAFT propagates ConflictError

- **GIVEN** an existing `WorkflowInstance` with `status: "DRAFT"`
- **WHEN** `execute({ action: "publish", entityId, entityType, actingUserId })` is called
- **THEN** the returned promise SHALL reject with an instance of `ConflictError`
- **AND** `IWorkflowRepository.update` SHALL NOT have been called
- **AND** `INotificationPort.notify` SHALL NOT have been called

#### Scenario: validate from DRAFT propagates ConflictError before any approve() call is attempted

- **GIVEN** an existing `WorkflowInstance` with `status: "DRAFT"`
- **WHEN** `execute({ action: "validate", alsoApprove: true, entityId, entityType,
actingUserId })` is called
- **THEN** the returned promise SHALL reject with an instance of `ConflictError`
- **AND** `IWorkflowRepository.update` SHALL NOT have been called

### Requirement: A missing WorkflowInstance is reported as a typed not-found error, never auto-created

When `IWorkflowRepository.findByEntity` resolves `null` for the given `entityId` +
`entityType`, `execute()` MUST reject with `WorkflowInstanceNotFoundError` (extends
`NotFoundError`). It MUST NOT construct a new `WorkflowInstance` on the caller's behalf —
initializing one at `DRAFT` is a different use case's responsibility (`CreateHazardousEvent`
and its siblings), not this one's.

#### Scenario: No instance exists for the given entity

- **GIVEN** `IWorkflowRepository.findByEntity` is stubbed to resolve `null`
- **WHEN** `execute({ action: "submit-validation", entityId, entityType, actingUserId })`
  is called
- **THEN** the returned promise SHALL reject with an instance of
  `WorkflowInstanceNotFoundError`
- **AND** `IWorkflowRepository.update` SHALL NOT have been called

### Requirement: Repository update errors other than ConcurrentModificationError propagate unmodified

When `IWorkflowRepository.update()` rejects with an error that is not a
`ConcurrentModificationError`, `execute()` MUST allow the error to propagate to the
caller unmodified and MUST NOT call `INotificationPort.notify()`. `ConcurrentModificationError`
propagates the same way — see "ProcessWorkflowActionUseCase passes the previously-read
updatedAt to update(), closing the stale-write race" (Decision 6).

#### Scenario: Repository update throws a generic error

- **GIVEN** a valid command whose target transition is legal from the instance's current
  status
- **AND** `IWorkflowRepository.update` is stubbed to reject with a generic `Error`
- **WHEN** `execute(command)` is called
- **THEN** the returned promise SHALL reject with the same error instance
- **AND** `INotificationPort.notify` SHALL NOT have been called
- **AND** the same holds for any rejection that is not a `ConcurrentModificationError`, e.g. a
  generic connectivity failure, or the pre-existing identity-mismatch `ConflictError`

### Requirement: Notification is triggered exactly once per successful execute() call, and never for a failed one

After a successful `IWorkflowRepository.update()`, `execute()` MUST call
`INotificationPort.notify()` exactly once, with a payload whose `fromStatus` reflects the
status before any entity-method call in this `execute()` invocation and whose `toStatus`
reflects the status after the last one. `notify()` MUST NOT be called
when the transition failed (`ConflictError`) or when `update()` rejected, including with
`ConcurrentModificationError`.

#### Scenario: A failed transition or a rejected update() never notifies

- **WHEN** the transition failed (`ConflictError`) or `update()` rejected, including with
  `ConcurrentModificationError`
- **THEN** `notify()` MUST NOT be called
- **AND** per Decision 6 a `ConcurrentModificationError` is propagated unmodified, with no retry —
  a rejected `update()` never reaches `notify()`

#### Scenario: validate with alsoApprove false still triggers exactly one notification

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"`
- **WHEN** `execute({ action: "validate", alsoApprove: false, entityId, entityType,
actingUserId })` resolves successfully
- **THEN** `INotificationPort.notify` SHALL have been called exactly once
- **AND** the notification payload's `fromStatus` and `toStatus` SHALL both be
  `"SUBMITTED"`
- **AND** this applies even when `status` itself is unchanged (a `'validate'` action with
  `alsoApprove: false`)

#### Scenario: validate with alsoApprove true triggers exactly one notification reflecting the final status

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"`
- **WHEN** `execute({ action: "validate", alsoApprove: true, entityId, entityType,
actingUserId })` resolves successfully
- **THEN** `INotificationPort.notify` SHALL have been called exactly once
- **AND** the notification payload's `fromStatus` SHALL be `"SUBMITTED"` and `toStatus`
  SHALL be `"APPROVED"`

### Requirement: A notification-send failure does not fail an already-persisted transition

When `INotificationPort.notify()` rejects after a successful `IWorkflowRepository.update()`,
`execute()` MUST still resolve with the `WorkflowInstanceDto` derived from `update()`'s
result. The `notify()` failure MUST be logged via the injected `ILogger.warn` (not
`ILogger.error`) and MUST NOT be re-thrown. If the injected `ILogger` itself throws
while logging the swallowed failure, `execute()` MUST still resolve, falling back to a
last-resort `console.error` call.

#### Scenario: Notification port throws after a successful save

- **GIVEN** a valid command whose transition succeeds and `IWorkflowRepository.update`
  resolves normally
- **AND** `INotificationPort.notify` is stubbed to reject with a generic `Error`
- **WHEN** `execute(command)` is called
- **THEN** the returned promise SHALL resolve with a `WorkflowInstanceDto` matching the
  persisted instance
- **AND** the injected `ILogger.warn` SHALL have been called at least once with the
  notification failure
- **AND** the injected `ILogger.error` SHALL NOT have been called
- **AND** logging via `ILogger.warn`, not `ILogger.error`, reflects a swallowed, tolerated
  degradation per ADR-004's error-handling rules, not a broken system

#### Scenario: Both notify() and the injected ILogger reject/throw

- **GIVEN** a valid command whose transition succeeds
- **AND** `INotificationPort.notify` is stubbed to reject with a generic `Error`
- **AND** the injected `ILogger.warn` is stubbed to throw
- **WHEN** `execute(command)` is called
- **THEN** the returned promise SHALL still resolve with a `WorkflowInstanceDto` matching
  the persisted instance
- **AND** a last-resort `console.error` call SHALL record the notification failure
- **AND** the `console.error` fallback is last-resort because the sanctioned `ILogger` channel has
  itself failed, so no other channel exists at that point (`DEF-023`)

### Requirement: A successful execute() call logs one INFO line reflecting the actual transition

After a successful `IWorkflowRepository.update()` (and regardless of whether `notify()`
subsequently succeeds or fails), `execute()` MUST log one `ILogger.info` line carrying the
instance id, entity id/type, action, `fromStatus`, `toStatus`, and acting user id.

#### Scenario: A successful publish logs an INFO line

- **GIVEN** an existing `WorkflowInstance` with `status: "APPROVED"`
- **WHEN** `execute({ action: "publish", entityId, entityType, actingUserId })` resolves
  successfully
- **THEN** the injected `ILogger.info` SHALL have been called with
  `msg: "workflow_action.processed"`
- **AND** the logged fields SHALL reflect `fromStatus: "APPROVED"` and
  `toStatus: "PUBLISHED"`

### Requirement: The returned WorkflowInstanceDto is derived from update()'s resolved value, not the pre-update instance

`toWorkflowInstanceDto()` MUST be called with the `WorkflowInstance` resolved by
`IWorkflowRepository.update()`, never with the use case's own locally-transitioned instance,
so that any repository-side enrichment (e.g. DB-generated values) is reflected in the
returned DTO.

#### Scenario: A repository that returns an enriched instance is reflected in the DTO

- **GIVEN** `IWorkflowRepository.update` is stubbed to resolve a `WorkflowInstance` whose
  `updatedAt` differs from the instance passed into it
- **WHEN** a valid command is executed
- **THEN** the returned `WorkflowInstanceDto.updatedAt` SHALL match the `update()`-resolved
  instance's `updatedAt`, not the pre-update instance's

### Requirement: WorkflowInstanceDto shape is correct

`toWorkflowInstanceDto(instance)` SHALL return a plain object implementing
`WorkflowInstanceDto` with the field mappings from a `WorkflowInstance` entity listed in the
"toWorkflowInstanceDto field mappings" scenario.

#### Scenario: toWorkflowInstanceDto field mappings

- **GIVEN** a `WorkflowInstance` entity
- **WHEN** `toWorkflowInstanceDto(instance)` is called
- **THEN** the returned object SHALL have the following field mappings from the `WorkflowInstance`
  entity:

| `WorkflowInstanceDto` field | Source                                        |
| --------------------------- | --------------------------------------------- |
| `id`                        | `instance.id`                                 |
| `entityId`                  | `instance.entityId`                           |
| `entityType`                | `instance.entityType`                         |
| `status`                    | `instance.status`                             |
| `submittedByUserId`         | `instance.submittedByUserId`                  |
| `submittedAt`               | `instance.submittedAt?.toISOString() ?? null` |
| `validatedByUserId`         | `instance.validatedByUserId`                  |
| `validatedAt`               | `instance.validatedAt?.toISOString() ?? null` |
| `approvedByUserId`          | `instance.approvedByUserId`                   |
| `approvedAt`                | `instance.approvedAt?.toISOString() ?? null`  |
| `publishedByUserId`         | `instance.publishedByUserId`                  |
| `publishedAt`               | `instance.publishedAt?.toISOString() ?? null` |
| `createdAt`                 | `instance.createdAt.toISOString()`            |
| `updatedAt`                 | `instance.updatedAt.toISOString()`            |

#### Scenario: toWorkflowInstanceDto maps all fields correctly for a fully-attributed instance

- **GIVEN** a `WorkflowInstance` entity with `status: "PUBLISHED"` and all four
  attribution pairs set to non-null values
- **WHEN** `toWorkflowInstanceDto(instance)` is called
- **THEN** every `*At` field in the returned object SHALL equal the corresponding source
  field's `.toISOString()` value
- **AND** every `*ByUserId` field SHALL equal the corresponding source field unchanged

#### Scenario: toWorkflowInstanceDto maps null attribution timestamps as null, not as a thrown error

- **GIVEN** a `WorkflowInstance` entity with `status: "DRAFT"` and all four attribution
  pairs `null`
- **WHEN** `toWorkflowInstanceDto(instance)` is called
- **THEN** `submittedAt`, `validatedAt`, `approvedAt`, and `publishedAt` SHALL all be `null`
  in the returned object
- **AND** the call SHALL NOT throw

### Requirement: ProcessWorkflowActionUseCase passes the previously-read updatedAt to update(), closing the stale-write race

`ProcessWorkflowActionUseCase.execute()` MUST call `IWorkflowRepository.update(transitioned,
existing.updatedAt)`, where `existing` is the `WorkflowInstance` resolved by its own
`findByEntity()` call, before any transition method was applied to it. This is what allows
`update()` (per `workflow-repository-port`'s own requirements) to detect that another
writer has already persisted a change since this `execute()` call's own read.

#### Scenario: A stale caller's execute() call is rejected with ConcurrentModificationError when another caller has already persisted a change

- **GIVEN** a single `WorkflowInstance` with `status: "SUBMITTED"`, read by both caller A
  and caller B from a fake `IWorkflowRepository` whose `findByEntity` resolves that same
  pre-transition `SUBMITTED` snapshot to both
- **WHEN** caller B calls `execute({ action: "validate", alsoApprove: true, ... })` and its
  `update()` call commits first, persisting `status: "APPROVED"`
- **AND** caller A, still holding its original stale `SUBMITTED` snapshot, calls
  `execute({ action: "return", ... })` and its own `update()` call — using the same
  `expectedUpdatedAt` both callers originally read — commits after B's
- **THEN** caller A's `execute()` call MUST reject with `ConcurrentModificationError`
  (the exact error instance `update()` threw, propagated unmodified)
- **AND** the entity's persisted `status` MUST remain `"APPROVED"` (B's persisted state),
  not be overwritten by A's stale `"REVISION_REQUESTED"` attempt
- **AND** `INotificationPort.notify` MUST have fired exactly once (for B's successful
  call) — not for A's rejected one
- **AND** this closes the race a prior version of this use case left as an accepted, unfixed
  limitation
- **AND** (decided 2026-10-12, design.md Decision 6) `execute()` propagates
  `ConcurrentModificationError` unmodified — the same "propagate, don't retry" behavior as every
  other `update()` rejection (see "Repository update errors other than
  ConcurrentModificationError propagate unmodified"); no bounded-retry loop is implemented; a
  stale caller sees a hard failure and must re-read and resubmit itself

### Requirement: execute() passes return/submit-validation command fields and the saved instance's submittedByUserId through to the notification payload

After a successful `IWorkflowRepository.update()`, the `WorkflowActionNotification` built
by `execute()` MUST include `submittedByUserId` equal to the `update()`-resolved instance's
own `submittedByUserId` (never reloaded from an entity-type-specific table). For `"validate"` and
`"publish"` commands, none of the five action-specific fields (`validatorUserIds`,
`recordDisplayName`, `recordDate`, `rejectionComments`, `assigneeUserIds`) SHALL be present on the
payload.

#### Scenario: submit-validation's command fields reach the notification payload unmodified

- **GIVEN** an existing `WorkflowInstance` with `status: "DRAFT"`
- **WHEN** `execute({ action: "submit-validation", entityId, entityType, actingUserId,
validatorUserIds: ["v1", "v2"], recordDisplayName: "Flood", recordDate: "2026-10-01" })`
  resolves successfully
- **THEN** `INotificationPort.notify` SHALL have been called with a payload whose
  `validatorUserIds` is `["v1", "v2"]`, `recordDisplayName` is `"Flood"`, and `recordDate`
  is `"2026-10-01"`
- **AND** when `command.action === "submit-validation"`, the payload MUST include
  `validatorUserIds`, `recordDisplayName`, and `recordDate` copied unmodified from the command

#### Scenario: return's rejectionComments and assigneeUserIds reach the notification payload unmodified

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"` and
  `submittedByUserId: "submitter-1"`
- **WHEN** `execute({ action: "return", entityId, entityType, actingUserId,
rejectionComments: "Fix the location", assigneeUserIds: ["assignee-1", "assignee-2"] })`
  resolves successfully
- **THEN** `INotificationPort.notify` SHALL have been called with a payload whose
  `rejectionComments` is `"Fix the location"`, `assigneeUserIds` is `["assignee-1",
"assignee-2"]`, and `submittedByUserId` is `"submitter-1"`
- **AND** when `command.action === "return"`, the payload MUST include `rejectionComments` copied
  unmodified from the command, and `assigneeUserIds` copied unmodified from the command when
  present (omitted from the payload when the command omits it)

#### Scenario: return without assigneeUserIds omits the field from the notification payload

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"` and
  `submittedByUserId: "submitter-1"`
- **WHEN** `execute({ action: "return", entityId, entityType, actingUserId,
rejectionComments: "Fix the location" })` resolves successfully (no `assigneeUserIds`
  supplied)
- **THEN** `INotificationPort.notify` SHALL have been called with a payload whose
  `rejectionComments` is `"Fix the location"`, `assigneeUserIds` is `undefined`, and
  `submittedByUserId` is `"submitter-1"`

#### Scenario: validate and publish notification payloads never carry the five action-specific fields

- **GIVEN** an existing `WorkflowInstance` with `status: "APPROVED"` and
  `submittedByUserId: "submitter-2"`
- **WHEN** `execute({ action: "publish", entityId, entityType, actingUserId })` resolves
  successfully
- **THEN** `INotificationPort.notify` SHALL have been called with a payload whose
  `validatorUserIds`, `recordDisplayName`, `recordDate`, `rejectionComments`, and
  `assigneeUserIds` are all `undefined`
- **AND** `submittedByUserId` on that payload SHALL be `"submitter-2"`

### Requirement: ProcessWorkflowActionUseCase supports submit-draft, direct-validate, and direct-publish, mapped onto WorkflowInstance's new direct-transition methods

`ProcessWorkflowActionCommand`'s discriminated union gains three new `action` members:
`'submit-draft'`, `'direct-validate'`, `'direct-publish'`.
`applyTransition()`'s switch SHALL call `existing.resetToDraft(transitionParams)` for
`'submit-draft'`, `existing.directValidate(transitionParams)` for `'direct-validate'`, and
`existing.directPublish(transitionParams)` for `'direct-publish'`.

#### Scenario: Each of the three resolves to exactly one update() call

- **WHEN** `execute()` processes a `submit-draft`, `direct-validate` or `direct-publish` command
- **THEN** the transition SHALL be resolved to exactly one `IWorkflowRepository.update()` call, the
  same single-commit-boundary shape as every other action

#### Scenario: The three new commands carry the base fields plus actingUserRole

- **WHEN** a `submit-draft`, `direct-validate` or `direct-publish` command is constructed
- **THEN** `submit-draft` carries the base fields (`entityId`, `entityType`, `actingUserId`) plus
  `actingUserRole: string | undefined` — the field the use case's own role-gating check (see
  "submit-draft requires an edit-capable role") reads
- **AND** `direct-validate` and `direct-publish` each also carry
  `actingUserRole: string | undefined` — the field the use case's own admin-only authorization
  check (see "direct-validate and direct-publish require the admin role") reads
- **AND** there is no other additional payload on any of the three

#### Scenario: submit-draft calls resetToDraft from any status

- **GIVEN** an existing `WorkflowInstance` with `status: "PUBLISHED"`
- **WHEN** `execute({ action: "submit-draft", entityId, entityType, actingUserId, actingUserRole: "data-collector" })` is called
- **THEN** `IWorkflowRepository.update` SHALL be called exactly once with an instance whose
  `status` is `"DRAFT"` and every attribution pair is `null`

#### Scenario: direct-validate calls directValidate from DRAFT

- **GIVEN** an existing `WorkflowInstance` with `status: "DRAFT"`
- **WHEN** `execute({ action: "direct-validate", entityId, entityType, actingUserId, actingUserRole: "admin" })` is called
- **THEN** the persisted instance's `status` SHALL be `"APPROVED"` and `validatedByUserId` SHALL
  equal `actingUserId`

#### Scenario: direct-publish calls directPublish from REVISION_REQUESTED

- **GIVEN** an existing `WorkflowInstance` with `status: "REVISION_REQUESTED"`
- **WHEN** `execute({ action: "direct-publish", entityId, entityType, actingUserId, actingUserRole: "admin" })` is called
- **THEN** the persisted instance's `status` SHALL be `"PUBLISHED"`, `validatedByUserId` and
  `publishedByUserId` SHALL both equal `actingUserId`

#### Scenario: direct-validate from a disallowed status propagates ConflictError, same as every other action

- **GIVEN** an existing `WorkflowInstance` with `status: "SUBMITTED"`
- **WHEN** `execute({ action: "direct-validate", entityId, entityType, actingUserId, actingUserRole: "admin" })` is called
- **THEN** the returned promise SHALL reject with an instance of `ConflictError`
- **AND** `IWorkflowRepository.update` SHALL NOT have been called

### Requirement: submit-validation requires a non-empty validator list, enforced authoritatively inside ProcessWorkflowActionUseCase

`execute()` SHALL reject a `submit-validation` command whose `validatorUserIds` is empty with a
`ValidationError` (`"At least one validator must be selected for submit-validation"`), before calling
`IWorkflowRepository.findByEntity`. This is the use case's own authoritative enforcement of the
invariant, so every
caller of `execute()` gets the check, not only `hazardous-event-write-route-adapter`'s own route.

#### Scenario: submit-validation is rejected when validatorUserIds is empty

- **WHEN** `execute({ action: "submit-validation", entityId, entityType, actingUserId, validatorUserIds: [], recordDisplayName, recordDate })` is called
- **THEN** the returned promise SHALL reject with an instance of `ValidationError`
- **AND** `IWorkflowRepository.findByEntity` SHALL NOT have been called
- **AND** `IWorkflowRepository.update` SHALL NOT have been called
- **AND** `INotificationPort.notify` SHALL NOT have been called
- **AND** this enforcement was revised during implementation (SOLID review, DIP finding:
  authorization/validation is a business rule, not a presentation concern, same pattern as the
  admin-role check for direct-validate and direct-publish)
- **AND** `hazardous-event-write-route-adapter`'s own route keeps a pre-existing early
  short-circuit of the same check on its own request path (see that capability's spec) rather
  than relying on this check alone

#### Scenario: submit-validation proceeds when validatorUserIds is non-empty

- **GIVEN** an existing `WorkflowInstance` with `status: "DRAFT"`
- **WHEN** `execute({ action: "submit-validation", entityId, entityType, actingUserId, validatorUserIds: ["validator-1"], recordDisplayName, recordDate })` is called
- **THEN** `IWorkflowRepository.update` SHALL be called exactly once with the persisted instance's
  `status` equal to `"SUBMITTED"`

### Requirement: direct-validate and direct-publish require the admin role, enforced authoritatively inside ProcessWorkflowActionUseCase

`execute()` SHALL reject a `direct-validate`/`direct-publish` command whose `actingUserRole` is not
`"admin"` with an `AuthorizationError` (`"${action} requires the admin role"`), before calling
`IWorkflowRepository.findByEntity`. This is the use case's own authoritative enforcement of the
invariant, so every
caller of `execute()` gets the check, not only `hazardous-event-write-route-adapter`'s own route.

#### Scenario: direct-validate is rejected when actingUserRole is not admin

- **WHEN** `execute({ action: "direct-validate", entityId, entityType, actingUserId, actingUserRole: "data-collector" })` is called
- **THEN** the returned promise SHALL reject with an instance of `AuthorizationError`
- **AND** `IWorkflowRepository.findByEntity` SHALL NOT have been called
- **AND** this enforcement was revised during implementation (Gate 10 code-review finding,
  researched against external Clean Architecture sources: authorization is a business rule, not a
  presentation concern)
- **AND** `hazardous-event-write-route-adapter`'s own route keeps a pre-existing early
  short-circuit of the same check on its own request path (see that capability's spec) rather
  than relying on this check alone

#### Scenario: direct-publish is rejected when actingUserRole is undefined

- **WHEN** `execute({ action: "direct-publish", entityId, entityType, actingUserId, actingUserRole: undefined })` is called
- **THEN** the returned promise SHALL reject with an instance of `AuthorizationError`
- **AND** `IWorkflowRepository.findByEntity` SHALL NOT have been called

#### Scenario: direct-validate proceeds when actingUserRole is admin

- **GIVEN** an existing `WorkflowInstance` with `status: "DRAFT"`
- **WHEN** `execute({ action: "direct-validate", entityId, entityType, actingUserId, actingUserRole: "admin" })` is called
- **THEN** `IWorkflowRepository.update` SHALL be called exactly once with the persisted instance's
  `status` equal to `"APPROVED"`

### Requirement: submit-draft requires an edit-capable role, enforced authoritatively inside ProcessWorkflowActionUseCase

`execute()` SHALL reject a `submit-draft` command whose `actingUserRole` is `undefined` or
`"data-viewer"` with an `AuthorizationError` (`"submit-draft requires an edit-capable role"`), before
calling `IWorkflowRepository.findByEntity`. This is the use case's own authoritative enforcement of
the invariant (design.md Decision 26). This use case stays entity-type-agnostic and enforces only the role dimension.

#### Scenario: The role check is a generic backstop for every caller

- **WHEN** any caller invokes `execute()` with a `submit-draft` command
- **THEN** the role check is a minimal, generic backstop closing the gap left by
  `resetToDraft()`'s own `allowedFrom` accepting every status (design.md Decision 5/6), which
  means the entity provides no authorization-equivalent protection of its own for this action,
  unlike `directValidate`/`directPublish`
- **AND** it is deliberately narrower than HE's own status-aware edit-permission rule (which also
  blocks editing by record `workflowStatus`, not just by role) — that richer rule is HE-specific
  business policy and stays at the HE route/loader layer (see that capability's own spec)
- **AND** `hazardous-event-write-route-adapter`'s own route keeps a pre-existing early
  short-circuit of the same role check on its own request path (see that capability's spec)
  rather than relying on this check alone, for consistency with `direct-validate`/
  `direct-publish`'s own early check — though, unlike that pair, no role reachable through HE's
  own routes today is actually rejected by either check (HE's flat `EditData` permission already
  excludes `"data-viewer"`/`undefined` before either check runs); this requirement protects a
  future caller of `execute()` that does not sit behind an equivalent gate

#### Scenario: submit-draft is rejected when actingUserRole is data-viewer

- **WHEN** `execute({ action: "submit-draft", entityId, entityType, actingUserId, actingUserRole: "data-viewer" })` is called
- **THEN** the returned promise SHALL reject with an instance of `AuthorizationError`
- **AND** `IWorkflowRepository.findByEntity` SHALL NOT have been called

#### Scenario: submit-draft is rejected when actingUserRole is undefined

- **WHEN** `execute({ action: "submit-draft", entityId, entityType, actingUserId, actingUserRole: undefined })` is called
- **THEN** the returned promise SHALL reject with an instance of `AuthorizationError`
- **AND** `IWorkflowRepository.findByEntity` SHALL NOT have been called

#### Scenario: submit-draft proceeds for any edit-capable role

- **GIVEN** an existing `WorkflowInstance` with `status: "PUBLISHED"`
- **WHEN** `execute({ action: "submit-draft", entityId, entityType, actingUserId, actingUserRole })`
  is called with `actingUserRole` equal to `"data-collector"`, `"data-validator"`, or `"admin"`
- **THEN** `IWorkflowRepository.update` SHALL be called exactly once with the persisted instance's
  `status` equal to `"DRAFT"`, for every one of the three roles

### Requirement: submit-draft, direct-validate, and direct-publish never trigger a notification

`buildNotification()` SHALL NOT be reached for `submit-draft`, `direct-validate`, or
`direct-publish` — `execute()` SHALL skip the `notificationPort.notify()` call entirely for these
three actions, after a successful `IWorkflowRepository.update()`, matching legacy's own
`handleSubmitAsDraft`/`handleSubmitAsValidated`/`handleSubmitAsPublished`, none of which call any
email function.

#### Scenario: The no-notify branch is deliberate for all three actions

- **WHEN** a `submit-draft`, `direct-validate` or `direct-publish` command succeeds
- **THEN** `execute()` SHALL skip the `notificationPort.notify()` call entirely
- **AND** this is a deliberate, explicit no-notify branch for each of the three — not an oversight
  a future reader should "fix" by wiring up a notification that was never supposed to exist

#### Scenario: A successful submit-draft does not call notify

- **GIVEN** an existing `WorkflowInstance` with `status: "APPROVED"`
- **WHEN** `execute({ action: "submit-draft", entityId, entityType, actingUserId, actingUserRole: "data-collector" })` resolves successfully
- **THEN** `INotificationPort.notify` SHALL NOT have been called

#### Scenario: A successful direct-publish does not call notify

- **GIVEN** an existing `WorkflowInstance` with `status: "DRAFT"`
- **WHEN** `execute({ action: "direct-publish", entityId, entityType, actingUserId, actingUserRole: "admin" })` resolves successfully
- **THEN** `INotificationPort.notify` SHALL NOT have been called

#### Scenario: A successful submit-draft/direct-validate/direct-publish still logs one INFO line

- **GIVEN** any of the three new actions resolves successfully
- **WHEN** `execute()` completes
- **THEN** the injected `ILogger.info` SHALL still have been called with
  `msg: "workflow_action.processed"`, reflecting the correct `fromStatus`/`toStatus` — the
  no-notify rule applies only to `INotificationPort.notify`, not to the existing structured-log
  requirement every action already has

### Requirement: An audit row is written for every processed workflow action

`ProcessWorkflowActionUseCase.execute()` SHALL write one `audit_logs` row for every one of its
seven actions (`submit-validation`/`validate`/`publish`/`return`/`submit-draft`/
`direct-validate`/`direct-publish`) after `workflowRepository.update()` resolves successfully, with the fields listed in the "Audit row fields" scenario. For a `return` command only, `newValues` SHALL also carry
`rejectionComments` exactly as the command supplied it.

#### Scenario: Audit row fields

- **WHEN** `execute()` writes the audit row for any of its seven actions
- **THEN** the row SHALL have `tableName` resolved from `command.entityType` to its legacy table
  name (`"hazardous_event"` for `"HE"`), `recordId: command.entityId`,
  `userId: command.actingUserId`, `action` the command's own action literal,
  `oldValues: { status: fromStatus }`, `newValues: { status: saved.status }`,
  `countryAccountsId: command.tenantId`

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
- **AND** this keeps the comment durably (legacy stores it in `entity_validation_rejection`; this
  change does not write that legacy table)

#### Scenario: A non-return action's audit row carries status only

- **WHEN** `execute()` succeeds for any action other than `return`
- **THEN** the audit row's `newValues` has exactly one key, `status`

#### Scenario: A failed transition writes no audit row

- **WHEN** `workflowRepository.update()` throws (e.g. `ConcurrentModificationError` or the
  entity's own `ConflictError` on an invalid transition)
- **THEN** no `audit_logs` row is written for that call

### Requirement: An audit-write failure does not block an already-succeeded transition

Mirrors the existing `notify()`-failure precedent (`DEF-023`/Decision 8): `execute()` SHALL NOT
undo or fail a transition whose own `update()` call already succeeded, even if the audit-port
write that follows it fails.

#### Scenario: `record()` rejecting still lets `execute()` resolve successfully

- **WHEN** `workflowRepository.update()` succeeds but the audit port's `record()` call rejects
- **THEN** `execute()` still resolves with the saved `WorkflowInstanceDto`, exactly as if the
  audit write had succeeded
- **AND** the failure is logged at WARN level, independent of and not suppressed by the existing
  `notify()`-failure handling

### Requirement: An unmapped entity type's audit write is skipped, not thrown

Only `"HE"` currently has a legacy table to key `audit_logs` rows against. `execute()` SHALL NOT
fail a transition solely because `command.entityType` has no mapped legacy table name
(`"DE"`/`"DR"`, until they migrate).

#### Scenario: A `DE` or `DR` transition succeeds with no audit row

- **WHEN** `execute()` is called with `command.entityType` set to `"DE"` or `"DR"` and the
  transition succeeds
- **THEN** `execute()` resolves successfully, exactly as it does today
- **AND** no `audit_logs` row is written for that call
- **AND** the skip is logged at WARN level

### Requirement: A corrupt WorkflowInstance refuses every action

`ProcessWorkflowActionUseCase.execute()` SHALL let `WorkflowInstanceCorruptedError` from
`IWorkflowRepository.findByEntity` propagate unmodified, for every action. It SHALL NOT report it as
`WorkflowInstanceNotFoundError`. The command-shape and role checks that run before the read keep
their order. This use case makes no tenant lookup, so tenant ownership stays the caller's check.

#### Scenario: Any action on a corrupt instance is refused with no side effect

- **GIVEN** `findByEntity` rejects with `WorkflowInstanceCorruptedError`
- **WHEN** `execute` is called with any of the seven actions and an authorized command
- **THEN** it MUST reject with that error
- **AND** `update`, `notify` and the audit `record` MUST NOT have been called, and no
  `workflow_action.processed` line is logged

#### Scenario: A role refusal is still reported before the read

- **WHEN** `execute` is called with `direct-publish` and a non-admin role for a corrupt instance
- **THEN** it MUST reject with `AuthorizationError`, and `findByEntity` MUST NOT have been called

#### Scenario: Two concurrent actions on a corrupt instance

- **WHEN** two `execute` calls for the same corrupt instance run at the same time
- **THEN** both MUST reject with `WorkflowInstanceCorruptedError`, and nothing is written

#### Scenario: The refusal is not logged here

- **WHEN** `execute` rejects with `WorkflowInstanceCorruptedError`
- **THEN** it MUST NOT have called any logger method; the caller that handles it logs it once

### Requirement: validate, publish and return require the data-validator or admin role, enforced authoritatively inside ProcessWorkflowActionUseCase

The `validate`, `publish` and `return` variants of `ProcessWorkflowActionCommand` SHALL carry
`actingUserRole: string | undefined`. `ProcessWorkflowActionUseCase.execute()` MUST reject the
command with `AuthorizationError` unless `actingUserRole` is `"data-validator"` or `"admin"`. The check MUST use the same predicate
(`isWorkflowActionAuthorized`) as the presentation layer's fail-fast guard, and MUST run before
`IWorkflowRepository.findByEntity`.

#### Scenario: Reviewer roles follow legacy's buttons, and submit-validation stays open to all

- **WHEN** `execute()` checks the role on any command
- **THEN** `"data-validator"` and `"admin"` are the roles legacy shows the reviewer buttons to
  (`View.tsx`)
- **AND** this is a security fix: legacy's route accepted these actions from any `EditData` role
- **AND** `submit-validation` stays available to every caller, as today
- **AND** because the check runs before `IWorkflowRepository.findByEntity`, a refused command
  reads, writes, notifies and audits nothing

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
`action: "validate"` and `toStatus: "PUBLISHED"`, then write exactly one audit row. A call with `alsoPublish: true` and `alsoApprove: false` MUST be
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
- **AND** this is legacy's "Validate and publish record" from a record waiting for validation,
  which is one status write and one "published" email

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
record title or other user-entered text.

#### Scenario: Any tolerated failure logs the error safely

- **WHEN** `notify()` or the audit write fails after a successful update, for any action
- **THEN** the error itself goes to `ILogger` as `err`, whose serializer strips a query error's
  params
- **AND** the `console.error` fallback (used when the logger itself throws) SHALL log only the
  error's name, never its message, stack or params

#### Scenario: A failed notify and audit write on a return log no comment

- **GIVEN** both `notify()` and the audit write reject
- **WHEN** `execute()` processes a `return` with a comment
- **THEN** two WARN lines SHALL be logged, carrying the entity id, action and acting user
- **AND** neither line SHALL contain the comment, nor SHALL the `console.error` fallback when the
  logger throws
