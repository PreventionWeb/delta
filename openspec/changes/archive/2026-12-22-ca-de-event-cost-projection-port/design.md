# Design

## Metadata

```yaml
ui-classification: non-visual
design-system:
  repository: https://github.com/unisdr/delta-design
  version-or-tag: v0.7.5
  commit: 6a4628c
feature-prototype:
  repository: https://github.com/unisdr/delta-feature-prototypes
  path: not-applicable
  commit: not-applicable
  status: not-required
  exception-reason: "Application port only; no UI."
```

## Context

See proposal.md for the motivation. What shapes the design:

- `updateTotalsUsingDisasterRecordId(tx, disasterRecordId)` reads the record by id only, throws a plain
  `Error("disaster record not found by id")` when there is no row, returns without writing when the
  record has no event, and otherwise rewrites the event's four `*_calc` columns
  (`app/backend.server/models/analytics/disaster-events-cost-calculator.ts:30-45`).
- The sums cover every record linked to the event, with no tenant or approval filter (`:83-86`, DEF-073),
  and the event is updated by id only (`:19-27`). A foreign record pointing at an event would count;
  no model creates one, but the database does not prevent it (Phase 0 audit, 0e and "Cross-tenant links
  block deletes").
- The legacy models only link a record to an event of the same tenant (`disaster_record.ts:416-421`,
  `:533-538`).
- `Tx` is a union that includes the base connection `Dr` (`app/db.server.ts:7-11`), so a caller can pass
  `dr` where `tx` is expected. `upsertRecord` does so today (`disaster_record__sectors.ts:696`).
- HE is the reference for structure, naming and errors.

## Goals / Non-Goals

**Goals:**

- A port that 6a-1, 6a-2, 6b-2, 6d and 4d can call as it is, and that 5b-2 can implement by wrapping
  the calculator unchanged.

**Non-Goals:**

- Anything listed under "Not in this change" in proposal.md.
- No effect on the Form-CSV-API pipeline: `fieldsDef` is untouched.

## Types added

- `IEventCostProjection` (interface), one method:
  `recalculateForRecord(disasterRecordId: string, tenantId: string, tx: Tx): Promise<void>`. Its only
  import is `import type { Tx } from "~/db.server"`, the carve-out `ITransactionRunner.ts:1-3` already
  uses.

## Decisions

### D1. The method takes `tenantId`; 5b-2 checks the record, not the sums

Every other DE/DR port is tenant-scoped (`IDisasterRecordRepository.ts:11`, `IApprovalStateReader.ts:10-14`),
and the roadmap's acceptance criteria take the tenant from the session. Today the tenant is enforced only by the
caller's earlier check (for example `edit-sec.$disRecId+/delete.ts:28-32`). With `tenantId`, the port
holds that rule itself.

What 5b-2 does differently from a pass-through:

1. Reads the record by id **and** `country_accounts_id` through `tx`, before calling the calculator.
   Reusing 5b's `findById` gives the same `NotFoundError`, including for a malformed id and for a
   record with no tenant (3b D6).
2. No row: throws that `NotFoundError` and does not call the calculator, so nothing is written. The
   calculator's plain `Error` can still surface if the record is deleted between the two reads; 5b-2
   decides whether to call `updateTotals` with the event id it already has.
3. Otherwise calls `updateTotalsUsingDisasterRecordId(tx, disasterRecordId)` unchanged.

What it does **not** do: filter the summed records by tenant, or check the event's tenant. Either would
change totals only in the foreign-linked-record case above, and the new and legacy callers would then
disagree during the transition. For a correct own-tenant call the totals are exactly today's.

**Cost:** one more primary-key lookup per call, after the caller's own parent check. Accepted, as 3c
accepted two reads per write (3c design, Risks).

**Alternative rejected:** no `tenantId`, copying the legacy signature. The adapter would be a
pass-through, a wrong id would surface as a plain `Error` instead of `NotFoundError`, and this would be
the only DE/DR port a caller could use across tenants.

### D2. Ids, then `tenantId`, then `tx` last, required here

The roadmap wrote `recalculateForRecord(tx, disasterRecordId)`, copying the legacy function. HE puts a
required `tx` last as well, in exactly the calls that must join the caller's write:
`IHipCrosswalkPort.stamp(eventId, tenantId, ids, tx)` (`IHipCrosswalkPort.ts:22-27`),
`touchUpdatedAt(id, tenantId, now, tx)` and `findByIdForUpdate(id, tenantId, tx)`
(`IHazardousEventRepository.ts:86-91`, `:106-110`).

Rule for DE/DR ports: ids, then `tenantId`, then `tx` last. `tx?` for a read that may run alone (3b,
3c); `tx` when the call must be part of a write. Only the `?` changes, never the position, so callers
read the same way everywhere. The legacy argument order stays inside the adapter.

**What `tx` required does and does not enforce:** the type stops a caller leaving it out. It does not
stop a caller passing `dr`, because `Tx` includes `Dr`. "Same transaction as the write" is therefore a
stated caller obligation, on the method's doc comment and in each slice's spec, not a type guarantee.

### D3. Unlinked resolves; not found rejects; failures propagate

- **No linked event:** resolves and writes nothing. This is a valid state (the calculator's own comment,
  `:42-43`): there is no total to go stale. The use case cannot mistake it for a missed write, because
  the port reads the link through `tx` and so sees a link the use case has just written. Returning a
  flag or the event id was considered; no caller needs it.
- **Missing or another tenant's record:** rejects with `NotFoundError` (D1), never resolves. The use case
  has already loaded the record, so this is reachable only through a race or a caller bug, and the
  rejection rolls back the caller's write.
- **Any other failure:** rejects, so the transaction rolls back. The port adds no `catch` of its own.
  The calculator's record lookup and event `UPDATE` (`:34-40`, `:19-27`) fail with the raw error. Its
  four sums catch, log with `console.error` and rethrow a new `Error("Internal server error")`, with the
  cause logged but not attached (`:108-111`, `:152-155`, `:198-201`, `:282-285`). That is preserved:
  the spec asks only that the call rejects.

**Behaviour shift:** a missing record gives `NotFoundError` instead of a plain `Error`. No legacy caller
is affected, because none uses the port.

### D4. Concurrent recalculation: preserved, not fixed

The `*_calc` columns are shared state, rewritten in full by every recalculation, so the project's
concurrent-callers rule applies. Under PostgreSQL's default READ COMMITTED, two transactions that each
change a child of the same event compute from their own reads. The second `UPDATE` waits for the first
to commit, then writes its own values. The last commit wins and can omit the other transaction's
change until the next recalculation. The 2026-08-21 draft described the same race (its design.md,
Risks). The spec states this outcome and no stronger guarantee.

Fixing it (for example locking the event row before summing) would change behaviour and is outside 3e
and 5b-2. By the human's decision it gets no register row (see Open Questions).

### D5. No test

As in 3b D5: the port is a type-only interface with no runtime code, and `yarn tsc` checks its shape. A
fake written for a test would only prove that the fake follows the contract.

| Claim                                                            | Proven by                                        |
| ---------------------------------------------------------------- | ------------------------------------------------ |
| `tenantId` and `tx` cannot be left out                           | The signature, checked by `yarn tsc`             |
| Importing the port loads no database code                        | `import type` line only; no runtime test         |
| Totals equal the legacy call's; read through `tx`; rollback      | 5b-2 (PGlite), in its roadmap test list          |
| Not found, other tenant, no tenant: `NotFoundError`, no write    | 5b-2 (PGlite), added to its test list (task 5.1) |
| Unlinked record writes nothing                                   | 5b-2 (PGlite), added to its test list (task 5.1) |
| A failed recalculation rejects and the caller's write rolls back | 5b-2 (PGlite), added to its test list            |
| The sums stay unfiltered by tenant (D1)                          | 5b-2 (PGlite), added to its test list            |
| Each slice calls the port in its own write transaction           | Each calling slice (6a-1 first)                  |
| The outcome of a real two-connection race (D4)                   | No test planned, as for 3c's race (3c design D7) |

## Risks / Trade-offs

- [A caller passes `dr` as `tx`] → the doc comment states the obligation (D2); each calling slice's
  spec must require the same transaction. A stray `dr` is not caught by a rollback test: under PGlite
  the test hangs, and in production the write runs outside the save. 5b-2 decides whether the
  adapter refuses a `tx` that is not a transaction.
- [The tenant contract is written down but not proven until 5b-2] → proposal.md says so; task 5.1 adds
  the missing cases to 5b-2's test list.
- [A move recalculates both the old and the new record's event today (`damages.ts:819-821`,
  `disruption.ts:621-623`, `disaster_record__sectors.ts:371-373`)] → the port takes one record, so those
  slices call it twice. Task 5.1 notes this in 6a-2 and 6b-2.

## Open Questions

None. Decided by the human on 2026-12-22:

- **The concurrent-recalculation race (D4) gets no register row.** It stays recorded in D4 and in
  the port spec's concurrency requirement.
- **4d keeps "no recalculation on create"**, as today; adding one would be a behaviour change. The
  roadmap says so (task 5.1).
