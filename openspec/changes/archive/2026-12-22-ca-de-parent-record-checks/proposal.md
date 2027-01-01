# Proposal

## Why

Every Disaster Record child slice (sector relations, damages, losses and the rest) must check its
parent record before it reads or writes: the record belongs to the caller's tenant and, for a write,
is not approval-locked. Today that check is a route helper, `requireDisasterRecordAccess`, which only
the sector-relation and non-economic-loss pages call. The JSON API and the other child routes skip the
lock (gap G15).

This is DE/DR roadmap intent **3c**. It puts the checks in the application layer, so web, API and CSV
use cases can all share them.

## What Changes

- Add `loadReadableParentRecord` and `loadWritableParentRecord`. Both load the record within one
  tenant and return the `DisasterRecord`. The writable one also refuses a locked record.
- Add the `IApprovalStateReader` port, which reads a record's legacy approval status.
- Move the legacy approval status mapping from Hazardous Events (HE) to `validation-workflow`,
  unchanged, and repoint HE's three importers. HE behaviour does not change.

No running code calls the two functions yet, so application behaviour does not change. G15 closes
slice by slice from 6a-1.

Not in this change:

- the `EditData` role check, which stays at the route edge;
- writing approval status (3d);
- the Drizzle adapters, DI tokens and module (5b);
- any route, API, CSV or UI change, and any use of `workflow_instance` for disaster records.

## Capabilities

### New Capabilities

- `disaster-events/parent-record-access`: the tenant and approval-lock checks on a disaster record
  before its child data is read or written.
- `disaster-events/approval-state-reader-port`: the contract for reading a disaster record's approval
  status within one tenant.
- `validation-workflow/legacy-approval-status-mapping`: the translation between legacy approval status
  strings and workflow statuses.

### Modified Capabilities

None. HE's CSV specs keep their requirements; only the file they rely on moves.

## Impact

**Files**

| File                                                                                        | Reason                                 |
| ------------------------------------------------------------------------------------------- | -------------------------------------- |
| `app/domains/disaster-events/application/parentRecordAccess.ts` (new)                       | The two functions                      |
| `app/domains/disaster-events/application/parentRecordAccess.test.ts` (new)                  | Unit tests and the role x status table |
| `app/domains/disaster-events/application/ports/IApprovalStateReader.ts` (new)               | The port                               |
| `app/domains/validation-workflow/application/approvalStatusMapping.ts` (moved from HE)      | Now used by two contexts               |
| `app/domains/validation-workflow/application/approvalStatusMapping.test.ts` (moved from HE) | Moves with its file                    |
| `app/domains/hazardous-events/application/csv/importRowPolicy.ts`                           | Import path only                       |
| `app/domains/hazardous-events/application/csv/mapCsvRowToCommand.ts`                        | Import path only                       |
| `app/domains/hazardous-events/application/csv/exportRowCells.ts`                            | Import path only                       |

The DE/DR roadmap is also updated: 3c marked done, its parity sentence corrected, short notes for the
intents that use these functions, and 3e, 5b-2 and 6a-1 corrected, because the sector-relation delete
does recalculate event costs today. The deferred-items register gains DEF-085.

**Database migration:** none, and no schema change.

**Test approach:** unit tests with in-memory port fakes, run by `yarn test:run2`. HE's existing CSV
tests, unit and PGlite, prove the move changed nothing. No real-DB, DOM or E2E test.

**Security (authorization and multi-tenancy):** security-sensitive. These functions become the shared
tenant and lock check for every child slice. This change proves their logic against fakes. It does not
prove that the database query is tenant-scoped (5b), or that any route calls them (6a-1 onwards).
