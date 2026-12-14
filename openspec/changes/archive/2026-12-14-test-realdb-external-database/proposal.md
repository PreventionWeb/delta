## Why

`yarn test:run3` can only get its PostgreSQL server from Docker, through the dedicated compose
service that `test-realdb-self-provisioning` (archived 2026-12-14) added. That leaves no way to run
the tier where Docker is not available: a CI runner with a Postgres service container, a managed or
shared test server, or a machine without Docker. It also cannot run against an existing test
database, such as a Linux developer's local socket server. That change's design deferred an opt-in
override (its Q6). The human decided on 2026-12-14 to add it now, on the same branch, before the PR.

## What Changes

- **Server source split (refactor, no behaviour change in Docker mode).** `provisionRealDb` today
  does two jobs: (A) it obtains a server (checks Docker, reuses or starts the container, reads the
  published port, checks `cluster_name`), and (B) it prepares the database (name guard, run lock,
  create if missing, journal check, migrate, drop only if created). (A) moves behind a server-source
  port with two implementations: Docker, which is today's code moved unchanged, and External. (B)
  stays shared, so both modes keep every safeguard.
- **External mode, opt-in.** It runs only when `REALDB_TEST_DATABASE_URL` is set, non-empty, in the
  process environment (the shell or the CI job). Approved decisions, recorded here, not reopened:
  - **Where the variable comes from (decision 1).** It is read only from the process environment.
    A definition in a dotenv file can never select external mode. Such a definition fails the run
    fast, naming the file (design D2).
  - **No Docker.** External mode makes no Docker calls at all, so Docker may be absent.
  - **Server identity and versions (decision 2).** It skips the `cluster_name` identity check, which
    only fits the dedicated container. It still requires PostgreSQL 17 with PostGIS 3.5, the pinned
    image's versions, and fails fast otherwise.
  - **Database name (decision 3).** The name comes from the URL path. It must pass the existing name
    guard: a safe identifier ending in `_test`, `_e2e` or `_playwright`. The guard is not relaxed.
  - **Ownership (decision 4).** Same rule as Docker mode. A database this run created is dropped at
    the end. A pre-existing one is reused, journal-checked, migrated and left in place. Nothing else
    on that server is stopped, removed or altered.
- **No database route available (human decision, 2026-12-14).** When the variable is unset and
  Docker is unavailable (CLI missing, engine unreachable, Compose v2 missing), the run fails with
  one message: `REALDB_TEST_DATABASE_URL` is not set, Docker is unavailable for the specific
  reason, and either fix works (make Docker available, or export the variable in the shell or CI).
- **No fallback.** External mode never falls back to Docker. If the external server cannot be used
  (unreachable, authentication, version mismatch, guard rejection), the run fails with that error
  and makes no Docker call.
- **Credential hygiene.** The setup's log line shows only the host, port and database. It never
  shows the user, the password or any query parameter.
- **Docs.** `_docs/code-structure/testing.md`, `example.env`, `example.env.test`, and the comment in
  `.env.test`, which must contain no `=` character because test:run1's `loadEnvFile` parses comment
  lines. Five more docs that say test:run3 needs Docker now say Docker or
  `REALDB_TEST_DATABASE_URL` (approved 2026-12-14). The docs include the known limitation: the run lock is per machine, so CI jobs or machines
  that share one external server must use distinct database names (for example `ci_<run id>_test`).

No **BREAKING** change: with the variable unset, `yarn test:run3` behaves exactly as today.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `realdb-test-provisioning`:
  - "Container engine is the only prerequisite" becomes Docker-mode-only, and is renamed. Its
    failure message now names both routes, the Docker reason and both fixes.
  - The dedicated-service requirement becomes Docker-mode-only.
  - The TCP/`cluster_name` requirement is split by mode and renamed.
  - The journal-mismatch recovery hint becomes mode-specific.
  - The worker hand-over no longer says "TCP".
  - Windows/Linux parity covers external TCP URLs, and limits socket URLs to platforms that provide
    sockets.
  - New requirements cover external-mode selection (with no fallback to Docker), its safeguards
    and ownership, and credential hygiene.

## Impact

**Files expected to change** (exact shapes are in design.md):

| File                                                                   | Reason                                                                                                                                                           |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/integration-realdb/provisioning/provisionRealDb.ts`             | Adds the `ServerSource` port; the orchestrator uses it; Docker-only logic moves out; `handOverOrTearDown` (review fix).                                          |
| `tests/integration-realdb/provisioning/dockerServerSource.ts` (new)    | Today's (A) logic, moved unchanged (reuse-or-refuse, start, port, `cluster_name`, container ownership).                                                          |
| `tests/integration-realdb/provisioning/externalServerSource.ts` (new)  | Parses the external URL, derives the maintenance URL, builds the display target; owns no server.                                                                 |
| `tests/integration-realdb/provisioning/serverSourceSelection.ts` (new) | Reads the dotenv files and the process environment; refuses dotenv-file definitions; treats an empty value as unset.                                             |
| `tests/integration-realdb/provisioning/dockerComposeRuntime.ts`        | Fail-fast messages name the variable; adds a Docker-free read of the compose file's pinned image.                                                                |
| `tests/integration-realdb/globalSetup.ts`                              | Selects the source, wires it, logs the redacted target; tears down if a later setup step fails.                                                                  |
| `tests/unit/integration-realdb/provisionRealDb.test.ts`                | Wiring only (imports, `setup()`, config constants, one moved field, two hand-built `deps`); all 31 cases keep their assertions; plus `handOverOrTearDown` tests. |
| `tests/unit/integration-realdb/provisionRealDbExternal.test.ts` (new)  | External-mode orchestration scenarios (fakes).                                                                                                                   |
| `tests/unit/integration-realdb/externalServerSource.test.ts` (new)     | URL parsing, guard input, maintenance URL, socket URLs, redaction.                                                                                               |
| `tests/unit/integration-realdb/serverSourceSelection.test.ts` (new)    | Selection, the dotenv-file refusal, empty value, reading present/absent/directory dotenv paths.                                                                  |
| `tests/unit/integration-realdb/dockerComposeRuntime.test.ts`           | Both-routes message assertions, one per Docker-failure kind; compose-file image read.                                                                            |
| `package.json`, `yarn.lock`                                            | Declare `pg-connection-string` as a devDependency at the installed 2.14.0 (design D3, Q-B).                                                                      |
| `_docs/code-structure/testing.md`                                      | Document external mode, the shared-server limitation and the socket example.                                                                                     |
| `example.env`, `example.env.test`, `.env.test`                         | Comment-only pointers to the shell variable (no `=` in comments).                                                                                                |
| Five docs that say test:run3 needs Docker (listed in tasks 7.4)        | Say Docker or `REALDB_TEST_DATABASE_URL` (shell or CI only), not Docker alone.                                                                                   |
| `tests/integration-realdb/provisioning/realDbEnv.ts` (new)             | The variable's name, shared by selection, the external source and the Docker runtime (review fix).                                                               |
| `tests/helpers/testDatabaseGuard.ts` and its unit test                 | The non-test-name refusal also names its source (`REALDB_TEST_DATABASE_URL`, `PLAYWRIGHT_DATABASE_URL`).                                                         |
| `openspec/config.yaml`                                                 | A sixth "needs Docker" line now says Docker or `REALDB_TEST_DATABASE_URL`.                                                                                       |

**Not changed:** `tests/integration-realdb/setup.ts`. It already overwrites `DATABASE_URL` from
`inject("realDbDatabaseUrl")`, and in external mode that is the external URL. Also unchanged:
`postgresAdmin.ts`, `runLock.ts`, `migrationJournal.ts`,
`docker-compose.realdb-test.yml` and `vitest.integration-realdb.config.ts`.

**Other impact:**

- **DB migration:** none. No Drizzle schema change.
- **Test approach:** unit tests in the Vitest `node` project (`yarn test:run2`) with fakes, one per
  spec scenario.
- **Acceptance:** real `yarn test:run3` runs. Docker mode is the regression check. External mode
  runs against the dedicated test container started by hand, once with Docker on PATH and once with
  it removed. PGlite cannot stand in, because the subject is real-server provisioning.
- **Security and multi-tenancy:** no app code, auth or tenant scoping is touched. This is
  security-relevant for test infrastructure only:
  - An external URL could point at a shared server, so the name guard, ownership-gated drop and
    "never alter the server" rules are the protection. All three apply unchanged.
  - Credentials must never reach logs or error messages.
  - Never use the developer's `delta-local-db` (`dts_development`) as an acceptance target.
- **Out of scope** (report, don't add): CI workflow changes, E2E, the 37 legacy test:run3 failures,
  and automated per-job database naming.
