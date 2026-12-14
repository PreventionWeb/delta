# Design

## Context

See [proposal.md](./proposal.md) for the regressions and the
[delta spec](./specs/database-migration-safety/spec.md) for the behavior.
Drizzle uses one transaction and connection for pending migrations. An earlier
SQL dump sets an empty session `search_path`, which persists as Drizzle moves
between files. Drizzle skips applied entries, and the remediation SQL also has
a completion marker for installations that run it through `psql`.

## Goals / Non-Goals

- **Goals:** Fix both regressions in the existing SQL; keep the remediation
  transaction and its retry behavior verifiable on both installation paths.
- **Non-goals:** No new migration, changes to Drizzle schema definitions or
  columns, production TypeScript types or interfaces, authentication handlers,
  binary packaging, or the Form-CSV-API `fieldsDef` pipeline.

## Decisions

1. **Restore `SET search_path = public;` in the historical seed migration.**
   Keep the default-account insert removed. A later migration cannot help
   because the first unqualified application DDL fails before it runs.
   Qualifying individual DDL statements would spread the fix across migrations
   that already depended on the restored setting.
2. **Verify the operator's input independently of account data.** Use a fixed
   bcrypt verifier derived from the authorized historical release, compatible
   with `public.crypt`. Check it in the existing first-run branch for
   nonempty passwords, after the missing-input check and before any account
   update. Raise an exception on a mismatch without including the input.
   Requiring a matching account instead would incorrectly reject databases
   whose passwords were all rotated. Preserve the marker lock and guard, the
   existing per-account bcrypt comparison, and the statement breakpoints.
3. **Reuse the canonical migration for binary installations.** The binary
   build already copies this SQL and the upgrade script includes it. `psql`
   with `ON_ERROR_STOP` reports failure; the failing `DO` statement commits
   neither credential changes nor a completion row. This does not imply
   rollback of earlier statements or version upgrades in the binary script.
4. **Test behavior and verify packaging separately.** Use Vitest/PGlite to
   exercise migration ordering, passwords, and the Drizzle ledger with synthetic
   accounts. For positive-input cases, substitute only the fixed verifier
   literal in test-local SQL; do not add a production override. Use disposable
   PostgreSQL 17/PostGIS to verify the complete `yarn dbsync` chain and the
   actual shipped verifier, which synthetic PGlite cases cannot establish.

## Risks / Trade-offs

- **Verifier derived from the wrong value:** check it against the authorized
  historical release in the isolated acceptance run. Stop if that source
  cannot be verified. Do not copy the former plaintext password into files,
  test fixtures, shell arguments, or output.
- **Already applied:** editing either SQL file does not cause Drizzle to rerun
  it. Document account verification and manual password rotation for an
  earlier ineffective upgrade; do not delete markers or ledger entries.
- **CLI hides the SQL error:** preserve a nonzero command exit and a
  non-secret-bearing database exception; document where the operator can find
  details when Drizzle's CLI omits them.

## Migration Plan

Verify fresh initialization and v0.3.3 upgrade on disposable databases before
release. Operators who encounter rejected input can supply the correct value
on retry. Operators with an earlier recorded ineffective upgrade must verify
and rotate the affected account password before reopening access. Rolling
back application code does not restore disabled credentials; use the existing
authorized account-recovery procedure if access needs to be restored.
