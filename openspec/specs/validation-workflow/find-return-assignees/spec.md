# find-return-assignees Specification

## Purpose

Resolves the tenant users a reviewer can pick in the hazardous-event Return dialog's "Notify" list,
matching legacy `getReturnAssigneeUsers`, through the validator-candidate repository port.

## Requirements

### Requirement: FindReturnAssigneesUseCase resolves the tenant's return assignees, excluding the acting user

`FindReturnAssigneesUseCase.execute({ tenantId, excludingUserId })` SHALL resolve exactly what
`IValidatorCandidateRepository.findReturnAssignees(tenantId, excludingUserId)` resolves, in the
same order. Unlike `FindValidatorCandidatesUseCase`, it MUST NOT fall back to any other list when
the result is empty (legacy shows "No users are available for assignment." instead).

#### Scenario: Assignees pass through unchanged

- **GIVEN** a repository whose `findReturnAssignees("tenant-A", "u1")` resolves `[ann, bob]`
- **WHEN** `execute({ tenantId: "tenant-A", excludingUserId: "u1" })` is called
- **THEN** it MUST resolve `[ann, bob]`, and `findReturnAssignees` MUST have been called once with
  `("tenant-A", "u1")`

#### Scenario: An empty list is returned as empty, with no fallback

- **GIVEN** a repository whose `findReturnAssignees` resolves `[]`
- **WHEN** `execute({ tenantId: "tenant-A", excludingUserId: "u1" })` is called
- **THEN** it MUST resolve `[]`, and `findByRole` MUST NOT have been called
