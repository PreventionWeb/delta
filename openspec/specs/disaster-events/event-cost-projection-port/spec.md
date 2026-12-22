# event-cost-projection-port Specification

## Purpose

Defines how application code recomputes a disaster event's cost totals after a write to one of its
records, within one tenant and inside the transaction of that write.

## Requirements

### Requirement: recalculateForRecord recomputes the linked event's totals as today

`IEventCostProjection` in `app/domains/disaster-events/application/ports/IEventCostProjection.ts`
MUST declare `recalculateForRecord(disasterRecordId: string, tenantId: string, tx: Tx): Promise<void>`.
For a record of `tenantId` linked to an event, an implementation MUST write that event's four `*_calc`
cost totals with the values `updateTotalsUsingDisasterRecordId` writes for the same data, reading
through `tx`.

#### Scenario: The record belongs to the tenant and is linked to an event

- **GIVEN** a disaster record of tenant A linked to event E, with damages, disruption and sector
  relations
- **WHEN** `recalculateForRecord(recordId, tenantA, tx)` is called
- **THEN** E's repair, replacement, rehabilitation and recovery totals MUST equal the values
  `updateTotalsUsingDisasterRecordId(tx, recordId)` writes for the same data
- **AND** every record linked to E MUST count, whatever its approval status (DEF-073, preserved)

#### Scenario: Reading inside the caller's transaction

- **GIVEN** an open transaction `tx` that has added a damages row to the record, or linked the record
  to event E, and has not committed
- **WHEN** `recalculateForRecord(recordId, tenantA, tx)` is called
- **THEN** E's totals MUST include that uncommitted change

#### Scenario: The tenant and the transaction cannot be left out

- **WHEN** a caller calls `recalculateForRecord` without a `tenantId` or without a `tx`
- **THEN** type-checking MUST report an error

### Requirement: A record with no linked event writes nothing

When the record belongs to `tenantId` but has no linked event, as read through `tx`, an implementation
of `IEventCostProjection.recalculateForRecord` MUST resolve without writing any event's totals.

#### Scenario: The record is not linked

- **GIVEN** a disaster record of tenant A with no linked event
- **WHEN** `recalculateForRecord(recordId, tenantA, tx)` is called
- **THEN** it MUST resolve
- **AND** no `disaster_event` row MUST change

#### Scenario: The record was unlinked inside the caller's transaction

- **GIVEN** a record linked to event E, and an open transaction `tx` that has cleared the link
- **WHEN** `recalculateForRecord(recordId, tenantA, tx)` is called
- **THEN** it MUST resolve
- **AND** E's totals MUST stay as they were (DEF-072, preserved)

### Requirement: A missing record and another tenant's record are not found

An implementation of `IEventCostProjection.recalculateForRecord` MUST reject with `NotFoundError`
when no record with that id belongs to `tenantId`, and MUST then write no event's totals. The error
MUST be the same as `IDisasterRecordRepository.findById` gives for the same id and tenant.

#### Scenario: The record does not exist

- **WHEN** `recalculateForRecord(unknownId, tenantA, tx)` is called
- **THEN** it MUST reject with `NotFoundError`
- **AND** no `disaster_event` row MUST change

#### Scenario: The record belongs to another tenant

- **GIVEN** a disaster record of tenant B linked to event F
- **WHEN** `recalculateForRecord(recordId, tenantA, tx)` is called
- **THEN** it MUST reject with the same `NotFoundError` as for an id that does not exist
- **AND** F's totals MUST NOT change

#### Scenario: The stored record has no tenant

- **GIVEN** a stored disaster record with no tenant
- **WHEN** `recalculateForRecord(recordId, tenantA, tx)` is called
- **THEN** it MUST reject with `NotFoundError`
- **AND** no `disaster_event` row MUST change

### Requirement: Failures surface and roll back with the caller's write

An implementation of `IEventCostProjection.recalculateForRecord` MUST reject when any read or write
of the recalculation fails, and MUST NOT resolve after a failed recalculation. Its writes MUST commit
or roll back with `tx`.

#### Scenario: The recalculation fails

- **GIVEN** a read or write of the recalculation fails
- **WHEN** `recalculateForRecord(recordId, tenantA, tx)` is called
- **THEN** it MUST reject
- **AND** it MUST NOT resolve as if the totals were written

#### Scenario: The caller's transaction rolls back

- **GIVEN** `recalculateForRecord(recordId, tenantA, tx)` has resolved
- **WHEN** the transaction `tx` rolls back
- **THEN** the event's totals MUST be the values they had before `tx` began

### Requirement: Concurrent recalculations are not serialized

Concurrent calls of `IEventCostProjection.recalculateForRecord` for the same event MUST each compute
the totals from what their own `tx` can read. The port does not serialize them, so the call that
commits last sets the stored totals. This is today's behaviour, preserved.

#### Scenario: Two transactions recalculate the same event at the same time

- **GIVEN** transactions T1 and T2 that each add a damages row to a different record linked to event
  E, and each call `recalculateForRecord` for their own record before either commits
- **WHEN** both commit
- **THEN** both calls MUST resolve
- **AND** E's stored totals MUST be those written by the call that commits last, which MAY omit the
  other transaction's row until the next recalculation of E

### Requirement: The port does not depend on a framework or the database

`IEventCostProjection.ts` MUST NOT import from any Drizzle, NestJS or React Router module. The only
infrastructure import allowed is the type-only `Tx` from `~/db.server`.

#### Scenario: Loading the port opens no database connection

- **GIVEN** a module that imports only `IEventCostProjection.ts`
- **WHEN** it is type-checked and loaded
- **THEN** type-checking MUST succeed
- **AND** `~/db.server` MUST NOT be loaded at runtime
