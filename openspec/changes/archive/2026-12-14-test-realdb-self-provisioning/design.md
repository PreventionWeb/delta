## Context

See proposal.md (Why) for the motivation. This section covers only the current state that shapes the
approach. It was verified on 2026-12-10 on branch `test/realdb-self-provisioning`.

- **`vitest.integration-realdb.config.ts`.** `mergeConfig(viteConfig, …)`; `include` is
  `tests/integration-realdb/**/*.test.{ts,tsx}`; `setupFiles` is
  `./tests/integration-realdb/setup.ts`; 60 s test and hook timeouts; no `globalSetup`; default file parallelism (Vitest 4.1.10, default
  `forks` pool).
- **`tests/integration-realdb/setup.ts`.**
  - `dotenv.config({ path: ".env.test" })` does not override variables already set, so an exported
    shell `DATABASE_URL` wins today.
  - It builds a `pg` `Pool` from `process.env.DATABASE_URL` and `vi.mock("~/db.server")` to expose
    it as `dr`.
  - It also stubs `globalThis.createTranslationGetter` and calls `initCookieStorage()`, which needs
    `SESSION_SECRET` from `.env.test`.
- **`.env.test` (committed).** Socket `DATABASE_URL` to `testdb1`, plus `PORT`, `SESSION_SECRET`,
  `AUTHENTICATION_SUPPORTED`, `PUBLIC_URL`. Other readers of this file:
  - Legacy `test:run1` (`app/tests/all.ts` → `loadEnvFile("test")` in `app/utils/env.ts`) reads it
    and _does_ overwrite `process.env`.
  - `.github/workflows/unog-prod.deploy.yml` writes its own `.env.test` for a (commented-out)
    `test:run3` step.
- **`UnifiedSinglePortServer.test.ts`.**
  - It calls `createUnifiedServer()` (`server.ts`). That runs `initServer()` (`app/init.server.tsx`:
    `initDB()` from `process.env.DATABASE_URL`, NestJS context, `importTranslationsIfNeeded()`,
    which is not awaited and queries `dts_system_info`).
  - It then starts Vite in `middlewareMode` and loads React Router through
    `viteDevServer.ssrLoadModule(...)`. That SSR module graph runs in the same worker process but
    does not see `vi.mock`. Its own `~/db.server` reads `process.env.DATABASE_URL` directly.
- **E2E precedent.**
  - `tests/e2e/global.setup.ts`: `DROP DATABASE IF EXISTS` + `CREATE DATABASE` + `migrate()`.
  - `tests/e2e/global.teardown.ts`: marker-gated drop.
  - `tests/e2e/helpers/e2eDbGuard.ts`: suffix and identifier guard; reads only
    `PLAYWRIGHT_DATABASE_URL`; never falls back to `DATABASE_URL`.
  - E2E does not start a container. Its unconditional pre-drop contradicts user decisions 3 and 4,
    so only the guard is reused here, not the setup flow.
- **Docker on this machine.**
  - Compose v5.8.1.
  - `delta-local-db` (compose project `delta`, service `db`, `postgis/postgis:17-3.5`, `0.0.0.0:5432`)
    holds the developer's `dts_development` and the E2E `e2e_playwright` databases.
  - The repo's default compose project name is `delta`, the same as the dev stack.
- **Migrations.** 69 SQL files (69 journal entries) in `app/drizzle/migrations`. They seed what the tier's tests depend
  on: countries, sectors (`PRODUCTIVE_SECTOR_ID` `7d5c9d4f-…` comes from
  `20250813075915_populate_category_asset_and_sector_data.sql`), the HIP taxonomy and
  `dts_system_info`. They create only per-database objects (`postgis`, `pgcrypto` extensions); there
  is no `CREATE ROLE`, `ALTER SYSTEM` or tablespace.

### Project metadata

- **ui-classification:** `non-visual`. No presentation-layer, route or component change, so the
  design-system, prototype and visual-parity metadata is not applicable, and Gate 9 is skipped
  explicitly.
- **Form-CSV-API / `fieldsDef` impact:** none.
- **Drizzle schema changes:** none. **DB migration:** none.
- **Test infrastructure:**
  - Unit tests run in the Vitest `node` project (`yarn test:run2`). The provisioning logic sits
    behind injected ports, so no Docker or Postgres is needed.
  - Acceptance is `yarn test:run3` against the real container this change provisions.
  - PGlite cannot stand in. The subject under test _is_ the real-server provisioning, and the tier
    exists for behaviour PGlite cannot reproduce (for example the concurrent-transaction proof in
    `DrizzleCausalChainRepository.realdb.test.ts`).

## Goals / Non-Goals

**Goals:**

- One command, `yarn test:run3`, provisions, runs and cleans up. It needs only Docker, and works on
  Windows and Linux.
- Every destructive action is double-gated: the name guard, plus ownership by this run.
- The provisioning logic is unit-testable without Docker.

**Non-Goals (design-level, in addition to the proposal's out-of-scope list):**

- No per-worker databases or schemas (Q3).
- No "bring your own server" override variable (Q6).
- No automatic adoption or cleanup of leftovers from crashed runs (Q8).
- No change to E2E's own setup or teardown flow.

## Decisions

### D1 — Dedicated compose file and explicit project, not a service added to `docker-compose.yml`

New `docker-compose.realdb-test.yml`, sketched below (the exact keys are for the implementer):

```yaml
name: delta-realdb-test
services:
  db:
    container_name: delta-realdb-test-db
    image: postgis/postgis:17-3.5 # must equal docker-compose.yml db image (unit-tested)
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: postgres
      TZ: UTC
    ports: ["127.0.0.1:${DELTA_REALDB_TEST_PORT:-45432}:5432"]
    tmpfs: [/var/lib/postgresql/data]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U postgres -d postgres"]
      interval: 1s
      timeout: 3s
      retries: 90
```

**The setup always passes both `-f <absolute path>` and `-p delta-realdb-test`.** It never relies on
the default project name, which is `delta`, the dev stack's.

**Why this shape:**

- **Service-scoped commands only.** The setup never runs `docker compose down` or
  `--remove-orphans`, so it is impossible to address the dev stack's containers or `db-data`
  volume.
- **`127.0.0.1` binding.** The fixed test credentials are never exposed on the LAN.
- **tmpfs.** Fast, and a removed container leaves nothing behind.
- **`command: postgres -c cluster_name=delta-realdb-test`** (added 2026-12-11). It gives the server
  an identity the tier checks before touching it (D3).
- **`pg_isready -h 127.0.0.1`.** The healthcheck probes TCP. The image's init-phase temporary server
  listens only on its socket, so a TCP probe does not report healthy during `initdb`.
- **Default port 45432.** It is below Windows' dynamic range (49152–65535), where Hyper-V and WSL
  reserve blocks that can move between reboots. On this machine
  `netsh interface ipv4 show excludedportrange protocol=tcp` showed `50000–50059` and
  `61768–62267` excluded on 2026-12-10.
- **`DELTA_REALDB_TEST_PORT`.** An escape hatch when 45432 is taken. It is documented in
  `example.env.test`. The setup never assumes the port: it asks `docker compose port db 5432`.

**Alternatives rejected:**

- **A profile-gated service inside `docker-compose.yml`.** It shares project `delta`, so a mistaken
  `down` there removes the dev stack.
- **Testcontainers.** A new dependency, and it does not satisfy user decision 1 (a docker-compose
  service).

### D2 — Reuse rule: "the dedicated service's container is running the pinned image"

The setup works out reuse in three steps:

1. **Find the pinned image.** Read `services.db.image` from
   `docker compose -p … -f … config --format json`. The compose file is the single source of truth;
   the image string is not hard-coded in TypeScript.
2. **Inspect the current container.** Run `docker compose -p … -f … ps --all --format json db`.
   Compose versions emit either a JSON array or NDJSON; the parser accepts both and is covered by a
   fixture captured from the real CLI on this machine.
3. **Decide:**
   - State `running` and `Image` equal to the pinned image: **reuse**. Do not call `up`, because
     `up` may recreate a container whose config hash differs. Readiness is then proven by the TCP
     retry in D3.
   - Running with a different image: **fail**. The container is not ours to remove (spec: "Test
     container is running a different image").
   - Paused, restarting or being removed ("transitional", added 2026-12-11): **fail** with the reset
     command. Starting it could end with this run removing a container it did not start.
   - Absent or exited (also `created`, `dead`): run `docker compose … up -d --wait --wait-timeout 120 db` and record
     `startedContainer = true`. `-d` and `--wait` are both passed explicitly. The Compose CLI
     reference documents `--wait` only as "Wait for services to be running|healthy, streaming their
     logs unless --detach is set" and `--wait-timeout` as "Maximum duration in seconds to wait for
     the project to be running|healthy". It does not say that `--wait` implies `-d`.

An image-only match would also match `delta-local-db`. That is why identity is the compose
project/service, then the image. See Q1.

### D3 — TCP connection and version verification

- **Connection URL.** `postgresql://postgres:postgres@127.0.0.1:<published port>/<db>`, using the
  literal `127.0.0.1`, never `localhost`. On Windows, `localhost` can resolve to `::1` first, and
  the port is bound only on IPv4.
- **Readiness.** The admin connection to the `postgres` maintenance database retries with backoff
  for up to 60 s, and the error message carries the last error.
- **Identity check (added 2026-12-11).** The compose service runs
  `postgres -c cluster_name=delta-realdb-test`. Before any database step, `SHOW cluster_name` must
  equal that value. Otherwise the run stops with the reset command: whatever answered on the port
  (another Docker context, or another local PostgreSQL) is not the test server, and nothing is
  created or migrated on it.
- **Version check.** `SHOW server_version_num`'s major version must equal the tag's first part
  (`17`), and `SELECT default_version FROM pg_available_extensions WHERE name = 'postgis'` must
  start with the tag's second part (`3.5`). The image tag floats on patch versions, so only
  major/minor is checked (see Q4 for digest pinning).

### D4 — Shared name guard

New `tests/helpers/testDatabaseGuard.ts` exports
`assertSafeTestDatabaseName(dbName: string, labels?: TestDatabaseGuardLabels): void`
and the regexes `SAFE_IDENTIFIER_RE` and `TEST_DB_SUFFIX_RE`, moved verbatim.

- `resolvePlaywrightDatabaseConfig` calls it and keeps its exact error messages. The E2E-specific
  wording ("Refusing destructive E2E operation…") stays E2E-side, which works by letting the shared
  helper throw typed errors that E2E rewraps, or by passing a label. `tests/unit/e2e/e2eDbGuard.test.ts`
  must pass unchanged as regression proof.
- The realdb test database name is a module constant, `delta_realdb_test`.
- The orchestrator calls the guard before any SQL and again before `DROP`.

### D5 — Provisioning runs in Vitest `globalSetup`; the URL reaches workers through `provide`/`inject`

**Placement: `globalSetup`, not per-file `setupFiles`.**

- **Behaviour confirmed in the Vitest docs:**
  - globalSetup "run[s] once before any test workers are created", in the "Main process (separate
    from test workers)" (vitest.dev/guide/lifecycle).
  - Teardown runs "after all test files have finished running" (vitest.dev/config/globalsetup).
- **Why not `setupFiles`.** They run in every worker, once per file. That would race the
  create-if-missing step and migrate 38 times.

**Channel: `provide`/`inject`, not `process.env`.**

- The docs give `project.provide(key, value)` in globalSetup and `inject(key)` in tests as the
  documented channel for serializable data. `ProvidedContext` is augmented with
  `realDbDatabaseUrl: string`.
- Neither docs page states whether a `process.env` mutation in globalSetup propagates to workers.
  Forked children probably inherit it, but this is **unverified**, so it is not relied on.

**Bridging to `process.env`.** In `tests/integration-realdb/setup.ts`, after the `dotenv` load, add
`process.env.DATABASE_URL = inject("realDbDatabaseUrl")`, unconditionally:

- Setup files run in the worker before the test file is imported, so every later reader sees the
  URL. That includes `initDB()` in both the Vitest graph and the Vite SSR graph of
  `UnifiedSinglePortServer`, which share the worker's `process.env`.
- The static imports of `setup.ts` (`~/drizzle/schema`, `~/utils/session`) do not read
  `DATABASE_URL` at evaluation time. The implementer re-confirms this.
- The existing "DATABASE_URL not found in .env.test" error becomes "realDbDatabaseUrl was not
  provided — is globalSetup registered?".

**Failure handling.** The docs do not say whether globalSetup teardown runs when setup throws.
`provisionRealDb` therefore does its own cleanup on any failure after it has created something, and
only then rethrows. Vitest's teardown is used only for the success path.

**Observed 2026-12-10 (task 6.5, Vitest 4.1.10, Windows).** When globalSetup throws (Docker engine
unreachable, Docker CLI missing, or a journal mismatch), Vitest:

- prints the error under "Unhandled Error";
- then prints "No test files found, exiting with code 1";
- runs no test file and exits with code 1.

On the failure path no teardown function is returned, so there was nothing for Vitest to call. The
journal-mismatch run left the reused container and database untouched and released the lock, through
`provisionRealDb`'s own cleanup.

### D6 — Ports and adapters, so the logic is unit-testable

`provisionRealDb(config, deps): Promise<ProvisionedRealDb>` holds all the decisions, using:

```ts
interface ContainerRuntime {
	assertAvailable(): Promise<void>; // `docker version` + `docker compose version`; throws actionable error
	pinnedImage(): Promise<string>;
	serviceState(): Promise<{
		status: "absent" | "running" | "stopped";
		image?: string;
	}>;
	startService(waitTimeoutSeconds: number): Promise<void>;
	publishedPort(containerPort: number): Promise<number>;
	removeService(): Promise<void>; // `rm --stop --force --volumes db` (service-scoped)
}
interface PostgresAdmin {
	waitUntilReady(url: string, timeoutMs: number): Promise<void>;
	serverInfo(url: string): Promise<{
		postgresMajor: number;
		postgisVersion: string | null;
		clusterName: string; // SHOW cluster_name (D3 identity check)
	}>;
	databaseExists(url: string, name: string): Promise<boolean>;
	createDatabase(url: string, name: string): Promise<void>;
	dropDatabase(url: string, name: string): Promise<void>; // DROP DATABASE … WITH (FORCE) (PG13+)
	journalMismatch(
		dbUrl: string,
		migrationsFolder: string,
	): Promise<string | null>; // Q8; reason or null; skipped for a just-created DB
	migrate(dbUrl: string, migrationsFolder: string): Promise<void>; // drizzle-orm/node-postgres/migrator
}
interface RunLock {
	acquire(): void; // throws RealDbRunInProgressError(pid) when held by a live process
	release(): void;
}
interface ProvisionedRealDb {
	databaseUrl: string;
	startedContainer: boolean;
	createdDatabase: boolean;
	teardown(): Promise<void>;
}
```

- **`DockerComposeRuntime`** uses `child_process.execFile("docker", [...])` with no shell, so the
  same code runs from PowerShell, cmd, Git Bash or bash. On Windows, `execFile` resolves
  `docker.exe` through `PATH`. A small injected `CommandRunner` lets unit tests assert the exact
  argv and feed recorded outputs.
  - **Timeouts (added 2026-12-11).** Every docker call except `up` is killed after 60 s and reported
    as timed out, so a wedged Docker command cannot hold the run lock forever. `up` gets no outer
    limit: its health wait is bounded by `--wait-timeout`, but an image pull or container create
    before that wait is not, so a hung `up` holds the lock until the run is interrupted.
- **Reset command, one source (added 2026-12-11).** `REALDB_RESET_COMMAND` sits beside
  `REALDB_COMPOSE_PROJECT` in `dockerComposeRuntime.ts`, built from it. `globalSetup` passes it to
  the orchestrator through `ProvisionConfig.resetCommand`, with `clusterName`. The orchestrator does
  not import the adapter.
- **`pg` connections (added 2026-12-11).** Each admin call opens its own `Client` with an `'error'`
  listener; without one, an async socket error is an unhandled event that crashes the run. The
  socket error becomes the `cause` of the error the call rethrows. A failed `end()` never replaces
  the call's own error. `connect()` stays outside the `try`, a round-1
  review decision (a possible `end()` hang after a failed connect; not reproduced on pg 8.18.0 in
  round 3, see tasks.md 8.10).
- **`dropDatabase` uses `WITH (FORCE)`** (PostgreSQL 13+, pinned 17). It terminates stray sessions,
  for example the un-awaited `importTranslationsIfNeeded()` connection. This replaces E2E's separate
  `pg_terminate_backend` step.
- **`migrate` passes `{ migrationsTable: "__drizzle_migrations__", migrationsSchema: "public" }`**,
  matching `drizzle.config.ts`. With no options, `drizzle-orm`'s `migrate()` writes to
  `drizzle.__drizzle_migrations`, a different journal from the one `yarn dbsync` uses. This was
  verified in `node_modules/drizzle-orm/pg-core/dialect.js`; E2E's `global.setup.ts` currently uses
  the default, which is noted as a follow-up only.
- **`journalMismatch`.** It runs before `migrate` on a pre-existing database only. The adapter only
  reports the reason; the orchestrator decides, and throws `RealDbJournalMismatchError` with the
  reset command (changed 2026-12-11, from the SOLID review, so the fakes cover this branch).
  - Drizzle's migrator reads just the newest `created_at` in the journal
    (`order by created_at desc limit 1`) and applies every local migration whose `folderMillis` is
    newer.
  - So a leftover database migrated from another branch (one that holds a migration this checkout
    lacks, or lacks an older one this checkout has) would migrate as a silent partial no-op.
  - The check compares the database's `(hash, created_at)` rows with the local journal
    (`app/drizzle/migrations/meta/_journal.json` and the SQL hashes, computed as drizzle's
    `readMigrationFiles` does).
  - The database's rows must be an in-order prefix of the local list, and every pending local
    migration must be newer than the newest applied row (drizzle would skip an older one).
    Otherwise it fails with the reset command (Q8).
- **Order in `teardown()`:**
  1. Drop the database (guard + `createdDatabase`).
  2. Remove the service (`startedContainer`).
  3. Release the lock.

  Every step runs even if an earlier one throws. The errors are aggregated and rethrown at the end,
  so a failed drop still releases the lock.

- **Network.** The service-scoped `rm` leaves the project's `delta-realdb-test_default` network.
  It is harmless and reused by the next `up`. Removing it would need `down`, which D1 avoids.

### D7 — Run lock

The lock file is `path.join(os.tmpdir(), "delta-realdb-test.lock")`.

- **Acquire.** Create it atomically with `fs.openSync(path, "wx")` and write
  `{ pid, token, startedAt }`, where `token` is a fresh `randomUUID()` per lock instance.
- **On `EEXIST`.** Read the pid. `process.kill(pid, 0)` not throwing, or throwing `EPERM`, means
  the owner is alive: throw `RealDbRunInProgressError`. Any other error (`ESRCH` in practice) means
  the lock is stale and is reclaimed (below). A lock file that cannot be parsed is treated as held.
- **Stale reclaim (changed 2026-12-11; the review found a race).** Reading the token and then
  deleting the file are two steps. Two reclaimers could interleave so that one deletes the fresh lock
  the other had just created, leaving two owners.
  - A reclaimer must first create `<lock>.reclaim` with `wx`. If that file exists, another run is
    reclaiming, so this run throws `RealDbRunInProgressError` naming the `.reclaim` path.
  - Holding the guard, it re-reads the lock, deletes it only if it still carries the stale token,
    then creates its own lock. If that create fails, another run won, and this run throws.
  - The guard is then removed. If the reclaim failed, that error is reported; a guard that could
    not be removed is reported to the next run by its path.
  - If the guard cannot be removed after a successful reclaim (added 2026-12-11), the run releases
    its new lock and throws `RealDbReclaimGuardError` naming the guard file to delete. Its caller
    never releases after `acquire()` throws, so the lock would otherwise stay held. If that release
    also fails, the same error names both files (added 2026-12-13).
  - Only a guard holder ever deletes another run's lock, so a fresh lock cannot be removed.
  - `release()` needs no guard: a live owner's lock is never reclaimed.
  - Unit tests inject the second reclaimer at both interleaving points (between the token check and
    the delete, and before the guard is taken). The first test fails on the unguarded logic.
- **Lock it may not delete (added 2026-12-11).** `EPERM`/`EACCES` while deleting a stale lock (for
  example another OS user's lock in a sticky `/tmp`) is reported as `RealDbRunInProgressError`
  naming the lock path, not as a raw error. Its message says the lock cannot be removed, not that a
  run is in progress (changed 2026-12-13).
- **Release.** A no-op unless this instance actually acquired the lock. Even then, it unlinks only if
  the file's `token` is this instance's token. Keying on pid alone is wrong: two instances in one
  process (the unit test's concurrent callers) share a pid, so the loser's release would delete the
  winner's lock.
- **Why it exists.** It is the concurrency control for the mandatory "two runs at once" scenario.
  Without it, run A (owner) tears the container or database down under run B (reuser), because
  user decision 4 makes ownership per-run.
- **Known gaps (accepted):**
  - PID reuse after a crash could make a stale lock look live. The user deletes the file; the error
    message prints its path.
  - A run killed while holding `.reclaim` (a few file operations long) leaves the guard behind.
    Later runs refuse with its path until the user deletes it.
  - Different OS users on one Linux host have the same `/tmp`, so the lock still works. On Windows,
    temp is per-user, but so is Docker Desktop.
  - A WSL shell and a Windows shell on the same Docker Desktop engine use different temp
    directories, so they do not share the lock.

### D8 — Serial file execution in the tier

Set `fileParallelism: false` in `vitest.integration-realdb.config.ts` (Q3 has the evidence).

**Verified 2026-12-10 (task 6.1, Vitest 4.1.10, Windows).** Two throwaway probe files ran in the
tier with `fileParallelism: false` and an ambient `DATABASE_URL` pointing at a closed port. Both were
deleted afterwards.

- `inject("realDbDatabaseUrl")` is callable from the setup file. Inside the worker,
  `process.env.DATABASE_URL` equalled the injected `127.0.0.1` URL, not the ambient one.
- Per-file module isolation holds: probe A's `vi.mock` of a module was not visible to probe B, which
  imported the real module.
- The migrated database held one `public."__drizzle_migrations__"` row per journal entry, with no
  `drizzle` schema, and the seed data (`sector`, `dts_system_info`) was present.
- `setup.ts`'s static imports (`~/drizzle/schema`, `~/utils/session`) do not read `DATABASE_URL` at
  evaluation time. `app/db.server.ts` reads it only inside `initDB()`.

### D9 — `.env.test` stays; its `DATABASE_URL` is ignored by this tier

- The `dotenv` load stays, because `SESSION_SECRET` and the other variables are still needed.
- A comment is added above `DATABASE_URL` in `.env.test`. **The comment MUST NOT contain `=`.**
  `app/utils/env.ts#loadEnvFile` (test:run1) splits every line on the first `=` without skipping
  `#` lines, so a comment with `=` becomes a junk env var.
- `example.env.test` is rewritten to say that `test:run3` needs only Docker, and it documents
  `DELTA_REALDB_TEST_PORT`.

### D10 — Image pin drift guard

`tests/unit/integration-realdb/composeImagePin.test.ts` reads `services.db.image` from both
`docker-compose.yml` and `docker-compose.realdb-test.yml` and asserts that the two are equal.
`docker-compose.dev.yml` and `docker-compose.prod.yml` are not asserted; see Q4.

**Parser: `yaml`, not `js-yaml` (corrected during implementation; approved by the human 2026-12-11).**

- **The original premise was wrong.** `package.json` lists `js-yaml` only under `resolutions`, not as
  a dependency. It ships no types, and `@types/js-yaml` is not installed, so importing it fails
  `yarn tsc`.
- **What the test uses instead.** `yaml` (2.9.0) is already installed. It is hoisted from
  `nestjs-i18n` (a runtime dependency) and `lint-staged`, and pinned under `resolutions`. It ships its
  own types and type-checks cleanly.
- **Declared.** `yaml` is now a devDependency at the installed version (`yarn add -D yaml@2.9.0`).
  The only `yarn.lock` change is that spec joining the existing 2.9.0 entry; no package version
  moved.

## Decisions pending human confirmation

The specs and tasks are written against the **recommended** option in each item. If an answer
differs, the noted spec requirement and tasks change.

### Q1 — Reuse the developer's `delta-local-db`, or use a dedicated test service?

**Option A: reuse any running container of the pinned image, including `delta-local-db`.**

- **For:** no second Postgres (about 100–200 MB RAM); no extra port.
- **Against:**
  - The setup must find the dev credentials, either by reading `.env` `POSTGRES_*` or by
    `docker inspect`, which exposes `POSTGRES_PASSWORD`. That couples test code to dev secrets.
  - The test database lives beside `dts_development`, protected only by the name guard.
  - Tests share the dev server's settings and load.
  - Teardown would never stop the container (it is always reused), so under decision 4 a container
    the tests started would mean a dev-stack container started by tests.
  - `docker compose up` for project `delta` from test code risks recreating the dev `db` when its
    config hash changes.

**Option B (recommended): a dedicated service with its own project, container name, loopback port
and tmpfs.**

- **For:**
  - Known credentials.
  - No dev-data blast radius, even with a guard bug.
  - Ephemeral data.
  - "Reuse if up" still holds, for this service's own container (for example left by a crashed run
    or kept up on purpose).
- **Against:** a second Postgres while it runs; one more compose file to keep pinned, mitigated by
  D10.

**Spec impact if A is chosen:** replace the "dedicated … reused or started" requirement and the
"Developer's dev database container is running" scenario, add a credential-discovery requirement,
and rework tasks 3.x and 4.x.

### Q2 — Where provisioning runs and how the URL reaches workers and the Vite SSR graph

- **Recommended:** `globalSetup` (once per run), with `provide`/`inject`, and `setup.ts` copying the
  injected URL into `process.env.DATABASE_URL` (D5).
- **Rejected options:**
  - Per-file `setupFiles` provisioning: 38 migrate passes, and a create race between workers.
  - `process.env` set in globalSetup alone: propagation to workers is undocumented.
- The Vite SSR graph is covered because it lives in the same worker process and reads `process.env`
  at `initDB()` time. `UnifiedSinglePortServer.test.ts` passing is the proof (task 6.3).

### Q3 — Cross-file data isolation

**Sampled:**

- `tests/integration-realdb/test-helpers.ts` in full.
- `routes/disaster-record/main/_index.test.ts`, `routes/hazardous-event/test-helpers.ts`,
  `routes/settings/assets/test-helpers.ts` and `domains/hazardous-events/DrizzleCausalChainRepository.realdb.test.ts`.
- An excerpt of `routes/disaster-event/edit.$id.test.ts`.
- A grep tally over all 38 files for `afterAll|afterEach`, `cleanupTestUser|cleanupOtherTenant`,
  `randomUUID|createTestIds` and count assertions.

**Findings:**

- **Cleanup.** Every file except `UnifiedSinglePortServer.test.ts`, which writes nothing, has
  `afterEach`/`afterAll` cleanup through `cleanupTestUser` / `cleanupOtherTenant`, scoped to its own
  random-UUID tenant.
- **Reads.** Reads are tenant-scoped. The few `toHaveLength` assertions filter by the test's own
  ids. No global row-count assertion was found.
- **Shared reference data.** It is read-only and comes from migrations (sectors, HIP), so
  `getOrCreateHipData()`'s insert branch never runs on a migrated database, and there is no insert
  race.
- **Collision risk under parallel files.** `createTestIds()` builds
  `test_${Date.now()}@example.com`, and files change it with a suffix. Six suffixes repeat across
  files (`-delete@`, `-edit@`, `-index@`, `-csv-export@`, `-csv-import@`, `-he-index@`), the two
  files without a suffix use the bare form, and `user.email` is `UNIQUE`. Two same-suffix files
  starting in the same millisecond in parallel workers would fail `createTestUser` on a duplicate
  key.
- **Older note.** `_docs/human-direct-effects.md` says "Running in parallel causes deadlocks. Run
  sequentially." It is ambiguous whether this means test:run1 and test:run3 together, or files
  within test:run3.
- **No green baseline.** The tier has no green baseline on this machine, and
  `UnifiedSinglePortServer` boots Vite and NestJS, which is CPU-heavy.

**Options:**

- (a) Shared database, files in parallel (today's default).
- (b) **Shared database, files serial — recommended.**
- (c) Per-worker databases (`CREATE DATABASE … TEMPLATE` from one migrated template, keyed on
  `VITEST_POOL_ID`, with the URL set per worker in `setup.ts`).

**Why (b):** it removes the collision and deadlock risk with one config line, and keeps the first
real baseline deterministic. The cost is wall-clock time; task 6.2 records the run duration.

**If the time becomes a problem later:**

- First make `createTestIds()` emails collision-proof (use `randomUUID()`): one line in
  `test-helpers.ts`, currently out of scope.
- Then re-enable parallelism, or go to (c).

**Spec impact if (a) is chosen:** drop the requirement "Test files in one run share one database and
do not run concurrently", and the email fix becomes in-scope.

### Q4 — Detecting "same version is already up", and readiness

- **Recommended:** the identity checks in D2 (compose project/service + exact image reference from
  `docker compose config`), plus the server-side checks in D3 (`server_version_num` major, PostGIS
  `default_version` major.minor).
- **Readiness:** `up -d --wait --wait-timeout 120` on start, and a TCP connect retry in all cases.
- **Not chosen:**
  - Pin by digest (`postgis/postgis:17-3.5@sha256:…`). Strict reproducibility, but it diverges from
    the three existing compose files, which use the floating tag.
  - Asserting `docker-compose.dev.yml` and `docker-compose.prod.yml` in D10. They are deployment
    files, not the developer stack.

Both are listed as follow-ups; no spec impact either way.

### Q5 — Docker not available

- **Recommended:** fail early with an actionable message and a non-zero exit (spec requirement
  "Container engine is the only prerequisite…").
- **Rejected:** skipping. It would let the 0-early characterization pins pass by not running, which
  defeats their purpose.

### Q6 — Fate of `.env.test`'s socket URL and the `dotenv` load

**Recommended (D9):**

- Keep `.env.test` and the `dotenv` load for the non-URL variables.
- `test:run3` ignores and overwrites `DATABASE_URL`.
- Leave the socket line in place for legacy `test:run1`, with a comment.

Linux developers who used the socket database switch to Docker, per user decision 5.

**Not chosen (now):**

- **Delete the line.** Silently breaks `test:run1`.
- **Add an opt-in `REALDB_TEST_DATABASE_URL` override** for an externally managed TCP server (CI
  service containers). This belongs with CI enablement, which is out of scope, and the guard would
  have to apply to it too. It is a follow-up.

### Q7 — Two simultaneous runs (the mandatory concurrent-callers case)

- **Recommended:** the cross-process lock, failing fast (D7).
- **Rejected:**
  - Wait for the lock: silent hangs in a second terminal.
  - Per-run database names plus reference-counted container ownership: much more machinery for a
    rare local case. It would also have to change decision 4's "a container this run started is
    stopped".

**Spec impact if rejected:** the "Concurrent runs on one machine…" requirement changes.

### Q8 — Leftovers from a crashed run are never cleaned automatically

Under decision 4, if a run is killed after starting the container or creating the database, the
next run reuses both, does not own them, and leaves them in place, every time after that too.

- **Recommended:** accept, and document a manual reset in `_docs/code-structure/testing.md`:
  `docker compose -p delta-realdb-test -f docker-compose.realdb-test.yml down`. That is safe because
  the project is dedicated. tmpfs means nothing persists past the container.
- **Alternative:** "adopt" leftovers through a marker file, so the next run cleans them. This reads
  against the literal wording of decision 4, so it is not chosen without the user's say-so.

**Q8b — a leftover database can be ahead of, or diverged from, the checkout.** A leftover can
outlive a branch switch. Drizzle's migrator compares only the newest applied `created_at` (D6), so
migrating such a database silently skips missing older migrations, and the tests then run on a
schema that matches neither branch.

- **Recommended (and written into the spec and tasks):** a fail-fast journal check before migrating
  a pre-existing database (D6 `journalMismatch`). On mismatch, print the Q8 reset command. It
  never drops, because the run does not own the database.
- **Alternatives:**
  - No check: accept silent drift.
  - Treat a mismatch as licence to drop and recreate: contradicts decision 4.

**Spec impact if declined:** remove the scenario "Leftover database's journal does not match the
checked-out migrations".

### Q9 — Shared agent files

`.github/agents/test-writer.agent.md` and `.claude/agents/test-writer.agent.md` say the tier "needs
`.env.test`", which becomes false. These are shared agent definitions, so the correction (task 7.6)
was held for the human's approval. **Approved by the human on 2026-12-10**; both copies are updated.
`.claude/` is gitignored, so only the `.github/agents` copy reaches the PR.

## Risks / Trade-offs

- **The tier has never run green here.** The first full run may surface failures unrelated to
  provisioning, for example legacy route assertions or the Vite HMR WebSocket port (24678) being
  busy because `yarn dev` is running. → Tasks require stop-and-report for any failure not caused by
  provisioning. They are not fixed in this change.
- **Vitest behaviour on globalSetup failure and on Ctrl+C is undocumented.** → Self-cleanup on
  failure (D5). Interrupted runs fall back to the leftover and stale-lock paths, which are specified
  and tested. Task 6.5 records the observed behaviour.
- **The first `docker compose up` on a fresh machine pulls the image.** That may exceed
  `--wait-timeout`. → The pull happens before the wait starts. If it is still too slow, the error
  says so; documented as `docker compose -f docker-compose.realdb-test.yml pull`.
- **The fixed credentials `postgres/postgres` are committed.** → Loopback-only bind, tmpfs,
  test-only data.
- **Serial execution is slower.** → Measured in task 6.2; Q3 has the path back to parallelism.
- **The `docker compose ps --format json` shape varies across Compose versions.** → The parser
  accepts both array and NDJSON, and is fixture-tested.
- **Linux parity cannot be proven on this Windows workstation alone.** → Task 6.7 is human-owned
  evidence (WSL2 distro with Docker, or a Linux host).
- **A leftover test database may be ahead of or diverged from the checked-out migrations** (branch
  switch). Drizzle would silently skip migrations. → Journal check in D6 and Q8b.
- **Stopping Docker to prove the "Docker unavailable" path would also stop the developer's
  `delta-local-db`** (`restart: no`). → Task 6.5(a) simulates it instead (an unreachable
  `DOCKER_HOST`, and a `PATH` without `docker`).
- **Follow-up (unverified):** on Windows, a `docker.exe` killed by the `execFile` timeout may leave
  its compose child process running; needs investigation.
- **Follow-up:** no fake-client unit test pins the exact admin SQL or the `migrate()` options; today
  the real `test:run3` acceptance runs cover them.
- **Left as is:** `JournalComparison.pending` is read only by tests; intentionally kept.
- **Follow-up:** the admin client has no query timeout. A blanket one could cut off the long
  data-population migrations, so it needs a per-statement design.
- **Follow-up:** `UnifiedSinglePortServer`'s boot plus warm-up `GET /` took 24.6 s alone but 70–180 s
  inside a full `test:run3` (translation import 25–44 s vs 8 s; Vite SSR about 3× slower). Suspected:
  the un-awaited translation import competing with the SSR compile in the same process. Unverified;
  the hook allows 300 s until this is understood.

## Migration Plan

- **For developers:**
  - Pull, have Docker running, then run `yarn test:run3`.
  - No `.env.test` edit is needed. The first run pulls nothing new if `postgis/postgis:17-3.5` is
    already local.
- **For CI:** no change yet (out of scope).
- **Rollback:** revert the change. The old `.env.test` flow is untouched apart from a comment.
