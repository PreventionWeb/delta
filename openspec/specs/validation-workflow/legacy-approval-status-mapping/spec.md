# legacy-approval-status-mapping Specification

## Purpose

Translates between the approval status strings stored in legacy columns and CSV files and the workflow
statuses, so every domain that still handles legacy values reads them the same way.

## Requirements

### Requirement: A legacy approval status maps to one workflow status

`legacyApprovalStatusToStatus(value)` in
`app/domains/validation-workflow/application/approvalStatusMapping.ts` MUST return the workflow status
for a legacy value, and `null` for any other string. The match MUST be exact, including letter case.

#### Scenario: Known legacy values

- **WHEN** it is called with `""`, `draft`, `waiting-for-validation`, `needs-revision`, `validated` or
  `published`
- **THEN** it MUST return `DRAFT`, `DRAFT`, `SUBMITTED`, `REVISION_REQUESTED`, `APPROVED` or
  `PUBLISHED` respectively

#### Scenario: Values outside the legacy list

- **WHEN** it is called with `Published`, `" published"`, `rejected` or `unknown`
- **THEN** it MUST return `null`

### Requirement: A workflow status maps to its legacy value

`statusToLegacyApprovalStatus(status)` MUST return the legacy value for every workflow status.
`REJECTED` has no legacy value, so it MUST return an empty string.

#### Scenario: Statuses that have a legacy value

- **GIVEN** any workflow status except `REJECTED`
- **WHEN** it is mapped to its legacy value and back
- **THEN** the result MUST be the original status

#### Scenario: Rejected

- **WHEN** it is called with `REJECTED`
- **THEN** it MUST return `""`
