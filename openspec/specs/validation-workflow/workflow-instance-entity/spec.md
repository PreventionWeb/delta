# workflow-instance-entity Specification

## Purpose

Models a single entity's (HE/DE/DR) approval-workflow status and attribution as a
framework-free domain entity, with transition methods that enforce a fixed status graph
and the publish backfill rule for validator attribution.

## Requirements

### Requirement: WorkflowInstance construction via validated factory

The `WorkflowInstance` domain entity in
`app/domains/validation-workflow/domain/WorkflowInstance.ts` SHALL only be instantiated
through a static `WorkflowInstance.create(props)` factory. The constructor MUST be
inaccessible to callers outside the class. The factory MUST check `entityId` before its other fields, including that
attribution pairs are jointly `null` or set and match the per-status table (`REJECTED` exempt),
and MUST throw `ValidationError` on any violation.

#### Scenario: Validation rule — entityId presence is checked first

- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** the factory MUST first validate that `entityId` is present: `null`, `undefined`, or a
  string that is empty or contains only whitespace after `.trim()` MUST cause the factory to throw
  `ValidationError` (from `app/shared/errors/`) with a message that references the `entityId`
  field (matching `HazardousEvent.create()`'s convention: literally
  `entityId must not be empty`)
- **AND** this check MUST run before every other validation in `create()` — including the
  `entityType`/`status` enum checks — so that an `entityId` presence failure is always reported
  as an `entityId` error, never masked by a different field's error when multiple fields are
  simultaneously invalid
- **AND** the same check MUST also reject any `entityId` value that is not a string and not
  `null`/`undefined` — e.g. a number, object, or boolean — by throwing `ValidationError` from the
  identical check
- **AND** it MUST NOT allow an internal `.trim()` call to throw a raw `TypeError` when a
  non-string value is passed

#### Scenario: Validation rule — entityType and status are enum members

- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** the factory MUST validate that `entityType` is one of `'HE'`, `'DE'`, `'DR'` and that
  `status` is one of `DRAFT`, `SUBMITTED`, `REVISION_REQUESTED`, `APPROVED`, `REJECTED`,
  `PUBLISHED`, and MUST throw `ValidationError` if either is not a member of its enum

#### Scenario: Validation rule — every Date field is a valid Date

- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** the factory MUST also validate that `createdAt` and `updatedAt` are each a valid `Date`
  instance — not merely `instanceof Date`, but also not representing an invalid date (e.g.
  `new Date("garbage")`, which is `instanceof Date` but has `NaN` for `getTime()`), with
  `ValidationError` on either field being invalid
- **AND** the same validity check MUST also apply to each of the four attribution timestamps
  (`submittedAt`, `validatedAt`, `approvedAt`, `publishedAt`), each only when it is non-null
  (they are nullable), with `ValidationError` on any of them being a non-null but invalid `Date`

#### Scenario: Validation rule — attribution pairs are whole and match the status table

- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** the factory MUST also validate cross-field consistency: each of the four attribution
  pairs (`submittedByUserId`/`submittedAt`, `validatedByUserId`/`validatedAt`,
  `approvedByUserId`/`approvedAt`, `publishedByUserId`/`publishedAt`) MUST be jointly `null` or
  jointly set — never split
- **AND** except when `status` is `REJECTED` (unvalidated — no transition targets it yet), the
  pairs required set or required null for the given `status` MUST be satisfied, per the following
  table, with `ValidationError` on any violation of the table:

| Status               | `REQUIRED_SET`         | `REQUIRED_NULL`                             |
| -------------------- | ---------------------- | ------------------------------------------- |
| `DRAFT`              | `[]`                   | `submitted, validated, approved, published` |
| `SUBMITTED`          | `submitted`            | `approved, published`                       |
| `REVISION_REQUESTED` | `[]`                   | `approved, published`                       |
| `APPROVED`           | `[]`                   | `published`                                 |
| `REJECTED`           | (exempt)               | (exempt)                                    |
| `PUBLISHED`          | `validated, published` | `[]`                                        |

- **AND** the table is relaxed for `APPROVED`/`PUBLISHED` as a necessary consequence of
  `directValidate`/`directPublish` — not an independent relaxation; and relaxed for
  `REVISION_REQUESTED` because `requestRevision()` may now return an `APPROVED`/`PUBLISHED`
  instance that `directValidate`/`directPublish` produced with no submitted attribution, matching
  legacy, whose needs-revision write never sets a submitter

#### Scenario: Happy path — fresh DRAFT instance with no attribution set

- **GIVEN** a props object with a valid `entityId`, `entityType: 'HE'`, `status: 'DRAFT'`,
  and every attribution field (`submittedByUserId`, `submittedAt`, `validatedByUserId`,
  `validatedAt`, `approvedByUserId`, `approvedAt`, `publishedByUserId`, `publishedAt`)
  `null`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST return a `WorkflowInstance` instance whose properties match the input
  exactly, without throwing

#### Scenario: Happy path — reconstitution with a subset of attribution already set

- **GIVEN** a props object with `status: 'SUBMITTED'`, `submittedByUserId`/`submittedAt`
  set to real values, and every other attribution field `null`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST return a `WorkflowInstance` instance without throwing
- **AND** the returned instance's `submittedByUserId`/`submittedAt` MUST equal the input

#### Scenario: Failure — empty-string entityId throws ValidationError

- **GIVEN** a props object where `entityId` is `""`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`
- **AND** the error message MUST reference the `entityId` field

#### Scenario: Failure — whitespace-only entityId throws ValidationError

- **GIVEN** a props object where `entityId` is `"   "` (whitespace only)
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`
- **AND** the error message MUST reference the `entityId` field

#### Scenario: Failure — null or undefined entityId throws ValidationError

- **GIVEN** a props object where `entityId` is `null` or `undefined`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError` in both cases
- **AND** the error message MUST reference the `entityId` field

#### Scenario: Failure — non-string, non-null entityId throws ValidationError, not TypeError

- **GIVEN** a props object where `entityId` is a number (e.g. `12345`) — a value that is
  neither `null`/`undefined` nor a string
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`
- **AND** the error message MUST reference the `entityId` field
- **AND** it MUST NOT throw an unhandled `TypeError` or any other non-`ValidationError`
  exception

#### Scenario: Happy path — a real entityId value passes through unchanged

- **GIVEN** a props object where `entityId` is a real UUID string (e.g.
  `"11111111-1111-1111-1111-111111111111"`)
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST NOT throw
- **AND** the returned instance's `entityId` getter MUST equal the input value exactly

#### Scenario: entityId presence is checked before entityType validity

- **GIVEN** a props object where `entityId` is `""` and `entityType` is `'XX'` (also
  invalid)
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError` whose message references `entityId`, not
  `entityType`

#### Scenario: Failure — invalid entityType throws ValidationError

- **GIVEN** a props object where `entityType` is `'XX'` (not `'HE'`, `'DE'`, or `'DR'`)
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`
- **AND** the error message MUST reference the `entityType` field

#### Scenario: Failure — invalid status throws ValidationError

- **GIVEN** a props object where `status` is `'IN_REVIEW'` (not a member of the status
  enum)
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`
- **AND** the error message MUST reference the `status` field

#### Scenario: Failure — a split attribution pair throws ValidationError

- **GIVEN** a props object where `validatedByUserId` is set but `validatedAt` is `null`
  (or vice versa for any of the four pairs)
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`

#### Scenario: Failure — a status missing its required attribution throws ValidationError

- **GIVEN** a props object with `status: 'SUBMITTED'` and `submittedByUserId`/
  `submittedAt` both `null`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`

#### Scenario: Failure — a status with attribution it must not have throws ValidationError

- **GIVEN** a props object with `status: 'DRAFT'` and any attribution pair non-null
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`

#### Scenario: REJECTED is exempt from status-required-attribution validation

- **GIVEN** a props object with `status: 'REJECTED'` and any combination of attribution
  fields (each pair still jointly null or jointly set)
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST NOT throw

#### Scenario: Failure — an invalid createdAt or updatedAt throws ValidationError

- **GIVEN** a props object where `createdAt` (or `updatedAt`) is `new Date("garbage")` —
  an object that is `instanceof Date` but whose `getTime()` is `NaN`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`

#### Scenario: Failure — an invalid non-null attribution timestamp throws ValidationError

- **GIVEN** a props object where one of `submittedAt`, `validatedAt`, `approvedAt`, or
  `publishedAt` is non-null but is `new Date("garbage")` — an object that is
  `instanceof Date` but whose `getTime()` is `NaN`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError`

#### Scenario: Attribution timestamp validity is checked before pair consistency

- **GIVEN** a props object where one attribution pair's `ByUserId` field is `null` and its
  `At` field is non-null but is `new Date("garbage")` (a shape that could plausibly be
  rejected either as a split pair or as an invalid Date)
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError` whose message references that the `At` field
  must be a valid Date, not that the pair is split

#### Scenario: APPROVED with only validatedByUserId/At set no longer throws (new, direct-validate shape)

- **GIVEN** a props object with `status: 'APPROVED'`, `validatedByUserId`/`validatedAt` set
  to real values, and `submittedByUserId`/`submittedAt`/`approvedByUserId`/`approvedAt` all
  `null`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST NOT throw — this is the exact shape `directValidate()` produces from a
  true `DRAFT` origin

#### Scenario: APPROVED with the normal flow's fuller shape still does not throw (unchanged)

- **GIVEN** a props object with `status: 'APPROVED'`, `submittedByUserId`/`submittedAt` and
  `approvedByUserId`/`approvedAt` all set to real values
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST NOT throw — the relaxation is additive; the normal flow's own, stricter
  shape remains valid

#### Scenario: PUBLISHED with only validatedByUserId/At and publishedByUserId/At set no longer throws (new, direct-publish shape)

- **GIVEN** a props object with `status: 'PUBLISHED'`, `validatedByUserId`/`validatedAt` and
  `publishedByUserId`/`publishedAt` all set to real values, and
  `submittedByUserId`/`submittedAt`/`approvedByUserId`/`approvedAt` all `null`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST NOT throw — this is the exact shape `directPublish()` produces from a
  true `DRAFT` origin

#### Scenario: PUBLISHED missing validatedByUserId/At still throws (the narrowed requirement is still enforced)

- **GIVEN** a props object with `status: 'PUBLISHED'`, `publishedByUserId`/`publishedAt` set,
  and `validatedByUserId`/`validatedAt` both `null`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError` — `validated` is still required for `PUBLISHED`
  even after the relaxation; only `submitted`/`approved` were dropped from the requirement

#### Scenario: REVISION_REQUESTED with no submitted attribution no longer throws (returned direct-validate shape)

- **GIVEN** a props object with `status: 'REVISION_REQUESTED'` and every attribution pair
  (`submitted`, `validated`, `approved`, `published`) `null`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST NOT throw — this is the exact shape `requestRevision()` produces from an
  `APPROVED` instance that `directValidate()` created from a true `DRAFT` origin

#### Scenario: REVISION_REQUESTED with submitted attribution still does not throw (unchanged)

- **GIVEN** a props object with `status: 'REVISION_REQUESTED'`, `submittedByUserId`/`submittedAt`
  set, and every other attribution pair `null`
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST NOT throw — the relaxation is additive

#### Scenario: REVISION_REQUESTED with approved or published attribution still throws

- **GIVEN** a props object with `status: 'REVISION_REQUESTED'` and `approvedByUserId`/`approvedAt`
  (or `publishedByUserId`/`publishedAt`) set
- **WHEN** `WorkflowInstance.create(props)` is called
- **THEN** it MUST throw a `ValidationError` — `REQUIRED_NULL` for `REVISION_REQUESTED` is
  unchanged

### Requirement: WorkflowInstance exposes all domain properties read-only

The `WorkflowInstance` instance returned by `create()` MUST expose every column modeled
from `workflowInstanceTable` as a read-only property: `id`, `entityId`, `entityType`,
`status`, `submittedByUserId`, `submittedAt`, `validatedByUserId`, `validatedAt`,
`approvedByUserId`, `approvedAt`, `publishedByUserId`, `publishedAt`, `createdAt`,
`updatedAt`. No property MUST be mutable after construction.

#### Scenario: Construction defensively clones every incoming Date

- **WHEN** `create()` receives any `Date`/nullable-`Date` field
- **THEN** construction MUST defensively clone it before storing it (design.md Decision 2, round 3
  hardening)
- **AND** a caller mutating a `Date` object after passing it into `create()`, or reusing a single
  shared `Date` instance across a transition call and a later mutation, MUST NOT be able to change
  what the constructed (or transitioned) instance subsequently reports

#### Scenario: Properties are accessible after construction

- **GIVEN** a `WorkflowInstance` created by `WorkflowInstance.create(props)`
- **WHEN** each property is read
- **THEN** it MUST return the value that was passed in `props`

#### Scenario: Mutating a returned Date does not affect the entity's own state

- **GIVEN** a `WorkflowInstance` with a non-null `submittedAt`
- **WHEN** the caller mutates the `Date` object returned by the `submittedAt` getter
- **THEN** a subsequent read of `submittedAt` MUST still return the original, unmutated
  value
- **AND** mutating a returned `Date` MUST NOT change what the entity itself reports
- **AND** every `Date`-returning getter MUST return a distinct clone, not the entity's own
  internal `Date` instance

#### Scenario: Mutating a Date after passing it into create() does not affect the entity's state

- **GIVEN** a `Date` object passed as `submittedAt` into `WorkflowInstance.create(props)`
- **WHEN** the caller mutates that same `Date` object after the call returns
- **THEN** the entity's `submittedAt` getter MUST still return the original, unmutated
  value

#### Scenario: Mutating a shared `now` after a transition does not affect the returned instance

- **GIVEN** a `Date` object passed as `now` into a transition method (e.g. `submit()`)
- **WHEN** the caller mutates that same `Date` object after the transition returns
- **THEN** the returned instance's stamped fields (e.g. `submittedAt`, `updatedAt`) MUST
  still reflect the original, unmutated value

### Requirement: submit() transitions DRAFT or REVISION_REQUESTED to SUBMITTED and stamps submission attribution

`submit({ userId, now })` SHALL be callable only when the instance's current `status` is
`DRAFT` or `REVISION_REQUESTED`. It MUST return a new `WorkflowInstance` with `status:
'SUBMITTED'`, `submittedByUserId` set to `userId`, `submittedAt` set to `now`, and
`updatedAt` set to `now`. It MUST
NOT mutate the original instance. Calling it from any other status MUST throw
`ConflictError` (from `app/shared/errors/`) and MUST NOT change `status` or any
attribution field.

#### Scenario: Every successful submit clears validator attribution

- **WHEN** `submit({ userId, now })` succeeds from `DRAFT` or `REVISION_REQUESTED`
- **THEN** it MUST also set `validatedByUserId` and `validatedAt` to `null`, clearing any validator
  attribution left over from a prior revision cycle

#### Scenario: Happy path — submit from DRAFT

- **GIVEN** a `WorkflowInstance` with `status: 'DRAFT'`
- **WHEN** `.submit({ userId: "user-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'SUBMITTED'`,
  `submittedByUserId: "user-1"`, `submittedAt: someDate`
- **AND** the original instance's `status` MUST still be `'DRAFT'`

#### Scenario: Happy path — resubmit from REVISION_REQUESTED overwrites prior submission attribution

- **GIVEN** a `WorkflowInstance` with `status: 'REVISION_REQUESTED'` and
  `submittedByUserId`/`submittedAt` already set from an earlier submission
- **WHEN** `.submit({ userId: "user-2", now: laterDate })` is called
- **THEN** it MUST return a new instance with `status: 'SUBMITTED'`,
  `submittedByUserId: "user-2"`, `submittedAt: laterDate`

#### Scenario: Resubmit from REVISION_REQUESTED clears stale validator attribution

- **GIVEN** a `WorkflowInstance` with `status: 'REVISION_REQUESTED'` and
  `validatedByUserId`/`validatedAt` set from a validation that happened before the
  revision was requested
- **WHEN** `.submit({ userId: "user-2", now: laterDate })` is called
- **THEN** the returned instance's `validatedByUserId` and `validatedAt` MUST both be
  `null`

#### Scenario: Failure — submit from SUBMITTED throws ConflictError

- **GIVEN** a `WorkflowInstance` with `status: 'SUBMITTED'`
- **WHEN** `.submit({ userId: "user-1", now: someDate })` is called
- **THEN** it MUST throw a `ConflictError`

#### Scenario: Failure — submit from APPROVED, REJECTED, or PUBLISHED throws ConflictError

- **GIVEN** a `WorkflowInstance` with `status` equal to `'APPROVED'`, `'REJECTED'`, or
  `'PUBLISHED'`
- **WHEN** `.submit({ userId: "user-1", now: someDate })` is called
- **THEN** it MUST throw a `ConflictError` in every case

### Requirement: validate() stamps validator attribution while SUBMITTED without changing status

`validate({ userId, now })` SHALL be callable only when the instance's current `status`
is `SUBMITTED`. It MUST return a new `WorkflowInstance` with `status` unchanged
(`'SUBMITTED'`), `validatedByUserId` set to `userId`, and `validatedAt` set to `now`.
Calling it from any other status MUST throw `ConflictError` and MUST NOT change any
attribution field.

#### Scenario: Happy path — validate while SUBMITTED

- **GIVEN** a `WorkflowInstance` with `status: 'SUBMITTED'` and `validatedByUserId`/
  `validatedAt` both `null`
- **WHEN** `.validate({ userId: "validator-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'SUBMITTED'`,
  `validatedByUserId: "validator-1"`, `validatedAt: someDate`

#### Scenario: Failure — validate from DRAFT, REVISION_REQUESTED, APPROVED, REJECTED, or PUBLISHED throws ConflictError

- **GIVEN** a `WorkflowInstance` with `status` equal to any value other than `'SUBMITTED'`
- **WHEN** `.validate({ userId: "validator-1", now: someDate })` is called
- **THEN** it MUST throw a `ConflictError` in every case

### Requirement: approve() transitions from SUBMITTED and stamps approval attribution

`approve({ userId, now })` SHALL be callable only when `status` is `SUBMITTED`. It MUST
return a new instance with `status: 'APPROVED'`, `approvedByUserId` set to `userId`, and
`approvedAt` set to `now`. Calling it from any other status MUST throw `ConflictError`.

#### Scenario: No transition method produces or consumes REJECTED

- **WHEN** the `WorkflowInstance` transition methods are inspected
- **THEN** there is no `reject()` method in this change
- **AND** `REJECTED` remains a valid `status` enum
  member (construction/reconstitution accepts it), but no transition method produces or
  consumes it — it represents a distinct, not-yet-designed capability (flagging a draft as
  a likely duplicate or miscategorized entry), confirmed out of scope with the user

#### Scenario: Happy path — approve from SUBMITTED

- **GIVEN** a `WorkflowInstance` with `status: 'SUBMITTED'`
- **WHEN** `.approve({ userId: "approver-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'APPROVED'`,
  `approvedByUserId: "approver-1"`, `approvedAt: someDate`

#### Scenario: Failure — approve from DRAFT, REVISION_REQUESTED, APPROVED, REJECTED, or PUBLISHED throws ConflictError

- **GIVEN** a `WorkflowInstance` with `status` equal to any value other than `'SUBMITTED'`
- **WHEN** `.approve({ userId: "approver-1", now: someDate })` is called
- **THEN** it MUST throw a `ConflictError` in every case

### Requirement: publish() transitions APPROVED to PUBLISHED and backfills validator attribution only when empty

`publish({ userId, now })` SHALL be callable only when `status` is `APPROVED`. It MUST
return a new instance with `status: 'PUBLISHED'`, `publishedByUserId` set to `userId`,
and `publishedAt` set to `now` — unconditionally, every time. It MUST backfill validator
attribution from the publisher only when both validator fields are empty.

Calling `publish()` from any status other than `APPROVED` MUST throw `ConflictError`.

#### Scenario: Direct publish — validator fields empty get backfilled from the publisher

- **GIVEN** a `WorkflowInstance` with `status: 'APPROVED'` and `validatedByUserId`/
  `validatedAt` both `null`
- **WHEN** `.publish({ userId: "publisher-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'PUBLISHED'`,
  `publishedByUserId: "publisher-1"`, `publishedAt: someDate`,
  `validatedByUserId: "publisher-1"`, `validatedAt: someDate`
- **AND** if, at the time `publish()` is called, both `validatedByUserId` and `validatedAt` are
  `null`, the returned instance MUST have `validatedByUserId` set to `userId` and `validatedAt`
  set to `now` (direct publish, auto-marked validated)

#### Scenario: Publish after separate validation — existing validator attribution is preserved

- **GIVEN** a `WorkflowInstance` with `status: 'APPROVED'`, `validatedByUserId:
"validator-1"`, and `validatedAt: earlierDate` (set by an earlier `validate()` call)
- **WHEN** `.publish({ userId: "publisher-2", now: laterDate })` is called
- **THEN** it MUST return a new instance with `status: 'PUBLISHED'`,
  `publishedByUserId: "publisher-2"`, `publishedAt: laterDate`
- **AND** `validatedByUserId` MUST still equal `"validator-1"`
- **AND** `validatedAt` MUST still equal `earlierDate`
- **AND** if either `validatedByUserId` or `validatedAt` is already non-null, the returned
  instance's `validatedByUserId`/`validatedAt` MUST equal the original instance's values exactly,
  unchanged — an existing validator's attribution MUST NOT be overwritten by the publisher,
  regardless of whether the publisher is a different user than the validator

#### Scenario: Failure — publish from DRAFT, SUBMITTED, REVISION_REQUESTED, REJECTED, or PUBLISHED throws ConflictError

- **GIVEN** a `WorkflowInstance` with `status` equal to any value other than `'APPROVED'`
- **WHEN** `.publish({ userId: "publisher-1", now: someDate })` is called
- **THEN** it MUST throw a `ConflictError` in every case

### Requirement: Every transition method stamps updatedAt

`submit`, `validate`, `approve`, `requestRevision`, and `publish` MUST each set the
returned instance's `updatedAt` to the `now` value passed into that call.

#### Scenario: updatedAt reflects the transition's own now, not a wall-clock read

- **GIVEN** a `WorkflowInstance` in a status from which a given transition method is
  legal
- **WHEN** that transition method is called with an explicit `now`
- **THEN** the returned instance's `updatedAt` MUST equal that `now` value exactly

### Requirement: Transition methods validate the caller-supplied now

Every transition method (`submit`, `validate`, `approve`, `requestRevision`, `publish`)
MUST reject a `now` that is not a valid `Date` instance: not merely `instanceof
Date`, but also not representing an invalid date. An invalid `now` MUST throw
`ValidationError`, not `ConflictError`, and MUST throw even when the instance's current status would
also make the transition disallowed.

#### Scenario: Failure — an invalid now throws ValidationError

- **GIVEN** a `WorkflowInstance` in a status from which a given transition method is legal
- **WHEN** that transition method is called with `now` set to `new Date("garbage")` — an
  object that is `instanceof Date` but whose `getTime()` is `NaN`
- **THEN** it MUST throw a `ValidationError`
- **AND** this is the same validity check as `create()`'s (design.md Decision 9), per design.md
  Decision 5 addendum
- **AND** an invalid `now` is malformed input, not a conflict with the instance's current status

#### Scenario: An invalid now takes priority over a status conflict

- **GIVEN** a `WorkflowInstance` in a status from which a given transition method is
  disallowed
- **WHEN** that transition method is called with an invalid `now`
- **THEN** it MUST throw a `ValidationError`, not a `ConflictError`

### Requirement: ConflictError carries the attempted transition, current status, and entity identity

Every `ConflictError` thrown by a disallowed transition MUST have a `message`
identifying which transition was attempted and the status it was attempted from, and a
`context` object (per `DomainError`) equal to `{ entityId, entityType, from: <current
status>, attemptedTransition: <method name> }`.

#### Scenario: ConflictError message names the transition and status

- **GIVEN** a `WorkflowInstance` in a status from which `submit()` is disallowed
- **WHEN** `.submit(...)` is called
- **THEN** the thrown `ConflictError`'s message MUST reference both `"submit"` and the
  instance's current status

#### Scenario: ConflictError context carries entity identity and the attempted transition

- **GIVEN** a `WorkflowInstance` with a known `entityId`/`entityType`, in a status from
  which `submit()` is disallowed
- **WHEN** `.submit(...)` is called
- **THEN** the thrown `ConflictError`'s `context` MUST equal `{ entityId, entityType,
from: <the instance's current status>, attemptedTransition: "submit" }`

### Requirement: Transition methods are pure and never mutate the receiver

Every transition method (`submit`, `validate`, `approve`, `requestRevision`,
`publish`) MUST leave the `WorkflowInstance` it was called on completely unchanged and
MUST return a distinct new `WorkflowInstance` object. No transition method MUST read from
or write to any module-level variable, cache, or singleton.

#### Scenario: Original instance is unchanged after a successful transition

- **GIVEN** a `WorkflowInstance` with `status: 'DRAFT'`
- **WHEN** `.submit({ userId: "user-1", now: someDate })` is called and its result is
  discarded
- **THEN** the original instance's `status` MUST still be `'DRAFT'`
- **AND** the original instance's `submittedByUserId`/`submittedAt` MUST still be `null`

#### Scenario: Two sequential transitions from the same instance produce independent results

- **GIVEN** a single `WorkflowInstance` with `status: 'SUBMITTED'`
- **WHEN** `.approve({ userId: "a", now: d1 })` is called once, and separately
  `.requestRevision({ userId: "b", now: d2 })` is called again on the same original
  instance
- **THEN** the two results MUST be independent objects
- **AND** the `approve()` result MUST have `status: 'APPROVED'`
- **AND** the `requestRevision()` result MUST have `status: 'REVISION_REQUESTED'`
- **AND** neither call MUST have affected the other's result

### Requirement: resetToDraft() transitions any status back to DRAFT and clears every attribution pair

`resetToDraft({ userId, now })` SHALL be callable from **any** current `status` — the only
transition method with no `allowedFrom` restriction. It MUST return a new `WorkflowInstance`
with `status: 'DRAFT'` and `submittedByUserId`/`submittedAt`, `validatedByUserId`/`validatedAt`,
`approvedByUserId`/`approvedAt`, and `publishedByUserId`/`publishedAt` all `null`. It MUST NOT
mutate the original instance.

#### Scenario: resetToDraft accepts userId but never stores it

- **WHEN** `resetToDraft({ userId, now })` is called from any status
- **THEN** `userId` is accepted for `TransitionParams` signature consistency but is not stored
  anywhere (no column records who reset a record to draft, same precedent as
  `requestRevision()`'s own unused `userId`)

#### Scenario: Reset from PUBLISHED clears every attribution pair

- **GIVEN** a `WorkflowInstance` with `status: 'PUBLISHED'` and every attribution pair set to
  real values
- **WHEN** `.resetToDraft({ userId: "user-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'DRAFT'` and every one of the four
  attribution pairs `null`
- **AND** the original instance's `status` and attribution MUST be unchanged

#### Scenario: Reset is callable from every status, including DRAFT itself

- **GIVEN** a `WorkflowInstance` with `status` equal to each of `DRAFT`, `SUBMITTED`,
  `REVISION_REQUESTED`, `APPROVED`, `PUBLISHED` in turn
- **WHEN** `.resetToDraft({ userId: "user-1", now: someDate })` is called on each
- **THEN** none of the calls MUST throw `ConflictError`
- **AND** every result MUST have `status: 'DRAFT'`

### Requirement: directValidate() transitions DRAFT or REVISION_REQUESTED to APPROVED, setting only validator attribution

`directValidate({ userId, now })` SHALL be callable only when `status` is `DRAFT` or
`REVISION_REQUESTED`. It MUST return a new instance with `status: 'APPROVED'`,
`validatedByUserId` set to `userId`, and `validatedAt` set to `now`. It MUST NOT set, clear, or
otherwise change `submittedByUserId`, `submittedAt`, `approvedByUserId`, `approvedAt`,
`publishedByUserId`, or `publishedAt`. Calling it from any other status MUST throw `ConflictError`.

#### Scenario: directValidate passes every other attribution field through unchanged

- **WHEN** `directValidate({ userId, now })` succeeds
- **THEN** whatever `submittedByUserId`, `submittedAt`, `approvedByUserId`, `approvedAt`,
  `publishedByUserId` and `publishedAt` already held (typically `null` from a true `DRAFT` origin,
  or carried over non-null from a prior submit-then-revision-request cycle) MUST pass through
  unchanged

#### Scenario: Happy path — direct-validate from DRAFT

- **GIVEN** a `WorkflowInstance` with `status: 'DRAFT'` and every attribution pair `null`
- **WHEN** `.directValidate({ userId: "admin-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'APPROVED'`,
  `validatedByUserId: "admin-1"`, `validatedAt: someDate`
- **AND** `submittedByUserId`, `approvedByUserId`, and `publishedByUserId` MUST all still be
  `null` on the returned instance

#### Scenario: Happy path — direct-validate from REVISION_REQUESTED preserves carried-over submission attribution

- **GIVEN** a `WorkflowInstance` with `status: 'REVISION_REQUESTED'` and
  `submittedByUserId`/`submittedAt` already set from an earlier submission
- **WHEN** `.directValidate({ userId: "admin-1", now: someDate })` is called
- **THEN** the returned instance MUST have `status: 'APPROVED'`,
  `validatedByUserId: "admin-1"`, `validatedAt: someDate`
- **AND** `submittedByUserId`/`submittedAt` on the returned instance MUST equal the original
  instance's values, unchanged

#### Scenario: Failure — direct-validate from SUBMITTED, APPROVED, REJECTED, or PUBLISHED throws ConflictError

- **GIVEN** a `WorkflowInstance` with `status` equal to `'SUBMITTED'`, `'APPROVED'`,
  `'REJECTED'`, or `'PUBLISHED'`
- **WHEN** `.directValidate({ userId: "admin-1", now: someDate })` is called
- **THEN** it MUST throw a `ConflictError` in every case

### Requirement: directPublish() transitions DRAFT or REVISION_REQUESTED to PUBLISHED, setting only validator and publisher attribution

`directPublish({ userId, now })` SHALL be callable only when `status` is `DRAFT` or
`REVISION_REQUESTED`. It MUST return a new instance with `status: 'PUBLISHED'`,
`validatedByUserId` set to `userId`, `validatedAt` set to `now`, `publishedByUserId` set to
`userId`, and `publishedAt` set to `now`. It MUST NOT set, clear, or otherwise change
`submittedByUserId`, `submittedAt`, `approvedByUserId`, or `approvedAt`. Calling it from any
other status MUST throw `ConflictError`.

#### Scenario: Happy path — direct-publish from DRAFT

- **GIVEN** a `WorkflowInstance` with `status: 'DRAFT'` and every attribution pair `null`
- **WHEN** `.directPublish({ userId: "admin-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'PUBLISHED'`,
  `validatedByUserId: "admin-1"`, `validatedAt: someDate`, `publishedByUserId: "admin-1"`,
  `publishedAt: someDate`
- **AND** `submittedByUserId` and `approvedByUserId` MUST both still be `null`

#### Scenario: Happy path — direct-publish from REVISION_REQUESTED preserves carried-over submission attribution

- **GIVEN** a `WorkflowInstance` with `status: 'REVISION_REQUESTED'` and
  `submittedByUserId`/`submittedAt` already set
- **WHEN** `.directPublish({ userId: "admin-1", now: someDate })` is called
- **THEN** `submittedByUserId`/`submittedAt` on the returned instance MUST equal the original
  instance's values, unchanged

#### Scenario: Failure — direct-publish from SUBMITTED, APPROVED, REJECTED, or PUBLISHED throws ConflictError

- **GIVEN** a `WorkflowInstance` with `status` equal to `'SUBMITTED'`, `'APPROVED'`,
  `'REJECTED'`, or `'PUBLISHED'`
- **WHEN** `.directPublish({ userId: "admin-1", now: someDate })` is called
- **THEN** it MUST throw a `ConflictError` in every case

### Requirement: The three new transition methods stamp updatedAt, validate now, stay pure, and carry ConflictError context — same as every existing transition

`resetToDraft`, `directValidate`, and `directPublish` MUST each set the returned instance's
`updatedAt` to the `now` value passed in; MUST reject an invalid `now` with `ValidationError`
before any status-guard check; MUST leave the receiver unchanged and return a distinct new
instance; and, when disallowed from the current status, MUST throw `ConflictError` with
the standard transition `context`.

#### Scenario: A disallowed direct transition carries the standard ConflictError context

- **WHEN** `directValidate` or `directPublish` is called from a status it does not allow
- **THEN** it MUST throw `ConflictError` with `context` equal to
  `{ entityId, entityType, from: <current status>, attemptedTransition: "directValidate" | "directPublish" }`
- **AND** this is N/A for `resetToDraft`, which has no disallowed status

#### Scenario: directPublish's ConflictError context names the attempted transition

- **GIVEN** a `WorkflowInstance` with `status: 'SUBMITTED'`
- **WHEN** `.directPublish({ userId: "admin-1", now: someDate })` is called
- **THEN** the thrown `ConflictError`'s `context.attemptedTransition` MUST equal
  `"directPublish"`

#### Scenario: An invalid now is rejected before the status guard, for all three new methods

- **GIVEN** a `WorkflowInstance` in a status from which a given new method is legal
- **WHEN** that method is called with `now` set to `new Date("garbage")`
- **THEN** it MUST throw a `ValidationError`, not proceed to transition

### Requirement: requestRevision() transitions SUBMITTED, APPROVED or PUBLISHED to REVISION_REQUESTED, clearing reviewer attribution

`requestRevision({ userId, now })` SHALL be callable only when `status` is `SUBMITTED`,
`APPROVED` or `PUBLISHED`. It MUST return a new
instance with `status: 'REVISION_REQUESTED'`. It MUST set `validatedByUserId`, `validatedAt`,
`approvedByUserId`, `approvedAt`, `publishedByUserId` and `publishedAt` to `null`. It MUST NOT change
`submittedByUserId` or `submittedAt`, whether they are set or `null`. Calling it from `DRAFT`,
`REVISION_REQUESTED` or `REJECTED` MUST throw `ConflictError`.

#### Scenario: requestRevision follows legacy's needs-revision write

- **WHEN** `requestRevision({ userId, now })` succeeds from any allowed status
- **THEN** the allowed statuses follow legacy, which lets a reviewer return a record waiting for
  validation, a validated record and a published record (human decision 2026-12-14)
- **AND** clearing the reviewer attribution matches legacy's needs-revision write
  (`hazardousEventUpdateApprovalStatusNeedRevision`), which clears the validated and published
  attribution whatever the prior status
- **AND** no attribution column records who requested revision or when, so `userId` is not
  written

#### Scenario: Happy path — request revision from SUBMITTED keeps the submission and writes no new attribution

- **GIVEN** a `WorkflowInstance` with `status: 'SUBMITTED'` and `submittedByUserId`/
  `submittedAt` already set from the submission
- **WHEN** `.requestRevision({ userId: "reviewer-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'REVISION_REQUESTED'`
- **AND** `submittedByUserId`/`submittedAt` on the returned instance MUST equal the
  original instance's values, unchanged
- **AND** every other attribution field on the returned instance MUST be `null`
- **AND** no attribution field on the returned instance MUST equal `"reviewer-1"`

#### Scenario: Request revision from SUBMITTED clears a validator set by validate() without approve()

- **GIVEN** a `WorkflowInstance` with `status: 'SUBMITTED'`, `submittedByUserId`/`submittedAt` set
  and `validatedByUserId`/`validatedAt` set (from `validate()` with no `approve()`)
- **WHEN** `.requestRevision({ userId: "reviewer-1", now: someDate })` is called
- **THEN** the returned instance's `validatedByUserId`/`validatedAt` MUST be `null`
- **AND** its `submittedByUserId`/`submittedAt` MUST be unchanged

#### Scenario: Request revision from APPROVED (normal flow) clears validated and approved attribution

- **GIVEN** a `WorkflowInstance` with `status: 'APPROVED'` and the `submitted`, `validated` and
  `approved` pairs all set
- **WHEN** `.requestRevision({ userId: "reviewer-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'REVISION_REQUESTED'`
- **AND** the `validated`, `approved` and `published` pairs MUST all be `null`
- **AND** the `submitted` pair MUST equal the original instance's values

#### Scenario: Request revision from PUBLISHED clears validated, approved and published attribution

- **GIVEN** a `WorkflowInstance` with `status: 'PUBLISHED'` and the `submitted`, `validated`,
  `approved` and `published` pairs all set
- **WHEN** `.requestRevision({ userId: "reviewer-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'REVISION_REQUESTED'`
- **AND** the `validated`, `approved` and `published` pairs MUST all be `null`
- **AND** the `submitted` pair MUST equal the original instance's values

#### Scenario: Request revision of a direct-published record leaves submitted attribution null

- **GIVEN** a `WorkflowInstance` produced by `directPublish()` from `DRAFT` (`status: 'PUBLISHED'`,
  `validated` and `published` pairs set, `submitted` and `approved` pairs `null`)
- **WHEN** `.requestRevision({ userId: "reviewer-1", now: someDate })` is called
- **THEN** it MUST return a new instance with `status: 'REVISION_REQUESTED'` and every attribution
  pair `null`
- **AND** passing that instance's props to `WorkflowInstance.create()` MUST NOT throw

#### Scenario: Failure — requestRevision from DRAFT, REVISION_REQUESTED or REJECTED throws ConflictError

- **GIVEN** a `WorkflowInstance` with `status` equal to `'DRAFT'`, `'REVISION_REQUESTED'` or
  `'REJECTED'`
- **WHEN** `.requestRevision({ userId: "reviewer-1", now: someDate })` is called
- **THEN** it MUST throw a `ConflictError` in every case
- **AND** the `ConflictError` context MUST name `attemptedTransition: "requestRevision"` and the
  current status as `from`
