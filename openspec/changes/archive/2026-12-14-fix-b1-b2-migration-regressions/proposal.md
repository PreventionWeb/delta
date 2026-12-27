# Proposal

## Why

The default-account removal also removed a PostgreSQL session setting that
fresh database migrations depend on (B-1). On existing databases, a mistyped
former default password can leave the credential active while the upgrade
reports success and cannot be retried through the normal workflow (B-2).

## What Changes

- Restore fresh installation through `yarn dbsync` without restoring the
  default super-admin account.
- Reject incorrect operator input before changing credentials or recording
  completion, so the operator can correct the input and retry.
- Preserve rotated passwords, SSO-only accounts, and input-free migration when
  there are no password-bearing super-admin accounts. A valid input can
  legitimately match zero accounts.
- Document verification and manual password rotation for databases that
  already recorded an ineffective upgrade.

## Capabilities

### New Capabilities

- `database-migration-safety`: Fresh installation without a default account
  and safe, retryable remediation of the former default super-admin password.

### Modified Capabilities

None.

## Impact

This is a security-sensitive change to two existing database migrations.
No new migration, journal entry, schema change, authentication API, or
dependency is required. Binary releases already use the same remediation SQL.

- `app/drizzle/migrations/20250909065957_populate_initial_super_admin_user.sql`:
  restore the schema selection needed by later migrations without seeding an account.
- `app/drizzle/migrations/20261209120000_disable_legacy_super_admin_password.sql`:
  verify the operator input against the trusted former default before remediation.
- `tests/integration/db/queries/superAdminCredentialMigration.test.ts`:
  add focused Vitest and PGlite regression coverage.
- `_docs/installation/shared-instance-installation.md`:
  explain rejection, corrected retries, and recovery after a recorded upgrade.

Acceptance also requires the real `yarn dbsync` workflow against disposable
PostgreSQL 17/PostGIS databases for fresh install and v0.3.3 upgrade.
