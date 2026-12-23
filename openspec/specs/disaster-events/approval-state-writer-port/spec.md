# approval-state-writer-port Specification

## Purpose

Defines how application code changes a disaster event's or disaster record's approval state within
one tenant, inside the caller's transaction, with the column effects today's approval actions have.

## Requirements

### Requirement: setStatus applies a named transition to one entity

`IApprovalStateWriter` in `app/domains/disaster-events/application/ports/IApprovalStateWriter.ts`
MUST declare `setStatus(entityId: string, entityType: ApprovalEntityType, tenantId: string,
transition: ApprovalTransition, actingUserId: string, tx: Tx): Promise<void>`, where
`ApprovalEntityType` is `"disaster_event" | "disaster_records"`. The effects MUST be the same for
both entity types.

#### Scenario: The tenant and the transaction cannot be left out

- **WHEN** a caller calls `setStatus` without a `tenantId` or without a `tx`
- **THEN** type-checking MUST report an error

#### Scenario: Both entity types

- **GIVEN** a disaster event and a disaster record of tenant A, each with the same approval columns
- **WHEN** the same transition is applied to each with the same `actingUserId`
- **THEN** both MUST end with the same approval column values

### Requirement: Each transition writes today's columns

`setStatus` MUST set the status, the attribution columns and `updated_at` as each scenario states,
leave every other column unchanged, and give every timestamp it sets in one call the same value.
"Actor" means `actingUserId`; "cleared" means set to null.

#### Scenario: submit-for-validation

- **WHEN** `setStatus` is called with `submit-for-validation`
- **THEN** the status MUST be `waiting-for-validation` and submitted by / at MUST be the actor and now
- **AND** validated by / at and published by / at MUST be unchanged

#### Scenario: reset-to-draft

- **WHEN** `setStatus` is called with `reset-to-draft`
- **THEN** the status MUST be `draft`
- **AND** submitted, validated and published by / at MUST all be cleared

#### Scenario: validate, from the detail page

- **WHEN** `setStatus` is called with `validate`
- **THEN** the status MUST be `validated` and validated by / at MUST be the actor and now
- **AND** published by / at MUST be cleared, and submitted by / at MUST be unchanged

#### Scenario: validate-from-form, from the edit form

- **GIVEN** an entity whose published by / at are set
- **WHEN** `setStatus` is called with `validate-from-form`
- **THEN** the status MUST be `validated` and validated by / at MUST be the actor and now
- **AND** published by / at and submitted by / at MUST be unchanged

#### Scenario: publish overwrites the validator

- **GIVEN** an entity validated earlier by user V
- **WHEN** `setStatus` is called with `publish` and actor P
- **THEN** the status MUST be `published`, and published by / at MUST be P and now
- **AND** validated by / at MUST be P and now as well (preserved)
- **AND** submitted by / at MUST be unchanged

#### Scenario: return

- **WHEN** `setStatus` is called with `return`
- **THEN** the status MUST be `needs-revision`
- **AND** validated by / at and published by / at MUST be cleared, and submitted by / at MUST be
  unchanged

### Requirement: No transition writes a rejected or empty status

`ApprovalTransition` MUST be exactly `submit-for-validation`, `reset-to-draft`, `validate`,
`validate-from-form`, `publish` and `return`. No transition MUST write `""` or any value outside the
five legacy statuses to the status column (DEF-022).

#### Scenario: A reject transition does not type-check

- **WHEN** a caller passes `"reject"` or a raw status string as the transition
- **THEN** type-checking MUST report an error

### Requirement: The writer does not judge the transition

`setStatus` MUST apply the transition whatever the entity's current status, role of the actor or
linked records. The approval rules, role checks and from-status checks are the caller's.

#### Scenario: Publishing an event with no approved record

- **GIVEN** a draft disaster event of tenant A with no linked record
- **WHEN** `setStatus(eventId, "disaster_event", tenantA, "publish", userId, tx)` is called
- **THEN** it MUST resolve and the event's status MUST be `published`

### Requirement: Validation assignments are created and deleted per entity

`createValidationAssignments(entityId, entityType, tenantId, assignedByUserId, validatorUserIds, tx)`
MUST write one assignment row per given validator, assigned by `assignedByUserId`.
`deleteValidationAssignments(entityId, entityType, tenantId, tx)` MUST delete every assignment row
of the entity and no other entity's rows, and MUST resolve when the entity has none.

#### Scenario: Two validators assigned

- **WHEN** `createValidationAssignments` is called for record R with validators U1 and U2
- **THEN** R MUST have one assignment row for U1 and one for U2, each assigned by the given user

#### Scenario: No validators

- **GIVEN** record R in tenant A
- **WHEN** `createValidationAssignments` is called for R in tenant A with an empty list
- **THEN** it MUST resolve and write no row
- **AND** for R in another tenant it MUST still reject with `NotFoundError`, because the tenant is
  checked first

#### Scenario: Deleting a record's assignments, legacy spelling included

- **GIVEN** record R with assignment rows stored as `disaster_records` and as `disaster_record`, and
  event E with its own assignment row
- **WHEN** `deleteValidationAssignments(R, "disaster_records", tenantA, tx)` is called
- **THEN** none of R's assignment rows MUST remain
- **AND** E's row MUST remain

#### Scenario: Deleting the assignments of an entity that has none

- **GIVEN** record R in tenant A with no assignment rows
- **WHEN** `deleteValidationAssignments(R, "disaster_records", tenantA, tx)` is called
- **THEN** it MUST resolve and change no row

### Requirement: A rejection is inserted with its message as given

`insertRejection(entityId, entityType, tenantId, rejectedByUserId, rejectionMessage, tx)` MUST write
one rejection row for the entity, with `rejectedByUserId` and the message unchanged.

#### Scenario: A return with a comment

- **WHEN** `insertRejection(R, "disaster_records", tenantA, V, " fix the dates ", tx)` is called
- **THEN** R MUST have one new rejection row by V with the message `" fix the dates "`

### Requirement: An entity outside the tenant is not found

Every method of `IApprovalStateWriter` MUST reject with `NotFoundError` and write nothing when no
entity of `entityType` with `entityId` belongs to `tenantId`. The error MUST be the same for a missing
entity and for another tenant's.

#### Scenario: The entity does not exist

- **WHEN** any method is called with an unknown `entityId`
- **THEN** it MUST reject with `NotFoundError`
- **AND** no status, assignment or rejection row MUST change

#### Scenario: The entity belongs to another tenant

- **GIVEN** a disaster event of tenant B
- **WHEN** any method is called for it with `tenantA`
- **THEN** it MUST reject with the same `NotFoundError` as for an unknown id
- **AND** none of the event's columns, assignments or rejections MUST change

### Requirement: Writes run in the caller's transaction and failures surface

Every method MUST write only through `tx`, so its writes commit or roll back with the caller's other
writes. A method MUST reject when its write fails, and MUST NOT resolve after a failed write.

#### Scenario: The caller's transaction rolls back

- **GIVEN** `setStatus` and `createValidationAssignments` resolved inside transaction `tx`
- **WHEN** `tx` rolls back
- **THEN** the status, attribution and assignment rows MUST be as they were before `tx` began

#### Scenario: A write fails

- **GIVEN** a validator id that the database refuses
- **WHEN** `createValidationAssignments` is called with it
- **THEN** it MUST reject

### Requirement: Concurrent transitions are not serialized

The port MUST NOT add a locking read or a condition on the current status to its writes. Of two
transactions that change the same entity, the one that commits last MUST set the columns it writes.
This is today's behaviour, preserved (DEF-085, extended by 3d).

#### Scenario: Two transitions at the same time

- **GIVEN** transaction T1 has called `setStatus` on a record with `validate` and has not committed
- **WHEN** transaction T2 calls `setStatus` on the same record with `return`, and T1 then commits
- **THEN** T2's call MUST resolve once T1 has committed, without an error
- **AND** after T2 commits, the record's status MUST be `needs-revision`

### Requirement: The port does not depend on a framework or the database

`IApprovalStateWriter.ts` MUST NOT import from any Drizzle, NestJS or React Router module. The only
infrastructure import allowed is the type-only `Tx` from `~/db.server`.

#### Scenario: Loading the port opens no database connection

- **GIVEN** a module that imports only `IApprovalStateWriter.ts`
- **WHEN** it is type-checked and loaded
- **THEN** type-checking MUST succeed
- **AND** `~/db.server` MUST NOT be loaded at runtime
