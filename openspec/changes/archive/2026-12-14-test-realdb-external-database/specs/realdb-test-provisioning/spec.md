## RENAMED Requirements

- FROM: `### Requirement: Container engine is the only prerequisite and its absence fails fast`
- TO: `### Requirement: Docker mode needs only a container engine and its absence fails fast`

- FROM: `### Requirement: Connection is over TCP and the server version is verified`
- TO: `### Requirement: The server's identity and version are verified before any database step`

## MODIFIED Requirements

### Requirement: Docker mode needs only a container engine and its absence fails fast

When `REALDB_TEST_DATABASE_URL` is not set in the process environment (Docker mode), `yarn test:run3`
SHALL need nothing beyond the repository, its installed dependencies and a running Docker engine
with Docker Compose v2 or later. In Docker mode it MUST NOT need a pre-existing PostgreSQL server or
database, a Unix socket, or a `DATABASE_URL` value. When the Docker CLI is missing, the Docker
engine is not running, or `docker compose` is unavailable, the run MUST fail before any test file
executes, with one message stating that neither way of getting a database is available. That
message MUST say that `REALDB_TEST_DATABASE_URL` is not set (so external mode was not used), MUST
give the specific Docker reason (CLI missing, engine unreachable, or Compose v2 missing), and MUST
give both fixes: make Docker available (for example, start Docker Desktop), or export
`REALDB_TEST_DATABASE_URL` in the shell or CI environment to use an existing PostgreSQL server. The
run MUST NOT skip silently or report success.

#### Scenario: Docker engine is not running

- **GIVEN** `REALDB_TEST_DATABASE_URL` is not set, and the Docker CLI is installed but the Docker
  engine is stopped
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes
- **AND** one error message MUST state that `REALDB_TEST_DATABASE_URL` is not set and that the
  Docker engine is not running or not reachable, and MUST give both fixes: start Docker Desktop or
  the Docker service, or export `REALDB_TEST_DATABASE_URL` in the shell or CI environment
- **AND** the process MUST exit with a non-zero code
- **AND** the tier MUST NOT create, stop or remove any database or container

#### Scenario: Docker CLI is not installed

- **GIVEN** `REALDB_TEST_DATABASE_URL` is not set, and no `docker` executable is on the `PATH`
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes and exit non-zero
- **AND** one error message MUST state that `REALDB_TEST_DATABASE_URL` is not set and that the
  Docker CLI is not found, and MUST give both fixes: install Docker, or export
  `REALDB_TEST_DATABASE_URL` in the shell or CI environment

#### Scenario: Docker Compose v2 is not available

- **GIVEN** `REALDB_TEST_DATABASE_URL` is not set, the Docker engine is running, and
  `docker compose version` fails
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes
- **AND** one error message MUST state that `REALDB_TEST_DATABASE_URL` is not set and that Docker
  Compose v2 is missing, and MUST give both fixes: install the Compose v2 plugin, or export
  `REALDB_TEST_DATABASE_URL` in the shell or CI environment

### Requirement: A dedicated, version-pinned test database service is reused or started

In Docker mode, the tier SHALL get its PostgreSQL server from a dedicated compose service. That
service MUST use exactly the same PostGIS image reference as the `db` service in
`docker-compose.yml` (`postgis/postgis:17-3.5` at the time of writing). It MUST have its own compose
project, its own container name and its own host port. It MUST NOT share or address the developer's
dev compose project, its containers or its volumes. Before starting anything, the tier MUST check
whether the dedicated service's container is already running that exact image:

- If it is, the tier MUST reuse it and MUST NOT restart or recreate it.
- If it is not running, the tier MUST start it and wait until it reports healthy before continuing.

#### Scenario: No test container exists, so the run starts one

- **GIVEN** Docker mode and no container of the dedicated test service exists
- **WHEN** `yarn test:run3` is started
- **THEN** the tier MUST start the dedicated service with the pinned image
- **AND** it MUST wait for the service to report healthy before any test file executes
- **AND** it MUST record that this run started the container

#### Scenario: Test container is already running the pinned image, so it is reused

- **GIVEN** Docker mode, and the dedicated test service's container is already running the pinned
  image, for example left up by an earlier run that crashed
- **WHEN** `yarn test:run3` is started
- **THEN** the tier MUST reuse that container without restarting or recreating it
- **AND** it MUST record that this run did not start the container

#### Scenario: Test container is running a different image

- **GIVEN** Docker mode, and the dedicated test service's container is running an image other than
  the pinned reference
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes
- **AND** the message MUST name both the running and the expected image and say how to remove the
  stale container
- **AND** the tier MUST NOT stop, remove or recreate that container

#### Scenario: Developer's dev database container is running

- **GIVEN** Docker mode, and the developer's dev container (for example `delta-local-db` in compose
  project `delta`) is running the same `postgis/postgis:17-3.5` image on port 5432
- **WHEN** `yarn test:run3` runs to completion
- **THEN** the tier MUST NOT connect to, create databases in, stop or remove that container
- **AND** the dev container MUST still be running with its databases unchanged after the run

#### Scenario: Test service cannot start

- **GIVEN** Docker mode, and the dedicated service fails to start or does not become healthy within
  the wait timeout, for example because its host port is taken by another process
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes, with the compose error output in the
  message
- **AND** any container this run created MUST be removed during cleanup

#### Scenario: Test service image stays pinned to the dev compose image

- **GIVEN** the `db` service image in `docker-compose.yml` is changed to a new tag
- **WHEN** the unit test suite (`yarn test:run2`) runs without the dedicated test service being
  updated to match
- **THEN** a test MUST fail, naming both image references

### Requirement: The server's identity and version are verified before any database step

Before creating or migrating anything, the tier SHALL verify two things against the pinned image tag
of the dedicated test service: the server's PostgreSQL major version, and the PostGIS extension
version available on it. This applies in both modes, and in external mode it MUST NOT need Docker.
If the server does not accept connections at first, the tier MUST retry until a bounded timeout
passes. Once that timeout passes, it MUST fail with a message that includes the last connection
error.

In Docker mode, the tier SHALL also do two more things:

- Connect only over TCP on the loopback interface, at the host port the dedicated service
  publishes. It MUST NOT use a Unix-socket host.
- Verify that the server is the dedicated test server, by its configured `cluster_name`.

In external mode, the tier MUST NOT apply the `cluster_name` check. The connection's host, port and
transport are the ones the URL names.

#### Scenario: Server version matches the pinned tag

- **GIVEN** the test server, in either mode, runs PostgreSQL 17 with PostGIS 3.5 available
- **WHEN** the tier verifies the server
- **THEN** verification MUST pass and provisioning MUST continue

#### Scenario: Server version does not match

- **GIVEN** the server, in either mode, reports a PostgreSQL major version or PostGIS version
  different from the pinned tag
- **WHEN** the tier verifies the server
- **THEN** the run MUST fail before any test file executes, with a message naming both the expected
  and the actual versions
- **AND** the tier MUST NOT create or migrate any database

#### Scenario: The server on the port is not the dedicated test server

- **GIVEN** Docker mode, and the published port is answered by a server whose `cluster_name` is not
  the one the dedicated test service is configured with (for example another Docker context or
  another local PostgreSQL)
- **WHEN** the tier verifies the server
- **THEN** the run MUST fail before any test file executes, naming the expected and the actual
  `cluster_name` and the command that resets the test service
- **AND** the tier MUST NOT create, migrate or drop any database on that server

#### Scenario: External server with any cluster_name is accepted

- **GIVEN** external mode, and the server named by `REALDB_TEST_DATABASE_URL` has a `cluster_name`
  other than the dedicated test service's (or none), and runs PostgreSQL 17 with PostGIS 3.5
- **WHEN** the tier verifies the server
- **THEN** verification MUST pass and provisioning MUST continue

#### Scenario: Server is not yet accepting connections

- **GIVEN** the server, in either mode, is reachable but refuses the first connection attempt
- **WHEN** the tier connects
- **THEN** it MUST retry until a connection succeeds or the bounded timeout passes
- **AND** if the timeout passes, the run MUST fail with the last connection error in the message

### Requirement: Test database is created only if missing and migrated with the real migrations

The tier SHALL create the test database only when no database of that name exists on the test
server. It SHALL then apply the project's real Drizzle migrations from `app/drizzle/migrations` to
that database, whether it was just created or already existed. Applied migrations MUST be recorded
in the same journal table that `yarn dbsync` uses (`public."__drizzle_migrations__"`, per
`drizzle.config.ts`). Already-applied migrations MUST NOT be applied again. A pre-existing database
whose journal does not match the checked-out migrations MUST be refused, not migrated. Migrations
MUST finish before any test file executes. If a migration fails, the run MUST fail before any test
file executes. Cleanup MUST still run in that case. These rules apply in both modes.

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
  run or created in advance on an external server, and is missing the newest migrations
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
  how to recover
- **AND** in Docker mode, the message MUST give the command that resets the test service
- **AND** in external mode, the message MUST say to drop that database on the server or to use a
  different test database name. It MUST NOT give a Docker command.
- **AND** the tier MUST NOT drop, recreate or migrate that database

#### Scenario: Migration fails

- **GIVEN** applying a migration raises an error
- **WHEN** provisioning runs
- **THEN** the run MUST fail before any test file executes, with the migration error in the message
- **AND** cleanup MUST still drop the database if this run created it, and stop and remove the
  container if this run started it

#### Scenario: Setup fails after provisioning

- **GIVEN** provisioning succeeded, and a later setup step (logging the target or handing the URL to
  the workers) fails before any test file executes
- **WHEN** the run fails
- **THEN** cleanup MUST still run: drop the database if this run created it, stop and remove the
  container if this run started it, and release the run lock
- **AND** the original error MUST be reported

### Requirement: Every test worker and in-process server uses the provisioned database

The tier SHALL hand the provisioned connection URL to every test worker. In external mode that is
the `REALDB_TEST_DATABASE_URL` value. In each worker, the tier SHALL set `process.env.DATABASE_URL`
to that URL before any test file's code runs. It MUST overwrite any value from the shell
environment or from `.env.test`. Code that reads `process.env.DATABASE_URL` directly, rather than
through the tier's mocked `~/db.server` (for example the application loaded through Vite's SSR
module graph by `createUnifiedServer()` in `server.ts`), MUST therefore connect to the provisioned
database.

#### Scenario: Ambient DATABASE_URL is ignored

- **GIVEN** the shell that starts `yarn test:run3` exports `DATABASE_URL` pointing at a developer's
  dev database
- **WHEN** any test file in the tier runs
- **THEN** `process.env.DATABASE_URL` inside the worker MUST equal the provisioned test URL
- **AND** the tier MUST NOT send any query to the dev database

#### Scenario: .env.test socket URL is ignored

- **GIVEN** `.env.test` contains a Unix-socket `DATABASE_URL`
- **WHEN** any test file in the tier runs
- **THEN** the worker MUST use the provisioned URL, not the `.env.test` value

#### Scenario: External URL reaches every worker

- **GIVEN** external mode, with `REALDB_TEST_DATABASE_URL` naming a test database on an external
  server, and an ambient `DATABASE_URL` naming a different database
- **WHEN** any test file in the tier runs
- **THEN** `process.env.DATABASE_URL` inside the worker MUST equal the `REALDB_TEST_DATABASE_URL`
  value

#### Scenario: Unified single-port server boots against the provisioned database

- **GIVEN** a provisioned and migrated test database
- **WHEN** `tests/integration-realdb/nestjs/UnifiedSinglePortServer.test.ts` runs in the tier
- **THEN** `createUnifiedServer()` MUST start, and its database bootstrap and translation import
  MUST use the provisioned database
- **AND** every test in that file MUST pass

### Requirement: Identical behaviour on Windows and Linux

In Docker mode, the tier's provisioning, test execution and cleanup SHALL behave identically on
Windows (Docker Desktop, run from Git Bash, PowerShell or cmd) and on Linux (Docker Engine). The
tier itself MUST NOT depend on a POSIX shell, a Unix socket, platform-specific paths or `localhost`
name resolution. In external mode, the tier SHALL behave identically on both platforms for a TCP
URL. A Unix-socket URL is the user's choice, and works only where the platform provides that
socket.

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

#### Scenario: External TCP run on either platform

- **GIVEN** external mode with a TCP `REALDB_TEST_DATABASE_URL`, on Windows or on Linux
- **WHEN** `yarn test:run3` is run
- **THEN** provisioning, test execution and cleanup MUST behave the same on both platforms

## ADDED Requirements

### Requirement: An external server is selected only through REALDB_TEST_DATABASE_URL in the process environment

`yarn test:run3` SHALL use an existing PostgreSQL server instead of Docker (external mode) when
`REALDB_TEST_DATABASE_URL` is set, non-empty, in the process environment that starts the run (a
shell or a CI job). It is a `postgres://` or `postgresql://` URL naming the test database.

- In external mode the tier MUST NOT run any Docker or Docker Compose command, so Docker MAY be
  absent. External mode MUST NOT fall back to Docker: when the external server cannot be used, the
  run fails with that server's error.
- The variable MUST NOT be taken from a dotenv file. If the repository-root `.env`, `.env.local`,
  `.env.test` or `.env.test.local` defines it, the run MUST fail before any Docker command or
  database connection, naming the file.
- An unset, empty or whitespace-only value MUST select Docker mode.
- `DELTA_REALDB_TEST_PORT` MUST have no effect in external mode.

#### Scenario: Variable set in the shell selects external mode without Docker

- **GIVEN** `REALDB_TEST_DATABASE_URL` is exported in the shell, naming a `_test` database on a
  reachable PostgreSQL 17 + PostGIS 3.5 server, and no `docker` executable is on the `PATH`
- **WHEN** `yarn test:run3` is started
- **THEN** the tier MUST provision that database and run the test files
- **AND** it MUST NOT run any Docker or Docker Compose command

#### Scenario: External server failure never falls back to Docker

- **GIVEN** `REALDB_TEST_DATABASE_URL` is set in the shell, and the server it names is unreachable,
  rejects the credentials, has the wrong PostgreSQL or PostGIS version, or the URL's database name
  fails the name guard
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes, with that server's (or the guard's)
  error in the message
- **AND** the tier MUST NOT run any Docker or Docker Compose command, and MUST NOT switch to Docker
  mode

#### Scenario: Variable defined in a dotenv file

- **GIVEN** `REALDB_TEST_DATABASE_URL` is defined in `.env.test` (or `.env`, `.env.local` or
  `.env.test.local`), under that name in any letter case, whether or not it is also set in the
  shell
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes, with a message naming that file and
  saying the variable is read only from the shell or CI environment
- **AND** the tier MUST NOT run any Docker command or connect to any database

#### Scenario: Unset or empty variable keeps Docker mode

- **GIVEN** `REALDB_TEST_DATABASE_URL` is unset, empty or only whitespace in the process
  environment, and no dotenv file defines it
- **WHEN** `yarn test:run3` is started
- **THEN** the tier MUST provision through the dedicated Docker test service, exactly as in Docker
  mode

#### Scenario: DELTA_REALDB_TEST_PORT has no effect in external mode

- **GIVEN** external mode, and `DELTA_REALDB_TEST_PORT` is also set
- **WHEN** `yarn test:run3` is started
- **THEN** the tier MUST connect to the host and port named by `REALDB_TEST_DATABASE_URL`

#### Scenario: Unusable URL

- **GIVEN** `REALDB_TEST_DATABASE_URL` cannot be parsed, uses a scheme other than `postgres:` or
  `postgresql:`, names no database, names a database that is not a plain identifier, has an `@`
  after the host (for example from an unencoded `/`, `?` or `#` in the password), or has leading or
  trailing whitespace around a non-empty value
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any database connection or Docker command, with a message
  naming `REALDB_TEST_DATABASE_URL` and the accepted form
- **AND** the message MUST NOT contain the URL's password

### Requirement: External mode keeps every database safeguard and never alters the server

In external mode the tier SHALL apply the same rules as Docker mode to the database:

- the test-database name guard;
- the run lock;
- create only if missing;
- the journal check;
- migrate;
- drop only if this run created it.

It SHALL take the database name from the URL's path, exactly as the PostgreSQL client resolves it.
Query parameters MUST NOT be able to redirect the connection to another database. Its
administrative connection MUST be to the `postgres` database on the same server, with the same
credentials and connection options. It MUST NOT stop, restart, reconfigure or otherwise alter that
server. It MUST NOT create, alter or drop anything there other than the test database, and that
database only under the ownership rules. On platforms that provide Unix-domain sockets (Linux and
macOS), a Unix-socket URL (`?host=<socket directory>`) MUST be accepted.

The run lock covers only runs that share an OS temp directory. Runs on different machines or CI
jobs that use one external server MUST use distinct test database names. The tier does not
coordinate them.

#### Scenario: Non-test database name in the URL is rejected

- **GIVEN** `REALDB_TEST_DATABASE_URL` names the database `dts_development`
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any SQL statement runs, refusing to operate on a non-test
  database
- **AND** the tier MUST NOT create, migrate or drop any database

#### Scenario: A query parameter cannot redirect the guarded name

- **GIVEN** `REALDB_TEST_DATABASE_URL` has the path database `delta_test` and a query parameter
  naming another database (for example `database=dts_development`)
- **WHEN** provisioning runs
- **THEN** every database operation MUST target `delta_test` only

#### Scenario: Absent external database is created, used and dropped

- **GIVEN** external mode, and the server has no database with the URL's name
- **WHEN** a run completes, whether its tests pass or fail
- **THEN** the tier MUST have created and migrated that database before any test file executed
- **AND** it MUST drop that database at the end
- **AND** every other database, role and setting on that server MUST be unchanged, and the server
  MUST still be running

#### Scenario: Existing external database is reused and left in place

- **GIVEN** external mode, and a database with the URL's name already exists with a journal that
  matches the checkout
- **WHEN** a run completes
- **THEN** the tier MUST apply only the missing migrations
- **AND** that database MUST still exist at the end

#### Scenario: Role cannot create the absent database

- **GIVEN** external mode, the URL's database does not exist, and the role lacks the privilege to
  create databases
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes, with the server's error in the message
- **AND** the tier MUST NOT drop any database

#### Scenario: Maintenance database is unreachable

- **GIVEN** external mode, and the role cannot connect to the `postgres` database on that server
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any test file executes, once the bounded connection timeout has
  passed, with the last connection error in the message
- **AND** the tier MUST NOT create, migrate or drop any database

#### Scenario: Maintenance connection keeps the URL's credentials and options

- **GIVEN** `REALDB_TEST_DATABASE_URL` is written so that, once rewritten for the `postgres`
  database, its password, user or connection options would differ from the original (for example
  a raw space next to a percent escape)
- **WHEN** `yarn test:run3` is started
- **THEN** the run MUST fail before any database connection, with a message that names
  `REALDB_TEST_DATABASE_URL` and does not contain the password

#### Scenario: Unix-socket URL is accepted

- **GIVEN** `REALDB_TEST_DATABASE_URL` is a `postgresql://` URL with `?host=/var/run/postgresql`
  and a `_test` database path
- **WHEN** provisioning runs on a machine with that socket
- **THEN** the tier MUST connect through the socket for both the administrative and the test
  connections, and provision as in any external run

#### Scenario: Two runs on one machine against the same external database at once

- **GIVEN** two `yarn test:run3` processes are started simultaneously on one machine with the same
  `REALDB_TEST_DATABASE_URL`, and the database does not exist
- **WHEN** both reach provisioning
- **THEN** exactly one of them MUST take the run lock, create the database once and run its tests
- **AND** the other MUST fail before connecting to the server, saying another real-DB test run
  (with its process id) is in progress
- **AND** the losing run's exit MUST NOT drop the database the winning run is using

#### Scenario: Runs on different machines use distinct database names

- **GIVEN** two runs on different machines that share one external server, each with a different
  `_test` database name
- **WHEN** both run at the same time
- **THEN** each MUST create, use and drop only its own database, and neither MUST affect the other's

### Requirement: Connection credentials never appear in the tier's output

The tier's log lines and error messages SHALL never contain the connection password, whether it
is given in the URL's userinfo or as a `password` query parameter, nor any of the URL's query parameters. The
tier's own startup log line SHALL identify the database by host (or socket directory), port and
database name. This applies in both modes.

#### Scenario: Startup log line with a password in the URL

- **GIVEN** external mode, with a URL that carries a password in its userinfo and another as a
  `password` query parameter
- **WHEN** provisioning succeeds and the tier logs the target
- **THEN** the log line MUST show the host, port and database name
- **AND** it MUST NOT contain either password or the query string

#### Scenario: Failure message for an unusable or refused URL

- **GIVEN** external mode, with a URL that carries a password and either cannot be used or names a
  database that fails the guard, including a password with an unencoded `/` that moves part of the
  password into the URL's path
- **WHEN** the run fails
- **THEN** the error message MUST NOT contain the password
