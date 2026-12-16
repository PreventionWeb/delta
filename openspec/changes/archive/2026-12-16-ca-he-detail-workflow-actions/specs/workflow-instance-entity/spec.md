## MODIFIED Requirements

### Requirement: WorkflowInstance construction via validated factory

The `WorkflowInstance` domain entity in
`app/domains/validation-workflow/domain/WorkflowInstance.ts` SHALL only be instantiated
through a static `WorkflowInstance.create(props)` factory. The constructor MUST be
inaccessible to callers outside the class.

The factory MUST first validate that `entityId` is present: `null`, `undefined`, or a
string that is empty or contains only whitespace after `.trim()` MUST cause the factory
to throw `ValidationError` (from `app/shared/errors/`) with a message that references the
`entityId` field (matching `HazardousEvent.create()`'s convention: literally `entityId
must not be empty`). This check MUST run before every other validation in `create()` —
including the `entityType`/`status` enum checks below — so that an `entityId` presence
failure is always reported as an `entityId` error, never masked by a different field's
error when multiple fields are simultaneously invalid.

The same check MUST also reject any `entityId` value that is not a string and not
`null`/`undefined` — e.g. a number, object, or boolean — by throwing `ValidationError`
from the identical check. It MUST NOT allow an internal `.trim()` call to throw a raw
`TypeError` when a non-string value is passed.

The factory MUST validate that `entityType` is one of `'HE'`, `'DE'`, `'DR'` and that
`status` is one of `DRAFT`, `SUBMITTED`, `REVISION_REQUESTED`, `APPROVED`, `REJECTED`,
`PUBLISHED`, and MUST throw `ValidationError` if either is not a member of its enum.

The factory MUST also validate that `createdAt` and `updatedAt` are each a valid `Date`
instance — not merely `instanceof Date`, but also not representing an invalid date (e.g.
`new Date("garbage")`, which is `instanceof Date` but has `NaN` for `getTime()`).
`ValidationError` on either field being invalid.

The same validity check MUST also apply to each of the four attribution timestamps
(`submittedAt`, `validatedAt`, `approvedAt`, `publishedAt`), each only when it is non-null
(they are nullable). `ValidationError` on any of them being a non-null but invalid `Date`.

The factory MUST also validate cross-field consistency: each of the four attribution pairs
(`submittedByUserId`/`submittedAt`, `validatedByUserId`/`validatedAt`,
`approvedByUserId`/`approvedAt`, `publishedByUserId`/`publishedAt`) MUST be jointly `null`
or jointly set — never split — and, except when `status` is `REJECTED` (unvalidated — no
transition targets it yet), the pairs required set or required null for the given
`status` MUST be satisfied, per the following table (relaxed for `APPROVED`/`PUBLISHED` as
a necessary consequence of `directValidate`/`directPublish`, below — not an independent
relaxation; relaxed for `REVISION_REQUESTED` because `requestRevision()` may now return an
`APPROVED`/`PUBLISHED` instance that `directValidate`/`directPublish` produced with no submitted
attribution, matching legacy, whose needs-revision write never sets a submitter):

| Status               | `REQUIRED_SET`         | `REQUIRED_NULL`                             |
| -------------------- | ---------------------- | ------------------------------------------- |
| `DRAFT`              | `[]`                   | `submitted, validated, approved, published` |
| `SUBMITTED`          | `submitted`            | `approved, published`                       |
| `REVISION_REQUESTED` | `[]`                   | `approved, published`                       |
| `APPROVED`           | `[]`                   | `published`                                 |
| `REJECTED`           | (exempt)               | (exempt)                                    |
| `PUBLISHED`          | `validated, published` | `[]`                                        |

`ValidationError` on any violation of the table above.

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

## REMOVED Requirements

### Requirement: requestRevision() transitions SUBMITTED to REVISION_REQUESTED without writing any attribution field

**Reason**: Superseded by "requestRevision() transitions SUBMITTED, APPROVED or PUBLISHED to
REVISION_REQUESTED, clearing reviewer attribution" (ADDED below). Validated and published records
must be returnable (human decision 2026-12-14), and a return clears reviewer attribution as
legacy's needs-revision write does. The old requirement's two scenarios would be false: it refused
`APPROVED`/`PUBLISHED`, and it kept a validator set by `validate()`.

**Migration**: Callers of `requestRevision()` from `SUBMITTED` keep working. A `SUBMITTED`
instance that `validate()` stamped without `approve()` now loses that validator on return, which
`submit()` already cleared on resubmission. No data migration is needed.

## ADDED Requirements

### Requirement: requestRevision() transitions SUBMITTED, APPROVED or PUBLISHED to REVISION_REQUESTED, clearing reviewer attribution

`requestRevision({ userId, now })` SHALL be callable only when `status` is `SUBMITTED`,
`APPROVED` or `PUBLISHED` (legacy lets a reviewer return a record waiting for validation, a
validated record and a published record; human decision 2026-12-14). It MUST return a new
instance with `status: 'REVISION_REQUESTED'`. It MUST set `validatedByUserId`, `validatedAt`,
`approvedByUserId`, `approvedAt`, `publishedByUserId` and `publishedAt` to `null`, matching
legacy's needs-revision write (`hazardousEventUpdateApprovalStatusNeedRevision`), which clears the
validated and published attribution whatever the prior status. It MUST NOT change
`submittedByUserId` or `submittedAt`, whether they are set or `null`. No attribution column
records who requested revision or when, so `userId` is not written. Calling it from `DRAFT`,
`REVISION_REQUESTED` or `REJECTED` MUST throw `ConflictError`.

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
