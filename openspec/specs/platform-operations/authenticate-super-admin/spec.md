# authenticate-super-admin Specification

## Purpose

Defines the observable behavior of `AuthenticateSuperAdminUseCase`, which gates authentication modes, mitigates email-enumeration timing oracles, throws uniform `AuthenticationError` on invalid credentials, and emits one non-secret audit log line per credential outcome.

## Requirements

### Requirement: AuthenticateSuperAdminUseCase authenticates valid Super Admin credentials

`AuthenticateSuperAdminUseCase.execute(command: AuthenticateSuperAdminCommand)` in `app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.ts` MUST verify form credentials against `ISuperAdminRepository` and `IPasswordHasher` and resolve to `AuthenticateSuperAdminResult` containing only `superAdminId` and validated `redirectTo`.

#### Scenario: Valid credentials succeed without dummy hashing

- **GIVEN** form authentication is enabled, a matching Super Admin exists (including mixed-case or padded email input), and `passwordHasher.compare` returns `true`
- **WHEN** `execute(command)` is called
- **THEN** it MUST resolve to `{ superAdminId, redirectTo }`
- **AND** `passwordHasher.compareAgainstDummy` MUST NOT be called

#### Scenario: Unsafe or missing redirect falls back on successful login

- **GIVEN** valid credentials and a `null`, `undefined`, external, non-admin, cross-language, or loop `rawRedirectTo`
- **WHEN** `execute(command)` is called
- **THEN** `redirectTo` in the result MUST equal `/${lang}/admin/country-accounts`

#### Scenario: Password whitespace is preserved unmodified

- **GIVEN** a valid email and a password containing leading or trailing spaces
- **WHEN** `execute(command)` is called
- **THEN** `passwordHasher.compare` MUST receive the exact unmodified `command.password` string

### Requirement: AuthenticateSuperAdminUseCase enforces language and auth-method gates

Before validating or looking up credentials, `AuthenticateSuperAdminUseCase.execute(command)` MUST validate `command.lang`, require at least one configured auth method (`ValidationError`), and require form auth to be enabled (`AuthorizationError`).

#### Scenario: Invalid or blank lang throws ValidationError before any dependency call

- **GIVEN** `command.lang` is blank or fails `SafeRedirectPath` language validation
- **WHEN** `execute(command)` is called
- **THEN** it MUST throw `ValidationError`
- **AND** `systemConfigPort`, `superAdminRepository`, `passwordHasher`, and `logger` MUST NOT be called

#### Scenario: Zero configured auth methods throws ValidationError

- **GIVEN** `snapshot.authenticationSupported` is missing, empty, or wholly invalid
- **WHEN** `execute(command)` is called
- **THEN** it MUST throw `ValidationError`
- **AND** `superAdminRepository`, `passwordHasher`, and `logger` MUST NOT be called

#### Scenario: Form auth disabled throws AuthorizationError

- **GIVEN** `snapshot.authenticationSupported` enables only `sso_azure_b2c`
- **WHEN** `execute(command)` is called
- **THEN** it MUST throw `AuthorizationError`
- **AND** `superAdminRepository`, `passwordHasher`, and `logger` MUST NOT be called

### Requirement: AuthenticateSuperAdminUseCase rejects invalid credentials uniformly and mitigates timing oracles

All credential rejections MUST throw `AuthenticationError("Email or password do not match")`. Blank/non-string passwords and malformed emails MUST fail before repository lookup. Unknown emails MUST call `compareAgainstDummy` before rejecting. Infrastructure errors MUST propagate unmodified.

#### Scenario: Unknown email executes dummy hashing then throws AuthenticationError

- **GIVEN** valid email syntax, non-empty password, and `superAdminRepository.findByEmail` returning `null`
- **WHEN** `execute(command)` is called
- **THEN** `passwordHasher.compareAgainstDummy` MUST be awaited with `command.password`
- **AND** `passwordHasher.compare` MUST NOT be called
- **AND** it MUST reject with `AuthenticationError("Email or password do not match")`

#### Scenario: Wrong password throws identical AuthenticationError

- **GIVEN** a matching Super Admin and `passwordHasher.compare` returning `false`
- **WHEN** `execute(command)` is called
- **THEN** `passwordHasher.compareAgainstDummy` MUST NOT be called
- **AND** it MUST reject with `AuthenticationError("Email or password do not match")`

#### Scenario: Blank password or malformed email fails before lookup

- **GIVEN** `command.password` is empty or non-string, or `EmailAddress.create(command.email)` throws `ValidationError`
- **WHEN** `execute(command)` is called
- **THEN** `superAdminRepository.findByEmail` and `passwordHasher` MUST NOT be called
- **AND** it MUST reject with `AuthenticationError("Email or password do not match")`

#### Scenario: Infrastructure failures propagate unmodified without logging

- **GIVEN** `systemConfigPort`, `superAdminRepository`, or `passwordHasher` throws an error (including corrupt row or case-variant duplicate errors)
- **WHEN** `execute(command)` is called
- **THEN** that original error MUST propagate unmodified without being converted to `AuthenticationError`
- **AND** `logger` MUST NOT be called

### Requirement: AuthenticateSuperAdminUseCase emits one non-secret audit log line per credential outcome

Each credential verification outcome MUST emit exactly one structured `ILogger` call containing zero emails, passwords, `passwordHash` values, or `rawRedirectTo` strings.

#### Scenario: Successful authentication logs one info line

- **GIVEN** valid Super Admin credentials
- **WHEN** `execute(command)` succeeds
- **THEN** `logger.info` MUST be called exactly once with `{ msg: "super_admin_login.succeeded", superAdminId, redirectFallbackUsed }`
- **AND** `logger.warn` MUST NOT be called
- **AND** the logged payload MUST NOT contain `command.email`, `command.password`, `passwordHash`, or `command.rawRedirectTo`

#### Scenario: Every credential failure logs one uniform warn line

- **GIVEN** a blank/non-string password, malformed email, unknown email, or wrong password
- **WHEN** `execute(command)` throws `AuthenticationError`
- **THEN** `logger.warn` MUST be called exactly once with `{ msg: "super_admin_login.failed", reason: "invalid_credentials" }`
- **AND** `logger.info` MUST NOT be called
- **AND** the logged payload MUST NOT contain `command.email`, `command.password`, `passwordHash`, `superAdminId`, or `command.rawRedirectTo`

### Requirement: AuthenticateSuperAdminUseCase stays framework- and infrastructure-free

`AuthenticateSuperAdminUseCase` MUST use a plain TypeScript constructor accepting `(logger, superAdminRepository, passwordHasher, systemConfigPort)` and MUST NOT import or reference Drizzle, NestJS, React Router, Express, `~/backend.server`, `~/utils`, `console.*`, or `process.env`.

#### Scenario: Clean dependency direction and zero framework coupling

- **GIVEN** `app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.ts`
- **WHEN** its imports, source, and TypeScript compilation are checked
- **THEN** it MUST contain zero framework, ORM, HTTP, legacy utility, `console.*`, or `process.env` imports or references
- **AND** `npx tsc --noEmit --watch false` MUST pass with zero errors
