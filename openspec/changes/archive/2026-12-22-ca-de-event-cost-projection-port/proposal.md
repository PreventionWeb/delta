# Proposal

## Why

Several child writes (sector relations, damages, disruption, the record itself) recalculate the linked
disaster event's `*_calc` cost columns today. Each does it by importing
`updateTotalsUsingDisasterRecordId` from the legacy calculator. The `disaster-events` use cases that
replace them (6a-1, 6a-2, 6b-2, 6d, 4d) need a port they can call instead, inside the transaction of
their write.

This is DE/DR roadmap intent **3e**.

## What Changes

- Add the `IEventCostProjection` port with one method,
  `recalculateForRecord(disasterRecordId, tenantId, tx)`. It recomputes the cost totals of the event
  the record is linked to, inside the caller's transaction.
- A record with no linked event resolves without writing. A missing record or another tenant's record
  rejects with `NotFoundError` and writes nothing.
- No running code uses the port yet, so application behaviour does not change.

Not in this change:

- the adapter, DI token and module wiring (5b-2);
- any change to the calculator: its triggers, formulas, the `Number()` line that adds 0 (left for 9b) and
  DEF-070 to DEF-073 all stay as they are;
- any route, API, CSV or UI change.

## Capabilities

### New Capabilities

- `disaster-events/event-cost-projection-port`: the contract for recomputing a disaster event's
  cost totals after a write to one of its records, within one tenant and one transaction.

### Modified Capabilities

None.

## Impact

**Files**

| File                                                                                    | Reason                                 |
| --------------------------------------------------------------------------------------- | -------------------------------------- |
| `app/domains/disaster-events/application/ports/IEventCostProjection.ts` (new)           | The port                               |
| `_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md` | Mark 3e done; corrections (tasks.md 5) |

**Database migration:** none, and no schema change.

**Test approach:** no new test. The port is a type-only interface, checked by `yarn tsc`, as in 3b.
Most of its scenarios are first run by 5b-2 against PGlite; `yarn tsc` covers the compile-time one, and the concurrency one has no planned test.

**Security (multi-tenancy):** security-sensitive, because the port adds a tenant check that the
legacy calculator does not have (design.md D1). This change only states the contract. It is not
proven until 5b-2 tests the adapter.
