- [Code structure](code-structure.md)

# Testing

## Test commands

- `yarn test:run1` — Node's built-in test runner (`node:test`) against real PostgreSQL (testdb1). Used for model/unit tests needing a real database.
- `yarn test:run2` — `vitest run` against the single `vitest.config.ts`, which runs two Vitest
  projects: a `"node"` project (PGlite in-memory database, unit + integration tests) and a `"dom"`
  project (jsdom, for component tests needing real keyboard/typing interaction via
  `@testing-library/react` + `user-event`). A test opts into the `"dom"` project purely by naming
  itself `*.dom.test.{ts,tsx}`. No PostgreSQL setup required. See `.github/copilot-instructions.md`'s
  test infrastructure table for why the two projects can't share Vite plugins.
- `yarn test:run3` — Vitest against real PostgreSQL. Needs only a running Docker engine: the tier
  provisions its own PostGIS container and test database (see
  [test:run3](#testrun3-vitest--real-postgresql)). Used for integration tests of route
  loaders/actions.
- `yarn test:e2e` — Playwright end-to-end tests against a running app.

### What each command tests

**test:run1** — Model and handler tests:

- `app/backend.server/models/human_effects_test.ts` — Human effects CRUD, totals, validation
- `app/backend.server/models/disaster_event_test.ts` — Disaster event model
- `app/backend.server/models/disaster_record_test.ts` — Disaster record model
- `app/backend.server/models/event_test.ts` — Event model
- `app/backend.server/models/hip_test.ts` — HIP model
- `app/backend.server/handlers/form/form_test.ts` — Form handler
- `app/frontend/editabletable/validate_test.ts` — Editable table validation
- `app/frontend/editabletable/data_test.ts` — DataManager class
- `app/frontend/form_validate_test.ts` — Form validation
- `app/frontend/user/roles_test.ts` — User roles

**test:run2** — Unit tests with PGlite:

- `tests/unit/util/id.test.ts` — UUID validation
- `tests/unit/util/array.test.ts` — Array utilities
- `tests/unit/utils/geoValidation.test.ts` — Geography validation
- `tests/unit/routes/mcp.test.ts` — MCP route
- `tests/integration/db/queries/user.test.ts` — User repository

**test:run3** — Route integration tests:

- `disaster-record/damages/` — Damages CRUD, CSV import/export
- `disaster-record/losses/` — Losses CRUD
- `disaster-record/disruptions/` — Disruptions CRUD
- `disaster-record/human-effects/` — Human effects load/save/clear/delete
- `disaster-record/main/` — Disaster record CRUD
- `disaster-event/` — Disaster event CRUD
- `hazardous-event/` — Hazardous event CRUD
- `settings/assets/` — Assets CRUD, CSV import/export

**test:e2e** — Playwright end-to-end tests (UI flows via browser):

- `login/` — Login page: load, error on invalid credentials, redirect on success
- `disaster-event/` — CRUD: list, add, edit, delete
- `disaster-records/` — CRUD: list, add, edit, delete
- `hazardous-event/` — CRUD: list, add, edit, delete

**Selenium IDE tests**:

- `tests/selenium/browser.side` — Selenium IDE test file for UI testing

### Running specific tests

**test:run1** (node:test):

```bash
yarn test:run1
```

Uses Node's built-in test runner. Tests are in `app/backend.server/**/*_test.ts` and `app/frontend/**/*_test.ts`.

**test:run2** (Vitest):

```bash
yarn vitest run path/to/test.ts
yarn vitest run -t "test name pattern"
```

**test:run3** (Vitest + real DB):

```bash
yarn vitest run --config vitest.integration-realdb.config.ts path/to/test.ts
```

The `--config` flag is what registers the tier's `globalSetup`, so a single file is provisioned and
cleaned up exactly like a full run.

## Test locations

**test:run1** (`*_test.ts` files):

- `app/backend.server/**/*_test.ts` — Model and handler tests using real DB
- `app/frontend/**/*_test.ts` — Frontend logic tests using real DB

**test:run2** (`*.test.ts` files):

- `tests/unit/**/*.test.{ts,tsx}` — Pure unit tests, no database
- `tests/integration/**/*.test.{ts,tsx}` — Integration tests with PGlite
- `app/routes/**/*.test.{ts,tsx}` — Co-located route tests with PGlite

**test:run3** (`*.test.ts` files):

- `tests/integration-realdb/**/*.test.{ts,tsx}` — Integration tests with real PostgreSQL

**test:e2e**:

- `tests/e2e/` — Playwright end-to-end tests

## test:run1 (node:test)

Uses Node's built-in test runner (`node:test`) against a real PostgreSQL database:

- Entry point: `app/tests/all.ts`
- Imports `*_test.ts` files from `app/backend.server/` and `app/frontend/`
- Uses `node:test` and `node:assert/strict` imports
- Requires `.env.test` with `DATABASE_URL` pointing to testdb1

Example test file (`app/backend.server/models/human_effects_test.ts`):

```typescript
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dr } from "~/db.server";

describe("HumanEffects", () => {
	it("should create record", async () => {
		const result = await create(data);
		assert.strictEqual(result.id, expectedId);
	});
});
```

## test:run2 (Vitest + PGlite)

Uses Vitest with an in-memory PGlite database:

- Setup: `tests/integration/db/setup.ts`
- Includes: `tests/unit/**/*.test.{ts,tsx}`, `tests/integration/**/*.test.{ts,tsx}`, `app/routes/**/*.test.{ts,tsx}`
- Mocks `~/db.server` via `vi.mock`, replacing Drizzle client with PGlite
- No `.env` or running PostgreSQL required

Example test file (`tests/unit/util/id.test.ts`):

```typescript
import { describe, it, expect } from "vitest";
import { isValidUUID } from "~/utils/id";

describe("isValidUUID", () => {
	it("should return true if valid UUID", () => {
		expect(isValidUUID("50a3b7c1-8f2d-4d9a-9e1c-3b8f4e6a2d1c")).toBe(true);
	});
});
```

## test:run3 (Vitest + real PostgreSQL)

Uses Vitest against a real PostgreSQL instance that the tier provisions itself:

- Global setup: `tests/integration-realdb/globalSetup.ts` (provisioning, once per run)
- Per-file setup: `tests/integration-realdb/setup.ts`
- Includes: `tests/integration-realdb/**/*.test.{ts,tsx}`
- Tests route loaders/actions directly (not via HTTP requests)
- Mocks session/auth but uses real database operations
- Supports PostGIS and database extensions

### Prerequisite: Docker only

A running Docker engine with Docker Compose v2 (Docker Desktop on Windows/macOS, Docker Engine on
Linux). No PostgreSQL install, database URL or `.env.test` edit is needed. If Docker is missing or
stopped, the run fails before any test file executes, with a message saying how to fix it.

### What a run does

1. Checks that Docker and Compose v2 are available, then takes a run lock
   (`<os temp dir>/delta-realdb-test.lock`).
2. Reuses the `delta-realdb-test-db` container if it is already running the pinned image. If it is
   running a different image the run stops (see Troubleshooting); otherwise it starts the container
   from `docker-compose.realdb-test.yml` (compose project `delta-realdb-test`, image pinned to
   `docker-compose.yml`'s `db` image, data on tmpfs). It never touches the dev stack (container
   `delta-local-db`).
3. Connects over TCP to `127.0.0.1`, checks that the server is the test service (its
   `cluster_name` is `delta-realdb-test`), and checks the PostgreSQL major and PostGIS major.minor
   versions against the image tag.
4. Creates the `delta_realdb_test` database if it does not exist, then runs the real migrations
   from `app/drizzle/migrations` into `public."__drizzle_migrations__"` (the `yarn dbsync`
   journal).
5. Sets `DATABASE_URL` in every worker to the provisioned URL, overriding the shell and
   `.env.test`.
6. Runs the test files one at a time (`fileParallelism: false`); they share the one database.
7. At the end, drops the database only if this run created it, and stops and removes the container
   only if this run started it, then releases the lock.

The test database name passes the same `_test`/`_e2e`/`_playwright` guard as the E2E tier
(`tests/helpers/testDatabaseGuard.ts`).

### Host port

The container publishes `127.0.0.1:45432`. If that port is taken, set `DELTA_REALDB_TEST_PORT` in
the shell before running (see `example.env.test`).

### Leftovers and reset

A run that is killed (Ctrl+C, crash) can leave the container running and the database present.
The next run reuses both and, because it did not create them, leaves them in place. A leftover
database whose migration journal does not match the checkout (for example after a branch switch)
is refused, not migrated. To reset, run from the repository root:

```bash
docker compose -p delta-realdb-test -f docker-compose.realdb-test.yml down
```

This is safe: the project is dedicated to this tier, and the data lives on tmpfs.

### Troubleshooting

- **"Another real-DB test run (pid N) is in progress"** — another `test:run3` holds the lock. Wait
  for it, or, if no run is active, delete the lock file named in the message. A lock whose process
  has exited is reclaimed automatically. If the message names `delta-realdb-test.lock.reclaim`, a
  run was killed while reclaiming; delete that file.
- **"has cluster_name X, expected "delta-realdb-test""** — something other than the test service
  answered on the port (another Docker context, or a test container created before this check
  existed). Use the reset command above.
- **"running image X, expected Y"** — the test container is from an older image pin. Use the reset
  command above.
- **First run is slow or times out** — the image is being pulled. Pull it first with
  `docker compose -p delta-realdb-test -f docker-compose.realdb-test.yml pull`.

Test structure:

```
tests/integration-realdb/routes/
├── disaster-record/
│   ├── damages/        # CRUD, CSV import/export tests
│   ├── losses/         # CRUD tests
│   ├── disruptions/    # CRUD tests
│   └── human-effects/  # Load, save, clear, delete tests
├── disaster-event/     # Event CRUD tests
├── hazardous-event/   # Hazardous event tests
└── settings/
    └── assets/         # Asset CRUD, CSV tests
```

Each test module typically includes:

- `$id.test.ts` - GET by ID endpoint
- `_index.test.ts` - List endpoint
- `edit.$id.test.ts` - Update endpoint
- `delete.$id.test.ts` - Delete endpoint
- `csv-import.test.ts` - CSV import (if applicable)
- `csv-export.test.ts` - CSV export (if applicable)
- `test-helpers.ts` - Shared test utilities

## E2E tests

Playwright tests in `tests/e2e/`. They expect the app running on port 4000:

```bash
# Set port in .env.test
PORT=4000

# Run tests
yarn test:e2e
yarn test:e2e:ui      # Playwright UI mode
yarn test:e2e:headed  # Run with visible browser
```

## Writing tests

### test:run1 (node:test)

Uses `node:test` and `node:assert/strict`. Files must end with `_test.ts`:

```typescript
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { dr } from "~/db.server";

describe("MyModel", () => {
	beforeEach(async () => {
		// setup
	});

	it("should do something", async () => {
		const result = await myFunction();
		assert.strictEqual(result, expected);
	});
});
```

### test:run2 (Vitest + PGlite)

Uses Vitest with `describe`, `it`, `expect` imports. Files must end with `.test.ts` or `.test.tsx`:

```typescript
import { describe, it, expect, beforeAll, afterAll } from "vitest";

describe("MyComponent", () => {
	it("should work", async () => {
		const result = await myFunction();
		expect(result).toBe(expected);
	});
});
```

### test:run3 (Vitest + real PostgreSQL)

Same Vitest imports as test:run2. Tests call route loaders/actions directly with mocked sessions. Files must end with `.test.ts` or `.test.tsx`:

```typescript
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { loader } from "~/routes/path/to/route";
import {
	setupSessionMocks,
	createTestIds,
	createTestUser,
	cleanupTestUser,
} from "./test-helpers";

const testIds = createTestIds();
setupSessionMocks();

describe("route loader", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTestUser(testIds);
	});

	afterEach(async () => {
		await cleanupTestUser(testIds);
	});

	it("should return data", async () => {
		const request = new Request("http://localhost:3000/en/path");
		const response = await loader({ request, params: {}, context: {} });
		expect(response.data).toBeDefined();
	});
});
```

## Test database requirements

### test:run1

Requires a PostgreSQL database. Configure in `.env.test`:

```bash
DATABASE_URL=postgresql://user:pass@localhost:5432/testdb1
```

The database should be created before running tests. Tests will create/cleanup data within transactions where possible.

### test:run3

Needs only Docker; it provisions and migrates its own database and ignores `DATABASE_URL` from
`.env.test` and the shell. See [test:run3](#testrun3-vitest--real-postgresql).

### test:run2

No setup required - uses in-memory PGlite.
