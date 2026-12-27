# Tasks

## 1. Regression tests and migration fixes

Use the existing `tests/integration/db/queries/superAdminCredentialMigration.test.ts`
suite. The focused command is
`yarn vitest run tests/integration/db/queries/superAdminCredentialMigration.test.ts`.

- [x] 1.1 Add a B-1 regression test with an empty session search path, the retained seed migration, and the actual organization-table SQL in a reduced Drizzle run. Confirm it fails on the unpatched migration and asserts successful table creation without a seeded account.
- [x] 1.2 Add B-2 regression coverage for wrong nonempty input with legacy or rotated-only passwords. Confirm the unpatched migration fails the rejection assertions; the tests must check unchanged credentials, no completion marker or applied Drizzle entry, and successful corrected retry on the same database.
- [x] 1.3 Restore `search_path` in the retained seed migration, keeping the seed removed and observing Drizzle statement breakpoints. Confirm the B-1 regression passes.
- [x] 1.4 Add the fixed verifier from the authorized historical release and reject mismatches before any update or completion write. Adapt positive-input tests with a synthetic verifier substituted in test-local SQL only. Run the focused suite to confirm missing and incorrect inputs fail, valid input with no matches succeeds, eligible passwords are disabled, rotated and SSO-only accounts are preserved, and no-input and rerun behavior is unchanged.
- [x] 1.5 Update `_docs/installation/shared-instance-installation.md` and review it against actual exit and retry behavior. Distinguish rejected input from a prior recorded upgrade that needs manual verification and password rotation, and explain where to find the SQL error when the migration CLI omits it.

## 2. Isolated PostgreSQL/PostGIS acceptance

- [x] 2.1 On Node 24, run `yarn dbsync` against a disposable empty PostgreSQL 17/PostGIS database without operator input. Verify exit code 0, `public.organization` exists, all 59 migrations are recorded, and there are no super-admin accounts.
- [x] 2.2 Use the canonical v0.3.3 migrations to initialize a disposable upgrade baseline. With the unmodified candidate SQL and `yarn dbsync`, verify missing and incorrect inputs fail without credential changes or a completion marker and leave the ledger at 58. Verify a corrected retry on the same database succeeds, advances the ledger to 59, and disables the former default. Confirm the application password comparison rejects it.
- [x] 2.3 On a disposable v0.3.3 baseline with only rotated password accounts, verify valid input succeeds without changing their credentials. These acceptance runs verify the shipped verifier; keep the former plaintext password out of arguments, output, and files.
- [x] 2.4 Verify both binary build scripts still copy the canonical SQL and the binary upgrade includes it. Run the included remediation in a disposable `psql` session with `ON_ERROR_STOP`; verify wrong input fails without updating credentials or writing the completion row and the corrected retry succeeds. Clean up only the resources created for these checks.

## 3. Quality gates

- [x] 3.1 After any refactor, rerun the focused Vitest suite on Node 24 and run `yarn tsc` and scoped Prettier checks on changed supported file types; verify all checks pass.
- [x] 3.2 Review the diff for project anti-patterns, transaction and error handling, secret handling, and conformity with the delta spec. Obtain the project SOLID review and confirm the patch stays scoped to the migrations, tests, and operator documentation.
- [x] 3.3 Review the final operator guidance and acceptance evidence. Verify no account seed was restored, the journal remains unchanged, and the documentation does not imply a prior recorded migration will rerun.

## Workflow follow-up

- After all checks pass, sync the delta spec and archive the change on the same branch before raising the PR.
