# Proposal

## Why

Two approval rules span the disaster event (DE) and disaster record (DR) aggregates, and today each
exists in two or three copies (0c):

- **Event approval:** an event may become validated or published only if it has an approved record.
- **Last approved record:** an event's last approved record may not be deleted or returned.

The writes that change approval state are id-only. Most also run on the global connection rather
than the caller's transaction (§10.5).

This is DE/DR roadmap intent **3d**, the last Phase 3 intent. It gives each rule one home in the
domain and defines the port the approval use cases (4f) will write approval state through.

## What Changes

- Add `assertEventMayBeApproved`, the event approval rule, as a pure domain function. It applies
  today's status set, tenant assumption and message.
- Add `assertNotLastApprovedRecord`, the last-approved-record rule, as a pure domain function. It
  covers delete and status change only. Unlinking stays unguarded (DEF-079, preserved).
- Add the `IApprovalStateWriter` port. It sets the approval status with today's column effects per
  transition, creates and deletes validation assignments, and inserts rejections. Every method is
  tenant-scoped and requires the caller's transaction.

No running code calls any of this yet, so application behaviour does not change.

Not in this change:

- the Drizzle adapter, tokens and module (5d);
- the use cases that load the rule inputs and call the rules and the writer (4e, 4f);
- role checks (G22, 4f), the lock check, routes, API, CSV and UI;
- any use of `workflow_instance` for DE or DR (decision 6);
- the read methods that load the rule inputs (design.md D9).

## Capabilities

### New Capabilities

- `disaster-events/approval-rules`: when a DE may become approved and when a DR may stop being
  approved, judged from plain status data.
- `disaster-events/approval-state-writer-port`: the contract for changing DE and DR approval state
  within one tenant, inside the caller's transaction.

### Modified Capabilities

None. `approval-state-reader-port` is unchanged.

## Impact

**Files**

| File                                                                                    | Reason                                   |
| --------------------------------------------------------------------------------------- | ---------------------------------------- |
| `app/domains/disaster-events/domain/EventApprovalRule.ts` (new)                         | Event approval rule and the approved set |
| `app/domains/disaster-events/domain/EventApprovalRule.test.ts` (new)                    | Its truth table                          |
| `app/domains/disaster-events/domain/LastApprovedRecordRule.ts` (new)                    | Last-approved-record rule                |
| `app/domains/disaster-events/domain/LastApprovedRecordRule.test.ts` (new)               | Its truth table, and the unlink pin      |
| `app/domains/disaster-events/application/ports/IApprovalStateWriter.ts` (new)           | The writer port (type-only)              |
| `_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md` | 3d done; corrections and notes           |
| `_docs/refactoring-plan/deferred-items-register.md`                                     | DEF-085 extended to the rules' race      |

**Database migration:** none, and no schema change.

**Test approach:** unit tests only, run by `yarn test:run2`. The port is type-only, so its scenarios
are first tested in 5d against PGlite. No real-DB, DOM or E2E test.

**Security (authorization and multi-tenancy):** security-sensitive. The port makes every approval
write take a tenant and the caller's transaction. That closes the port's part of §10.5. Each live
path closes when it moves onto the use cases: the approval actions at 7a, 7c and 7g, and the deletes'
validation rows at 7b, 7c and 7d (design.md D8). Role checks stay with 4f (G22).
