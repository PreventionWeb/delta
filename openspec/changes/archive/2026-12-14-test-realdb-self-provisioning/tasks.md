# Tasks: `test-realdb-self-provisioning`

> **DB migration:** none. `yarn dbsync` is not needed; the tier runs the existing migrations itself.
> **UI classification:** `non-visual`. Gate 9 is skipped (see 8.9).
> **Before `/opsx:apply`:** these tasks implement the **recommended** option for each item under
> design.md "Decisions pending human confirmation" (Q1–Q9). If the human picks a different option,
> update the specs and tasks first.
> **Stop-and-report rule:** this tier has never run green on this machine. Any `test:run3` failure
> whose cause is not provisioning (for example a legacy route assertion, or Vite's HMR port being
> busy) is recorded with its evidence and reported to the human. Do not fix it in this change.

## 1. Shared test-database name guard (TDD)

- [x] 1.1 **Red:** Create `tests/unit/helpers/testDatabaseGuard.test.ts`.
  - It accepts `delta_realdb_test`, `delta_e2e` and `x_playwright`.
  - It rejects `dts_development` with a "refusing … non-test database" error.
  - It rejects `delta_test; DROP DATABASE x--` and the empty string with an invalid-identifier error.
  - **Verify:** `yarn vitest run tests/unit/helpers/testDatabaseGuard.test.ts` fails because the
    module does not exist.
- [x] 1.2 **Green:** Create `tests/helpers/testDatabaseGuard.ts`.
  - Export `assertSafeTestDatabaseName(dbName)`, `SAFE_IDENTIFIER_RE` and `TEST_DB_SUFFIX_RE`,
    moved from `tests/e2e/helpers/e2eDbGuard.ts`.
  - Make `resolvePlaywrightDatabaseConfig` delegate to it while keeping its exact error messages
    (design D4).
  - **Verify:**
    `yarn vitest run tests/unit/helpers/testDatabaseGuard.test.ts tests/unit/e2e/e2eDbGuard.test.ts`
    passes, and `git diff --stat tests/unit/e2e/e2eDbGuard.test.ts` is empty (E2E behaviour
    unchanged).

## 2. Run lock (TDD)

- [x] 2.1 **Red:** Create `tests/unit/integration-realdb/runLock.test.ts`. Inject the lock path (a
      per-test temp file) and an `isProcessAlive(pid)` function. Cover:
  - Acquire writes `{ pid, token, startedAt }`.
  - A second acquire while the owner is alive throws `RealDbRunInProgressError`; the message has
    the owner pid and the lock path.
  - A lock whose pid is dead is reclaimed.
  - Release removes the file only when this instance acquired it and the file's `token` is this
    instance's token.
  - Release after the file has vanished does not throw.
  - **Concurrent callers:** two lock instances in the same process (same pid) call `acquire()` in
    the same tick (`Promise.all`).
    - Exactly one succeeds and the other throws `RealDbRunInProgressError`.
    - Calling `release()` on the loser then leaves the winner's lock file in place (design D7).
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/runLock.test.ts` fails because the
    module does not exist.
- [x] 2.2 **Green:** Implement `tests/integration-realdb/provisioning/runLock.ts` (design D7: atomic
      `fs.openSync(path, "wx")`, `process.kill(pid, 0)` liveness, default path
      `os.tmpdir()/delta-realdb-test.lock`).
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/runLock.test.ts` passes.

## 3. Dedicated compose service and Docker adapter (TDD)

- [x] 3.1 **Red:** Create `tests/unit/integration-realdb/composeImagePin.test.ts`. It reads
      `services.db.image` from `docker-compose.yml` and `docker-compose.realdb-test.yml` with `yaml`
      (a devDependency at 2.9.0; `js-yaml` is untyped and only in `resolutions`, see design D10),
      asserts they are equal, and names both values on failure.
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/composeImagePin.test.ts` fails
    because `docker-compose.realdb-test.yml` is missing.
- [x] 3.2 **Green:** Create `docker-compose.realdb-test.yml` per design D1:
  - `name: delta-realdb-test`, service `db`, `container_name: delta-realdb-test-db`, image
    `postgis/postgis:17-3.5`.
  - Ports `127.0.0.1:${DELTA_REALDB_TEST_PORT:-45432}:5432`; tmpfs data directory.
  - Healthcheck `pg_isready -h 127.0.0.1 …` at a 1 s interval.
  - **Verify:** the 3.1 test passes, and
    `docker compose -p delta-realdb-test -f docker-compose.realdb-test.yml config` prints the
    pinned image, the loopback-only port and the tmpfs mount.
- [x] 3.3 Capture real CLI fixtures on this machine (Compose v5.8.1) into
      `tests/unit/integration-realdb/fixtures/`:
  - `config --format json`.
  - `ps --all --format json db`, both with the service absent and with it running (start it by hand,
    capture, then `rm --stop --force --volumes db`).
  - `port db 5432`.
  - **Verify:** the fixture files exist and contain no credentials other than the committed test
    ones.
- [x] 3.4 **Red:** Create `tests/unit/integration-realdb/dockerComposeRuntime.test.ts` with a fake
      `CommandRunner`. It asserts:
  - Every compose argv contains `-f <absolute path to docker-compose.realdb-test.yml>` and
    `-p delta-realdb-test`.
  - No argv ever contains `down` or `--remove-orphans`.
  - `startService(120)` → `up -d --wait --wait-timeout 120 db`.
  - `removeService()` → `rm --stop --force --volumes db`.
  - `serviceState()` parses the array, NDJSON and empty-output shapes from the 3.3 fixtures into
    `absent`, `running` or `stopped`, plus the image.
  - `publishedPort(5432)` parses `127.0.0.1:45432`.
  - `assertAvailable()` maps a spawn `ENOENT` to "Docker CLI not found on PATH", and a non-zero
    `docker version` / `docker compose version` to "Docker engine not running / Compose v2
    required". Both messages say how to fix it.
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/dockerComposeRuntime.test.ts` fails
    because the module does not exist.
- [x] 3.5 **Green:** Implement `tests/integration-realdb/provisioning/dockerComposeRuntime.ts`
      (`child_process.execFile("docker", argv)`, no shell; design D2 and D6).
  - **Verify:** the 3.4 tests pass.

## 4. Postgres admin adapter and migration-journal check

- [x] 4.1 **Red:** Create `tests/unit/integration-realdb/migrationJournal.test.ts` for a pure
      comparison function: database journal rows `(hash, created_at)` against the local list built
      from `app/drizzle/migrations/meta/_journal.json` plus the SQL hashes. Cover:
  - An empty database journal is a match.
  - An in-order prefix is a match, with the remaining entries reported as pending.
  - An identical list is a match with nothing pending.
  - A database row absent locally (database ahead or another branch) is a mismatch naming that
    entry.
  - A local entry older than the database's newest row but missing from the database is a mismatch.
  - A hash difference for the same `created_at` is a mismatch.
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/migrationJournal.test.ts` fails
    because the module does not exist.
- [x] 4.2 **Green:** Implement it in
      `tests/integration-realdb/provisioning/migrationJournal.ts`. Hash the files the way
      `drizzle-orm`'s `readMigrationFiles` does; read that function in `node_modules/drizzle-orm`
      rather than assuming.
  - **Verify:** the 4.1 tests pass, and a one-off check shows the computed local list matches what
    `readMigrationFiles({ migrationsFolder })` returns for the real folder.
- [x] 4.3 Implement `tests/integration-realdb/provisioning/postgresAdmin.ts` (design D3 and D6):
  - `waitUntilReady` (bounded retry; the last error goes in the message).
  - `serverInfo` (`SHOW server_version_num`; PostGIS `default_version` from
    `pg_available_extensions`; `SHOW cluster_name`, added 2026-12-11).
  - `databaseExists`, `createDatabase`, and `dropDatabase` (`DROP DATABASE … WITH (FORCE)`). Each
    re-asserts `assertSafeTestDatabaseName` before building SQL.
  - `journalMismatch`: reads `public."__drizzle_migrations__"` (a missing table counts as empty),
    uses the 4.2 function, and returns the reason or null. Since 2026-12-11 the orchestrator, not
    the adapter, throws with the Q8 reset command (SOLID review).
  - `migrate` (`drizzle-orm/node-postgres/migrator`, folder `app/drizzle/migrations` resolved from
    the repository root, not the cwd), called with
    `{ migrationsTable: "__drizzle_migrations__", migrationsSchema: "public" }` to match
    `drizzle.config.ts`.
  - Connections use `127.0.0.1`.
  - **Verify:** `yarn tsc` reports no errors in the file. Behaviour is exercised end to end in 6.2.

## 5. Provisioning orchestrator (TDD)

- [x] 5.1 **Red:** Create `tests/unit/integration-realdb/provisionRealDb.test.ts` with fake
      `ContainerRuntime` and `PostgresAdmin`, and a lock (the real `runLock` on a temp path). Write one
      test per spec scenario:
  - **Docker unavailable:** throws; `startService`, `createDatabase` and the lock are never touched.
  - **Service absent:** `startService` is called once and `startedContainer` is true.
  - **Running pinned image:** no `startService`; `startedContainer` is false.
  - **Running other image:** throws, naming both images; `removeService` is never called.
  - **`startService` rejects:** `removeService` is called and the lock is released.
  - **Version mismatch** (PostgreSQL major or PostGIS major.minor against the tag parsed from the
    pinned image): throws, naming expected and actual; no `createDatabase`; the cleanup of a
    started container runs.
  - **Guard rejects** a configured `dts_development`: throws before any `PostgresAdmin` call.
  - **Database absent:** `createDatabase`, then `migrate`; `createdDatabase` is true.
  - **Database present:** no `createDatabase`; `journalMismatch`, then `migrate`;
    `createdDatabase` is false.
  - **Database present, journal mismatch:** throws; `migrate` and `dropDatabase` are never called.
  - **Database just created:** `journalMismatch` is skipped.
  - **`migrate` rejects:** the database is dropped only if created, the container removed only if
    started, the lock released, and the error rethrown.
  - **Teardown matrix:** all four combinations of `startedContainer` × `createdDatabase` call
    exactly the matching `dropDatabase` and `removeService`.
  - **Teardown when `dropDatabase` rejects:** it still calls `removeService` (if started) and
    releases the lock, then rethrows.
  - **Ambient environment:** with `process.env.DATABASE_URL` set to a dev URL, the returned
    `databaseUrl` is the provisioned `127.0.0.1` URL.
  - **Concurrent callers:** two `provisionRealDb` calls share one fake runtime and one lock path and
    start in the same tick, with no container and no database. Exactly one `startService` and one
    `createDatabase` happen. The loser rejects with `RealDbRunInProgressError`, calls neither
    `dropDatabase` nor `removeService`, and leaves the winner's lock file in place. The winner's
    teardown then performs the cleanup.
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/provisionRealDb.test.ts` fails
    because the module does not exist.
- [x] 5.2 **Green:** Implement `tests/integration-realdb/provisioning/provisionRealDb.ts` (design
      D2–D7). The order is: guard → assert available → acquire lock → state/start → port → ready →
      versions → exists/create → (journal check if pre-existing) → migrate. The guard runs first so it
      precedes every `PostgresAdmin` call and any SQL (5.1, D4). Self-cleanup runs on any failure.
      `teardown()` aggregates errors.
  - **Verify:** the 5.1 tests pass.

## 6. Vitest wiring and acceptance runs

- [x] 6.1 Wire the tier:
  - Create `tests/integration-realdb/globalSetup.ts`: default export
    `async (project: TestProject)`; it calls `provisionRealDb` with the real adapters, then
    `project.provide("realDbDatabaseUrl", url)`, and returns `teardown`. It also declares the
    `ProvidedContext` augmentation.
  - In `vitest.integration-realdb.config.ts`, add `globalSetup` and `fileParallelism: false`.
  - In `tests/integration-realdb/setup.ts`, after the `dotenv` load, set
    `process.env.DATABASE_URL = inject("realDbDatabaseUrl")` unconditionally, and throw "not
    provided — is globalSetup registered?" when it is missing. Confirm that no static import of
    `setup.ts` reads `DATABASE_URL` at evaluation time.
  - **Verify:**
    - `yarn tsc` is clean.
    - In a throwaway probe test inside the tier (deleted afterwards), confirm `inject()` returns the
      URL from within the setup file.
    - Confirm that per-file module isolation still holds with `fileParallelism: false`: a
      `vi.mock` in one file does not leak into the next.
    - Record both results in design.md D8, replacing "expected, unverified".
- [x] 6.2 **Windows clean-state run.**
  - **Before:** `docker ps -a --filter name=delta-realdb-test-db` is empty, and record the database
    list of `delta-local-db`.
  - **Run** `yarn test:run3` from PowerShell. Record the duration and the pass/fail/skip counts.
  - **After:**
    - the test container is gone;
    - `delta-local-db` is still running, with an identical database list;
    - the lock file is gone.
  - **Verify:** all files pass, or every failure is classified, with evidence, as
    provisioning-caused (fix it) or not (stop and report).
  - **Evidence (2026-12-10, PowerShell, Docker Desktop):**
    - Before: no test container. `delta-local-db` held `dts_development`, `postgres`, `template0`,
      `template1` and `template_postgis`.
    - After: test container removed, lock file gone, `delta-local-db` up with the identical list.
    - First run: 200 s wall, provisioning 5.4 s (started, created). 38 files: 26 passed, 12 failed;
      229 tests: 191 passed, 38 failed, 0 skipped.
    - Re-run after the 6.3 fix: 123 s wall, provisioning 5.0 s. 27 files passed, 11 failed; 192
      tests passed, 37 failed. The 37 are the same set in every later run (6.4, 6.5c, 6.6, 6.5b).
    - **Not provisioning-caused (stop and report):** zero connection, schema or auth-to-DB errors in
      the logs; per-file setup writes succeed. Besides the Unified test (6.3), all 37 failing tests, in 10 files, are legacy route
      assertions (loaders throw 403 from the tenant check or `canEditDataCollectionRecord`; tests
      expect 401/404/data; actions resolve where tests expect a 404 rejection; asset delete
      redirects to `/en/settings/assets`). The 11th failed file has no tests: it fails with "No test
      suite found" because `routes/disaster-event/delete.$id.test.ts` is fully commented out.
    - **Human decision (2026-12-11):** these 37 stay out of scope for this change. They move to the
      DE/DR 0-early intent.
- [x] 6.3 **`UnifiedSinglePortServer`.**
  - **Verify:** `yarn vitest run --config vitest.integration-realdb.config.ts tests/integration-realdb/nestjs/UnifiedSinglePortServer.test.ts`
    passes. If it fails for a reason other than the database (for example the Vite HMR port, or
    NestJS bootstrap), stop and report.
  - **Evidence:** standalone, 2 of 3 passed; the catch-all `GET /` timed out at its own 20 s limit.
    Cause is database-related: on a freshly created DB the un-awaited translation import (~9–10 s)
    overlaps the first cold SSR request. Against the same DB once imported, all 3 passed (25 s). Fix:
    that test's timeout 20 s → 60 s (the tier default). Fresh-DB re-runs (6.2 re-run, 6.5b) pass all
    3; the catch-all took 15.4 s in 6.5b.
- [x] 6.4 **Leftover run.**
  - **Setup:** start the service by hand
    (`docker compose -p delta-realdb-test -f docker-compose.realdb-test.yml up -d --wait db`), then
    create `delta_realdb_test` in it.
  - **Run** `yarn test:run3`.
  - **Verify:**
    - the run passes as in 6.2;
    - afterwards the container is still running and `delta_realdb_test` still exists;
    - the documented manual reset command (task 7.1) removes both.
  - **Evidence:** provisioning 1.2 s (reused, reused); 137 s wall; 27 files passed, 11 failed; 192
    tests passed, 37 failed (the 6.2 set). Afterwards the container was still up, `delta_realdb_test`
    still existed and the lock was gone.
  - **Reset sub-check (allowed by the human 2026-12-11):** with a hand-made leftover (service up,
    `delta_realdb_test` created), `docker compose -p delta-realdb-test -f <abs>/docker-compose.realdb-test.yml down`
    removed the container and the `delta-realdb-test_default` network. `delta-local-db` stayed up
    with the identical database list, and `docker compose ls` still showed project `delta` running.
  - **Same leftover, after the review changes:** a single-file run reused both (provisioning 2.0 s,
    Unified 3/3, `cluster_name` check passed). A fake newer journal row made the run fail in 7 s
    with `RealDbJournalMismatchError`, now thrown by the orchestrator; the row was deleted
    afterwards.
- [x] 6.5 **Failure and concurrency evidence.**
  - **(a) Docker unavailable, simulated.** Do NOT quit Docker Desktop: that would also stop the
    developer's `delta-local-db` (`restart: no`).
    - Run `yarn test:run3` with `DOCKER_HOST=tcp://127.0.0.1:1` (engine unreachable).
    - Run it again with a `PATH` that has no `docker` (CLI missing).
    - **Verify:** both give a non-zero exit, the matching actionable message, and no test file
      executed.
    - Record in design.md D5 whether Vitest invoked teardown after the globalSetup throw.
  - **(a2) Leftover database from another branch.** Insert a fake row into the test database's
    `public."__drizzle_migrations__"` with a `created_at` newer than any local entry, then run.
    **Verify:** the run fails fast with the journal-mismatch message, and the database is not
    dropped.
  - **(b) Two runs at once.** Start two `yarn test:run3` runs at the same time in two terminals.
    Verify: one fails fast with the lock message; the other completes and cleans up.
  - **(c) Stale lock.** Write a lock file containing a dead pid, then run. Verify: the run reclaims
    the lock and passes.
  - **Evidence:**
    - (a) `DOCKER_HOST=tcp://127.0.0.1:1`: exit 1 in 5 s, "Docker engine not running … start Docker
      Desktop or the Docker service and retry", no test file run. `PATH` without `docker.exe`: exit 1
      in 4 s, "Docker CLI not found on PATH … install Docker Desktop … or Docker Engine". Containers
      untouched. Vitest behaviour recorded in design D5.
    - (a2) Fake row `created_at` 99999999999999: exit 1 in 5 s with `RealDbJournalMismatchError`
      and the reset command; database kept, journal not migrated (still 70 rows), lock released. The
      fake row was deleted afterwards.
    - (b) Two PowerShell jobs started together from a clean state: B failed in 5 s with
      "Another real-DB test run (pid 27544) is in progress"; A started the container and created
      the DB once, finished in 125 s with the 6.2 result (all 3 Unified tests passed), and cleaned
      up. Container and lock gone afterwards.
    - (c) Lock file with dead pid 999991 in the leftover state: reclaimed; 119 s; the 6.2 result;
      container and DB left in place; lock released.
- [x] 6.6 **Ambient `DATABASE_URL`.**
  - Run `yarn test:run3` with `DATABASE_URL` exported to the developer's `dts_development` URL.
  - **Verify:**
    - the run passes;
    - a count of `"user"` rows whose email is `LIKE 'test\_%@example.com'` in `dts_development` is
      unchanged before and after.
  - **Evidence:** run twice with the real dev URL exported (built from the dev container's env, never
    printed). Both runs: provisioned URL `127.0.0.1:45432/delta_realdb_test`, the 6.2 result, no
    mention of `dts_development` in the log. Test-pattern user count 0 → 0. Second run also read
    `pg_stat_user_tables` for `public."user"` in `dts_development`: inserts/deletes/updates 0 → 0, so
    no rows were written and cleaned up either.
- [x] 6.7 **Linux run (human-owned evidence if this machine cannot provide it).** Repeat 6.2 on
      Linux (a WSL2 distro with Docker, or a Linux host).
  - **Verify:** the same outcome; record the evidence location here.
  - **Result (2026-12-14):** Ubuntu on WSL2 (kernel 6.6.87.2), Node 22.24.0 (nvm), Docker Desktop
    engine through WSL integration (enabled by the human). Run from a throwaway copy
    (`~/delta-realdb-check`: tracked and untracked files, gitignored excluded, then
    `yarn install --frozen-lockfile`), never the Windows checkout. `yarn test:run3`: provisioned
    in 5.5 s (container started, database created), 37 failed / 194 passed (231), the same 11
    legacy files and per-file counts as Windows, `UnifiedSinglePortServer` green, 100 s. After:
    no test container, no lock or guard in `/tmp`, `delta-local-db` up with an unchanged database
    list. The copy was deleted afterwards.

## 7. Documentation

- [x] 7.1 `_docs/code-structure/testing.md`: rewrite the `test:run3` overview line, the "test:run3
      (Vitest + real PostgreSQL)" section and "Test database requirements". Cover:
  - Prerequisite: Docker only.
  - What the tier provisions, reuses and cleans up.
  - Serial files.
  - `DELTA_REALDB_TEST_PORT`.
  - Leftovers, with the manual reset command (design Q8).
  - The lock message.
  - Running one file with `--config vitest.integration-realdb.config.ts`.
  - **Verify:** `npx prettier --check _docs/code-structure/testing.md` passes, and no remaining
    sentence says `test:run3` needs `.env.test` or `testdb1`.
- [x] 7.2 `readme.md`: replace the `cp example.env.test` / "configure .env.test with a test
      database URL" steps for `test:run3`.
  - **Verify:** prettier check passes.
- [x] 7.3 `.github/copilot-instructions.md` line 16, and the `context` testing line in
      `openspec/config.yaml` (around line 36): change "needs .env.test" to "needs Docker; provisions
      its own database". `config.yaml`'s text sits inside a `|` block scalar, so no quoting change is
      needed.
  - **Verify:** `openspec validate test-realdb-self-provisioning --strict` still passes, and the
    prettier check passes.
- [x] 7.4 `.env.test`: add a comment above `DATABASE_URL` saying it is used only by legacy
      `test:run1` and is ignored by `test:run3`. The comment must contain no `=` character (design D9).
  - `example.env.test`: rewrite the header and document `DELTA_REALDB_TEST_PORT`.
  - **Verify:** `git diff .env.test` shows a comment-only change.
- [x] 7.5 `_docs/human-direct-effects.md` "### `yarn test:run3`": replace the "testdb1" and
      "run sequentially" note with a pointer to `testing.md`.
  - **Verify:** prettier check passes.
- [x] 7.6 **(Approved by the human 2026-12-10, design Q9)** `.github/agents/test-writer.agent.md` and
      `.claude/agents/test-writer.agent.md`: change the tier-table cell "needs `.env.test`" to "needs
      Docker", identically in both.
  - **Verify:** the two files differ only where they already differed before. If the human declines,
    record that here and leave both files unchanged.
- [x] 7.7 `_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md`,
      "Prerequisite — real-DB tier provisions its own database": mark it done, pointing to this change.
  - **Verify:** prettier check passes.

## 8. Quality gates

- [x] 8.1 Gate 1 of 10: the tests are still green after refactor.
  - **Verify:**
    `yarn vitest run tests/unit/helpers/testDatabaseGuard.test.ts tests/unit/e2e/e2eDbGuard.test.ts tests/unit/integration-realdb/`
    passes, and `yarn test:run3` gives the 6.2 result.
  - **Result (final code):** 8 files, 88 tests pass; the E2E guard test file is unchanged. Final
    `yarn test:run3 --reporter=verbose` from a clean state: 240 s, container started and DB created,
    27 files passed and 11 failed, 192 tests passed and 37 failed (the same 37 names as 6.2), all 3
    Unified tests passed. Afterwards: container removed, lock gone, dev database list unchanged.
- [x] 8.2 Gate 2 of 10: `yarn tsc` reports zero TypeScript errors.
  - **Result:** `yarn tsc` exit 0 after the final review fixes (42–133 s, machine load varies).
- [x] 8.3 Gate 3 of 10: `yarn format:check` (Prettier clean). Scope it to this change's files with
      `npx prettier --check <every changed/new .ts, .yml, .md file>`, because the repo-wide check
      reports unrelated pre-existing drift. Preview any `--write` on a copy first.
  - **Result:** every changed or new `.ts`, `.yml` and `.md` file passes `npx prettier --check`.
    Exception: `readme.md` already failed before this change (a wide table under "Tools"); its
    Prettier diff is byte-identical before and after this change's edits.
- [x] 8.4 Gate 4 of 10: anti-pattern review against `.github/skills/anti-pattern-check/SKILL.md`.
      Record the findings and their resolution.
  - **Result:** no findings. Errors are rethrown or aggregated, never swallowed (`readLockFile`
    returns null deliberately and the caller treats it as held). SQL identifiers pass the name
    guard first. The startup log strips credentials from the URL. No `any`, no unjustified `!`.
    The new env var is documented in `example.env` and `example.env.test`.
- [x] 8.5 Gate 5 of 10: SOLID review. Invoke the `solid-reviewer` agent on the `provisioning/`
      modules, `globalSetup.ts`, `setup.ts` and the shared guard. Report the findings to the human with
      reasoning; fix-vs-defer is a joint decision.
  - **Round 1:** no must-fix. Two should-fix findings: (1) give the reset command one source beside
    the compose constants, passed in through config; (2) move the journal-mismatch decision from
    `postgresAdmin` into the orchestrator. The human approved both on 2026-12-11; both are done
    (D6 updated).
  - **Round 2 (fresh subagent, after the fixes):** no must-fix or should-fix; both items confirmed
    resolved. Nits applied: the throwing predicate is renamed `reuseOrRefuse`; the unused
    `projectName`/`composeFile` runtime options are removed, so the reset hint cannot name another
    project. Not applied: N3 (two private helpers take the whole config; the reviewer advised
    leaving it).
- [x] 8.6 Gate 6 of 10: documentation review. Comments explain why, not what, compacted where
      possible without losing meaning. Run one full-diff sweep before the final report (not only each
      round's delta), done by a fresh subagent.
  - **Result:** a fresh subagent swept the full diff. Applied: the stale roadmap line, the stale
    hook-timeout comment, testing.md steps 1–2, the dev project name (it comes from the folder),
    readme wording, the lock-scope comment, "from the repository root" in error messages, three
    shortened JSDoc comments.
- [x] 8.7 Gate 7 of 10: project conventions review against `.github/copilot-instructions.md`. This
      covers test naming (`*.test.ts`), no `node:test`, no `as any` in new code, and the new env var
      documented in `example.env.test`.
  - **Result:** no findings. Tests are `*.test.ts` under `tests/`; no `node:test`; no `as any`; the
    new env var is documented.
- [x] 8.8 Gate 8 of 10: code review. Run `.github/skills/code-review/SKILL.md` in full through a
      fresh subagent. Pay attention to async and concurrency hazards in the lock and orchestrator, and
      to the teardown ownership matrix.
  - **Round 1:** no blockers. Applied: the journal ordering rule; new `postgresAdmin.test.ts`; the
    lock file is removed if its write fails; teardown memoisation; the Q9/7.6 approval record; D7
    wording; the 69-file count; the spec Purpose; the "not running or not reachable" message; tests
    for `isProcessAlive` and the reset text. Not applied: `connect()` inside `try` (human agreed).
    The stale-lock reclaim race was fixed after human approval (D7).
  - **Round 2 (fresh subagent, high effort):** no blockers. Applied: the journal ordering rule now
    compares with the largest applied `created_at`, as drizzle does, with a test that tells the two
    rules apart; the `up` timeout wording (D6 and the code comment); stale names and notes in
    tasks.md, design.md and proposal.md; the re-captured `compose config` fixture. Open nits,
    reported to the human: a dedicated message for an undeletable stale lock; no test for the
    lock-write cleanup; duplicate `GUARD_LABELS`/`REPO_ROOT`/`tempLockPath`; the explicit 60 s
    values in the Unified test equal the tier defaults; `JournalComparison.pending` is read only by
    tests.
  - **Round-2 nits, resolved 2026-12-11 (human-approved):**
    - Fixed: a unit test for the lock-write cleanup (shown to fail when the cleanup is removed);
      `REALDB_GUARD_LABELS` exported from `provisionRealDb.ts`, `REPO_ROOT` from
      `dockerComposeRuntime.ts`, and a shared `tempLockPath.ts` test helper; the explicit 60 s
      values in the Unified test removed (one-line comments keep the reason).
    - Recorded in design.md, left as is: `JournalComparison.pending` is read only by tests.
    - The undeletable-stale-lock message was not in the approved list. The `EPERM`/`EACCES`
      mapping already names the lock path to delete, but its wording still says "in progress".
      Still open; reported to the human.
- [x] 8.9 Gate 9 of 10: design system, accessibility and prototype parity. **Skipped:** this change
      is `non-visual` and touches no `app/domains/*/presentation/`, `app/routes/`, `app/components/`,
      `app/design-system/` or styles.
  - **Result:** skipped, as stated (non-visual).
- [x] 8.10 Gate 10 of 10: independent second-opinion review (Claude Code only). Run Claude Code's
      built-in `code-review` at `high` effort through a second, separate fresh subagent. Resolve the
      findings with the human before archiving.
  - **Round 1:** no critical or high findings. Applied: the compose-isolation test, `cause` on the
    aggregated error, a re-pull hint. The human approved the other four on 2026-12-11, and all are
    done: the reclaim guard (D7), the `cluster_name` check (D1, D3), `execFile` timeouts (D6), and
    `EPERM`/`EACCES` mapping (D7).
  - **Round 2 (separate fresh subagent, high effort):** no critical or high findings; nothing found
    that reaches outside the test project. Applied: a permanent tier test pinning the
    `DATABASE_URL` override, plus an assert after the Unified server boots (medium finding); the
    spec's lock scope narrowed to "runs sharing a temp directory"; paused, restarting and removing
    containers are refused rather than started; a maxBuffer kill is no longer reported as a
    timeout. Open low findings, reported to the human: the compose child may outlive a timed-out
    `docker.exe` on Windows (unverified); `withClient` has no `'error'` listener, no query timeout,
    and `end()` in `finally` can mask an error; no fake-client test for the SQL and `migrate`
    options; a failed removal of the `.reclaim` guard after a successful reclaim leaves the lock
    held.
  - **Round-2 low findings, resolved 2026-12-11 (human-approved):**
    - Fixed: `withClient` attaches an `'error'` listener, and a failed `end()` no longer replaces
      the call's error. Both are tested through `withConnectedClient` with a stubbed `pg.Client`,
      and both tests fail on the old code (D6).
    - Fixed: if the `.reclaim` guard cannot be removed after a successful reclaim, the run releases
      its lock and throws `RealDbReclaimGuardError` naming the guard file. A reclaim failure is
      no longer replaced by a guard-removal failure. Both are tested (D7).
    - Recorded as follow-ups in design.md (Risks / Trade-offs): the compose child outliving a
      timed-out `docker.exe` on Windows (unverified); no fake-client test for the admin SQL and
      `migrate()` options.
    - Not in the approved list: no query timeout in `withClient`. Still open; reported to the human.
  - **Round 3 (fresh subagent, this round's diff only, 2026-12-11):** no blocker, high or medium
    findings. Applied (nits): the guard-error message no longer says "then retry"; the
    "keeps the reclaim failure" test also asserts the guard is left behind; two proposal.md rows.
    Open, reported to the human: a `release()` failure inside the guard-failure branch would
    replace `RealDbReclaimGuardError` (low); the "`end()` after a failed connect can hang" reason
    in D6 did not reproduce on pg 8.18.0 (low); the no-op `'error'` listener drops the socket error
    as a `cause` (nit); the spec has no scenario for the guard-removal failure (nit).
  - **Round-3 acceptance:** the first clean-state `test:run3` hit 38 failures: the Unified
    catch-all timed out at 62 s against the unchanged 60 s limit (43 s in round 2). The clean re-run
    gave the expected 37, in the same 11 legacy files. Reported to the human as a timing risk.
  - **Round 4 (all round-3 recommendations approved by the human, 2026-12-13):**
    - Unified test: `beforeAll` warms `GET /` under a 180 s hook timeout; the catch-all runs warm
      at the tier default.
    - L1: a failed `release()` in the guard-failure branch no longer replaces
      `RealDbReclaimGuardError`; the message then names the guard and the lock file. Tested.
    - The `EPERM`/`EACCES` stale-lock message says the lock cannot be removed, not "in progress".
    - L2: a one-line comment above `connect()`, plus a test that `end()` is not called when
      `connect()` fails.
    - N3: the socket error is kept as the rethrown error's `cause` (same error object and type).
    - N5: a spec scenario for the guard-removal failure; `openspec validate --strict` passes.
    - Query timeout recorded as a design.md follow-up.
    - Accepted by the human: on a failed reclaim, the reclaim error wins over a guard-removal
      failure (item-5 broadening).
    - Acceptance: three clean-state `test:run3` runs each gave the expected 37 failures in the same
      11 legacy files, with Unified green. Its `beforeAll` took 179.7 s, 70.1 s and 103.3 s; the
      catch-all took 0.2–0.4 s. Standalone it took 24.6 s. The 180 s limit was nearly reached in
      the first run; reported to the human.
  - **Round 5 (human decision, 2026-12-14):** the Unified `beforeAll` hook timeout is raised to
    300 s. Why boot is slower inside the full run is a design.md follow-up.
- [x] 8.11 Test quality audit: **not applicable.** No file under `app/domains/**` changes, so
      `test-quality-auditor` is not invoked. Record this explicitly.
  - **Result:** not applicable, recorded. No `app/domains/**` file changed, so
    `test-quality-auditor` was not invoked.

## 9. Regression and archive

- [x] 9.1 Regression: `yarn test:run2` (the full PGlite suite) must pass with no new failures.
  - **Closed (2026-12-11, main session):** after the two DOM tests got 15 s limits, a full
    `yarn test:run2` gave 314/314 files, 5274 passed, 1 todo, 0 failed (1447 s). Later rounds
    changed only real-DB tier files and `tests/unit/integration-realdb/`, re-verified by the
    focused unit run (114/114, 2026-12-14). Final clean-state `test:run3` (2026-12-14): 37 failed /
    194 passed, the same 11 legacy files; no test container, lock or guard left; dev databases
    unchanged.
  - Run the suite on the base branch first and compare by test name.
  - Pre-existing failures must be confirmed as pre-existing from that baseline, not assumed.
  - **Result: open.** Baseline (base content, 2026-12-10): 307 files, 5174 passed, 1 todo, 0
    failed, 728 s. Final run: 314 files (+7 new unit files), 5255 passed, 1 todo, 2 failed, 1134 s.
    All node-project tests pass, including every new one.
  - **The 2 failures are jsdom 5 s timeouts:** `tests/dom/system-settings.dom.test.tsx` and
    `tests/dom/organization-management.dom.test.tsx`. Neither shares code with this change: no file
    under `app/`, `tests/dom/`, `vitest.config.ts`, `vite.config.ts` or `package.json` changed, and
    no new `*.dom.test` file exists. Each passes in isolation (system-settings 5/5 twice).
  - **The machine was heavily loaded:** test time was 412 s at baseline and 788 s now. The dom
    project alone gave 7 such timeouts, and 2 even with `--maxWorkers=2`.
  - **Needs a human re-run of `yarn test:run2` on an idle machine** to close this. These failures
    are not caused by this change, but they are also not proven pre-existing under this load.
- [x] 9.2 Present the final state to the human: the evidence from 6.2–6.7, the gate results and any
      stop-and-report items. Get explicit approval to archive.
  - **Approved by the human (2026-12-14)** after the final state (Windows round-5 run, gate
    results, the 37 legacy failures moved to DE/DR 0-early); the Linux run (6.7) followed.
- [x] 9.3 Tick every checkbox in this file, then run `opsx:archive` on the same branch before raising
      the PR (to `dev`).
