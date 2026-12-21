# disaster-record-entity Specification

## Purpose

Models a stored disaster record as a framework-free aggregate root, carrying only the identity,
tenant and linked disaster event that parent-record checks need.

## Requirements

### Requirement: DisasterRecord is rebuilt from stored data through rehydrate

`DisasterRecord` in `app/domains/disaster-events/domain/DisasterRecord.ts` MUST be obtainable only
through the static `DisasterRecord.rehydrate(props)`. Its constructor MUST NOT be callable from
outside the class. The returned entity MUST expose the `id`, `tenantId` and `disasterEventId` it was
given.

#### Scenario: A record linked to a disaster event

- **GIVEN** props with `id` "record-1", `tenantId` "tenant-1" and `disasterEventId` "event-1"
- **WHEN** `DisasterRecord.rehydrate(props)` is called
- **THEN** it MUST return a `DisasterRecord` exposing exactly those three values

#### Scenario: A record with no linked disaster event

- **GIVEN** valid props whose `disasterEventId` is `null`
- **WHEN** `DisasterRecord.rehydrate(props)` is called
- **THEN** it MUST return a `DisasterRecord` whose `disasterEventId` is `null`

#### Scenario: Direct construction is refused

- **WHEN** code outside the class calls `new DisasterRecord(props)`
- **THEN** type-checking MUST report an error

### Requirement: rehydrate rejects a missing id or tenantId

`DisasterRecord.rehydrate(props)` MUST throw `ValidationError` when `id` or `tenantId` is `null`,
`undefined`, not a string, empty, or only whitespace. The message MUST name the offending field.

#### Scenario: Missing id

- **GIVEN** otherwise valid props whose `id` is `""`, `"   "`, `null`, `undefined` or `42`
- **WHEN** `DisasterRecord.rehydrate(props)` is called
- **THEN** it MUST throw `ValidationError` with the message "id must not be empty"

#### Scenario: Missing tenantId

- **GIVEN** otherwise valid props whose `tenantId` is `""`, `"   "`, `null`, `undefined` or `42`
- **WHEN** `DisasterRecord.rehydrate(props)` is called
- **THEN** it MUST throw `ValidationError` with the message "tenantId must not be empty"

### Requirement: An absent disaster event link is always null

`DisasterRecord.rehydrate(props)` MUST expose `disasterEventId` as `null` when it is given as `null`,
`undefined` or `""`. An unlinked record is valid, so none of these MUST cause an error.

#### Scenario: An empty or undefined link becomes null

- **GIVEN** otherwise valid props whose `disasterEventId` is `""` or `undefined`
- **WHEN** `DisasterRecord.rehydrate(props)` is called
- **THEN** it MUST return a `DisasterRecord` whose `disasterEventId` is `null`

### Requirement: DisasterRecord cannot be changed after it is built

A `DisasterRecord` MUST keep the values it was built with. Its three fields MUST be read-only, and
changing the props object afterwards MUST NOT change the entity.

#### Scenario: The caller changes the props object later

- **GIVEN** a `DisasterRecord` built from a props object
- **WHEN** the caller assigns new values to `id`, `tenantId` and `disasterEventId` on that object
- **THEN** the entity MUST still return its original three values

#### Scenario: Assigning to a field is refused

- **WHEN** code assigns a new value to `id`, `tenantId` or `disasterEventId` on a `DisasterRecord`
- **THEN** type-checking MUST report an error

### Requirement: DisasterRecord carries no approval status

`DisasterRecord` MUST carry only `id`, `tenantId` and `disasterEventId`. It MUST NOT keep a copy of
the approval status or of any other stored column, even when the caller supplies one.

#### Scenario: Extra stored columns are dropped

- **GIVEN** an object holding the three fields plus `approvalStatus` "published"
- **WHEN** it is passed to `DisasterRecord.rehydrate()`
- **THEN** the approval status MUST NOT be present anywhere on the returned entity
