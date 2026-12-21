# Proposal

## Why

Every Disaster Record child slice (damages, losses, disruption and the rest) must first load its
parent record inside the caller's tenant. The `disaster-events` context has no domain type for that
record and no port to load it, so roadmap intent 3c (parent-record checks) cannot start.

This is DE/DR roadmap intent **3b**, the first of Phase 3. It also settles the entity and port
conventions before the much larger `DisasterEvent` entity (3a).

## What Changes

- Add the `DisasterRecord` entity with three read-only fields: `id`, `tenantId` and
  `disasterEventId` (nullable), built only through `DisasterRecord.rehydrate()`.
- Add the `IDisasterRecordRepository` port with one method, `findById(id, tenantId, tx?)`. It throws
  the same `NotFoundError` for a missing record and for another tenant's record.
- No running code uses either file yet, so application behaviour does not change.

Not in this change:

- the remaining `disaster_records` columns, `create()`, save, list and delete (4d, 4e);
- approval status, which is read through 3c's approval-state port;
- the Drizzle adapter, DI token and module (5b);
- any route, API, CSV or UI change.

## Capabilities

### New Capabilities

- `disaster-events/disaster-record-entity`: the `DisasterRecord` aggregate root, limited to its
  identity, tenant and linked disaster event.
- `disaster-events/disaster-record-repository-port`: the contract for loading a `DisasterRecord`
  within one tenant.

### Modified Capabilities

None.

## Impact

**Files**

| File                                                                               | Reason                              |
| ---------------------------------------------------------------------------------- | ----------------------------------- |
| `app/domains/disaster-events/domain/DisasterRecord.ts` (new)                       | The entity                          |
| `app/domains/disaster-events/domain/DisasterRecord.test.ts` (new)                  | Its unit tests, co-located as in HE |
| `app/domains/disaster-events/application/ports/IDisasterRecordRepository.ts` (new) | The port                            |
| `app/domains/disaster-events/domain/.gitkeep` (removed)                            | The folder now has real files       |
| `app/domains/disaster-events/application/ports/.gitkeep` (removed)                 | The folder now has a real file      |

The DE/DR roadmap is also updated: 3b marked done, and short notes added to 3a, 3c and 5b.

**Database migration:** none, and no schema change.

**Test approach:** unit tests only, run by `yarn test:run2`. No database, DOM or E2E test.

**Security (multi-tenancy):** security-sensitive, because the port defines how a record is scoped to
a tenant. This change only states that contract. Nothing here queries a database, so the scoping
itself is not proven until 5b tests the adapter with PGlite.
