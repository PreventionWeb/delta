## ADDED Requirements

### Requirement: findReturnAssignees returns the tenant's non-viewer users, excluding the acting user

`IValidatorCandidateRepository.findReturnAssignees(tenantId, excludingUserId)` SHALL resolve the
users who can be picked in the Return dialog's "Notify" list, matching legacy
`getReturnAssigneeUsers` (`app/db/queries/userCountryAccountsRepository.ts`). A user MUST be
included only when they have a `user_country_accounts` row for `tenantId` whose role is not
`data-viewer` (a row with a null role is excluded, as by SQL `<>`), and their email is verified.
The user whose id equals `excludingUserId` MUST be excluded. Results MUST be ordered by first name,
then last name, and each MUST carry `id`, `firstName`, `lastName` and `email`. A user who belongs
to another tenant only MUST NOT appear.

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
