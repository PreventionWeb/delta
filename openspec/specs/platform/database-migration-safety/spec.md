# database-migration-safety Specification

## Purpose

Ensure fresh databases can be initialized without a default super-admin
credential and upgrades retire published default passwords without operator
input.

## Requirements

### Requirement: Fresh database initialization without a default super-admin

On an empty supported PostgreSQL/PostGIS database, `yarn dbsync` MUST apply
the full migration chain successfully without operator password input or
creating a super-admin account.

#### Scenario: Initialize an empty database

- **GIVEN** an empty database with PostGIS available
- **WHEN** the operator runs `yarn dbsync` without a former default password
- **THEN** the command exits successfully, the application schema includes `public.organization`, and the migration ledger records all pending migrations
- **AND** no super-admin account is created

### Requirement: Upgrade without operator input

Every supported upgrade path MUST complete without the former default password.
The upgrade MUST disable super-admin passwords that are byte-identical to a
published seed, and MUST NOT change any other password. It MUST NOT record the
optional former-default sweep as complete when that sweep did not run.

#### Scenario: Untouched seed is disabled without input

- **GIVEN** an existing database with an untouched published seed, a rotated password, and an SSO-only super-admin account
- **WHEN** the upgrade runs without a former default password
- **THEN** it succeeds, disables only the untouched seed, and records the seed remediation
- **AND** the optional sweep is not recorded as complete

### Requirement: Refuse published defaults at super-admin sign-in

Super-admin password sign-in MUST refuse the former default password on any
account, whatever salt its stored hash uses, and MUST refuse any account whose
stored hash is a published seed. The response MUST be the same as for a wrong
password.

#### Scenario: Independently salted former default

- **GIVEN** a super-admin account whose stored hash is an independently salted copy of the former default
- **WHEN** someone signs in with the former default password
- **THEN** sign-in is refused and a warning without credentials is logged

### Requirement: Reject incorrect optional input without completion

If former default password input is supplied, the upgrade MUST reject an
incorrect value. Rejection MUST leave credentials unchanged, record no
completion, and report failure without exposing the supplied value.

#### Scenario: Incorrect input is rejected and a corrected retry works

- **GIVEN** an existing database with a super-admin still using the former default password and no recorded remediation
- **WHEN** the operator supplies an incorrect nonempty value
- **THEN** the upgrade fails, leaving the password unchanged and neither a completion marker nor an applied remediation entry in the Drizzle ledger
- **AND** a subsequent attempt with the correct value succeeds and disables password sign-in with the former default

#### Scenario: Incorrect input is rejected even when all passwords were rotated

- **GIVEN** an existing database with password-bearing super-admin accounts that have all rotated away from the former default and no recorded remediation
- **WHEN** the operator supplies an incorrect nonempty value
- **THEN** the upgrade fails without changing credentials or recording remediation completion

### Requirement: Preserve unrelated credentials during remediation

With valid optional input, the sweep MUST disable passwords matching the former
default while preserving account records, rotated passwords, and SSO behavior.

#### Scenario: Valid input disables only matching passwords

- **GIVEN** an existing database with a mix of former-default, rotated, and SSO-only super-admin accounts
- **WHEN** the operator upgrades with the correct former default password
- **THEN** the upgrade succeeds and records remediation completion
- **AND** only matching passwords are disabled; all account records, rotated passwords, and SSO behavior are preserved

#### Scenario: Valid input matches no account

- **GIVEN** an existing database with password-bearing super-admin accounts that have all rotated away from the former default
- **WHEN** the operator upgrades with the correct former default password
- **THEN** the upgrade succeeds and records remediation completion without changing credentials

#### Scenario: No account has a password

- **GIVEN** an existing database with no super-admin accounts or only SSO-only super-admin accounts with empty passwords
- **WHEN** the operator upgrades without supplying the former default password
- **THEN** the upgrade succeeds and records remediation completion without changing any account

#### Scenario: Remediation was already recorded

- **GIVEN** the remediation is recorded as complete
- **WHEN** the operator reruns the upgrade without supplying the former default password
- **THEN** the upgrade succeeds without repeating remediation or changing credentials
