## MODIFIED Requirements

### Requirement: WORKFLOW_REPOSITORY and NOTIFICATION_PORT are not exported from ValidationWorkflowModule

`ValidationWorkflowModule`'s `exports` array SHALL contain `ProcessWorkflowActionUseCase`,
`InitializeWorkflowInstanceUseCase`, `DeleteWorkflowInstanceUseCase`,
`GetWorkflowInstanceByEntityUseCase`, `ListWorkflowInstancesByEntityIdsUseCase`,
`FindValidatorCandidatesUseCase`, `ApplyImportedWorkflowStatusUseCase` and
`FindReturnAssigneesUseCase`. Neither `WORKFLOW_REPOSITORY` nor `NOTIFICATION_PORT` MUST appear in
`exports` — every cross-domain consumer depends on one of these eight use cases, never on either
adapter directly. (The list was already seven in code before this change; this brings the
requirement up to date and adds `FindReturnAssigneesUseCase`.) (This widens the exported-use-case list from the original Decision
4 above, which named only `ProcessWorkflowActionUseCase`; the "neither token is
exported" half of that decision is otherwise unchanged. An earlier version of
`ca-hazardous-events-module` exported `WORKFLOW_REPOSITORY` directly for
`HazardousEventsModule`'s own use — that export was reverted; see
`hazardous-events-module-wiring`'s own spec for why.)

#### Scenario: Importing module cannot resolve WORKFLOW_REPOSITORY directly

- **GIVEN** a second NestJS module imports `ValidationWorkflowModule`
- **WHEN** that module attempts to inject `WORKFLOW_REPOSITORY` (e.g. via a
  `useFactory` provider's `inject` array)
- **THEN** NestJS SHALL throw a "no provider for WORKFLOW_REPOSITORY" style resolution
  error, because the token is not re-exported

#### Scenario: Importing module cannot resolve NOTIFICATION_PORT directly

- **GIVEN** a second NestJS module imports `ValidationWorkflowModule`
- **WHEN** that module attempts to inject `NOTIFICATION_PORT` (e.g. via a
  `useFactory` provider's `inject` array)
- **THEN** NestJS SHALL throw a "no provider for NOTIFICATION_PORT" style resolution
  error, because the token is not re-exported

#### Scenario: ValidationWorkflowModule's exports array contains exactly the five use cases, and neither hidden token

- **WHEN** `ValidationWorkflowModule`'s `@Module()` metadata is inspected after
  this change
- **THEN** `exports` contains exactly `ProcessWorkflowActionUseCase`,
  `InitializeWorkflowInstanceUseCase`, `DeleteWorkflowInstanceUseCase`,
  `GetWorkflowInstanceByEntityUseCase`, `ListWorkflowInstancesByEntityIdsUseCase`,
  `FindValidatorCandidatesUseCase`, `ApplyImportedWorkflowStatusUseCase` and
  `FindReturnAssigneesUseCase` (eight entries; the scenario title is kept for delta continuity)
- **AND** `exports` does not contain `WORKFLOW_REPOSITORY` or `NOTIFICATION_PORT`

## ADDED Requirements

### Requirement: FindReturnAssigneesUseCase is resolvable from ValidationWorkflowModule

`ValidationWorkflowModule` SHALL provide and export `FindReturnAssigneesUseCase`, built with the
same `VALIDATOR_CANDIDATE_REPOSITORY` singleton `FindValidatorCandidatesUseCase` uses. The
repository token MUST stay unexported.

#### Scenario: FindReturnAssigneesUseCase resolves with the module's repository singleton

- **WHEN** `module.get(FindReturnAssigneesUseCase)` is called on a compiled
  `ValidationWorkflowModule`
- **THEN** the returned value is defined
- **AND** its repository is the exact object `module.get(VALIDATOR_CANDIDATE_REPOSITORY)` returns

#### Scenario: A second module can inject FindReturnAssigneesUseCase

- **GIVEN** a test module that imports `ValidationWorkflowModule` and provides a class injecting
  `FindReturnAssigneesUseCase`
- **WHEN** the test module is compiled with strict resolution
- **THEN** compilation MUST succeed and the injected instance MUST be defined
