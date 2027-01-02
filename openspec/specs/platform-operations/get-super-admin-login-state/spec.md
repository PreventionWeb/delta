# get-super-admin-login-state Specification

## Purpose

Defines the observable behavior of `GetSuperAdminLoginStateUseCase`, which evaluates safe redirect targets, authentication capabilities, and non-secret readiness state while emitting one structured boundary audit log line.

## Requirements

### Requirement: GetSuperAdminLoginStateUseCase returns safe login state synchronously

`GetSuperAdminLoginStateUseCase.execute(query: GetSuperAdminLoginStateQuery)` in `app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.ts` MUST synchronously return a `SuperAdminLoginStateDto` containing validated `redirectTo`, auth capability booleans, and boolean `hasConfigErrors`.

#### Scenario: Healthy configuration returns ready login state

- **GIVEN** a valid `lang`, a valid same-language `/:lang/admin/<subpath>` `rawRedirectTo`, and a fully valid config snapshot supporting form, SSO, or both
- **WHEN** `execute(query)` is called
- **THEN** it MUST return `SuperAdminLoginStateDto` with `redirectTo` preserved, `isFormAuthSupported` and `isSSOAuthSupported` matching the configured methods, and `hasConfigErrors: false`

#### Scenario: Unsafe or missing redirect falls back to default admin route

- **GIVEN** `rawRedirectTo` is `null`, `undefined`, external, non-admin, cross-language, or targets an auth loop route
- **WHEN** `execute(query)` is called
- **THEN** `redirectTo` in the returned `SuperAdminLoginStateDto` MUST equal `/${lang}/admin/country-accounts`

#### Scenario: Misconfigured deployment exposes only boolean hasConfigErrors

- **GIVEN** a valid `AUTHENTICATION_SUPPORTED` value but one or more missing or invalid readiness fields
- **WHEN** `execute(query)` is called
- **THEN** `hasConfigErrors` MUST be `true`
- **AND** the returned DTO MUST NOT contain environment variable names, issue codes, issue messages, `invalidEntries`, or secret values

### Requirement: GetSuperAdminLoginStateUseCase fails fast on invalid language or zero auth methods

`GetSuperAdminLoginStateUseCase.execute(query)` MUST throw `ValidationError` without logging when `query.lang` is invalid or when no supported authentication method is configured.

#### Scenario: Invalid or blank lang throws ValidationError before config read

- **GIVEN** `query.lang` is blank or fails `SafeRedirectPath` language validation
- **WHEN** `execute(query)` is called
- **THEN** it MUST throw `ValidationError`
- **AND** `systemConfigPort.getConfigSnapshot` and `logger` MUST NOT be called

#### Scenario: Missing, empty, or wholly invalid AUTHENTICATION_SUPPORTED throws ValidationError

- **GIVEN** `snapshot.authenticationSupported` is `undefined`, empty, whitespace-only, or contains only unrecognized method names
- **WHEN** `execute(query)` is called
- **THEN** it MUST throw `ValidationError`
- **AND** `logger` MUST NOT be called

### Requirement: GetSuperAdminLoginStateUseCase emits one non-secret boundary log line

For each successful evaluation, `GetSuperAdminLoginStateUseCase.execute(query)` MUST emit exactly one structured `ILogger` call containing only non-secret diagnostic metadata. It MUST NOT log raw env var values, raw `invalidEntries` strings, `rawRedirectTo`, or secret values.

#### Scenario: Healthy evaluation logs one info line

- **GIVEN** a config snapshot with zero readiness issues and zero invalid auth entries
- **WHEN** `execute(query)` is called
- **THEN** `logger.info` MUST be called exactly once with `msg: "super_admin_login.state_evaluated"`, `hasConfigErrors: false`, `issueCount: 0`, `issueCodes: []`, `issueVariables: []`, `invalidAuthEntryCount: 0`, auth capability flags, and `redirectFallbackUsed`
- **AND** `logger.warn` MUST NOT be called

#### Scenario: Readiness errors or mixed invalid auth entries log one warn line

- **GIVEN** a config snapshot producing readiness issues or containing an unrecognized entry alongside a valid auth method
- **WHEN** `execute(query)` is called
- **THEN** `logger.warn` MUST be called exactly once with `msg: "super_admin_login.state_evaluated"`, `hasConfigErrors`, `issueCount`, `issueCodes`, `issueVariables`, `invalidAuthEntryCount`, auth capability flags, and `redirectFallbackUsed`
- **AND** the log payload MUST NOT contain raw env var values, raw `invalidEntries` strings, `rawRedirectTo`, or secret values
- **AND** `logger.info` MUST NOT be called

#### Scenario: Config port failure propagates unlogged

- **GIVEN** `systemConfigPort.getConfigSnapshot()` throws an unexpected error
- **WHEN** `execute(query)` is called
- **THEN** the error MUST propagate unmodified
- **AND** `logger` MUST NOT be called

### Requirement: GetSuperAdminLoginStateUseCase stays framework- and infrastructure-free

`GetSuperAdminLoginStateUseCase` MUST use a plain TypeScript constructor accepting `(logger: ILogger, systemConfigPort: ISystemConfigPort)` and MUST NOT import or reference Drizzle, NestJS, React Router, Express, `~/backend.server`, `~/utils`, `console.*`, or `process.env`.

#### Scenario: Clean dependency direction and zero framework coupling

- **GIVEN** `app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.ts`
- **WHEN** its imports, source, and TypeScript compilation are checked
- **THEN** it MUST contain zero framework, ORM, HTTP, legacy utility, `console.*`, or `process.env` imports or references
- **AND** `npx tsc --noEmit --watch false` MUST pass with zero errors
