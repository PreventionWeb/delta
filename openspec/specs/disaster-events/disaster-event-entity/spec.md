# disaster-event-entity Specification

## Purpose

Models a disaster event as a framework-free aggregate root: its root fields, spatial footprint,
attachments and URL links. Every stored event loads, and one date rule applies wherever dates are set.

## Requirements

### Requirement: DisasterEvent is built only through create or rehydrate

`DisasterEvent` in `app/domains/disaster-events/domain/DisasterEvent.ts` MUST be obtainable only
through the static `DisasterEvent.create(props)` and `DisasterEvent.rehydrate(props)`. Its constructor
MUST NOT be callable from outside the class. Each factory MUST return an entity exposing every field
and collection it was given, after the null rule for absent references.

#### Scenario: A complete event is created

- **GIVEN** valid props with a value in every field, two division ids, one geometry, one attachment
  and one link
- **WHEN** `DisasterEvent.create(props)` is called
- **THEN** it MUST return a `DisasterEvent` exposing exactly those values

#### Scenario: A stored event is rehydrated

- **GIVEN** the same props
- **WHEN** `DisasterEvent.rehydrate(props)` is called
- **THEN** it MUST return a `DisasterEvent` exposing exactly those values

#### Scenario: An event with no parts

- **GIVEN** valid props whose four collections are empty
- **WHEN** either factory is called
- **THEN** it MUST return a `DisasterEvent` whose four collections are empty

#### Scenario: Direct construction is refused

- **WHEN** code outside the class calls `new DisasterEvent(props)`
- **THEN** type-checking MUST report an error

### Requirement: Both factories reject a missing id or tenantId

`DisasterEvent.create()` and `DisasterEvent.rehydrate()` MUST throw `ValidationError` when `id` or
`tenantId` is `null`, `undefined`, not a string, empty, or only whitespace. The message MUST name the
offending field.

#### Scenario: Missing id

- **GIVEN** otherwise valid props whose `id` is `""`, `"   "`, `null`, `undefined` or `42`
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` with the message "id must not be empty"

#### Scenario: Missing tenantId

- **GIVEN** otherwise valid props whose `tenantId` is `""`, `"   "`, `null`, `undefined` or `42`
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` with the message "tenantId must not be empty"

### Requirement: Both factories reject an invalid timestamp

Both factories MUST throw `ValidationError` when `createdAt` is not a valid `Date`, or when
`updatedAt` is neither `null` nor a valid `Date`. The message MUST name the offending field.

#### Scenario: Invalid createdAt

- **GIVEN** otherwise valid props whose `createdAt` is `new Date("invalid")`, `null` or a string
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` with the message "createdAt must be a valid Date"

#### Scenario: Invalid updatedAt

- **GIVEN** otherwise valid props whose `updatedAt` is `new Date("invalid")` or a string
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` with the message "updatedAt must be a valid Date"

#### Scenario: A never-updated event

- **GIVEN** otherwise valid props whose `updatedAt` is `null`
- **WHEN** either factory is called
- **THEN** it MUST return a `DisasterEvent` whose `updatedAt` is `null`

### Requirement: Both factories reject a malformed collection

Both factories MUST throw `ValidationError`, naming the collection, when `divisionIds`, `geometries`,
`attachments` or `links` is not an array, or when an element of `geometries`, `attachments` or `links`
is `null`, `undefined` or not an object.

#### Scenario: A collection that is not an array

- **GIVEN** otherwise valid props whose `attachments` is `null`, `undefined` or a string
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` with the message "attachments must be an array"

#### Scenario: A null element

- **GIVEN** otherwise valid props whose `links` is `[null]`
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` naming `links`

### Requirement: Both factories reject a part field of the wrong type

Both factories MUST throw `ValidationError`, naming the field, when a division id is not a non-empty
string, when a geometry's `geometry` is not an object with a string `type` or its `title` is neither a string
nor `null`, when an attachment's `id`,
`fileKey`, `fileName` or `fileType` is not a string or its `fileSize` is not a finite number, or when
a link's `id` or `url` is not a string or its `title` is neither a string nor `null`.

#### Scenario: A blank division id

- **GIVEN** otherwise valid props whose `divisionIds` is `["division-1", ""]`
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` naming `divisionIds`

#### Scenario: A geometry without a type

- **GIVEN** otherwise valid props with a geometry whose `geometry` is `{ coordinates: [0, 0] }`
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` naming `geometry`

#### Scenario: An attachment with a non-numeric size

- **GIVEN** otherwise valid props with an attachment whose `fileSize` is `"10"` or `NaN`
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` naming `fileSize`

#### Scenario: Empty file names and titles are accepted

- **GIVEN** otherwise valid props with an attachment whose `fileName` is `""` and a link whose
  `title` is `null`
- **WHEN** either factory is called
- **THEN** it MUST return a `DisasterEvent` carrying both items unchanged

### Requirement: Both factories reject duplicate division ids

`DisasterEvent.create(props)` and `DisasterEvent.rehydrate(props)` MUST throw `ValidationError` when
`divisionIds` contains the same id more than once. An event stores each division at most once, so no
stored event can fail this check.

#### Scenario: The same division twice

- **GIVEN** otherwise valid props whose `divisionIds` is `["division-1", "division-1"]`
- **WHEN** either factory is called
- **THEN** it MUST throw `ValidationError` naming `divisionIds`

#### Scenario: Distinct divisions

- **GIVEN** otherwise valid props whose `divisionIds` is `["division-1", "division-2"]`
- **WHEN** either factory is called
- **THEN** it MUST return a `DisasterEvent` with both ids in that order

### Requirement: A disaster event date has one of three precisions

`isValidDisasterEventDate(value)` in `app/domains/disaster-events/domain/DisasterEventDates.ts` MUST
return `true` only for `YYYY`, `YYYY-MM` or `YYYY-MM-DD` with a year from 0000 to 9999, a month from
01 to 12 and a day that exists in that month. `assertDisasterEventDateFormat(value, fieldName)` MUST
accept `""` and MUST throw `ValidationError` naming the field for any other value that fails this.

#### Scenario: Bare years across the whole range

- **WHEN** `isValidDisasterEventDate` is called with `"1883"`, `"9999"` or `"0000"`
- **THEN** it MUST return `true`

#### Scenario: Real calendar days only

- **WHEN** `isValidDisasterEventDate` is called with `"2024-02-29"` or `"1883-08-27"`
- **THEN** it MUST return `true`
- **AND** for `"2026-02-30"` or `"2023-02-29"` it MUST return `false`

#### Scenario: Other formats are refused

- **WHEN** `assertDisasterEventDateFormat(value, "startDate")` is called with `"2026-9-1"`,
  `"2026-13"`, `" 2026"`, `"2026/05/20"` or `"2026-05-20T00:00"`
- **THEN** it MUST throw `ValidationError` with the message "startDate must be YYYY, YYYY-MM or
  YYYY-MM-DD"

#### Scenario: An empty date passes the format check

- **WHEN** `assertDisasterEventDateFormat("", "endDate")` is called
- **THEN** it MUST NOT throw

### Requirement: A start date must not be later than its end date

`assertDisasterEventDateOrder(startDate, endDate)` MUST throw `ValidationError` "startDate must not
be later than endDate" when the first day of the start's period is after the last day of the end's
period. Equal dates MUST pass. It MUST NOT throw when either date is `""` or fails the format rule.

#### Scenario: Valid mixed-precision ranges

- **WHEN** `assertDisasterEventDateOrder` is called with `"2026-05"` and `"2026"`, or with
  `"2026-05-20"` and `"2026-05"`
- **THEN** it MUST NOT throw

#### Scenario: End before start, day and year precision

- **WHEN** `assertDisasterEventDateOrder` is called with `"2026-05-20"` and `"2026-05-19"`, or with
  `"2027"` and `"2026"`
- **THEN** it MUST throw `ValidationError` with the message "startDate must not be later than
  endDate"

#### Scenario: Equal dates

- **WHEN** `assertDisasterEventDateOrder` is called with `"2026-05-20"` and `"2026-05-20"`, or with
  `"2026"` and `"2026"`
- **THEN** it MUST NOT throw

#### Scenario: An empty start or end

- **WHEN** `assertDisasterEventDateOrder` is called with `""` and `"2026"`, or with `"2026"` and `""`
- **THEN** it MUST NOT throw

### Requirement: create applies the date rule to a new event

`DisasterEvent.create(props)` MUST apply the format rule to `startDate` and `endDate`, then the order
rule to the pair, and MUST throw the resulting `ValidationError`. It MUST accept `""` for either date.

#### Scenario: An impossible start day

- **GIVEN** otherwise valid props whose `startDate` is `"2026-02-30"`
- **WHEN** `DisasterEvent.create(props)` is called
- **THEN** it MUST throw `ValidationError` naming `startDate`

#### Scenario: An end before the start

- **GIVEN** otherwise valid props whose `startDate` is `"2027"` and `endDate` is `"2026"`
- **WHEN** `DisasterEvent.create(props)` is called
- **THEN** it MUST throw `ValidationError` with the message "startDate must not be later than
  endDate"

#### Scenario: Valid and empty dates

- **GIVEN** otherwise valid props with `startDate` `"2026-05"` and `endDate` `"2026"`, or with both
  dates `""`, or with only one of them `""`
- **WHEN** `DisasterEvent.create(props)` is called
- **THEN** it MUST return a `DisasterEvent` with both values unchanged

### Requirement: rehydrate never applies the date rule

`DisasterEvent.rehydrate(props)` MUST accept any string as `startDate` and `endDate`, including values
the format or order rule refuses, so that every stored event loads.

#### Scenario: A stored non-padded date loads

- **GIVEN** otherwise valid props whose `startDate` is `"2026-9-1"`
- **WHEN** `DisasterEvent.rehydrate(props)` is called
- **THEN** it MUST return a `DisasterEvent` whose `startDate` is `"2026-9-1"`

#### Scenario: A stored end before the start loads

- **GIVEN** otherwise valid props whose `startDate` is `"2024-06"` and `endDate` is `"2024-01-15"`
- **WHEN** `DisasterEvent.rehydrate(props)` is called
- **THEN** it MUST return a `DisasterEvent` with both values unchanged

### Requirement: An update applies the date rule only to the dates it sets

A caller that changes a stored event MUST NOT rebuild it through `create()`. It MUST apply
`assertDisasterEventDateFormat` to each date it sets and `assertDisasterEventDateOrder` to the
resulting pair, and MUST apply neither when it sets no date, so that an old stored pair never blocks
an update.

#### Scenario: An update that sets no date

- **GIVEN** a stored event whose `startDate` is `"2024-06"` and `endDate` is `"2024-01-15"`
- **WHEN** a caller changes only `nameNational` and rebuilds the event with `rehydrate()`
- **THEN** the update MUST NOT be refused because of the dates

#### Scenario: An update that sets only the end date beside a malformed stored start

- **GIVEN** a stored event whose `startDate` is `"2026-9-1"`
- **WHEN** a caller sets `endDate` to `"2026"`, checks that date's format and checks the resulting
  pair's order
- **THEN** neither check MUST throw

#### Scenario: An update that sets an end before the stored start

- **GIVEN** a stored event whose `startDate` is `"2026-05-20"`
- **WHEN** a caller sets `endDate` to `"2026-05-19"` and checks the resulting pair's order
- **THEN** the order check MUST throw `ValidationError` with the message "startDate must not be
  later than endDate"

### Requirement: An absent uuid reference is always null

Both factories MUST expose `hazardousEventId`, `disasterEventId`, `recordingOrganizationId`,
`createdByUserId` and `updatedByUserId` as `null` when given `null`, `undefined` or `""`. The HIP ids,
`apiImportId`, `startDateLocal` and `endDateLocal` MUST be exposed exactly as given, `""` included.

#### Scenario: An empty legacy parent becomes null

- **GIVEN** otherwise valid props whose `disasterEventId` is `""` and `hazardousEventId` is `undefined`
- **WHEN** either factory is called
- **THEN** it MUST return a `DisasterEvent` whose `disasterEventId` and `hazardousEventId` are `null`

#### Scenario: An empty import id is kept

- **GIVEN** otherwise valid props whose `apiImportId` is `""` and `hipTypeId` is `""`
- **WHEN** either factory is called
- **THEN** it MUST return a `DisasterEvent` whose `apiImportId` and `hipTypeId` are `""`

### Requirement: DisasterEvent carries no approval state or calculated cost

`DisasterEvent` MUST NOT keep the approval status, the submitted, validated or published attribution,
or any of the four `*_calc` cost totals, even when the caller supplies them.

#### Scenario: Extra stored columns are dropped

- **GIVEN** valid props plus `approvalStatus` "published", `publishedByUserId` "user-9" and
  `repairCostsLocalCurrencyCalc` "500"
- **WHEN** either factory is called
- **THEN** none of those three values MUST be present anywhere on the returned entity

### Requirement: DisasterEvent cannot be changed after it is built

A `DisasterEvent` MUST keep the values it was built with. Its fields MUST be read-only, and changing
the props object, its arrays or its dates afterwards, or changing an array or date returned by a
getter, MUST NOT change the entity.

#### Scenario: The caller changes the props afterwards

- **GIVEN** a `DisasterEvent` built from a props object
- **WHEN** the caller assigns a new `nameNational`, pushes onto `divisionIds` and calls `setTime` on
  `createdAt` of that object
- **THEN** the entity MUST still return its original values

#### Scenario: The caller changes a returned value

- **GIVEN** a `DisasterEvent`
- **WHEN** the caller pushes onto the array returned by `links` and calls `setTime` on the date
  returned by `createdAt`
- **THEN** a second read of `links` and `createdAt` MUST return the original values

#### Scenario: Assigning to a field is refused

- **WHEN** code assigns a new value to `tenantId` or `divisionIds` on a `DisasterEvent`
- **THEN** type-checking MUST report an error
