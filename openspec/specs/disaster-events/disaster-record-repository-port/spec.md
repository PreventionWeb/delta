# disaster-record-repository-port Specification

## Purpose

Defines how application code loads a disaster record within one tenant, without depending on the
database and without revealing whether another tenant's record exists.

## Requirements

### Requirement: The port does not depend on a framework or the database

`IDisasterRecordRepository.ts` MUST NOT import from any Drizzle, NestJS or React Router module. The
only infrastructure import allowed is the type-only `Tx` from `~/db.server`.

#### Scenario: Loading the port opens no database connection

- **GIVEN** a module that imports only `IDisasterRecordRepository.ts`
- **WHEN** it is type-checked and loaded
- **THEN** type-checking MUST succeed
- **AND** `~/db.server` MUST NOT be loaded at runtime

### Requirement: findById loads a disaster record within one tenant

`IDisasterRecordRepository` in
`app/domains/disaster-events/application/ports/IDisasterRecordRepository.ts` MUST declare
`findById(id: string, tenantId: string, tx?: Tx): Promise<DisasterRecord>`. An implementation MUST
resolve the record only when it belongs to `tenantId`, and MUST read through `tx` when one is given.

#### Scenario: The record belongs to the tenant

- **GIVEN** a disaster record that belongs to tenant A
- **WHEN** `findById(recordId, tenantA)` is called
- **THEN** it MUST resolve a `DisasterRecord` with that `id` and `tenantId`

#### Scenario: Reading inside the caller's transaction

- **GIVEN** an open transaction `tx` that has changed the record's linked disaster event but has not
  committed
- **WHEN** `findById(recordId, tenantA, tx)` is called
- **THEN** the resolved `disasterEventId` MUST be the uncommitted value

#### Scenario: The tenant cannot be left out

- **WHEN** a caller calls `findById` without a `tenantId`
- **THEN** type-checking MUST report an error

### Requirement: A missing record and another tenant's record are indistinguishable

An implementation of `IDisasterRecordRepository.findById` MUST reject with `NotFoundError` when no
record with that `id` belongs to `tenantId`. It MUST NOT resolve `null`. The error MUST NOT reveal
whether the record exists in another tenant.

#### Scenario: The record does not exist

- **WHEN** `findById(unknownId, tenantA)` is called
- **THEN** it MUST reject with `NotFoundError`

#### Scenario: The record belongs to another tenant

- **GIVEN** a disaster record that belongs to tenant B
- **WHEN** `findById(recordId, tenantA)` is called
- **THEN** it MUST reject with `NotFoundError`
- **AND** the error MUST have the same `code`, message and context fields as for an id that does not
  exist

#### Scenario: The stored record has no tenant

- **GIVEN** a stored disaster record with no tenant
- **WHEN** `findById(recordId, tenantA)` is called
- **THEN** it MUST reject with `NotFoundError`
