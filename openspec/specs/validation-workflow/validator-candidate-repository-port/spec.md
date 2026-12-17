# validator-candidate-repository-port Specification

## Purpose

Defines `IValidatorCandidateRepository`, the port that resolves a tenant's users holding a single
role, for the `submit-validation` workflow action — an entity-type-agnostic, shared concern living
in `validation-workflow`'s own application layer (alongside `INotificationPort`). This port is a
mechanical query only: the validator-then-admin-fallback policy is owned by
`FindValidatorCandidatesUseCase` (see the `find-validator-candidates` spec), not this port (SOLID
review, DIP finding — the fallback business rule does not belong in the infrastructure adapter).

## Requirements

### Requirement: findByRole returns tenant-scoped users holding the given role, excluding the acting user

`IValidatorCandidateRepository.findByRole(tenantId, role, excludingUserId)` SHALL resolve the set of
users holding `role` (`"data-validator"` or `"admin"`) for `tenantId`, excluding the user identified
by `excludingUserId`. `findByRole` SHALL NOT apply any fallback between roles — it resolves exactly the
role it is called with, nothing else.

#### Scenario: findByRole mirrors legacy's role lookups

- **WHEN** `findByRole(tenantId, role, excludingUserId)` is called
- **THEN** it mirrors legacy's `getUserCountryAccountsWithValidatorRole` /
  `getUserCountryAccountsWithAdminRole` calls and their own exclusion of the current user
  (`new.tsx` lines 67-84)

#### Scenario: Validators for the tenant are returned, excluding the acting user

- **GIVEN** a tenant with three users holding the `"data-validator"` role, one of which is
  `excludingUserId`
- **WHEN** `findByRole(tenantId, "data-validator", excludingUserId)` is called
- **THEN** it SHALL resolve exactly the two validators that are not `excludingUserId`

#### Scenario: Admins for the tenant are returned, excluding the acting user

- **GIVEN** a tenant with two users holding the `"admin"` role, one of which is `excludingUserId`
- **WHEN** `findByRole(tenantId, "admin", excludingUserId)` is called
- **THEN** it SHALL resolve exactly the one admin that is not `excludingUserId`

#### Scenario: Validators from a different tenant are never returned

- **GIVEN** a user holding the `"data-validator"` role under a different tenant than `tenantId`
- **WHEN** `findByRole(tenantId, "data-validator", excludingUserId)` is called
- **THEN** that other-tenant user SHALL NOT appear in the resolved list

#### Scenario: No users hold the given role resolves an empty list, not an error

- **GIVEN** a tenant with zero users holding `"data-validator"` (excluding `excludingUserId`)
- **WHEN** `findByRole(tenantId, "data-validator", excludingUserId)` is called
- **THEN** it SHALL resolve an empty array, not reject

#### Scenario: findByRole never substitutes one role's results for another

- **GIVEN** a tenant with zero users holding the `"data-validator"` role and two users holding the
  `"admin"` role
- **WHEN** `findByRole(tenantId, "data-validator", excludingUserId)` is called
- **THEN** it SHALL resolve an empty array
- **AND** it SHALL NOT resolve the tenant's admin-role users — that branching is
  `FindValidatorCandidatesUseCase`'s responsibility, not this port's

### Requirement: findReturnAssignees returns the tenant's non-viewer users, excluding the acting user

`IValidatorCandidateRepository.findReturnAssignees(tenantId, excludingUserId)` SHALL resolve the
users who can be picked in the Return dialog's "Notify" list. A user MUST be
included only when they have a `user_country_accounts` row for `tenantId` whose role is set and is
not `data-viewer` (a null role is excluded, as by SQL `<>`), and their email is verified.
The user whose id equals `excludingUserId` MUST be excluded.

#### Scenario: Return assignees are tenant-only, ordered by name, with their contact fields

- **WHEN** `findReturnAssignees(tenantId, excludingUserId)` resolves
- **THEN** results MUST be ordered by first name, then last name, and each MUST carry `id`,
  `firstName`, `lastName` and `email`
- **AND** a user who belongs to another tenant only MUST NOT appear
- **AND** the result matches legacy `getReturnAssigneeUsers`
  (`app/db/queries/userCountryAccountsRepository.ts`)

#### Scenario: Collectors, validators and admins of the tenant are returned, viewers are not

- **GIVEN** tenant A with verified users "Ann" (`data-collector`), "Bob" (`data-validator`),
  "Cy" (`admin`) and "Dee" (`data-viewer`)
- **WHEN** `findReturnAssignees("tenant-A", "someone-else")` is called
- **THEN** it MUST resolve Ann, Bob and Cy, in that order, and not Dee

#### Scenario: The acting user, unverified users and other tenants' users are excluded

- **GIVEN** tenant A with verified `admin` "Cy" (the acting user), unverified `data-collector`
  "Eve", and tenant B with verified `data-validator` "Fay"
- **WHEN** `findReturnAssignees("tenant-A", cyId)` is called
- **THEN** it MUST resolve neither Cy, Eve nor Fay

#### Scenario: No eligible user gives an empty list

- **GIVEN** tenant A whose only other users are `data-viewer`s
- **WHEN** `findReturnAssignees("tenant-A", actingUserId)` is called
- **THEN** it MUST resolve an empty array, not reject
