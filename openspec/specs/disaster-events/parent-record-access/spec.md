# parent-record-access Specification

## Purpose

Checks a disaster record before its child data is read or written: it must belong to the caller's
tenant and, for a write, must not be locked by its approval status. The answer is the same for web,
API and CSV callers.

## Requirements

### Requirement: A parent record is loaded only within the caller's tenant

`loadReadableParentRecord` and `loadWritableParentRecord` in
`app/domains/disaster-events/application/parentRecordAccess.ts` MUST resolve the `DisasterRecord` when
it belongs to the given tenant. They MUST reject with the port's `NotFoundError`, unchanged, when the
record is missing or belongs to another tenant.

#### Scenario: The record belongs to the tenant

- **GIVEN** a draft disaster record of tenant A
- **WHEN** either function is called with its id and tenant A
- **THEN** it MUST resolve that `DisasterRecord`

#### Scenario: The record is missing or belongs to another tenant

- **GIVEN** an id that does not exist, or the id of a tenant B record
- **WHEN** either function is called with that id and tenant A
- **THEN** it MUST reject with `NotFoundError`

#### Scenario: Another tenant's locked record looks missing

- **GIVEN** a published record of tenant B
- **WHEN** `loadWritableParentRecord` is called with its id and tenant A
- **THEN** it MUST reject with `NotFoundError`, not `AuthorizationError`
- **AND** the approval status MUST NOT be read

### Requirement: Reading ignores the approval lock

`loadReadableParentRecord` MUST resolve a record of the caller's tenant whatever its approval status.

#### Scenario: Reading a published record

- **GIVEN** a published disaster record of tenant A
- **WHEN** `loadReadableParentRecord` is called with its id and tenant A
- **THEN** it MUST resolve that `DisasterRecord`

### Requirement: Writing is refused while the record is approval-locked

`loadWritableParentRecord` MUST reject with `AuthorizationError` when the stored status, ignoring
letter case, is `waiting-for-validation`, `validated` or `published`. Any other stored value MUST NOT
lock the record.

#### Scenario: A locked status

- **GIVEN** a record of tenant A stored as `waiting-for-validation`, `validated`, `published`,
  `PUBLISHED` or `Waiting-For-Validation`
- **WHEN** `loadWritableParentRecord` is called for it
- **THEN** it MUST reject with `AuthorizationError`

#### Scenario: An editable status

- **GIVEN** a record of tenant A stored as `draft`, `needs-revision` or `Draft`
- **WHEN** `loadWritableParentRecord` is called for it
- **THEN** it MUST resolve that `DisasterRecord`

#### Scenario: An empty or unknown status does not lock, as today

- **GIVEN** a record of tenant A stored as `""`, `archived` or `" published"`
- **WHEN** `loadWritableParentRecord` is called for it
- **THEN** it MUST resolve that `DisasterRecord`

#### Scenario: The record is deleted between the two reads

- **GIVEN** a record that is deleted after it was loaded and before its status is read
- **WHEN** `loadWritableParentRecord` reads the status
- **THEN** it MUST reject with `NotFoundError`, and MUST NOT treat the record as unlocked

### Requirement: The lock refusal reveals no tenant data

The `AuthorizationError` from `loadWritableParentRecord` MUST carry the message "Record cannot be
edited in its current workflow status". Its context MUST hold only the reason `EDIT_LOCKED`, the
record id and the workflow status.

#### Scenario: Contents of the refusal

- **GIVEN** a record of tenant A stored as `validated`
- **WHEN** `loadWritableParentRecord` rejects
- **THEN** the context MUST equal `reason` `EDIT_LOCKED`, `disasterRecordId` with the given id, and
  `workflowStatus` `APPROVED`
- **AND** neither the message nor the context MUST contain the tenant id

### Requirement: Every role gets the same result as today

For every role and stored status, "the role holds `EditData` and `loadWritableParentRecord` resolves"
MUST equal "the role holds `EditData` and `canEditDataCollectionRecord(role, status)` is true".

#### Scenario: Roles that hold EditData

- **GIVEN** the role `data-collector`, `data-validator` or `admin`, and any stored status
- **WHEN** both sides are evaluated
- **THEN** they MUST be equal

#### Scenario: Roles that do not hold EditData

- **GIVEN** the role `data-viewer`, `super_admin`, an unknown role or no role, and any stored status
- **WHEN** both sides are evaluated
- **THEN** both MUST be false

### Requirement: Both checks use the caller's transaction

When a caller passes `tx`, both functions MUST pass it to every read they make.

#### Scenario: The transaction has already locked the record

- **GIVEN** an open transaction `tx` that has set the record to `waiting-for-validation` but has not
  committed
- **WHEN** `loadWritableParentRecord` is called with `tx`
- **THEN** it MUST reject with `AuthorizationError`

### Requirement: Concurrent callers are checked against the status each one reads

`loadWritableParentRecord` MUST decide on the status it reads during that call. It MUST NOT resolve
after reading a locked status. It does not stop the status from changing after the read.

#### Scenario: A write and a submission run at the same time

- **GIVEN** a draft record, caller A about to write child data, and caller B submitting the record for
  validation
- **WHEN** both run at the same time
- **THEN** if A reads the status after B commits, A MUST be refused with `AuthorizationError`
- **AND** if A reads it before B commits, A MUST be allowed, and the result is the same as A writing
  first and B submitting afterwards

#### Scenario: Two writers check the same record at the same time

- **WHEN** two callers call `loadWritableParentRecord` for the same record before either resolves
- **THEN** both MUST be refused if the record is locked, and both MUST be allowed if it is not
