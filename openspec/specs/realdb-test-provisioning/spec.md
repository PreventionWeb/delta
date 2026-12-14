# realdb-test-provisioning Specification

## Purpose

Defines how the real-PostgreSQL Vitest tier (`yarn test:run3`) provisions, hands over and cleans
up its own database. The only external requirement is a running container engine with Docker
Compose, on Windows and Linux alike. The tier never drops a database or removes a container it did
not create.

## Requirements

### Requirement: Container engine is the only prerequisite and its absence fails fast

`yarn test:run3` SHALL need nothing beyond the repository, its installed dependencies and a running
Docker engine with Docker Compose v2 or later. It MUST NOT need a pre-existing PostgreSQL server or
database, a Unix socket, or a `DATABASE_URL` value. When the Docker CLI is missing, the Docker
engine is not running, or `docker compose` is unavailable, the run MUST fail before any test file
executes. The failure message MUST name the missing prerequisite and say how to fix it (for
example, start Docker Desktop). The run MUST NOT skip silently or report success.

#### Scenario: Docker engine is not running

- **GIVEN** the Docker CLI is installed but the Docker engine is stopped
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes
- **AND** the error message MUST state that the real-DB tier needs a running Docker engine
- **AND** the process MUST exit with a non-zero code
- **AND** the tier MUST NOT create, stop or remove any database or container

#### Scenario: Docker CLI is not installed

- **GIVEN** no `docker` executable is on the `PATH`
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes, with a message naming Docker as a
  missing prerequisite, and exit non-zero

### Requirement: A dedicated, version-pinned test database service is reused or started

The tier SHALL get its PostgreSQL server from a dedicated compose service. That service MUST use
exactly the same PostGIS image reference as the `db` service in `docker-compose.yml`
(`postgis/postgis:17-3.5` at the time of writing). It MUST have its own compose project, its own
container name and its own host port. It MUST NOT share or address the developer's dev compose
project, its containers or its volumes. Before starting anything, the tier MUST check whether the
dedicated service's container is already running that exact image:

- If it is, the tier MUST reuse it and MUST NOT restart or recreate it.
- If it is not running, the tier MUST start it and wait until it reports healthy before continuing.

#### Scenario: No test container exists, so the run starts one

- **GIVEN** no container of the dedicated test service exists
- **WHEN** `yarn test:run3` is started
- **THEN** the tier MUST start the dedicated service with the pinned image
- **AND** it MUST wait for the service to report healthy before any test file executes
- **AND** it MUST record that this run started the container

#### Scenario: Test container is already running the pinned image, so it is reused

- **GIVEN** the dedicated test service's container is already running the pinned image, for example
  left up by an earlier run that crashed
- **WHEN** `yarn test:run3` is started
- **THEN** the tier MUST reuse that container without restarting or recreating it
- **AND** it MUST record that this run did not start the container

#### Scenario: Test container is running a different image

- **GIVEN** the dedicated test service's container is running an image other than the pinned
  reference
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes
- **AND** the message MUST name both the running and the expected image and say how to remove the
  stale container
- **AND** the tier MUST NOT stop, remove or recreate that container

#### Scenario: Developer's dev database container is running

- **GIVEN** the developer's dev container (for example `delta-local-db` in compose project `delta`)
  is running the same `postgis/postgis:17-3.5` image on port 5432
- **WHEN** `yarn test:run3` runs to completion
- **THEN** the tier MUST NOT connect to, create databases in, stop or remove that container
- **AND** the dev container MUST still be running with its databases unchanged after the run

#### Scenario: Test service cannot start

- **GIVEN** the dedicated service fails to start or does not become healthy within the wait timeout,
  for example because its host port is taken by another process
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes, with the compose error output in the
  message
- **AND** any container this run created MUST be removed during cleanup

#### Scenario: Test service image stays pinned to the dev compose image

- **GIVEN** the `db` service image in `docker-compose.yml` is changed to a new tag
- **WHEN** the unit test suite (`yarn test:run2`) runs without the dedicated test service being
  updated to match
- **THEN** a test MUST fail, naming both image references

### Requirement: Connection is over TCP and the server version is verified

The tier SHALL connect to the test server only over TCP on the loopback interface, at the host port
the dedicated service publishes. It MUST NOT use a Unix-socket host. Before creating or migrating
anything, the tier MUST verify two things against the pinned image tag: the server's PostgreSQL
major version, and the PostGIS extension version available on it. If the server does not accept
connections at first, the tier MUST retry until a bounded timeout passes. Once that timeout passes,
it MUST fail with a message that includes the last connection error.

#### Scenario: Server version matches the pinned tag

- **GIVEN** the test service is healthy and runs PostgreSQL 17 with PostGIS 3.5 available
- **WHEN** the tier verifies the server
- **THEN** verification MUST pass and provisioning MUST continue

#### Scenario: Server version does not match

- **GIVEN** the server reports a PostgreSQL major version or PostGIS version different from the
  pinned tag
- **WHEN** the tier verifies the server
- **THEN** the run MUST fail before any test file executes, with a message naming both the expected
  and the actual versions
- **AND** the tier MUST NOT create or migrate any database

#### Scenario: The server on the port is not the dedicated test server

- **GIVEN** the published port is answered by a server whose `cluster_name` is not the one the
  dedicated test service is configured with (for example another Docker context or another local
  PostgreSQL)
- **WHEN** the tier verifies the server
- **THEN** the run MUST fail before any test file executes, naming the expected and the actual
  `cluster_name` and the command that resets the test service
- **AND** the tier MUST NOT create, migrate or drop any database on that server

#### Scenario: Server is not yet accepting connections

- **GIVEN** the container reports healthy but the first TCP connection attempt is refused
- **WHEN** the tier connects
- **THEN** it MUST retry until a connection succeeds or the bounded timeout passes
- **AND** if the timeout passes, the run MUST fail with the last connection error in the message

### Requirement: Only guarded test database names are ever created, migrated or dropped

The tier SHALL validate its test database name with the same test-database name guard that the
Playwright E2E tier uses. A name passes only if it is a plain SQL identifier (letters, digits,
underscore) ending in `_test`, `_e2e` or `_playwright`. A name that fails the guard MUST be rejected
before any SQL statement runs against the server. Sharing the guard MUST NOT change any behaviour
specified in `e2e-database-safety`.

#### Scenario: Default test database name passes the guard

- **GIVEN** the tier's configured test database name ends in `_test` and contains only identifier
  characters
- **WHEN** provisioning validates it
- **THEN** validation MUST pass

#### Scenario: Non-test database name is rejected

- **GIVEN** the test database name is configured as `dts_development`
- **WHEN** provisioning validates it
- **THEN** the run MUST fail before any SQL statement runs, with a message refusing to operate on a
  non-test database
- **AND** the tier MUST NOT create, migrate or drop any database

#### Scenario: Unsafe identifier is rejected

- **GIVEN** the test database name contains characters outside `[A-Za-z0-9_]`, for example
  `delta_test; DROP DATABASE x--`
- **WHEN** provisioning validates it
- **THEN** the run MUST fail with an invalid-identifier error before any SQL statement runs

#### Scenario: E2E guard behaviour is unchanged

- **GIVEN** the existing E2E guard scenarios in `e2e-database-safety`
- **WHEN** they are run after the guard is shared
- **THEN** every one of them MUST still hold, including the error messages that name
  `PLAYWRIGHT_DATABASE_URL`

### Requirement: Test database is created only if missing and migrated with the real migrations

The tier SHALL create the test database only when no database of that name exists on the test
server. It SHALL then apply the project's real Drizzle migrations from `app/drizzle/migrations` to
that database, whether it was just created or already existed. Applied migrations MUST be recorded
in the same journal table that `yarn dbsync` uses (`public."__drizzle_migrations__"`, per
`drizzle.config.ts`). Already-applied migrations MUST NOT be applied again. A pre-existing database
whose journal does not match the checked-out migrations MUST be refused, not migrated. Migrations MUST finish before any test file executes. If a migration fails, the run
MUST fail before any test file executes. Cleanup MUST still run in that case.

#### Scenario: Fresh database is created and migrated

- **GIVEN** the test server has no database with the test database name
- **WHEN** provisioning runs
- **THEN** the tier MUST create the database and record that this run created it
- **AND** it MUST apply every migration in `app/drizzle/migrations`, so that
  `public."__drizzle_migrations__"` has one row per journal entry
- **AND** the seed data that migrations insert (for example sectors, HIP taxonomy and
  `dts_system_info`) MUST be present

#### Scenario: Leftover database is reused and brought up to date

- **GIVEN** a database with the test database name already exists, for example left by a crashed
  run, and is missing the newest migrations
- **WHEN** provisioning runs
- **THEN** the tier MUST NOT drop or recreate it
- **AND** it MUST apply only the migrations not yet recorded in its migration journal
- **AND** it MUST record that this run did not create the database

#### Scenario: Leftover database's journal does not match the checked-out migrations

- **GIVEN** a database with the test database name already exists, and its migration journal holds
  an entry that is not in the checked-out `app/drizzle/migrations` journal, or lacks an entry older
  than its newest one (for example it was migrated from another branch)
- **WHEN** provisioning runs
- **THEN** the run MUST fail before any test file executes, with a message naming the mismatch and
  the command that resets the test service
- **AND** the tier MUST NOT drop, recreate or migrate that database

#### Scenario: Migration fails

- **GIVEN** applying a migration raises an error
- **WHEN** provisioning runs
- **THEN** the run MUST fail before any test file executes, with the migration error in the message
- **AND** cleanup MUST still drop the database if this run created it, and stop and remove the
  container if this run started it

### Requirement: Every test worker and in-process server uses the provisioned database

The tier SHALL hand the provisioned connection URL to every test worker. In each worker, it SHALL
set `process.env.DATABASE_URL` to that URL before any test file's code runs. It MUST overwrite any
value from the shell environment or from `.env.test`. Code that reads `process.env.DATABASE_URL`
directly, rather than through the tier's mocked `~/db.server` (for example the application loaded
through Vite's SSR module graph by `createUnifiedServer()` in `server.ts`), MUST therefore connect to
the provisioned database.

#### Scenario: Ambient DATABASE_URL is ignored

- **GIVEN** the shell that starts `yarn test:run3` exports `DATABASE_URL` pointing at a developer's
  dev database
- **WHEN** any test file in the tier runs
- **THEN** `process.env.DATABASE_URL` inside the worker MUST equal the provisioned test URL
- **AND** the tier MUST NOT send any query to the dev database

#### Scenario: .env.test socket URL is ignored

- **GIVEN** `.env.test` contains a Unix-socket `DATABASE_URL`
- **WHEN** any test file in the tier runs
- **THEN** the worker MUST use the provisioned TCP URL, not the `.env.test` value

#### Scenario: Unified single-port server boots against the provisioned database

- **GIVEN** a provisioned and migrated test database
- **WHEN** `tests/integration-realdb/nestjs/UnifiedSinglePortServer.test.ts` runs in the tier
- **THEN** `createUnifiedServer()` MUST start, and its database bootstrap and translation import
  MUST use the provisioned database
- **AND** every test in that file MUST pass

### Requirement: Test files in one run share one database and do not run concurrently

Within one `yarn test:run3` run, all test files SHALL use the single provisioned database, and the
tier SHALL execute test files one at a time. A test file MAY still open several connections at once
within itself, for example to race two transactions.

#### Scenario: Two test files are never active at the same moment

- **GIVEN** a run containing more than one test file
- **WHEN** the run executes
- **THEN** a test file's hooks and tests MUST NOT start until the previous file's hooks and tests have
  finished

#### Scenario: In-file concurrency still reaches real Postgres

- **GIVEN** a test file that issues two transactions concurrently on separate pooled connections
- **WHEN** it runs in the tier
- **THEN** both transactions MUST execute against the provisioned server on separate backend
  connections, so that real-Postgres locking is exercised

### Requirement: Cleanup removes only what this run created

When a run ends, whether the tests passed, failed or provisioning failed partway through, the tier
SHALL undo only its own provisioning:

- It MUST drop the test database if, and only if, this run created it and its name passes the
  guard. The drop MUST succeed even if connections to that database are still open.
- It MUST stop and remove the dedicated test container if, and only if, this run started it.
- It MUST NOT drop a database that existed before the run.
- It MUST NOT stop or remove a container that was already running when the run began.
- It MUST NOT stop, remove or otherwise affect any container, network or volume outside the
  dedicated test compose project.

#### Scenario: Run created both the container and the database

- **GIVEN** a run that started the test container and created the test database
- **WHEN** the run ends
- **THEN** the test database MUST be dropped
- **AND** the test container MUST be stopped and removed

#### Scenario: Run reused the container but created the database

- **GIVEN** a run that reused an already-running test container and created the test database in it
- **WHEN** the run ends
- **THEN** the test database MUST be dropped
- **AND** the test container MUST still be running

#### Scenario: Run reused both the container and the database

- **GIVEN** a run that reused an already-running test container and an existing test database
- **WHEN** the run ends
- **THEN** the test database MUST still exist
- **AND** the test container MUST still be running

#### Scenario: Database is dropped while a connection is still open

- **GIVEN** a run that created the test database, and a connection to it that is still open when
  cleanup starts (for example from an un-awaited background task)
- **WHEN** cleanup drops the database
- **THEN** the drop MUST succeed and the open connection MUST be terminated

#### Scenario: Provisioning fails after starting the container

- **GIVEN** a run that started the test container, after which a later provisioning step failed
- **WHEN** the run ends
- **THEN** the test container MUST be stopped and removed
- **AND** the tier MUST NOT affect any other container

### Requirement: Concurrent runs on one machine cannot tear down each other's resources

The tier SHALL allow at most one `yarn test:run3` provisioning session at a time among runs that
share an OS temp directory (normally one user on one machine), enforced by a cross-process run lock
in that directory taken before any container or database operation. Runs with different temp
directories on one Docker engine (for example a WSL shell and a Windows shell) are not covered. A second run
that starts while the lock is held by a live process MUST fail fast and leave the first run's
container and database untouched. A lock whose owning process no longer exists MUST be reclaimed
automatically by the next run.

#### Scenario: Two runs start at the same time

- **GIVEN** two `yarn test:run3` processes are started simultaneously on the same machine, with no
  test container running and no test database present
- **WHEN** both reach provisioning
- **THEN** exactly one of them MUST take the run lock and provision; it MUST start the container
  once and create the database once
- **AND** the other MUST fail before any container or database operation, with a message saying
  another real-DB test run (with its process id) is in progress
- **AND** the losing run's exit MUST NOT drop the database or stop the container that the winning
  run is using
- **AND** the winning run MUST finish its test files against an intact database and container

#### Scenario: Second run starts while the first is mid-run

- **GIVEN** run A holds the lock and is executing test files
- **WHEN** run B is started
- **THEN** run B MUST fail fast without touching any container or database
- **AND** run A MUST finish its tests and perform its own cleanup normally

#### Scenario: Stale lock from a killed run is reclaimed

- **GIVEN** a lock left by a run whose process no longer exists (for example killed with Ctrl+C or
  a crash), with the test container still up and the test database still present
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST reclaim the lock, reuse the running container and the existing database,
  migrate it, run all test files, and leave both container and database in place at the end

#### Scenario: Two runs reclaim the same stale lock at once

- **GIVEN** a lock left by a process that no longer exists, and two runs that both find it stale
- **WHEN** both try to reclaim it
- **THEN** exactly one of them MUST end up holding the lock
- **AND** the other MUST fail with a message that another real-DB test run is in progress
- **AND** the winner's lock MUST NOT be deleted by the other run

#### Scenario: The reclaim guard cannot be removed after a reclaim

- **GIVEN** a run that has just reclaimed a stale lock while holding the `.reclaim` guard file
- **WHEN** the run cannot delete the guard file
- **THEN** the run MUST release the lock it just took and fail with a message naming the guard file
  to delete
- **AND** if releasing the lock also fails, the message MUST name the lock file to delete as well

#### Scenario: Lock is released after the run

- **GIVEN** a run that took the lock
- **WHEN** the run ends, whether its tests passed or failed
- **THEN** the lock MUST be released, so that an immediately following run can take it

#### Scenario: A run that failed to take the lock never releases another run's lock

- **GIVEN** run A holds the lock, and run B (possibly in the same process, as in a unit test) failed
  to take it
- **WHEN** run B's failure path or teardown runs
- **THEN** the lock MUST still be held by run A afterwards

### Requirement: Identical behaviour on Windows and Linux

The tier's provisioning, test execution and cleanup SHALL behave identically on Windows (Docker
Desktop, run from Git Bash, PowerShell or cmd) and on Linux (Docker Engine). It MUST NOT depend on a
POSIX shell, a Unix socket, platform-specific paths or `localhost` name resolution.

#### Scenario: Full run on Windows

- **GIVEN** a Windows machine with Docker Desktop running, and no test container or test database
  present
- **WHEN** `yarn test:run3` is run from PowerShell or Git Bash
- **THEN** the tier MUST provision the container and database, run every test file in
  `tests/integration-realdb/**`, and clean up as specified

#### Scenario: Full run on Linux

- **GIVEN** a Linux machine with Docker Engine running, and no test container or test database
  present
- **WHEN** `yarn test:run3` is run
- **THEN** the outcome MUST be the same as on Windows
