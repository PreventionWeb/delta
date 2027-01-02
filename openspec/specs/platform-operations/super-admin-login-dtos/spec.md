# super-admin-login-dtos Specification

## Purpose

Defines the plain serializable query, command, state, and result DTO interfaces crossing the Super Admin login application boundary while concealing secrets, diagnostics, and presentation-only tokens.

## Requirements

### Requirement: Login state query and DTO define the page-load contract

`app/domains/platform-operations/application/dto/SuperAdminLoginDto.ts` MUST export `readonly` interfaces `GetSuperAdminLoginStateQuery` (`lang`, optional nullable `rawRedirectTo`) and `SuperAdminLoginStateDto` (`redirectTo`, `isFormAuthSupported`, `isSSOAuthSupported`, `hasConfigErrors`).

#### Scenario: Valid login state query and DTO shape

- **GIVEN** a caller constructing a `GetSuperAdminLoginStateQuery` with `lang` and an optional or `null` `rawRedirectTo`
- **WHEN** a `SuperAdminLoginStateDto` is returned for the login page
- **THEN** the DTO MUST expose only `redirectTo`, `isFormAuthSupported`, `isSSOAuthSupported`, and `hasConfigErrors` as `readonly` properties

#### Scenario: Presentation concerns and mutation are disallowed at compile time

- **GIVEN** code attempting to mutate a `SuperAdminLoginStateDto` field or attach `csrfToken`
- **WHEN** TypeScript type-checking runs
- **THEN** compilation MUST fail with a type error because CSRF cookie handling belongs in the presentation layer

### Requirement: SuperAdminLoginStateDto conceals configuration internals and secrets

`SuperAdminLoginStateDto` MUST represent deployment readiness only through the boolean `hasConfigErrors` flag and MUST NOT expose environment variable names, `ReadinessIssue` entries, `invalidEntries`, raw config values, or secret values.

#### Scenario: Misconfigured deployment reports only a boolean error flag

- **GIVEN** one or more missing or invalid environment variables during login state evaluation
- **WHEN** `SuperAdminLoginStateDto` is produced
- **THEN** `hasConfigErrors` MUST be `true`
- **AND** the DTO MUST NOT carry any environment variable name, issue code, issue message, or secret value

#### Scenario: Healthy deployment reports no configuration errors

- **GIVEN** all required environment variables are valid
- **WHEN** `SuperAdminLoginStateDto` is produced
- **THEN** `hasConfigErrors` MUST be `false`

### Requirement: Authentication command and result DTOs enforce non-secret output

`SuperAdminLoginDto.ts` MUST export `readonly` interfaces `AuthenticateSuperAdminCommand` (`email`, `password`, `lang`, optional nullable `rawRedirectTo`) and `AuthenticateSuperAdminResult` (`superAdminId`, `redirectTo`), excluding hashes, entities, and raw credentials from the result.

#### Scenario: Credential submission command carries raw input values

- **GIVEN** a Super Admin login form submission
- **WHEN** constructing an `AuthenticateSuperAdminCommand`
- **THEN** it MUST carry `email`, `password`, `lang`, and optional nullable `rawRedirectTo` as `readonly` fields

#### Scenario: Authentication result exposes only account identifier and redirect

- **GIVEN** a successful Super Admin authentication
- **WHEN** constructing an `AuthenticateSuperAdminResult`
- **THEN** it MUST expose only `superAdminId` and validated `redirectTo`
- **AND** it MUST NOT include `passwordHash`, a `SuperAdmin` entity instance, or plaintext credentials

### Requirement: Login DTO module has zero imports

`app/domains/platform-operations/application/dto/SuperAdminLoginDto.ts` MUST contain only plain serializable primitive DTO declarations and zero `import` statements of any kind.

#### Scenario: Zero domain, framework, or runtime dependencies

- **GIVEN** `app/domains/platform-operations/application/dto/SuperAdminLoginDto.ts`
- **WHEN** its source and TypeScript compilation are checked
- **THEN** the file MUST contain zero `import` statements
- **AND** all exported DTO properties MUST be serializable primitives (`string`, `boolean`, `null`, `undefined`)
- **AND** `npx tsc --noEmit --watch false` MUST pass with zero errors
