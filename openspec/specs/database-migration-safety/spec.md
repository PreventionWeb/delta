# database-migration-safety Specification

## Purpose

Ensure fresh databases can be initialized without a default super-admin
credential and upgrades can safely retire the former default password.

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

### Requirement: Reject missing or incorrect upgrade input without completion

On the first remediation attempt with password-bearing super-admin accounts,
the upgrade MUST reject missing or incorrect former default password input.
Rejection MUST leave credentials unchanged, record no remediation completion,
and report failure without exposing the supplied value.

#### Scenario: Missing input is rejected

- **GIVEN** an existing database with a password-bearing super-admin account and no recorded remediation
- **WHEN** the upgrade runs without a former default password
- **THEN** it fails without changing credentials or recording remediation completion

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

With valid input, remediation MUST disable passwords matching the former
default while preserving account records, rotated passwords, and SSO behavior.
If there are no password-bearing accounts or remediation is already recorded,
the upgrade MUST NOT require input.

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
