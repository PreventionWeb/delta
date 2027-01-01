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
  exception-reason: "Application functions, a port and a file move; no UI."
```

## Context

See proposal.md for the motivation. What shapes the design:

- Today's check loads the record by id and tenant (404 if missing), then refuses with 403 when
  `canEditDataCollectionRecord(role, status)` is false
  (`app/routes/$lang+/disaster-record+/requireDisasterRecordAccess.server.ts:26-39`).
- All six places that call it are already wrapped with `EditData`: `edit-sec.$disRecId+/_index.tsx:60`
  and `:109`, `edit-sec.$disRecId+/delete.ts:23`, `non-economic-losses.$id+/_index.tsx:54` and `:98`,
  `non-economic-losses.$id+/delete.ts:11`.
- `disaster_records."approvalStatus"` is `text DEFAULT 'draft' NOT NULL` with no check constraint
  (`app/drizzle/migrations/20250325105544_initial_db.sql:545`), so the database accepts any string but
  not `NULL`.
- HE is the reference for structure, naming and errors.

### OWASP API1:2023, Broken Object Level Authorization

Read directly on 2026-12-21 from OWASP's repository
([`editions/2023/en/0xa1-broken-object-level-authorization.md`](https://github.com/OWASP/API-Security/blob/73040c2075274d203086ae1c541b59e8988eaf28/editions/2023/en/0xa1-broken-object-level-authorization.md),
commit `73040c20`):

> Every API endpoint that receives an ID of an object, and performs any action on the object, should
> implement object-level authorization checks. The checks should validate that the logged-in user has
> permissions to perform the requested action on the requested object.

> Use the authorization mechanism to check if the logged-in user has access to perform the requested
> action on the record in every function that uses an input from the client to access a record in the
> database.

> Write tests to evaluate the vulnerability of the authorization mechanism. Do not deploy changes that
> make the tests fail.

This supports checking in the use case, which every entry point goes through. The page does not say
that another tenant's object should look like a missing one. That rule comes from HE's `findById`
contract (`IHazardousEventRepository.ts:51`) and the roadmap's secondary sources.

## Goals / Non-Goals

**Goals:**

- Two functions that 6a-1, 6b-1 and later slices can call as they are.

**Non-Goals:**

- Anything listed under "Not in this change" in proposal.md.
- Preventing a status change between the check and the write (D5).
- No effect on the Form-CSV-API pipeline: `fieldsDef` is untouched.

## Types and functions

Added, in `app/domains/disaster-events/application/`:

```ts
// ports/IApprovalStateReader.ts
export interface IApprovalStateReader {
	getRecordApprovalStatus(
		recordId: string,
		tenantId: string,
		tx?: Tx,
	): Promise<string>;
}

// parentRecordAccess.ts
export const EDIT_LOCKED = "EDIT_LOCKED";
export async function loadReadableParentRecord(
	disasterRecordRepository: Pick<IDisasterRecordRepository, "findById">,
	recordId: string,
	tenantId: string,
	tx?: Tx,
): Promise<DisasterRecord>;
export async function loadWritableParentRecord(
	disasterRecordRepository: Pick<IDisasterRecordRepository, "findById">,
	approvalStateReader: IApprovalStateReader,
	recordId: string,
	tenantId: string,
	tx?: Tx,
): Promise<DisasterRecord>;
```

Moved, unchanged: `ImportableStatus`, `legacyApprovalStatusToStatus`, `statusToLegacyApprovalStatus`.

## Decisions

### D1. Move the whole mapping file, to validation-workflow's application layer

`approvalStatusMapping.ts` and its test move to `app/domains/validation-workflow/application/`.

- **Both directions move.** They are one mapping, and a test checks that they round-trip
  (`approvalStatusMapping.test.ts:60-73`). Splitting them would put half in each context. 3d's writer
  may need the reverse direction for the same strings.
- **Application, not domain.** The legacy strings are a storage and CSV format. `WorkflowInstance` and
  `EditLock` do not know them and should not. HE already keeps this file in its application layer, and
  imports helpers from validation-workflow's application layer
  (`editPolicy.ts:3`, `isWorkflowActionAuthorized`).
- **Importers.** `importRowPolicy.ts:31` and `mapCsvRowToCommand.ts:15-18` use the forward function;
  `exportRowCells.ts:2` uses only the reverse. All three change their import path and nothing else.
- The file's "D12" comments point to HE's CSV design. They are reworded so they make sense in the new
  place.

3d should note that `REJECTED` maps to `""`, which is right for a CSV cell but must not be written to
the status column.

### D2. Ports are plain function arguments

HE's use cases get ports by constructor and pass them to shared helpers as arguments, narrowed with
`Pick` (`deleteAttachmentFiles.ts:18-24`, called from `UpdateHazardousEvent.ts:424`). We do the same,
ports first. `IDisasterRecordRepository` is narrowed because 4d and 4e will extend it.

Rejected: a class with its own DI token. The functions hold no state, and each slice would have to
inject one more thing.

The functions do not check for a blank `recordId` or `tenantId`. HE does that at the start of each use
case (`RecordSpatialObservation.ts`, `assertNonEmptyString`), and each child use case will too.

### D3. The lock rule equals today's for every stored value

The check is `isEditLocked(legacyApprovalStatusToStatus(status.toLowerCase()))`.

| Stored value (any letter case)                     | Today (`roles.ts:497-530`) | New rule                    |
| -------------------------------------------------- | -------------------------- | --------------------------- |
| `waiting-for-validation`, `validated`, `published` | locked                     | locked                      |
| `draft`, `needs-revision`                          | not locked                 | not locked                  |
| `""`                                               | not locked (falsy)         | not locked (maps to DRAFT)  |
| anything else, including surrounding spaces        | not locked                 | not locked (maps to `null`) |

- **Lower-casing happens here, not in the mapping.** Today's rule ignores letter case, but HE's CSV
  import must reject `Published` (`approvalStatusMapping.test.ts:20-31`). Values are not trimmed,
  because today's rule does not trim.
- **`NULL` and `undefined` cannot be stored** (see Context), so the port returns `Promise<string>`.

### D4. A record with no status row is not found, never unlocked

`isEditLocked(null)` is `false`, so a reader that returned `null` for "no row" would unlock the
record. The port therefore rejects with `NotFoundError`, like `findById`, and the type leaves `null`
out. This covers a record deleted between the two reads. Today there is one read, so a deleted record
gives the same 404.

`findById` runs first. If it rejects, the status is not read, so another tenant's locked record gives
404 and not 403.

Rejected: returning `string | null` as `IWorkflowRepository.findByEntity` does. There, `null` is a
valid state (an event with no workflow row, see `EditLock.ts:13`). A disaster record always has a status.

### D5. The reader takes `tx`; the check does not lock the row

Both reads must see the caller's own uncommitted changes and use its connection, so both take the
optional `tx`. HE does the same (`UpdateHazardousEvent.ts:328-334`).

**Guarantee.** No write goes ahead after a locked status was read. A write use case should call
`loadWritableParentRecord` inside its transaction, with `tx`, before its first side effect.

**Remaining race.** Under PostgreSQL's default isolation (READ COMMITTED) this is a plain read.
Another transaction can commit "submit for validation" after the read and before the child write
commits. The write then succeeds. The result equals "write, then submit", so no data is lost, but a
reviewer may approve content they did not see. Without `tx` the window is wider. Today's routes have
the same race: they check before the write, outside any transaction.

HE accepts the same limitation (6n design D4) and deferred the fix, a `FOR SHARE` read, to a joint
decision with delete and the workflow transitions. We follow HE. DEF-085 tracks it for both domains.

The concurrent scenarios in the spec state this guarantee and no more.

### D6. The refusal copies HE's message and context shape

`AuthorizationError("Record cannot be edited in its current workflow status", { reason: EDIT_LOCKED,
disasterRecordId, workflowStatus })`, as in `assertNotEditLocked.ts:9-20`.

- **`workflowStatus` is the mapped `Status`,** as in HE, not the raw stored string.
- **`EDIT_LOCKED` is declared here** with HE's value. HE's constant belongs to the hazardous-events
  context, which DE must not import. Each context compares only against its own errors, so the two
  cannot conflict.
- **Nothing leaks.** The context has no tenant id. The caller already owns the record, because another
  tenant's record stops at `NotFoundError`. The context also stays on the server:
  `toErrorResponseDetails.ts` returns only `{ field }`, and only for a `ValidationError`. The message
  does reach the client, and names neither the record nor its status.

### D7. Tests

Unit tests with in-memory fakes of the two ports, in `parentRecordAccess.test.ts`. PGlite is not
needed because nothing here queries a database.

**The role x status test** runs `loadWritableParentRecord` itself, not a copy of its rule, and
compares both paths with the role gate applied to each:

```
(roleHasPermission(role, "EditData") && canEditDataCollectionRecord(role, status))
  === (roleHasPermission(role, "EditData") && loadWritableParentRecord resolves)
```

The roadmap's formula left the gate off the first side. That fails for `super_admin`, which has no
`EditData` (`roles.ts:387-401`) but gets `true` from `canEditDataCollectionRecord` on an unlocked
record. An unknown role does too (`canEditDataCollectionRecord.test.ts:53-58`, `:125-127`). Behaviour
is still preserved, because every caller applies `EditData` first (see Context).

- Roles: every key of `roles`, an unknown role, `""` and `null`.
- Statuses: the five legacy values, keyed by `approvalStatusIds` so that a new one fails type-checking,
  plus upper case, mixed case, `""`, `archived` and `" published"`.
- For the three `EditData` roles, the same test also asserts the expected result directly, so two wrong
  rules that agree cannot pass.

Importing `~/frontend/user/roles` in a test follows HE (`editPolicy.test.ts:4`). The production file
must not import it.

**Not proven here:**

| Claim                                                               | Proven by                                                                           |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| The queries are tenant-scoped and read through `tx`                 | 5b (PGlite)                                                                         |
| Both adapters give the same `NotFoundError`                         | 5b (PGlite)                                                                         |
| The reader returns the stored value unchanged, letter case included | 5b (PGlite)                                                                         |
| Importing either port loads no database code                        | `import type` lines only; no runtime test                                           |
| A route calls the check, inside its transaction, and maps errors    | 6a-1, then each slice (real-DB)                                                     |
| The outcome of a real two-connection race                           | No test planned; the fakes simulate only the order of reads, not database isolation |

## Risks / Trade-offs

- [A write use case calls the readable function by mistake] → the names state the intent, and each
  slice's spec must include a locked-record test.
- [Edit-form pages refuse a locked record today, on page load] → 6a-2 and 6e must use
  `loadWritableParentRecord` in those loaders too, or the behaviour changes. Task 6.1 adds this to the roadmap.
- [Two reads instead of one per write] → both are primary-key lookups.

## Open Questions

None. The remaining race (D5) is recorded as DEF-085, one row for HE and DE/DR together, because the fix
must be the same for both (decided 2026-12-21).
