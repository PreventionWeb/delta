## Context

See proposal.md (Why). The full Docker-mode design is in
`openspec/changes/archive/2026-12-14-test-realdb-self-provisioning/design.md` (D1–D10, Q1–Q9); this
document covers only what changes. Current state, verified 2026-12-14 on branch
`test/realdb-self-provisioning`:

- **`provisionRealDb(config, deps)`** (`tests/integration-realdb/provisioning/provisionRealDb.ts`)
  runs in this order:
  1. Name guard.
  2. `runtime.assertAvailable()`.
  3. `lock.acquire()`.
  4. `runtime.pinnedImage()` and `reuseOrRefuse(serviceState)`, then `startService` (setting
     `startedContainer` first).
  5. `publishedPort`, and the URLs built by `connectionUrl()` (`127.0.0.1`, `postgres:postgres`).
  6. `waitUntilReady` and `serverInfo` on the maintenance URL (database `postgres`).
  7. `assertDedicatedServer` (`cluster_name`), then `assertVersions(pinned, info)`.
  8. Exists → `journalMismatch` → `RealDbJournalMismatchError(…, config.resetCommand)`; otherwise
     create.
  9. `migrate`.

  Cleanup drops the database only if this run created it, removes the service only if this run
  started it, then releases the lock. (A) is steps 2 and 4–7 (step 6 only builds on them); (B) is
  steps 1, 3, 8 and 9 plus cleanup.

- **Docker leaks into (B) in three places:**
  - `config.resetCommand` is used in the journal-mismatch message.
  - `ProvisionedRealDb.startedContainer`.
  - The `globalSetup` log line "(container started|reused …)".
- **`globalSetup.ts`.** It logs `db.databaseUrl.replace(/\/\/[^@]*@/, "//")`, which strips only the
  userinfo, then calls `project.provide("realDbDatabaseUrl", url)`. `setup.ts` overwrites
  `process.env.DATABASE_URL` with `inject("realDbDatabaseUrl")` unconditionally, after loading
  `.env.test` with dotenv (no override).
- **Dotenv files reach the main process before `globalSetup`. Confirmed under Vitest by task 1.1
  (2026-12-14):** with the variable only in a temporary `.env.test.local` and unset in the shell,
  `globalSetup` saw `typeof process.env.REALDB_TEST_DATABASE_URL === "string"`. The mechanism, from
  the code:
  - `vitest.integration-realdb.config.ts` merges `vite.config.ts`, which registers `reactRouter()`.
  - `@react-router/dev` 8.3.0 calls `loadDotenv()` from its plugin `config` hook
    (`node_modules/@react-router/dev/dist/vite.js`, lines 706–709 and 1471). That runs
    `Object.assign(process.env, vite.loadEnv(mode, envDir ?? root, ""))`.
  - Vite 7.3.7's `loadEnv` reads `.env`, `.env.local`, `.env.<mode>` and `.env.<mode>.local`.
    With the prefix `""`, values already in `process.env` win.
  - So a variable defined only in a dotenv file does appear in `globalSetup`'s `process.env`. A
    plain `process.env` read therefore does not satisfy decision 1.
- **`pg` URL parsing.**
  - `pg` 8.23.0 parses connection strings with `pg-connection-string` 2.14.0. It is a transitive
    dependency only (`pg` depends on `^2.14.0`), hoisted, and ships `index.d.ts`.
  - Its `parse()` takes `database` from the URL path, overwriting any `?database=` query parameter.
    It honours `?host=` (a Unix-socket directory when the value starts with `/`) and `?port=`. It
    also reads `?user=` and `?password=` from the query string. Source:
    `node_modules/pg-connection-string/index.js`.
- **Migrations need extension privileges.** They run `CREATE EXTENSION IF NOT EXISTS pgcrypto` and
  `… postgis` (`20250325105544_initial_db.sql` lines 23 and 37;
  `20250909065957_populate_initial_super_admin_user.sql` line 3).

### Project metadata

- **ui-classification:** `non-visual`. Gate 9 is skipped explicitly.
- **Form-CSV-API / `fieldsDef` impact:** none. **Drizzle schema changes:** none. **DB migration:**
  none.
- **Test infrastructure:**
  - Unit tests in the Vitest `node` project, using the existing fakes (`FakeRuntime`, `FakeAdmin`)
    and `FileRunLock` on a temp path. No Docker or Postgres is needed.
  - Acceptance uses real `yarn test:run3` runs. PGlite cannot stand in, because the subject is
    real-server provisioning.

## Goals / Non-Goals

**Goals:**

- External mode has every (B) safeguard, with no Docker dependency at all.
- Docker mode is unchanged. Every existing `provisionRealDb.test.ts` case passes: 17 `it` blocks and
  4 `it.each` tables, 31 cases in all. The only edits are the imports, the `setup()` helper, the
  config constants, the one reference to a moved field (`config.resetCommand`, about line 316,
  becomes `dockerConfig.resetCommand`), and the two hand-built `deps` objects in the concurrent-runs
  test, which bypass `setup()`. Each of those two runs gets its own `DockerServerSource`, because a
  source records what it started. No assertion changes.

**Non-Goals:**

- No cross-machine coordination on a shared server (documented limitation).
- No fallback when the `postgres` maintenance database is unreachable (Q-C).
- No CI workflow, no per-job name generation, no E2E change.
- No change to `PgPostgresAdmin`, `FileRunLock`, the journal check or the name guard's rules (its
  non-test refusal only gains the source label, D3).

## Decisions

### D1 — `ServerSource` port; (B) stays in the orchestrator

These types are added to `provisionRealDb.ts`, beside the existing ports:

```ts
export interface ServerSource {
	readonly kind: "docker" | "external";
	/** Appended to refusals of things this run did not create (journal mismatch, foreign container). */
	readonly recoveryHint: string;
	/** Fails fast, before the lock, when this source cannot be used (external: no-op). */
	assertAvailable(): Promise<void>;
	/** Reaches a server for the already-guarded name; records anything it starts so release() can undo exactly that. */
	obtain(databaseName: string): Promise<ObtainedServer>;
	/** Source-specific identity check (Docker: cluster_name; external: none). */
	verifyIdentity(server: ServerInfo): void;
	/** Undo only what obtain() started (external: no-op). */
	release(): Promise<void>;
}

export interface ObtainedServer {
	maintenanceUrl: string;
	databaseUrl: string;
	/** Image reference whose tag gives the expected PostgreSQL major and PostGIS major.minor. */
	expectedImage: string;
	startedContainer: boolean;
}
```

**Changed types:**

- `ProvisionConfig` keeps `databaseName`, `migrationsFolder` and `readyTimeoutMs`. `user`,
  `password`, `containerPort`, `startWaitTimeoutSeconds`, `clusterName` and `resetCommand` move to
  the new `DockerServerSourceConfig`.
- `ProvisionDeps` becomes `{ source: ServerSource; admin: PostgresAdmin; lock: RunLock }`.
- `ProvisionedRealDb` gains `serverKind: ServerSource["kind"]`. It keeps `startedContainer`, which
  is always `false` in external mode, so the existing assertions stay unchanged.
- `RealDbJournalMismatchError`'s third parameter becomes the source's `recoveryHint` text. Docker's
  hint is exactly today's `resetHint(resetCommand)`, so the Docker message is byte-identical.

**Orchestrator order.** The order is unchanged for Docker:

1. Name guard.
2. `source.assertAvailable()`.
3. `lock.acquire()`.
4. `source.obtain(config.databaseName)`. Docker builds its URLs for that name. External asserts that
   it equals `target.databaseName`, so the guarded name is always the name in the URLs.
5. `waitUntilReady` and `serverInfo` on `maintenanceUrl`.
6. `source.verifyIdentity(info)`.
7. `assertVersions(expectedImage, info)`.
8. (B) steps 8–9.

Cleanup order is unchanged: drop if created, then `source.release()`, then release the lock.

**New classes:**

- **`DockerServerSource`** (`dockerServerSource.ts`). It takes a `ContainerRuntime` and a
  `DockerServerSourceConfig`, and receives `reuseOrRefuse`, `assertDedicatedServer`,
  `connectionUrl` and the start/remove ownership verbatim. `ContainerRuntime` and
  `DockerComposeRuntime` are unchanged, apart from D6.
- **`ExternalServerSource`** (`externalServerSource.ts`). It takes an `ExternalTarget` (D3) and an
  `expectedImage` provider (D5). `obtain()` returns the target's URLs with
  `startedContainer: false`; `verifyIdentity` and `release` do nothing.

**Why a port, not an `if` in the orchestrator.** The orchestrator stays the single owner of the (B)
safeguards, the human's approved split. Each source is testable in isolation with the existing
fakes.

**Alternative rejected:** a fake `ContainerRuntime` for external mode. It would have to fake
`pinnedImage`, `serviceState` and `publishedPort`, and it would still run the `cluster_name` check.

### D2 — Selection: the process environment only; dotenv-file definitions fail fast

A new pure function decides the mode:

```ts
selectServerSource(input: {
	env: Record<string, string | undefined>;
	envFiles: ReadonlyArray<{ path: string; content: string | null }>;
}): ServerSelection
```

```ts
type ServerSelection =
	{ kind: "docker" } | { kind: "external"; target: ExternalTarget };
```

`globalSetup` passes `process.env`, plus the contents of the repo-root `.env`, `.env.local`,
`.env.test` and `.env.test.local` (`null` when a file is absent). These are the files Vite loads for
mode `test`, which `vitest run` uses.

**Rules, in order:**

1. **A dotenv file defines the key.** If any file, parsed with `dotenv.parse` (already a dependency),
   defines `REALDB_TEST_DATABASE_URL` with any value, the run fails before anything else. The key
   is matched in any letter case, because `process.env` is case-insensitive on Windows (review fix,
   2026-12-14). The message names the file and says the variable is read only from the shell or
   the CI environment. No Docker call and no database connection is made.
2. **Unset, empty or whitespace-only.** `{ kind: "docker" }` (Q-D).
3. **Leading or trailing whitespace around a value.** The run fails with a message saying so,
   instead of guarding a name such as `"x_test "`. The value is otherwise used verbatim (review
   fix, 2026-12-14).
4. **Otherwise.** `{ kind: "external", target: parseExternalDatabaseUrl(value) }`.

**Reading the files.** `readDotenvFiles` in `serverSourceSelection.ts` reads them. A path that is missing or not a regular
file (for example a directory) counts as absent, as in Vite's `loadEnv`; other read errors fail the
run. The variable's name lives in a one-line neutral module, `realDbEnv.ts`, which selection,
the external source and the Docker runtime import (review fix, 2026-12-14).

**Why fail fast rather than ignore silently (Q-A).**

- Because of the Vite dotenv merge (Context), `globalSetup` cannot tell a shell value from a file
  value.
- Failing fast is the only option that does not depend on Vitest's internal ordering. It is
  testable with plain inputs. It also tells a developer who put the variable in the wrong place,
  instead of quietly running Docker mode.

### D3 — External URL parsing: guard the name `pg` will actually use

A new function parses the URL:

```ts
parseExternalDatabaseUrl(url: string): ExternalTarget
```

```ts
interface ExternalTarget {
	databaseName: string; // as pg resolves it
	databaseUrl: string; // the variable's value, verbatim (keeps sslmode, host=, etc.)
	maintenanceUrl: string; // same URL, only the database swapped to "postgres"
	displayTarget: string; // host (or socket dir), port and database only
}
```

**Rules:**

- **Scheme.** It must be `postgres:` or `postgresql:`. `socket:` URLs and libpq key/value or
  leading-`/` strings are rejected with a message showing the accepted form.
- **Database name.** It comes from `pg-connection-string`'s `parse()`, the parser `pg` uses. The
  name that is guarded is therefore the name `pg` connects to: `?database=` cannot redirect it, and
  `?host=` socket URLs work. An empty path is refused. That also stops `pg` from falling back to
  `PGDATABASE` or the user name.
- **No `@` after the host (review fix, 2026-12-14, Gate 8 second round).** If the WHATWG path,
  query or fragment contains `@`, the run fails without echoing anything. An unencoded `/` followed
  by `?` or `#` in the userinfo otherwise cuts it short: part of the password becomes an
  identifier-shaped path that the guard would echo, or the URL is silently read as another host and
  database (`postgresql://u:/secret_test#x@h/x_test`). Cost: a literal `@` in a query value must be
  written `%40`.
- **Plain identifier first (review fix, 2026-12-14).** The resolved name must match
  `SAFE_IDENTIFIER_RE` before the guard runs, and the refusal does not repeat it. An unencoded `/`
  in the password otherwise turns the rest of the password into the path, and the guard would echo
  it (`postgresql://u:/secret@h/x_test`). The name then passes `assertSafeTestDatabaseName`
  (labelled with the source `REALDB_TEST_DATABASE_URL`) here, and again in the orchestrator
  (unchanged). The guard's non-test-name refusal now also names its source, in both tiers.
- **Maintenance URL.**
  - Built with WHATWG `new URL(url)`, setting `pathname = "/postgres"` and serializing.
  - It is then re-parsed with `parse()`. Everything except the database must equal the original
    parse (host, port, user, password, SSL settings and every query option), and the database must
    be `postgres` (review fix, 2026-12-14: a stray `%` or a raw space next to characters that
    WHATWG re-escapes made the two passwords differ). Such URLs fail safe, with a hint to write `%`
    as `%25` and a space as `%20`. Otherwise the run fails with a message that says what to change and does not echo the
    URL.
  - A URL that WHATWG cannot parse is rejected with a pointer to the
    `postgresql://user@localhost/<name>?host=/socket/dir` form. An example is `pg`'s
    `user@/db` dummy-host form.
- **Unix-socket URLs (`?host=/var/run/postgresql`) are accepted (Q-E).** Linux and macOS only.
- **Error messages never contain the URL.** Besides the problem and the variable, they name at most
  the resolved database name, and only once it is a plain identifier.
  An unreadable `sslrootcert`, `sslcert` or `sslkey` file, which `parse()` reads, is reported as
  such, with its error code.

**Dependency (Q-B).** `pg-connection-string` is declared as a devDependency at the installed 2.14.0
(`yarn add -D pg-connection-string@2.14.0`). This follows the archived D10's `yaml` precedent: no
version moves, and `yarn.lock` only gains the spec. Importing an undeclared transitive package is
the `js-yaml` mistake that D10 recorded. A unit test checks that the declared copy is the one `pg`
resolves, so a future `pg` upgrade cannot leave the guard on a different parser.

### D4 — Maintenance connection and privileges: (B) unchanged (Q-C)

External mode uses (B) exactly as Docker mode does: readiness, `serverInfo`, `databaseExists` and
`createDatabase` on `maintenanceUrl`, and the journal check and migration on `databaseUrl`.

**What the external role therefore needs:**

- `CONNECT` on the `postgres` database. PostgreSQL grants this to `PUBLIC` by default, and the
  official image and managed services keep it.
- `CREATEDB`, only when the target database does not exist yet. Otherwise the server's own
  "permission denied to create database" error is reported and nothing is dropped.
- The privilege to run `CREATE EXTENSION pgcrypto`/`postgis` (for example superuser), or a target
  database where an administrator has already created both extensions. `IF NOT EXISTS` then makes
  the migration statements no-ops.
- Dropping a database this run created uses `WITH (FORCE)`. That needs the right to terminate the
  remaining sessions, which are the run's own role's sessions.

**Readiness.** The same `waitUntilReady` retry, with the same 60 s timeout. CI service containers
may still be starting.

### D5 — Expected versions in external mode come from the compose file, without Docker

A new function goes in `dockerComposeRuntime.ts`, next to `REALDB_COMPOSE_FILE`:

```ts
readComposeServiceImage(composeFile: string, service: string): string
```

- It reads `docker-compose.realdb-test.yml` with `yaml` (a devDependency since the archived D10). It
  makes no CLI call.
- The external source's `expectedImage` is this value (`postgis/postgis:17-3.5`).
- `assertVersions` is reused unchanged, so the check (PostgreSQL major 17, PostGIS 3.5.x) and its
  message are the same in both modes.
- The archived D10's `composeImagePin.test.ts` keeps this file equal to `docker-compose.yml`.

**Alternative rejected:** a hard-coded `17`/`3.5` constant, which would be a second source of
truth.

### D6 — Docker unavailable: one message naming both routes

Human decision, 2026-12-14. When the variable is unset and Docker then fails availability, the run
fails with one message that says both routes were tried, gives the specific Docker reason and gives
both fixes.

- `DockerComposeRuntime.assertAvailable()` keeps its three checks (CLI missing, engine unreachable,
  Compose v2 missing). All three build their message with one shared composer in
  `dockerComposeRuntime.ts`, so the wording cannot drift between them.
- The shape is below. The engine and Compose cases append the command's stderr on a new line.
- The reasons keep today's phrases, so the existing message assertions stay valid: "Docker CLI not
  found on PATH", "Docker engine not running or not reachable" and "Docker Compose v2 required".

```text
test:run3 has no database: REALDB_TEST_DATABASE_URL is not set or empty (external mode not used),
and Docker is unavailable: <reason>. Fix one: <Docker fix>, or export
REALDB_TEST_DATABASE_URL=postgresql://<user>:<password>@<host>:<port>/<name>_test in your shell or
CI (never in a .env file). See _docs/code-structure/testing.md.
```

- "The variable is not set" holds by construction: `DockerComposeRuntime` is built only when
  selection returns Docker mode (D7).

**Alternative rejected:** composing the message in `globalSetup` around a typed Docker error. It
adds an error type and a catch site for no behavioural gain, and the catch site is exactly where a
fallback could later creep in.

### D7 — `globalSetup` wiring and the log line

`globalSetup`:

1. Calls `selectServerSource`.
2. Builds the source and passes the matching `ProvisionConfig`. In Docker mode the database name is
   the constant `delta_realdb_test`; in external mode it is `target.databaseName`.
3. Calls `provisionRealDb`.
4. Logs the target, and provides the database URL verbatim.

**No fallback (human decision, 2026-12-14).** Selection runs once. `DockerComposeRuntime` and
`DockerServerSource` are constructed only in the Docker branch, and nothing catches a provisioning
error to retry with the other mode. An external failure (unreachable, authentication, version
mismatch, guard rejection) therefore ends the run with that error and no Docker call.

**The log line, in both modes:**

```text
[realdb] <displayTarget> ready in N ms (<docker container started|reused | external server>, database created|reused)
```

`displayTarget` comes from a helper, `describeConnectionTarget(url: string): string`, in
`externalServerSource.ts`. It uses `parse()` for host, port and database only. This replaces the
userinfo-stripping regex, which would have printed a `?password=` query parameter. External mode
logs the `ExternalTarget.displayTarget` computed during selection; Docker mode describes its own
loopback URL.

**Teardown after a late failure (review fix, 2026-12-14).** The steps after `provisionRealDb`
returns (logging, `provide`) run inside `handOverOrTearDown` (in `provisionRealDb.ts`). If one throws, the run's teardown
runs before the error is rethrown, so a created database or started container is not left behind
when Vitest never receives the teardown.

**Unchanged pieces:**

- `setup.ts` is unchanged. It receives the external URL through the same `provide`/`inject` path and
  overwrites `DATABASE_URL` as today.
- `DELTA_REALDB_TEST_PORT` only feeds compose interpolation. External mode runs no compose command,
  so the variable has no effect there (Q-F).

### D8 — Run lock and the shared-server limitation

- **Same lock, both modes.** It is taken before `obtain()`, so before any server contact. Two runs
  on one machine are serialised whatever their modes. That is conservative, and it is the mandatory
  concurrent-callers answer.
- **Runs on different machines or CI jobs against one server do not share the lock.** With the same
  database name, one run can reuse a database mid-migration or have it dropped under it by its
  creator. The docs state that each must use a distinct name, for example `ci_<run id>_test`. No
  detection is attempted.

### D9 — Docs

**`_docs/code-structure/testing.md`:**

- The overview line, the "Prerequisite" section and the line "Needs only Docker" (about line 357)
  mention the alternative.
- A new subsection "External server (`REALDB_TEST_DATABASE_URL`)" covers:
  - Shell and CI only, never a dotenv file.
  - PowerShell and bash syntax.
  - PostgreSQL 17 + PostGIS 3.5.
  - The name guard.
  - The D4 privileges.
  - Ownership.
  - A socket example, `postgresql://user1@localhost/delta_test?host=/var/run/postgresql`. It lives
    only here, because it contains `=`.
  - `DELTA_REALDB_TEST_PORT` being ignored.
  - The D8 limitation.
- Troubleshooting entries for the dotenv refusal and the version mismatch.

**Env files:**

- **`example.env`:** a comment-only entry, with no assignment line, even commented out. `example.env`
  is copied to `.env`, and an uncommented line would trigger D2's refusal.
- **`example.env.test`:** a short comment, with no `=` character.
- **`.env.test`:** a comment of one or two lines, with no `=`:
  - To run test:run3 against an existing server (for example this socket server), export
    `REALDB_TEST_DATABASE_URL` in the shell, never in this file.
  - The database name must end in `_test`, so `testdb1` does not qualify.

## Decisions confirmed by the human

All six were approved on 2026-12-14 with the **recommended** option. The alternatives stay below as
the record of what was considered.

### Q-A — How decision 1 is enforced

- **(a) Recommended: fail fast when a dotenv file defines the variable (D2).**
  - It covers `.env`, `.env.local`, `.env.test` and `.env.test.local`. Including the developer's
    `.env` is part of the recommendation, because the same Vite merge applies.
  - Cost: a developer who keeps the variable in `.env` for convenience is refused, by design.
- **(b) Snapshot at config evaluation.** Read the variable when
  `vitest.integration-realdb.config.ts` is evaluated, before plugin `config` hooks run. Pass it to
  `globalSetup` through `test.provide`, and silently ignore file values.
  - This depends on two things not verified here: the hook order, and that `globalSetup` can read
    `provide` config.
  - **Spec impact if (b):** the scenario "Variable defined in a dotenv file" changes from "fails
    fast" to "Docker mode runs, ignoring it".

### Q-B — URL parser

- **(a) Recommended:** declare `pg-connection-string@2.14.0` as a devDependency (D3).
- **(b) Re-implement with WHATWG `URL`.** No dependency, but it could diverge from `pg` on `?host=`,
  encoded socket hosts or `?database=`, so the guarded name might not be the connected name.
- **No spec impact.**

### Q-C — Unreachable `postgres` database, or no `CREATEDB`

- **(a) Recommended: keep (B) unchanged (D4).** The `postgres` database must be reachable. Without
  `CREATEDB`, a pre-created database works, and an absent one fails with the server's error.
- **(b) Probe the target database first.** If it connects, skip `databaseExists`/`createDatabase`
  and use the target URL for readiness and `serverInfo`. `postgres` would then be needed only to
  create the database.
  - This changes (B)'s call order for external mode only, and puts a mode branch back into the
    orchestrator.
  - **Spec impact if (b):** add the scenario "maintenance database unreachable but target exists →
    proceeds".

### Q-D — Empty value

- **Recommended:** empty or whitespace-only counts as unset, so Docker mode runs. A missing CI
  secret then falls back to Docker. That is safe, and on a runner without Docker, D6's message
  names the variable.
- **Alternative:** fail fast on an empty value.
- **Spec impact:** one scenario's outcome.

### Q-E — Unix-socket URLs

- **Recommended:** accept them (D3). The human's former Linux setup used one, and `pg` supports
  them.
- **Alternative:** TCP only.
- **Spec impact:** one scenario.

### Q-F — `DELTA_REALDB_TEST_PORT` set in external mode

- **Recommended:** no effect, documented only. The log line shows the real target.
- **Alternative:** a one-line log note when it is set.
- **No spec impact.**

## Risks / Trade-offs

- **The Vite dotenv merge leaks dotenv values into `globalSetup`.** Observed by task 1.1 (see
  Context). → D2's refusal is the enforcement of decision 1, not only defence in depth.
- **A run with `--mode <x>` would load `.env.<x>` files that D2 does not read.** → `yarn test:run3`
  passes no `--mode`. Accepted, and documented in a code comment.
- **Shared external server with one name across machines** → D8: a documented limitation, with
  distinct names required.
- **Non-transient connection errors wait out the full 60 s readiness timeout.** Examples: a wrong
  password, or no access to `postgres`. → The error then carries the last server message.
  Follow-up: fail immediately on SQLSTATE `28P01`/`28000`/`3D000`/`42501`. That is a
  `PgPostgresAdmin` change, out of scope.
- **External role privileges** (D4) → documented. Failures surface as the server's own error.
- **Credentials.**
  - The URL, password included, still reaches workers through `provide`, as in Docker mode today.
    Logs and errors show only `displayTarget`.
  - `pg` errors do not include the connection string. `pg-connection-string` redacts its input on
    URL errors.

## Follow-ups (deferred by the human, 2026-12-14)

- **`ContainerRuntime` and `ServiceState` location** (SOLID F4): they still live in
  `provisionRealDb.ts`, though only the Docker adapter uses them. Move them when that code is next
  touched.
- **Duplicated `FakeAdmin`** (Gate 8, item 9): `provisionRealDbExternal.test.ts` repeats the fake
  from `provisionRealDb.test.ts`. A shared fake would edit the older file beyond its wiring-only
  rule.
- **Hard-coded dotenv folder and mode** (Gate 10, item 3): the refusal reads the four mode-`test`
  files under the repository root. Vite reads them from `envDir`, root or cwd, in the actual mode.
  `yarn test:run3` matches; deriving both from `project.vite.config` would close the gap.
- **Raw-text maintenance-URL rewrite** (Gate 10, second round): swapping only the path in the raw
  URL would accept passwords with a stray `%` next to `;`, `=`, `:` or non-ASCII, which are refused
  today (fails safe, hint says `%25`/`%20`; libpq rejects them too).
- **E2E name guard echoes password text** (found in Gate 8): `PLAYWRIGHT_DATABASE_URL` such as
  `postgresql://u:/secret@h/x_e2e` puts part of the password in E2E's guard error. Same fix as
  `parseExternalDatabaseUrl`; outside this change.
- **Socket URL end-to-end run** (task 6.6): not run, no Linux PostgreSQL 17 + PostGIS socket host;
  the unit test "Unix-socket URL is accepted" is the evidence.

## Migration Plan

- **Developers:** no action. With the variable unset, nothing changes.
- **External users:** set `REALDB_TEST_DATABASE_URL` in the shell or CI job to a `_test` database
  on a PostgreSQL 17 + PostGIS 3.5 server.
- **Rollback:** revert the change. Docker mode is the code that exists today.
