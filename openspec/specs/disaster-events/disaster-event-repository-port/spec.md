# disaster-event-repository-port Specification

## Purpose

Defines how application code loads, checks, inserts, updates and deletes a disaster event within one
tenant, without depending on the database and without revealing another tenant's events.

## Requirements

### Requirement: The port does not depend on a framework or the database

`IDisasterEventRepository.ts` MUST NOT import from any Drizzle, NestJS or React Router module. The
only infrastructure import allowed is the type-only `Tx` from `~/db.server`.

#### Scenario: Loading the port opens no database connection

- **GIVEN** a module that imports only `IDisasterEventRepository.ts`
- **WHEN** it is type-checked and loaded
- **THEN** type-checking MUST succeed
- **AND** `~/db.server` MUST NOT be loaded at runtime

### Requirement: findById loads a whole disaster event within one tenant

`IDisasterEventRepository` in
`app/domains/disaster-events/application/ports/IDisasterEventRepository.ts` MUST declare
`findById(id: string, tenantId: string, tx?: Tx): Promise<DisasterEvent>`. An implementation MUST
resolve the event with its root fields, division ids, geometries, attachments and links only when it
belongs to `tenantId`, and MUST read through `tx` when one is given.

#### Scenario: The event belongs to the tenant

- **GIVEN** a disaster event of tenant A with two divisions, one geometry, one attachment and one link
- **WHEN** `findById(eventId, tenantA)` is called
- **THEN** it MUST resolve a `DisasterEvent` with that `id`, that `tenantId` and those four parts

#### Scenario: Reading inside the caller's transaction

- **GIVEN** an open transaction `tx` that has changed the event's `nameNational` but has not committed
- **WHEN** `findById(eventId, tenantA, tx)` is called
- **THEN** the resolved `nameNational` MUST be the uncommitted value

#### Scenario: The tenant cannot be left out

- **WHEN** a caller calls `findById` without a `tenantId`
- **THEN** type-checking MUST report an error

### Requirement: A missing event and another tenant's event are indistinguishable

`IDisasterEventRepository.findById` MUST reject with `NotFoundError` when no event with that `id`
belongs to `tenantId`, including an event stored with no tenant and an `id` that is not a UUID. It
MUST NOT resolve `null`, and the error MUST NOT reveal whether the event exists in another tenant.

#### Scenario: The event does not exist

- **WHEN** `findById(unknownId, tenantA)` is called
- **THEN** it MUST reject with `NotFoundError`

#### Scenario: The event belongs to another tenant

- **GIVEN** a disaster event of tenant B
- **WHEN** `findById(eventId, tenantA)` is called
- **THEN** it MUST reject with `NotFoundError`
- **AND** the error MUST have the same `code`, message and context fields as for an id that does not
  exist

#### Scenario: The stored event has no tenant or the id is malformed

- **GIVEN** a stored disaster event with no tenant
- **WHEN** `findById(thatEventId, tenantA)` or `findById("not-a-uuid", tenantA)` is called
- **THEN** each call MUST reject with `NotFoundError`

### Requirement: existsInTenant answers whether a tenant owns an event

The port MUST declare `existsInTenant(id: string, tenantId: string, tx?: Tx): Promise<boolean>`. It
MUST resolve `true` only when an event with that `id` belongs to `tenantId`, and `false` otherwise,
including for another tenant's event, an event with no tenant and a malformed id. It MUST NOT reject
for any of these, and MUST read through `tx` when given.

#### Scenario: Own event

- **GIVEN** a disaster event of tenant A
- **WHEN** `existsInTenant(eventId, tenantA)` is called
- **THEN** it MUST resolve `true`

#### Scenario: Another tenant's or a missing event

- **GIVEN** a disaster event of tenant B
- **WHEN** `existsInTenant(eventId, tenantA)`, `existsInTenant(unknownId, tenantA)` or
  `existsInTenant("not-a-uuid", tenantA)` is called
- **THEN** each call MUST resolve `false`

### Requirement: Writes take the caller's transaction

The port MUST declare `insert(entity: DisasterEvent, tx: Tx): Promise<DisasterEvent>`,
`update(entity: DisasterEvent, parts: DisasterEventUpdateParts, tx: Tx): Promise<DisasterEvent>` and
`delete(id: string, tenantId: string, tx: Tx): Promise<void>`, with `tx` required. Each write MUST run
entirely through `tx`, so that it commits or rolls back with the caller's other writes.

#### Scenario: The transaction cannot be left out

- **WHEN** a caller calls `insert`, `update` or `delete` without a `tx`
- **THEN** type-checking MUST report an error

#### Scenario: The caller's transaction rolls back

- **GIVEN** an open transaction `tx` in which `insert(entity, tx)` resolved
- **WHEN** the caller's transaction then fails and rolls back
- **THEN** no `event`, `disaster_event` or part row for that entity MUST remain

### Requirement: insert stores the event, its supertype row and its parts

`insert(entity, tx)` MUST store, in the entity's tenant, an `event` row with the entity's `id` and an
empty name and description, the disaster event's root fields under the same `id`, and its division
ids, geometries, attachments and links. It MUST resolve the stored event as `findById` would through
`tx`. It MUST NOT store an approval status or a calculated cost: those columns keep their defaults.

#### Scenario: A new event with parts

- **GIVEN** a new `DisasterEvent` of tenant A with one geometry, one division of tenant A, one
  attachment and one link
- **WHEN** `insert(entity, tx)` is called and `tx` commits
- **THEN** it MUST resolve a `DisasterEvent` with the same root fields and parts
- **AND** `findById(entity.id, tenantA)` MUST resolve the same
- **AND** an `event` row with that `id` and an empty name and description MUST exist
- **AND** the event's approval status MUST be "draft" and its four calculated costs `null`

#### Scenario: The tenant already has the import id

- **GIVEN** tenant A already has an event whose `apiImportId` is "imp-1"
- **WHEN** `insert(entity, tx)` is called for a new event of tenant A with `apiImportId` "imp-1"
- **THEN** it MUST reject, and nothing of the new event MUST be stored

#### Scenario: Two concurrent inserts with the same import id

- **GIVEN** two transactions that each call `insert` for a different new event of tenant A with
  `apiImportId` "imp-2"
- **WHEN** both run at the same time
- **THEN** exactly one event with `apiImportId` "imp-2" MUST be stored, and the other `insert` MUST
  reject

### Requirement: Division ids outside the event's tenant are not stored

`insert` and `update` MUST store only the division ids that are divisions of the entity's tenant.
Any other division id MUST be left out without failing the write, and the remaining parts MUST still
be stored.

#### Scenario: A division of another tenant

- **GIVEN** a `DisasterEvent` of tenant A whose `divisionIds` are a division of tenant A and a
  division of tenant B
- **WHEN** `insert(entity, tx)` is called and `tx` commits
- **THEN** the resolved event and `findById(entity.id, tenantA)` MUST hold only the tenant-A division
  id

### Requirement: update stores the root fields and the footprint

`update(entity, parts, tx)` MUST store the entity's root fields except `id`, `tenantId`, `createdAt`
and `createdByUserId`, MUST replace its geometries and division ids, and MUST resolve the stored
event as `findById` would through `tx`. It MUST NOT write an approval or calculated-cost column. It
MUST reject with `NotFoundError` when the event is not in the entity's tenant.

#### Scenario: Fields and footprint are replaced

- **GIVEN** a stored event of tenant A with two geometries
- **WHEN** `update(entity, parts, tx)` is called with a changed `nameNational` and one new geometry,
  and `tx` commits
- **THEN** it and `findById` MUST resolve the new `nameNational` and only the new geometry

#### Scenario: Creation fields and approval state are kept

- **GIVEN** a stored event created by "user-1" with approval status "validated"
- **WHEN** `update(entity, parts, tx)` is called with an entity whose `createdByUserId` is "user-2"
- **THEN** the stored `createdByUserId` MUST stay "user-1" and the approval status "validated"

#### Scenario: No such event in the tenant

- **GIVEN** a stored event of tenant B
- **WHEN** `update(entity, parts, tx)` is called with an entity of that `id` and tenant A
- **THEN** it MUST reject with `NotFoundError`, and the stored event MUST be unchanged

### Requirement: update touches attachments and links only when asked

`parts` (`DisasterEventUpdateParts`) MUST be required and hold one boolean each for `attachments`
and `links`. When a flag is `false`, `update` MUST neither delete nor write a row of that part. When
it is `true`, `update` MUST remove the stored rows whose id the entity no longer holds, add the new
ones, and leave the others unchanged.

#### Scenario: Parts not asked for are left alone

- **GIVEN** a stored event with link "lnk-1" and attachment "att-1"
- **WHEN** `update(entity, { attachments: false, links: false }, tx)` is called with an entity holding
  no links and no attachments
- **THEN** link "lnk-1" and attachment "att-1" MUST still be stored, unchanged

#### Scenario: Parts asked for are synced by id

- **GIVEN** a stored event with links "lnk-1" and "lnk-2" and attachments "att-1" and "att-2"
- **WHEN** `update(entity, { attachments: true, links: true }, tx)` is called with links "lnk-2" and
  "lnk-3" and attachments "att-2" and "att-3", and `tx` commits
- **THEN** the stored links MUST be "lnk-2" and "lnk-3", and the attachments "att-2" and "att-3"
- **AND** the stored "lnk-2" and "att-2" rows MUST be unchanged

### Requirement: Concurrent writes keep today's outcomes

`update` MUST NOT refuse a write because the event changed after the caller read it. When two
transactions update the same event, the last to commit MUST win on every field `update` stores. A
concurrent cost recalculation MUST keep its totals, and a concurrently added attachment MUST survive
an `update` whose `attachments` flag is `false`. Of two concurrent deletes, exactly one MUST resolve.

#### Scenario: Two concurrent updates

- **GIVEN** two transactions that each call `update` on the same event, one setting `glide` "G-1"
  and the other "G-2"
- **WHEN** the "G-2" transaction commits last
- **THEN** the stored `glide` MUST be "G-2", and neither `update` MUST reject

#### Scenario: An update concurrent with a cost recalculation

- **GIVEN** transaction A calls `update` on an event while transaction B recalculates that event's
  four calculated costs
- **WHEN** both commit, in either order
- **THEN** the stored calculated costs MUST be the ones B wrote

#### Scenario: An attachment added during an update that leaves attachments alone

- **GIVEN** transaction A calls `update` with `attachments: false` on an event while transaction B
  adds attachment "att-9" to that event
- **WHEN** both commit, in either order
- **THEN** attachment "att-9" MUST be stored

#### Scenario: Two concurrent deletes

- **GIVEN** two transactions that each call `delete` on the same event of tenant A
- **WHEN** both run at the same time
- **THEN** one MUST resolve and the other MUST reject with `NotFoundError`, and the event MUST be gone

### Requirement: delete removes the disaster event but not its supertype row

`delete(id, tenantId, tx)` MUST remove the tenant's disaster event row; its parts go with it. It MUST
NOT delete the `event` row, MUST NOT unlink disaster records and MUST NOT delete validation rows. It
MUST reject with `NotFoundError` when no event with that `id` belongs to `tenantId`.

#### Scenario: Own event

- **GIVEN** a stored event of tenant A with one geometry, one attachment and one link
- **WHEN** `delete(eventId, tenantA, tx)` is called and `tx` commits
- **THEN** `existsInTenant(eventId, tenantA)` MUST resolve `false`, and no part row MUST remain
- **AND** the `event` row with that `id` MUST still exist

#### Scenario: Another tenant's event

- **GIVEN** a stored event of tenant B
- **WHEN** `delete(eventId, tenantA, tx)` is called
- **THEN** it MUST reject with `NotFoundError`, and the event MUST still exist

### Requirement: A blocked delete rejects and removes nothing

When the database refuses the delete, `delete` MUST reject with that error unchanged and MUST remove
nothing. This covers an event named as another event's legacy parent and an event that another
tenant's record links to.

#### Scenario: The event is another event's legacy parent

- **GIVEN** a stored event P of tenant A and another event whose legacy parent is P
- **WHEN** `delete(P.id, tenantA, tx)` is called
- **THEN** it MUST reject with the database's foreign-key error, not a `DomainError`
- **AND** P and its parts MUST still exist after `tx` rolls back
