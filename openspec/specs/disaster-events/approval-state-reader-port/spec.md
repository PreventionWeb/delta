# approval-state-reader-port Specification

## Purpose

Defines how application code reads a disaster record's approval status within one tenant, without
depending on where or how that status is stored.

## Requirements

### Requirement: getRecordApprovalStatus returns the stored legacy status

`IApprovalStateReader` in
`app/domains/disaster-events/application/ports/IApprovalStateReader.ts` MUST declare
`getRecordApprovalStatus(recordId: string, tenantId: string, tx?: Tx): Promise<string>`. An
implementation MUST return the stored value unchanged, and MUST read through `tx` when one is given.

#### Scenario: The record belongs to the tenant

- **GIVEN** a disaster record of tenant A whose stored status is `Published`
- **WHEN** `getRecordApprovalStatus(recordId, tenantA)` is called
- **THEN** it MUST resolve `Published`, with its letter case unchanged

#### Scenario: Reading inside the caller's transaction

- **GIVEN** an open transaction `tx` that has changed the record's status but has not committed
- **WHEN** `getRecordApprovalStatus(recordId, tenantA, tx)` is called
- **THEN** it MUST resolve the uncommitted status

### Requirement: A record with no readable status is not found

An implementation of `IApprovalStateReader.getRecordApprovalStatus` MUST reject with `NotFoundError`
when no record with that id belongs to `tenantId`. It MUST NOT resolve `null`, `undefined` or a
default status. The error MUST be the same for a missing record and for another tenant's record.

#### Scenario: The record does not exist

- **WHEN** `getRecordApprovalStatus(unknownId, tenantA)` is called
- **THEN** it MUST reject with `NotFoundError`

#### Scenario: The record belongs to another tenant

- **GIVEN** a disaster record that belongs to tenant B
- **WHEN** `getRecordApprovalStatus(recordId, tenantA)` is called
- **THEN** it MUST reject with the same `NotFoundError` as for an id that does not exist

### Requirement: The port does not depend on a framework or the database

`IApprovalStateReader.ts` MUST NOT import from any Drizzle, NestJS or React Router module. The only
infrastructure import allowed is the type-only `Tx` from `~/db.server`.

#### Scenario: Loading the port opens no database connection

- **GIVEN** a module that imports only `IApprovalStateReader.ts`
- **WHEN** it is type-checked and loaded
- **THEN** type-checking MUST succeed
- **AND** `~/db.server` MUST NOT be loaded at runtime
