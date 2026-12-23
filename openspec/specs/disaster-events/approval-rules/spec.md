# approval-rules Specification

## Purpose

Decides, from plain approval-status data, when a disaster event may become validated or published and
when a disaster record may stop being approved, with the result today's legacy checks give.

## Requirements

### Requirement: An event becomes approved only with an approved linked record

`assertEventMayBeApproved` in `app/domains/disaster-events/domain/EventApprovalRule.ts` MUST throw
when the target status is `validated` or `published` and no status in `linkedRecordStatuses` is
`validated` or `published`. For any other target status it MUST return without throwing, whatever
the linked statuses. The event's own current status MUST NOT affect the result.

#### Scenario: Validating with no linked record

- **WHEN** `assertEventMayBeApproved` is called with target `validated` and no linked statuses
- **THEN** it MUST throw `ConflictError`

#### Scenario: Publishing with only unapproved linked records

- **GIVEN** linked statuses `draft`, `waiting-for-validation` and `needs-revision`
- **WHEN** `assertEventMayBeApproved` is called with target `published`
- **THEN** it MUST throw `ConflictError`

#### Scenario: One approved linked record is enough

- **GIVEN** linked statuses `draft` and `published`, or `validated` alone
- **WHEN** `assertEventMayBeApproved` is called with target `validated` or `published`
- **THEN** it MUST return without throwing

#### Scenario: Other targets are never refused

- **GIVEN** no linked statuses
- **WHEN** `assertEventMayBeApproved` is called with target `draft`, `waiting-for-validation` or
  `needs-revision`
- **THEN** it MUST return without throwing

### Requirement: Approved statuses match exactly, letter case included

`isApprovedStatus` in `EventApprovalRule.ts` MUST return `true` for `validated` and `published` only.
Both rules MUST use it for every stored status they judge (linked record, record and event), so a
status that differs in letter case or whitespace MUST count as not approved, as in today's checks.

#### Scenario: A target must be a legacy status

- **WHEN** a caller passes a transition name such as `publish` as the target status of either rule
- **THEN** type-checking MUST report an error

#### Scenario: The two approved values

- **WHEN** `isApprovedStatus` is called with `validated` or `published`
- **THEN** it MUST return `true`

#### Scenario: Any other value

- **WHEN** `isApprovedStatus` is called with `Validated`, `PUBLISHED`, `" published"`, `draft`,
  `waiting-for-validation`, `needs-revision`, `""` or `archived`
- **THEN** it MUST return `false`

#### Scenario: A mixed-case linked record does not count

- **GIVEN** the only linked status is `Validated`
- **WHEN** `assertEventMayBeApproved` is called with target `validated`
- **THEN** it MUST throw `ConflictError`

### Requirement: The event refusal carries today's message

When `assertEventMayBeApproved` refuses, it MUST throw a `ConflictError` whose message is "A
validated or published disaster event must have at least one associated published or validated
disaster record." and whose context is exactly `{ reason: "EVENT_REQUIRES_APPROVED_RECORD",
disasterEventId }`.

#### Scenario: The refusal

- **GIVEN** event `de-1` with no approved linked record
- **WHEN** `assertEventMayBeApproved` is called with target `published`
- **THEN** the error's message MUST be the text above
- **AND** its context MUST equal `{ reason: "EVENT_REQUIRES_APPROVED_RECORD", disasterEventId: "de-1" }`

### Requirement: The last approved record of an approved event cannot be deleted

`assertNotLastApprovedRecord` in `app/domains/disaster-events/domain/LastApprovedRecordRule.ts` MUST
throw for a `delete` operation when the record's status is approved, the linked event's status is
approved, and no entry of `linkedRecords` other than the record itself has an approved status. In
every other case it MUST return without throwing.

#### Scenario: The only approved record of an approved event

- **GIVEN** record status `validated`, linked event status `published`, and linked records holding
  only the record itself
- **WHEN** `assertNotLastApprovedRecord` is called with operation `delete`
- **THEN** it MUST throw `ConflictError`

#### Scenario: Another approved record lifts the guard

- **GIVEN** record status `published`, linked event status `validated`, and another linked record
  with status `validated`
- **WHEN** `assertNotLastApprovedRecord` is called with operation `delete`
- **THEN** it MUST return without throwing

#### Scenario: Another record that is not approved does not lift it

- **GIVEN** record status `published`, linked event status `published`, and another linked record
  with status `waiting-for-validation`
- **WHEN** `assertNotLastApprovedRecord` is called with operation `delete`
- **THEN** it MUST throw `ConflictError`

#### Scenario: The record's own entry never counts as another

- **GIVEN** record status `validated`, linked event status `validated`, and linked records holding
  the record itself with status `validated`, and nothing else
- **WHEN** `assertNotLastApprovedRecord` is called with operation `delete`
- **THEN** it MUST throw `ConflictError`

#### Scenario: The record's own entry in another letter case

- **GIVEN** a record id given in upper case, and linked records holding only that record's entry with
  the id in lower case and status `validated`, for an approved record of an approved event
- **WHEN** `assertNotLastApprovedRecord` is called with operation `delete`
- **THEN** it MUST throw `ConflictError`, because the entry is the record itself

#### Scenario: The record is not approved

- **GIVEN** record status `draft`, `needs-revision`, `waiting-for-validation` or `Validated`, and
  linked event status `published` with no other approved record
- **WHEN** `assertNotLastApprovedRecord` is called with operation `delete`
- **THEN** it MUST return without throwing

#### Scenario: The event is not approved, missing or another tenant's

- **GIVEN** record status `published`, and linked event status `draft`, `waiting-for-validation`,
  `needs-revision`, `Published` or `null`
- **WHEN** `assertNotLastApprovedRecord` is called with operation `delete`
- **THEN** it MUST return without throwing

### Requirement: The last approved record cannot leave approval

For a `status-change` operation, `assertNotLastApprovedRecord` MUST throw under the same conditions
as for a delete, but only when the target status is not approved. A change from one approved status
to the other MUST NOT be refused.

#### Scenario: Returning the last approved record

- **GIVEN** record status `published`, linked event status `published`, and no other approved record
- **WHEN** `assertNotLastApprovedRecord` is called with a status change to `needs-revision`, `draft`
  or `waiting-for-validation`
- **THEN** it MUST throw `ConflictError`

#### Scenario: Moving between approved statuses

- **GIVEN** record status `published`, linked event status `validated`, and no other approved record
- **WHEN** `assertNotLastApprovedRecord` is called with a status change to `validated` or `published`
- **THEN** it MUST return without throwing

#### Scenario: Returning when another approved record exists

- **GIVEN** record status `validated`, linked event status `published`, and another linked record
  with status `published`
- **WHEN** `assertNotLastApprovedRecord` is called with a status change to `needs-revision`
- **THEN** it MUST return without throwing

### Requirement: The record refusal carries today's message for its operation

The `ConflictError` MUST have the message "This is the only published or validated disaster record
linked to a validated or published disaster event. It cannot be deleted." for a delete, and the same
text ending "It cannot be returned for edit." for a status change. Its context MUST be exactly
`{ reason: "LAST_APPROVED_RECORD", disasterRecordId, operation }`.

#### Scenario: Delete refused

- **GIVEN** record `dr-1`, the only approved record of an approved event
- **WHEN** `assertNotLastApprovedRecord` is called with operation `delete`
- **THEN** the message MUST end "It cannot be deleted."
- **AND** the context MUST equal `{ reason: "LAST_APPROVED_RECORD", disasterRecordId: "dr-1", operation: "delete" }`

#### Scenario: Status change refused

- **GIVEN** record `dr-1`, the only approved record of an approved event
- **WHEN** `assertNotLastApprovedRecord` is called with a status change to `needs-revision`
- **THEN** the message MUST end "It cannot be returned for edit."
- **AND** the context MUST equal `{ reason: "LAST_APPROVED_RECORD", disasterRecordId: "dr-1", operation: "status-change" }`

### Requirement: Unlinking is not an operation of the rule

`RecordApprovalOperation` MUST have exactly two kinds, `delete` and `status-change`. Unlinking a
record from its event, or moving it to another event, MUST NOT be expressible, so the rule cannot be
applied to it (DEF-079, preserved).

#### Scenario: An unlink operation does not type-check

- **WHEN** a caller passes `{ kind: "unlink" }` to `assertNotLastApprovedRecord`
- **THEN** type-checking MUST report an error

### Requirement: The rules are pure domain functions

`EventApprovalRule.ts` and `LastApprovedRecordRule.ts` MUST NOT import from any Drizzle, NestJS,
React Router, `~/frontend` or database module, and MUST NOT change their inputs. The same input MUST
always give the same result.

#### Scenario: Loading the rules opens no database connection

- **GIVEN** a module that imports only the two rule files
- **WHEN** it is type-checked and loaded
- **THEN** type-checking MUST succeed
- **AND** `~/db.server` MUST NOT be loaded at runtime

#### Scenario: Inputs are left unchanged

- **GIVEN** an input whose linked lists are frozen
- **WHEN** either rule is called with it, whether it throws or not
- **THEN** no error other than the rule's own `ConflictError` MUST be thrown
