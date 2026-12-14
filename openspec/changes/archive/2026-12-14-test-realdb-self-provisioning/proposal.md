## Why

`yarn test:run3`, the real-PostgreSQL Vitest tier, only runs against a database someone has already
set up. `tests/integration-realdb/setup.ts` reads `DATABASE_URL` from `.env.test`. The committed
value is a Linux Unix-socket URL to a database (`testdb1`) that nothing creates or migrates. On
Windows the tier cannot run at all; this was recorded as a known limitation in
`openspec/changes/archive/2026-11-26-ca-he-csv-migration/design.md`. The DE/DR "0-early"
characterization pins live in this tier
(`_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md`, section
"Prerequisite — real-DB tier provisions its own database"), so the tier must be able to provision its
own database first. The only external requirement should be an environment that can run containers,
on Windows and Linux alike, so that the tier can be enabled in CI later.

There is also a safety gap today. `dotenv.config()` in `setup.ts` does not override variables that
are already set. A developer whose shell exports their dev `DATABASE_URL` therefore runs the tier,
cleanup deletes included, against their dev database.

## What Changes

- **New Vitest `globalSetup` for the real-DB tier** (`tests/integration-realdb/globalSetup.ts`). It
  runs once per `yarn test:run3`:
  1. Fails fast with an actionable message when Docker or Docker Compose is unavailable.
  2. Takes a cross-process run lock, so that two simultaneous runs cannot tear the container or
     database down under each other. A lock left behind by a dead process is reclaimed.
  3. Checks whether the dedicated real-DB test compose service is already running the pinned image.
     If it is, the setup reuses it. If not, it starts the service with `docker compose up -d --wait`.
  4. Connects over TCP (never a Unix socket) and verifies the server's PostgreSQL major version and
     PostGIS version against the pinned image tag.
  5. Creates the test database only if it does not exist. The database name is validated by the
     shared test-database name guard.
  6. Runs the real Drizzle migrations from `app/drizzle/migrations` into the same journal table
     `yarn dbsync` uses. A pre-existing database whose journal does not match the checkout (for
     example after a branch switch) is refused, never dropped (design Q8b).
  7. Hands the connection URL to test workers through Vitest `provide`/`inject`.
  8. Teardown removes only what this run created: it drops the database only if this run created
     it, and stops and removes the container only if this run started it. It then releases the lock.
- **New compose file `docker-compose.realdb-test.yml`.** It holds one PostGIS service pinned to the
  same `postgis/postgis:17-3.5` image as `docker-compose.yml`. It has its own explicit compose
  project name, its own container name and its own loopback-only host port, and its data lives on
  tmpfs. It never shares the `delta` project or the developer's `delta-local-db` container
  (recommended answer to open question Q1 in design.md).
- **`tests/integration-realdb/setup.ts` takes the URL from `inject()`.** It sets
  `process.env.DATABASE_URL` from `inject()` unconditionally, so neither an ambient shell
  `DATABASE_URL` nor `.env.test`'s socket URL can reach this tier. This is what lets
  `UnifiedSinglePortServer.test.ts` work: its Vite SSR module graph does not see `vi.mock` and reads
  `process.env.DATABASE_URL` directly.
- **Shared test-database name guard.** The `_test`/`_e2e`/`_playwright` suffix and identifier
  validation is lifted out of `tests/e2e/helpers/e2eDbGuard.ts` into a shared helper that both tiers
  use. E2E behaviour is unchanged.
- **`vitest.integration-realdb.config.ts` changes.** It registers the `globalSetup` and runs test
  files serially (recommended answer to open question Q3).
- **Docs updated** to describe the new way to run `test:run3`.
- **BREAKING (dev workflow only).** `test:run3` no longer uses `DATABASE_URL` from `.env.test` or
  the shell, and it now requires Docker. Linux developers who relied on a local socket database
  must run Docker instead (user decision 5).

## Capabilities

### New Capabilities

- `realdb-test-provisioning`: How the real-DB Vitest tier gets its database: Docker availability
  check, run lock, container reuse or start, version verification, create-if-missing, real
  migrations, URL hand-off to workers, ownership-scoped teardown, and the database-name guard it
  shares with E2E.

### Modified Capabilities

None. `e2e-database-safety` keeps its requirements word for word. Its guard implementation delegates
to the shared helper, but its observable behaviour (no fallback to `DATABASE_URL`, suffix and
identifier validation, marker-gated drop) does not change.

## Expected Files to Change

| File                                                                         | Reason                                                                                                                                                                      |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker-compose.realdb-test.yml` (new)                                       | Dedicated, pinned PostGIS service for the real-DB tier: explicit project name, loopback port, tmpfs data, fast healthcheck.                                                 |
| `tests/integration-realdb/globalSetup.ts` (new)                              | Vitest `globalSetup`: provisions once per run, calls `provide()`, returns the ownership-scoped teardown.                                                                    |
| `tests/integration-realdb/provisioning/provisionRealDb.ts` (new)             | Orchestrates reuse or start, version check, create-if-missing, migrate and teardown through injected ports, so it can be unit-tested without Docker.                        |
| `tests/integration-realdb/provisioning/dockerComposeRuntime.ts` (new)        | Adapter over `docker compose` (no shell; `execFile`): availability, service state, `up -d --wait`, published port, service-scoped stop and remove.                          |
| `tests/integration-realdb/provisioning/postgresAdmin.ts` (new)               | Adapter over `pg`: readiness retry, version check, database exists/create/drop, Drizzle `migrate()`.                                                                        |
| `tests/integration-realdb/provisioning/runLock.ts` (new)                     | Cross-process run lock with stale-lock reclaim.                                                                                                                             |
| `tests/integration-realdb/provisioning/migrationJournal.ts` (new)            | Pure check that a pre-existing database journal is an in-order prefix of the checked-out migrations.                                                                        |
| `tests/helpers/testDatabaseGuard.ts` (new)                                   | Shared database-name guard (identifier and test-suffix check), lifted from `e2eDbGuard.ts`.                                                                                 |
| `tests/e2e/helpers/e2eDbGuard.ts`                                            | Delegates the name and identifier check to the shared guard; error messages and behaviour unchanged.                                                                        |
| `tests/integration-realdb/setup.ts`                                          | Sets `process.env.DATABASE_URL` from `inject()` unconditionally; no longer trusts `.env.test` or the shell for the URL.                                                     |
| `tests/integration-realdb/databaseUrlOverride.test.ts` (new)                 | Pins `setup.ts`'s `DATABASE_URL` override in the tier (the only line keeping workers off a shell or `.env` database).                                                       |
| `tests/integration-realdb/nestjs/UnifiedSinglePortServer.test.ts`            | `beforeAll` warms `GET /` under a 300 s hook timeout, so the cold SSR compile and a fresh DB's ~10 s translation import happen in setup (task 6.3).                         |
| `vitest.integration-realdb.config.ts`                                        | Registers `globalSetup`; `fileParallelism: false` (Q3).                                                                                                                     |
| `tests/unit/helpers/testDatabaseGuard.test.ts` (new)                         | Unit tests for the shared guard.                                                                                                                                            |
| `tests/unit/integration-realdb/provisionRealDb.test.ts` (new)                | Unit tests for the orchestration with fake runtime, admin and lock, covering every ownership combination and failure path.                                                  |
| `tests/unit/integration-realdb/dockerComposeRuntime.test.ts` (new)           | Unit tests for compose argument building and output parsing, with a fake command runner.                                                                                    |
| `tests/unit/integration-realdb/fixtures/` (new)                              | Raw `docker compose` outputs captured on Compose v5.8.1 (`config`, `ps` absent/running/exited, `port`), as `.txt` so lint-staged Prettier leaves them byte-exact.           |
| `tests/unit/integration-realdb/runLock.test.ts` (new)                        | Unit tests for acquire, contention, stale reclaim (incl. a guard that cannot be removed), release, and write-failure cleanup.                                               |
| `tests/unit/integration-realdb/postgresAdmin.test.ts` (new)                  | Unit tests without Docker: readiness retry with last error, guard before connecting, `withConnectedClient`'s error handling. (Journal mismatch: `provisionRealDb.test.ts`.) |
| `tests/unit/integration-realdb/tempLockPath.ts` (new)                        | Shared temp lock-path helper and cleanup for the lock and orchestrator unit tests.                                                                                          |
| `tests/unit/integration-realdb/migrationJournal.test.ts` (new)               | Unit tests for the journal prefix, ahead and diverged cases.                                                                                                                |
| `tests/unit/integration-realdb/composeImagePin.test.ts` (new)                | Asserts that the test service image equals `docker-compose.yml`'s `db` image, so the versions cannot drift. Parses with `yaml`, not `js-yaml` (design D10).                 |
| `tests/unit/e2e/e2eDbGuard.test.ts`                                          | Stays green unchanged; adds no new cases (regression proof that E2E behaviour is unchanged).                                                                                |
| `.env.test`                                                                  | Comment saying `DATABASE_URL` here is used only by legacy `test:run1` and is ignored by `test:run3` (Q6).                                                                   |
| `example.env.test`                                                           | Header rewritten: `test:run3` needs no database URL, only Docker; the remaining vars are still read.                                                                        |
| `example.env`                                                                | Commented `DELTA_REALDB_TEST_PORT` entry, per the "new env vars go in example.env" convention; Compose also reads the repo-root `.env`.                                     |
| `package.json`, `yarn.lock`                                                  | `yaml` declared as a devDependency at the installed 2.9.0 (design D10); the lockfile change is only that spec joining the existing entry.                                   |
| `_docs/code-structure/testing.md`                                            | New "how to run test:run3" section: prerequisites, reuse and cleanup behaviour, leftovers, troubleshooting.                                                                 |
| `readme.md`                                                                  | Replaces the "configure .env.test with a test database URL" step.                                                                                                           |
| `.github/copilot-instructions.md`                                            | Changes "needs .env.test" to "needs Docker".                                                                                                                                |
| `openspec/config.yaml`                                                       | Same correction in the `context` testing block (line 36).                                                                                                                   |
| `_docs/human-direct-effects.md`                                              | Corrects the stale "testdb1" note.                                                                                                                                          |
| `.github/agents/test-writer.agent.md`, `.claude/agents/test-writer.agent.md` | Corrects "needs `.env.test`" in the tier table. Approved by the human 2026-12-10 (shared agent files; `.claude/` is gitignored).                                            |

## Database Migration

**No DB migration is required.** No schema change. The change runs the existing migrations
(`app/drizzle/migrations`, journal `public."__drizzle_migrations__"`) against a fresh or reused test
database, with `migrate()` from `drizzle-orm/node-postgres/migrator`, as E2E already does.
`tests/integration/db/testSchema/` is untouched.

## Test Approach

- **Unit (node project, `yarn test:run2`):** All provisioning decisions are tested with fakes for
  the container runtime, the Postgres admin and the lock: reuse vs start, created vs existing
  database, the teardown ownership matrix, Docker unavailable, version mismatch, guard rejection,
  lock contention and stale reclaim. The compose image pin is also unit-tested.
- **Real-DB tier (`yarn test:run3`), the acceptance evidence:**
  - A full run on Windows (Docker Desktop) from a clean state.
  - A run with leftovers present (container up and database present).
  - A run while a second run holds the lock.
  - `UnifiedSinglePortServer.test.ts` green.
  - The same full run on Linux. This needs a Linux host or WSL2 distro with Docker; it is
    human-owned evidence if this machine cannot provide it.
- No DOM or Playwright changes. `ui-classification: non-visual`.

## Security & Multi-Tenancy Impact

**Safety-sensitive (destructive test-infrastructure operations), not tenant-scoping-sensitive.**

- The tier gains code that runs `DROP DATABASE` and stops containers. Every destructive step is
  gated twice: the database name must pass the shared guard, and this run must have created the
  object. A reused container or a pre-existing database is never removed.
- An ambient or `.env.test` `DATABASE_URL` can no longer route this tier's data writes and cleanup
  deletes to a developer's dev database. Today it can.
- The test service publishes its port on `127.0.0.1` only and uses fixed, non-secret test
  credentials on an ephemeral tmpfs volume.
- No application code, query or `countryAccountsId` scoping changes.

## Out of Scope / Follow-ups

- Splitting the Vitest `node` project into pure-unit and PGlite tiers.
- Changing how PGlite builds its schema.
- Enabling `test:run3` (or any tier) in CI. `.github/workflows/unog-prod.deploy.yml` still writes
  `.env.test` with `DATABASE_URL`. That step becomes irrelevant to `test:run3` and should be
  revisited when CI is enabled, possibly with an explicit "externally managed server" override
  (see design.md Q6).
- E2E self-provisioning its container (E2E only shares the guard helper here).
- Fixing any individual realdb test's assertions. If a test fails for a reason unrelated to
  provisioning, the implementer stops and reports it (tasks.md).
- Making `createTestIds()` emails collision-proof. This is only needed if file parallelism is
  re-enabled (design.md Q3).
- Pinning the image by digest rather than tag (design.md Q4).
