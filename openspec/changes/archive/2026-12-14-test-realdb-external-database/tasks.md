## Ground rules

- **TDD order:** a failing test first (Red), then the implementation (Green), then refactor.
- **One test per spec scenario.** Each test's name contains the scenario name, so the mapping can be
  checked by grep.
- **Never use the developer's `delta-local-db` as a target.** It is on port 5432 and holds
  `dts_development`. Every external-mode run targets the dedicated test container on 45432.
- **Stop and report**, not fix:
  - any test:run3 result other than the known 37 legacy failures in the same 11 files;
  - any orchestrator change beyond design D1.

## 0. Artifact amendment (human decisions, 2026-12-14)

- [x] 0.1 Record the approved Q-A to Q-F, the both-routes message and the no-fallback rule.
  - spec: the "Docker mode needs only a container engine…" requirement and its three scenarios
    require one message naming both routes, the Docker reason and both fixes; a new scenario
    "External server failure never falls back to Docker".
  - design: D6 rewritten, the no-fallback note in D7, Q-A to Q-F marked approved, and the Goals
    count of `provisionRealDb.test.ts` edits corrected (the concurrent-runs test builds its own
    `deps`).
  - proposal and this file updated to match; 7.4 changes from report-only to edit.
  - **Verify:** `openspec validate test-realdb-external-database --strict` passes.

## 1. Premise probe

- [x] 1.1 Confirm the Vite dotenv merge (design Context, D2) under Vitest.
  - Check that `.env.local` and `.env.test.local` do not exist. If either exists, stop and report;
    never touch a pre-existing file.
  - Create `.env.test.local` holding only `REALDB_TEST_DATABASE_URL` with a dummy value.
  - Temporarily make the first line of `globalSetup`'s `setup()` log whether
    `process.env.REALDB_TEST_DATABASE_URL` is defined. Log `typeof`, not the value.
  - Run
    `yarn vitest run --config vitest.integration-realdb.config.ts tests/integration-realdb/databaseUrlOverride.test.ts`
    (Docker mode, which provisions and cleans up as usual).
  - Then delete the probe file and the log line.
  - **Verify:** the observation is recorded in design.md Context, replacing "unconfirmed". If the
    variable does not leak, D2's check stays as defence in depth; record that.

## 2. Server-source split, Docker behaviour unchanged (TDD)

- [x] 2.1 **Red:** in `tests/unit/integration-realdb/provisionRealDb.test.ts`, change only these
      things:
  - The imports.
  - The `setup()` helper's `deps`, which become
    `{ source: new DockerServerSource(runtime, dockerConfig), admin, lock }`.
  - The `config` constant, split into `ProvisionConfig` and `DockerServerSourceConfig` (design D1).
  - The one moved-field reference, `config.resetCommand` (about line 316), which becomes
    `dockerConfig.resetCommand`.
  - The concurrent-runs test's two hand-built `deps` (`depsA`, `depsB`), which bypass `setup()`.
    Each gets its own `DockerServerSource` over the shared fake runtime.
  - No assertion changes in the 17 `it` blocks or the 4 `it.each` tables (31 cases), and the call
    sites `provisionRealDb(config, deps)` stay as they are.
  - **Verify:** the file fails to compile or run (no `DockerServerSource` yet). `git diff` of the
    file shows only those lines.
- [x] 2.2 **Green:** add `ServerSource` and `ObtainedServer`, and change `ProvisionConfig`,
      `ProvisionDeps` and `ProvisionedRealDb` (adding `serverKind`) and `RealDbJournalMismatchError`
      (taking a `recoveryHint`), as in design D1.
  - Create `tests/integration-realdb/provisioning/dockerServerSource.ts`. Move into it, verbatim,
    `reuseOrRefuse`, `assertDedicatedServer`, `connectionUrl`, `resetHint` and the start/remove
    ownership.
  - Docker's `recoveryHint` is exactly today's `resetHint(resetCommand)`.
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/` is green. All 31
    `provisionRealDb.test.ts` cases and every `dockerComposeRuntime.test.ts` test pass, with their
    assertions unchanged.

## 3. Selection, URL parsing and Docker-free pin read (TDD)

- [x] 3.1 Declare the URL parser (design D3, Q-B): `yarn add -D pg-connection-string@2.14.0`.
  - **Verify:** `package.json` gains the devDependency. `git diff yarn.lock` only adds the spec to
    the existing 2.14.0 entry; no version moves.
- [x] 3.2 **Red:** create `tests/unit/integration-realdb/externalServerSource.test.ts` for
      `parseExternalDatabaseUrl` and `describeConnectionTarget`. Spec scenarios covered:
  - "Unusable URL": unparseable; `socket:` and `mysql:` schemes; no database path. Each error
    names `REALDB_TEST_DATABASE_URL` and contains neither the password nor the URL.
  - "Non-test database name in the URL is rejected" (`dts_development`).
  - "A query parameter cannot redirect the guarded name" (`database=dts_development` in the query).
  - "Unix-socket URL is accepted": `?host=/var/run/postgresql`; the maintenance URL keeps
    `host=`.
  - The maintenance URL keeps host, port, user, password and every query parameter, with only the
    database changed to `postgres` (design D3).
  - "Startup log line with a password in the URL": `describeConnectionTarget` with a userinfo
    password and `?password=` shows host, port and database only.
  - "Failure message for an unusable or refused URL".
  - **Verify:** the new tests fail.
- [x] 3.3 **Green:** implement `parseExternalDatabaseUrl`, `describeConnectionTarget` and
      `ExternalServerSource` in `tests/integration-realdb/provisioning/externalServerSource.ts`
      (design D1, D3).
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/externalServerSource.test.ts` is
    green.
- [x] 3.4 **Red:** create `tests/unit/integration-realdb/serverSourceSelection.test.ts` for
      `selectServerSource`. Spec scenarios covered:
  - "Variable set in the shell selects external mode without Docker" (selection part).
  - "Unset or empty variable keeps Docker mode": unset, `""` and `"   "`.
  - "Variable defined in a dotenv file": one test per file (`.env`, `.env.local`, `.env.test`,
    `.env.test.local`). One case also has the shell value set. Each message names the file.
  - A comment line that only mentions the name does not trigger the refusal.
  - Absent files (`null`) are ignored.
  - **Verify:** the new tests fail.
- [x] 3.5 **Green:** implement `selectServerSource` in
      `tests/integration-realdb/provisioning/serverSourceSelection.ts` (design D2, using
      `dotenv.parse`). Add a one-line code comment on the `--mode` limitation (design Risks).
  - **Verify:** the 3.4 tests are green.
- [x] 3.6 **Red:** extend `tests/unit/integration-realdb/dockerComposeRuntime.test.ts`:
  - Its three `assertAvailable` message tests, one per Docker-failure kind, also expect the
    both-routes message (design D6): `REALDB_TEST_DATABASE_URL` is not set, the specific Docker
    reason, the Docker fix, and `export REALDB_TEST_DATABASE_URL` in the shell or CI. These map to
    the spec scenarios "Docker engine is not running", "Docker CLI is not installed" and "Docker
    Compose v2 is not available". The existing regexes stay.
  - A new test: `readComposeServiceImage(REALDB_COMPOSE_FILE, "db")` returns
    `postgis/postgis:17-3.5` without calling the `CommandRunner`.
  - **Verify:** the changed tests fail.
- [x] 3.7 **Green:** build the three messages with one shared both-routes composer (design D6) and
      add `readComposeServiceImage` (design D5).
  - **Verify:** `yarn vitest run` on `tests/unit/integration-realdb/dockerComposeRuntime.test.ts`
    and `tests/unit/integration-realdb/composeImagePin.test.ts` is green.

## 4. External-mode orchestration (TDD)

- [x] 4.1 **Red:** create `tests/unit/integration-realdb/provisionRealDbExternal.test.ts`. It uses
      the real `ExternalServerSource`, the existing `FakeAdmin` pattern, and `FileRunLock` on
      `tempLockPath`. It never constructs a `ContainerRuntime`. One test per spec scenario:
  - "Server version matches the pinned tag" (external).
  - "Server version does not match" (external): no create or migrate.
  - "External server with any cluster_name is accepted".
  - "Server is not yet accepting connections" (external): the readiness error propagates; no
    create or drop.
  - "Absent external database is created, used and dropped": teardown drops it; the admin calls
    touch only that name.
  - "Existing external database is reused and left in place": no create; journal check, then
    migrate; teardown does not drop.
  - "Leftover database's journal does not match the checked-out migrations" (external): the
    message holds the external recovery hint and no `docker compose`; no migrate or drop.
  - "Role cannot create the absent database": the `createDatabase` error is rethrown; no drop.
  - "Maintenance database is unreachable": the `waitUntilReady` error is rethrown; no create,
    migrate or drop.
  - "Non-test database name in the URL is rejected": refused before any admin call.
  - "External URL reaches every worker" (orchestrator part): `databaseUrl` equals the variable
    verbatim, even with an ambient `DATABASE_URL` set.
  - "Two runs on one machine against the same external database at once": the loser makes no admin
    call and does not drop; the winner's database is intact.
  - "Runs on different machines use distinct database names": two lock paths and two names; each
    run creates and drops only its own.
  - "Migration fails" (external): its own database is dropped; nothing else is touched.
  - "External server failure never falls back to Docker": one case per failure kind (unreachable,
    authentication, version mismatch, guard rejection). Each rejects with that error, carries no
    Docker text, and makes no create, migrate or drop call.
  - **Verify:** the new tests fail or do not compile until 3.3 and 2.2 are in place, then fail for
    the expected reason.
- [x] 4.2 **Green:** make 4.1 pass. Only `ExternalServerSource` should need work; the orchestrator
      is already generic after 2.2. If any orchestrator change beyond design D1 is needed, stop and
      report.
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/` is all green.

## 5. Wiring

- [x] 5.1 Wire `tests/integration-realdb/globalSetup.ts` (design D7):
  - Read the repo-root `.env`, `.env.local`, `.env.test` and `.env.test.local` (`null` when absent).
  - Call `selectServerSource`.
  - Build `DockerServerSource` (with `DockerComposeRuntime`) or `ExternalServerSource` (with
    `readComposeServiceImage`), and the matching `ProvisionConfig`.
  - Log through `describeConnectionTarget`, with the ownership wording for each mode.
  - Provide `db.databaseUrl` verbatim.
  - `setup.ts` stays unchanged.
  - Construct `DockerComposeRuntime` and `DockerServerSource` only in the Docker branch, and put no
    catch-and-retry around `provisionRealDb` (design D7, no fallback).
  - **Verify:** `yarn tsc` reports zero errors, and `git diff tests/integration-realdb/setup.ts` is
    empty.

## 6. Acceptance runs (record the evidence here)

- [x] 6.1 **(a) Docker-mode regression.**
  - Precondition: clean state, meaning no `delta-realdb-test-db` container, no lock file, and
    `REALDB_TEST_DATABASE_URL` unset.
  - Snapshot `delta-local-db`'s database list.
  - Run `yarn test:run3`.
  - **Verify:**
    - The container was started and the database created.
    - 37 failures, in the same 11 legacy files as the archived change's final run; Unified green.
    - Afterwards: no container, no lock, and the dev database list unchanged.
- [x] 6.2 **(b1) External mode, Docker on PATH, database absent.**
  - Start the test container by hand:
    `docker compose -p delta-realdb-test -f <abs path>/docker-compose.realdb-test.yml up -d --wait db`.
  - Record its container ID and `State.StartedAt`.
  - Capture `docker events --filter label=com.docker.compose.project=delta-realdb-test` in a second
    shell for the duration of the run. It shows lifecycle events only (start, stop, remove).
    Read-only calls such as `docker version` and `compose config`/`ps`/`port` emit no event, so
    this step proves that nothing was started, stopped or removed. It does not prove that no
    command ran; 6.4 is that proof.
  - Run `yarn test:run3` with
    `REALDB_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:45432/delta_realdb_test` set
    in the shell.
  - **Verify:**
    - The log line reads `127.0.0.1:45432/delta_realdb_test … (external server, database created)`,
      with no credentials.
    - The same 37/11 result.
    - Afterwards `delta_realdb_test` is gone, the container ID and `StartedAt` are unchanged and it
      is still running, and the events capture shows no lifecycle event for that container.
  - **Evidence note (2026-12-14):** the `docker events` check is inconclusive. Queried after the
    run, it returned only the last ~256 events, all healthcheck `exec_*`. A live capture (a
    PowerShell job) recorded nothing, not even the stop/destroy of the `down` used as a positive
    control. The claim that nothing was started, stopped or removed rests on the unchanged container
    ID and `StartedAt` (also on the final-code re-run), and on 6.3 and 6.4.
- [x] 6.3 **(b2) External mode, database pre-created, Docker engine unreachable.**
  - Create the database by hand:
    `docker exec delta-realdb-test-db createdb -U postgres delta_realdb_test`.
  - Then, in the run shell only, point `DOCKER_HOST` at an unreachable endpoint (for example
    `tcp://127.0.0.1:1`). Any engine call (`docker version`, `ps`, `port`, `up`) would then fail
    the run. A client-only `compose config` would not, so 6.4 remains the proof of "no Docker
    command".
  - Run `yarn test:run3` with the same URL.
  - **Verify:**
    - The log says "database reused".
    - The same 37/11 result.
    - After unsetting `DOCKER_HOST`, `delta_realdb_test` still exists with one row per journal
      entry (72 on 2026-12-14) in `public."__drizzle_migrations__"`.
  - Then drop it by hand.
- [x] 6.4 **(c) External mode with `docker` removed from PATH.** This is the proof that external
      mode issues no Docker command at all: any spawn of `docker` would fail with `ENOENT`. Do not
      use a `docker.cmd` shim instead, because `execFile` without a shell does not resolve `.cmd`
      on Windows.
  - In a shell whose PATH excludes Docker's bin directory (confirm that `docker` is not found),
    run `yarn test:run3` with the same URL; the database is absent at the start.
  - **Verify:** the same outcome as 6.2. This also covers the spec scenario "External TCP run on
    either platform" for Windows; the Linux half is the human-owned evidence in 6.6, or is recorded
    as not run.
  - Then, in the same shell, unset the variable and run again.
  - **Verify:** the run fails before any test file with the one both-routes message (design D6):
    `REALDB_TEST_DATABASE_URL` not set, Docker CLI not found, and both fixes.
  - Then, in the same shell (still without `docker`), set the variable to a guard-failing name on
    the test container, `postgresql://postgres:postgres@127.0.0.1:45432/foo_dev` (never port 5432).
  - **Verify:** the run fails at once with the name-guard error. The message has no `ENOENT` and no
    both-routes text, which shows that external mode does not fall back to Docker.
- [x] 6.5 **Dotenv refusal, end to end.**
  - Confirm that `.env.test.local` does not exist, then create it holding the variable.
  - Run `yarn test:run3` with the variable also set in the shell.
  - **Verify:** the run fails before any test file, naming `.env.test.local`; the container's
    `StartedAt` is unchanged and no database was created.
  - Delete the `.env.test.local` this task created.
- [x] 6.6 **Socket URL (human-owned, Linux).** On a Linux host with a local PostgreSQL 17 + PostGIS
      3.5 socket server, run `yarn test:run3` with
      `REALDB_TEST_DATABASE_URL=postgresql://<user>@localhost/<name>_test?host=/var/run/postgresql`.
  - **Verify:** the log shows the socket directory, the database is created and dropped, and the
    outcome is the same 37/11.
  - If no such host is available, record that it was not run. The unit test from 3.2 is the
    remaining evidence.
  - **Status (2026-12-14):** not run by the implementer, because no Linux host was available. The
    3.2 test "Unix-socket URL is accepted" is the evidence so far; this item stays open for the
    human.
  - **Human decision (2026-12-14):** not run (no Linux PostgreSQL 17 + PostGIS socket host); the 3.2
    unit test is the evidence. Recorded as a design.md follow-up.
- [x] 6.7 **Cleanup.** Restore PATH and `DOCKER_HOST`. Run
      `docker compose -p delta-realdb-test -f <abs path>/docker-compose.realdb-test.yml down` (the
      tier never removes a container it did not start).
  - **Verify:** no `delta-realdb-test-db` container, no lock or `.reclaim` file, and
    `delta-local-db`'s database list equal to the 6.1 snapshot.

## 7. Documentation

- [x] 7.1 Update `_docs/code-structure/testing.md` per design D9: the overview line, the
      "Prerequisite" section, the "Needs only Docker" line, the new "External server" subsection
      (with the socket example and the shared-server limitation), and the Troubleshooting entries.
  - **Verify:** every statement matches the spec, and `npx prettier --check` passes.
- [x] 7.2 Update `example.env`: add a comment-only entry for `REALDB_TEST_DATABASE_URL` that says it
      is read only from the shell or CI. Add no assignment line, not even commented out.
  - **Verify:** `grep -n "REALDB_TEST_DATABASE_URL" example.env` shows only `#` lines without `=`.
- [x] 7.3 Update `example.env.test` and `.env.test`: add short comment lines that point to the
      shell variable and note that the database name must end in `_test`. Also reword their
      existing "needs Docker" comments (`.env.test` line 2, the `example.env.test` header) to say
      Docker or the shell variable.
  - **Verify:** no added line in either file contains `=`, because test:run1's `loadEnvFile`
    parses comment lines (`git diff -U0 example.env.test .env.test | grep '^+' | grep '='` is
    empty, apart from the `+++` headers).
- [x] 7.4 **Edit (approved 2026-12-14):** make the docs that say test:run3 "needs (only) Docker" say
      Docker or `REALDB_TEST_DATABASE_URL` (process environment only):
  - `readme.md` (about line 169). Edit that line only. The file already fails Prettier on `dev`;
    do not reformat it, and confirm its Prettier output is the same before and after.
  - `.github/copilot-instructions.md` (about line 16).
  - `_docs/human-direct-effects.md` (`### yarn test:run3`).
  - `_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md` (about
    line 206).
  - `.github/agents/test-writer.agent.md` (about line 24), and the gitignored
    `.claude/agents/test-writer.agent.md` identically, to keep them in sync.
  - **Verify:** grep the repo for any other "needs Docker" statement about test:run3 and report it,
    without editing.

## 8. Quality gates

- [x] 8.1 Gate 1 of 10: the tests are still green after refactor. **Result:** focused unit run
      173/173. 6.1 and 6.2 were re-run on the final code (37 failed / 194 passed, the same 11
      files; Docker container started and removed; external database created and dropped, with
      the container ID and `StartedAt` unchanged). Repeat after any approved Gate 8 or 10 fix.
  - **Verify:** `yarn vitest run tests/unit/integration-realdb/ tests/unit/helpers/testDatabaseGuard.test.ts tests/unit/e2e/e2eDbGuard.test.ts`
    passes. The 6.1–6.4 results hold on the final code: re-run 6.1 and 6.2 if the code changed
    after them.
- [x] 8.2 Gate 2 of 10: `yarn tsc` reports zero TypeScript errors.
- [x] 8.3 Gate 3 of 10: `yarn format:check` (Prettier clean). Scope it to this change's files with
      `npx prettier --check <every changed/new .ts, .md and .json file>`, because the repo-wide
      check reports unrelated pre-existing drift. Never run a bulk `yarn format`. Preview any
      `--write` on a copy first.
- [x] 8.4 Gate 4 of 10: anti-pattern review against `.github/skills/anti-pattern-check/SKILL.md`.
      Pay particular attention to:
  - credentials in logs and errors;
  - swallowed errors;
  - SQL identifiers passing the guard first;
  - no `as any`;
  - the new env var documented.
  - **Verify:** the findings and their resolution are recorded here.
  - **Result (2026-12-14):** no `as any`, no non-null assertions, no swallowed errors (every catch
    rethrows or maps ENOENT to "absent"), the URL never echoed by the new messages, identifiers
    guarded before SQL, the variable documented in `example.env`. One magic string fixed (the
    `postgres` maintenance database is now a named constant). The guard-error leak found by Gate 8
    (item 1 below) is the exception and is open.
- [x] 8.5 Gate 5 of 10: SOLID review. Invoke the `solid-reviewer` agent on `provisionRealDb.ts`,
      `dockerServerSource.ts`, `externalServerSource.ts`, `serverSourceSelection.ts`,
      `dockerComposeRuntime.ts` and `globalSetup.ts`. Report the findings to the human with
      reasoning; fix-vs-defer is a joint decision.
  - **Result:** no blockers. F2 (single-use source) fixed with a doc comment. F1 (constant import
    from the external module), F3 (unused `displayTarget`, D3-specified) and F4 (Docker ports in the
    orchestrator module) are reported to the human.
- [x] 8.6 Gate 6 of 10: documentation review. Comments explain why, not what, compacted where
      possible without losing meaning. A fresh subagent runs one full-diff sweep before the final
      report, not only each round's delta.
- [x] 8.7 Gate 7 of 10: project conventions review against `.github/copilot-instructions.md`. This
      covers `*.test.ts` naming, no `node:test`, no `as any`, and the env var documented in
      `example.env`.
- [x] 8.8 Gate 8 of 10: code review. **Resolved (2026-12-14):** the first round's blocker and
      should-fix items were fixed in section 10, and the second round's remaining leak (`/` then
      `?` or `#`) was fixed there too. Run `.github/skills/code-review/SKILL.md` in full through a
      fresh subagent. Pay attention to:
  - the guarded name equalling the connected name;
  - the maintenance-URL derivation;
  - the dotenv refusal;
  - the teardown ownership matrix in external mode;
  - the concurrency scenarios.
- [x] 8.9 Gate 9 of 10: design system, accessibility and prototype parity. **Skipped:** this change
      is `non-visual` and touches no `app/domains/*/presentation/`, `app/routes/`,
      `app/components/`, `app/design-system/` or styles.
- [x] 8.10 Gate 10 of 10 (the first round's items were fixed in section 10; the second round's
      optional raw-text maintenance-URL rewrite was deferred by the human, 2026-12-14): independent
      second-opinion review (Claude Code only). Run Claude Code's
      built-in `code-review` at `high` effort through a second, separate fresh subagent. Resolve the
      findings with the human before archiving.
- [x] 8.11 Test quality audit: **not applicable.** No file under `app/domains/**` changes, so
      `test-quality-auditor` is not invoked. Record this explicitly.

## 10. Review-fix round (human-approved, 2026-12-14; done before section 9)

Each item is TDD: the test fails first, then the fix.

- [x] 10.1 Artifacts: design D2, D3, D7 and Follow-ups; the spec (dotenv key in any case, whitespace
      and non-identifier URLs, the maintenance-credentials scenario, "Setup fails after
      provisioning", the credential wording); the proposal's Impact rows; `openspec/config.yaml:36`.
  - **Verify:** `openspec validate test-realdb-external-database --strict` passes.
- [x] 10.2 Gate 8 item 1 (blocker): the resolved name must be a plain identifier before the guard,
      and the refusal does not echo it. Test rows: `u:/<pw>@h:5432/delta_test` and
      `u:2024/<pw>@h/delta_test`. Gate 8's second round found `/` then `?` or `#` still leaked an
      identifier-shaped part, or misread the host: any `@` after the host is now refused, with six
      more rows (design D3).
- [x] 10.3 Gate 10 item 1: the dotenv refusal matches the key in any letter case.
- [x] 10.4 Gate 10 item 2: a non-empty value with leading or trailing whitespace is refused.
- [x] 10.5 Gate 10 item 4 and SOLID F3: `handOverOrTearDown` wraps the post-provision steps;
      external mode logs `displayTarget`.
- [x] 10.6 Gate 8 item 2: the maintenance re-parse must equal the original parse except the
      database (raw space next to `%3A`).
- [x] 10.7 Gate 8 item 4: the declared `pg-connection-string` is the copy `pg` resolves.
- [x] 10.8 Gate 8 item 8: an unreadable SSL file named in the URL is reported as such.
- [x] 10.9 Gate 8 item 6: a dotenv path that is not a regular file counts as absent.
- [x] 10.10 SOLID F1: `REALDB_URL_VARIABLE` moves to `realDbEnv.ts`.
- [x] 10.11 Guard: the non-test-name refusal names its source.
- [x] 10.12 Re-verify: gates 1, 2, 3, 4 and 7 in full; gates 5, 6, 8 and 10 on this round's diff
      only (Gates 8 and 10 at high effort); 6.1, 6.2 and 6.4(a) on the final code, then the
      dedicated reset.
  - **Gates (2026-12-14):** 1: 204/204. 2: `yarn tsc` 0 errors. 3: scoped Prettier clean. 4 and 7:
    clean. 5: no material finding; `handOverOrTearDown` now awaits async steps (test added). 6: doc
    and comment fixes applied. 8 (high): the blocker was not fully closed (`/` then `?` or `#`);
    fixed with the no-`@`-after-host rule and six test rows. 10 (high): no leak or redirection in
    a 400k-URL fuzz; a stray `%` next to characters WHATWG re-escapes is refused (fails safe), with
    the hint reworded; a raw-text maintenance-URL rewrite is reported to the human.
  - **Acceptance on the final code:** 6.1 Docker mode 37 failed / 194 passed, same 11 files, container
    started and removed, no lock (295 s). 6.2 external: database created and dropped, 37/194, the
    container ID and `StartedAt` unchanged (207 s). 6.4(a) without `docker` on PATH: the same
    (237 s). Dedicated reset run; dev database list unchanged.
- [x] 10.13 Consolidation (human decision, 2026-12-14): `handOverOrTearDown` moves into
      `provisionRealDb.ts` and `readDotenvFiles` into `serverSourceSelection.ts` (one `DotenvFile` type),
      with their tests moved into the neighbouring test files; `realDbEnv.ts` stays. No behaviour change.

## 9. Regression and archive

- [x] 9.1 Regression: `yarn test:run2` (the full PGlite suite) must pass with no new failures.
  - Run the suite on the base branch first and compare by test name.
  - Pre-existing failures must be confirmed as pre-existing from that baseline, not assumed.
  - **Result (2026-12-14):** 322/322 files, 5507 passed, 1 todo, 0 failed (938 s). Baseline on
    d117b2cd: 318/319 files, 5448 passed, 1 failed (the `countryAccountService.clone` load
    timeout, which passed this time). The +3 files and +58 tests are this change's new tests.
    Section 10 added 2 more test files and 19 cases; the human waived a second full run, and the
    focused run covers them (204/204), using
    `npx vitest run tests/unit/helpers tests/unit/integration-realdb tests/unit/e2e/e2eDbGuard.test.ts`.
- [x] 9.2 Present the final state to the human and get explicit approval to archive. It covers:
  - the 6.x evidence;
  - the gate results;
  - the Q-A to Q-F answers;
  - the 7.4 edits and any further "needs Docker" locations found;
  - any stop-and-report items.
  - **Approved by the human (2026-12-14)**, with the Gate 10 rewrite, the E2E guard echo and the 6.6
    socket run deferred as design.md follow-ups.
- [x] 9.3 Run `opsx:archive` on the same branch before raising the PR (to `dev`):
  1. Tick every checkbox in this file.
  2. Run `opsx:archive`.
  3. Update the `## Purpose` of `openspec/specs/realdb-test-provisioning/spec.md`, which a delta
     cannot change. It should say the only external requirement is Docker, or an existing
     PostgreSQL 17 + PostGIS 3.5 server named by `REALDB_TEST_DATABASE_URL`.
  - **Verify:** `openspec validate --specs --strict` passes.
