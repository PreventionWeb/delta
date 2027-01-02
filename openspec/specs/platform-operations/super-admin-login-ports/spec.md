# super-admin-login-ports Specification

## Purpose

Defines the framework-free application port interfaces isolating Super Admin lookup, password verification with timing-oracle mitigation, and runtime configuration snapshots from platform-operations use cases.

## Requirements

### Requirement: ISuperAdminRepository performs platform-wide email lookup

`ISuperAdminRepository` in `app/domains/platform-operations/application/ports/ISuperAdminRepository.ts` MUST declare `findByEmail(email: EmailAddress): Promise<SuperAdmin | null>` with no tenant or transaction parameter. Implementations MUST match email case-insensitively and resolve `null` when absent.

#### Scenario: Existing Super Admin matches email case-insensitively

- **GIVEN** a stored Super Admin account whose email matches the normalized `EmailAddress`
- **WHEN** `findByEmail(email)` is called
- **THEN** the implementation MUST resolve to a `SuperAdmin` entity representing that account
- **AND** no `countryAccountsId` filter SHALL be required (ADR-010)

#### Scenario: Unknown email resolves null instead of throwing

- **GIVEN** no Super Admin account matches the given `EmailAddress`
- **WHEN** `findByEmail(email)` is called
- **THEN** the implementation MUST resolve to `null`
- **AND** it MUST NOT throw `NotFoundError`, allowing the caller to run dummy password verification

#### Scenario: Unvalidated email or tenant parameter is rejected at compile time

- **GIVEN** a caller passing a raw `string` email or an extra `tenantId` argument to `findByEmail`
- **WHEN** TypeScript type-checking runs
- **THEN** compilation MUST fail with a type error

### Requirement: IPasswordHasher verifies passwords and supports dummy hashing

`IPasswordHasher` in `app/domains/platform-operations/application/ports/IPasswordHasher.ts` MUST declare `compare(plaintext: string, passwordHash: string): Promise<boolean>` and `compareAgainstDummy(plaintext: string): Promise<void>` to enable constant-work verification when an account does not exist.

#### Scenario: Matching plaintext and stored hash verify successfully

- **GIVEN** a non-empty plaintext password and its matching stored password hash
- **WHEN** `compare(plaintext, passwordHash)` is called
- **THEN** it MUST resolve to `true`

#### Scenario: Mismatched or empty inputs return false without throwing

- **GIVEN** a wrong password, an empty plaintext string, or an empty hash string
- **WHEN** `compare(plaintext, passwordHash)` is called
- **THEN** it MUST resolve to `false`
- **AND** it MUST NOT throw for empty or mismatched inputs

#### Scenario: Unknown account runs comparable-cost dummy verification

- **GIVEN** a login attempt for an email address with no matching Super Admin
- **WHEN** `compareAgainstDummy(plaintext)` is called
- **THEN** the implementation MUST perform a comparable-cost hash check against a dummy hash
- **AND** it MUST resolve to `void` so callers cannot branch on a dummy boolean result

### Requirement: ISystemConfigPort returns a synchronous configuration snapshot

`ISystemConfigPort` in `app/domains/platform-operations/application/ports/ISystemConfigPort.ts` MUST declare `getConfigSnapshot(): SystemConfigSnapshot`, returning a synchronous point-in-time read of all optional configuration fields without policy parsing, silent fallback, or logging.

#### Scenario: Snapshot supplies optional readiness and authentication fields

- **GIVEN** a runtime environment supplying some or all configuration variables
- **WHEN** `getConfigSnapshot()` is called
- **THEN** it MUST return a `SystemConfigSnapshot` containing the configured values
- **AND** missing environment keys MUST be represented as `undefined`

#### Scenario: Port omits duplicated policy evaluation methods

- **GIVEN** a consumer needing parsed auth capabilities or a readiness evaluation
- **WHEN** inspecting `ISystemConfigPort`
- **THEN** it MUST expose only `getConfigSnapshot()` so `AuthCapabilities.parseConfig` and `SystemReadinessReport.evaluate` remain pure domain calls

### Requirement: Application ports exclude framework, ORM, and environment imports

The port files under `app/domains/platform-operations/application/ports/` MUST NOT import frameworks, Drizzle, NestJS, React Router, Express, loggers, `~/backend.server`, `~/utils`, or `process.env`. Only `import type` references to `../../domain/` are permitted where needed.

#### Scenario: Allowed type-only domain imports and zero runtime imports

- **GIVEN** the three port files `ISuperAdminRepository.ts`, `IPasswordHasher.ts`, and `ISystemConfigPort.ts`
- **WHEN** their imports and TypeScript compilation are checked
- **THEN** `ISuperAdminRepository.ts` MUST import only types `EmailAddress` and `SuperAdmin` from `../../domain/`
- **AND** `ISystemConfigPort.ts` MUST import only type `SystemConfigSnapshot` from `../../domain/SystemReadinessReport`
- **AND** `IPasswordHasher.ts` MUST have zero imports
- **AND** `npx tsc --noEmit --watch false` MUST pass with zero errors
