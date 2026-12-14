import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
	ExternalServerSource,
	parseExternalDatabaseUrl,
} from "../../integration-realdb/provisioning/externalServerSource";
import {
	provisionRealDb,
	RealDbJournalMismatchError,
	type PostgresAdmin,
	type ProvisionConfig,
	type ServerInfo,
} from "../../integration-realdb/provisioning/provisionRealDb";
import {
	FileRunLock,
	RealDbRunInProgressError,
} from "../../integration-realdb/provisioning/runLock";
import { selectServerSource } from "../../integration-realdb/provisioning/serverSourceSelection";
import { removeTempLockFiles, tempLockPath } from "./tempLockPath";

const PINNED = "postgis/postgis:17-3.5";
const DB = "ci_42_test";
const URL_VALUE = `postgresql://ci:pw@db.example.org:6543/${DB}?sslmode=disable`;

afterEach(removeTempLockFiles);

function configFor(databaseName: string): ProvisionConfig {
	return {
		databaseName,
		migrationsFolder: "/repo/app/drizzle/migrations",
		readyTimeoutMs: 60_000,
	};
}

/** One shared server: databases persist across runs that use the same instance. */
class FakeAdmin implements PostgresAdmin {
	calls: string[] = [];
	urls: string[] = [];
	names: string[] = [];
	databases = new Set<string>(["postgres", "other_app_db"]);
	info: ServerInfo = {
		postgresMajor: 17,
		postgisVersion: "3.5.2",
		clusterName: "managed-prod-like-cluster",
	};
	readyError: Error | null = null;
	createError: Error | null = null;
	journalReason: string | null = null;
	migrateError: Error | null = null;

	private record(call: string, url: string, name?: string) {
		this.calls.push(call);
		this.urls.push(url);
		if (name !== undefined) this.names.push(name);
	}
	async waitUntilReady(url: string) {
		this.record("waitUntilReady", url);
		if (this.readyError) throw this.readyError;
	}
	async serverInfo(url: string) {
		this.record("serverInfo", url);
		return this.info;
	}
	async databaseExists(url: string, name: string) {
		this.record("databaseExists", url, name);
		return this.databases.has(name);
	}
	async createDatabase(url: string, name: string) {
		this.record("createDatabase", url, name);
		if (this.createError) throw this.createError;
		this.databases.add(name);
	}
	async dropDatabase(url: string, name: string) {
		this.record("dropDatabase", url, name);
		this.databases.delete(name);
	}
	async journalMismatch(dbUrl: string) {
		this.record("journalMismatch", dbUrl);
		return this.journalReason;
	}
	async migrate(dbUrl: string) {
		this.record("migrate", dbUrl);
		if (this.migrateError) throw this.migrateError;
	}
	count(name: string) {
		return this.calls.filter((c) => c === name).length;
	}
}

function externalSource(url = URL_VALUE) {
	return new ExternalServerSource(parseExternalDatabaseUrl(url), () => PINNED);
}

function setup(url = URL_VALUE) {
	const admin = new FakeAdmin();
	const lockPath = tempLockPath();
	const source = externalSource(url);
	const deps = { source, admin, lock: new FileRunLock({ lockPath }) };
	return { admin, lockPath, source, deps };
}

describe("provisionRealDb in external mode", () => {
	it("Server version matches the pinned tag (external)", async () => {
		const { admin, deps } = setup();

		const result = await provisionRealDb(configFor(DB), deps);

		expect(result.serverKind).toBe("external");
		expect(result.startedContainer).toBe(false);
		expect(admin.count("migrate")).toBe(1);
		await result.teardown();
	});

	it("Server version does not match (external): nothing is created or migrated", async () => {
		const { admin, lockPath, deps } = setup();
		admin.info = { ...admin.info, postgresMajor: 16 };

		await expect(provisionRealDb(configFor(DB), deps)).rejects.toThrow(
			/expected PostgreSQL 17 with PostGIS 3\.5, got PostgreSQL 16/,
		);
		expect(admin.count("createDatabase")).toBe(0);
		expect(admin.count("migrate")).toBe(0);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it.each(["", "some-other-cluster"])(
		"External server with any cluster_name is accepted (%j)",
		async (clusterName) => {
			const { admin, deps } = setup();
			admin.info = { ...admin.info, clusterName };

			const result = await provisionRealDb(configFor(DB), deps);

			expect(result.createdDatabase).toBe(true);
			await result.teardown();
		},
	);

	it("Server is not yet accepting connections (external): the readiness error propagates", async () => {
		const { admin, lockPath, deps } = setup();
		const readyError = new Error(
			"Real-DB test server did not accept connections within 60000 ms. Last error: connect ECONNREFUSED",
		);
		admin.readyError = readyError;

		await expect(provisionRealDb(configFor(DB), deps)).rejects.toBe(readyError);
		expect(admin.count("createDatabase")).toBe(0);
		expect(admin.count("dropDatabase")).toBe(0);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it("Absent external database is created, used and dropped, touching only that name", async () => {
		const { admin, deps } = setup();
		const target = parseExternalDatabaseUrl(URL_VALUE);

		const result = await provisionRealDb(configFor(DB), deps);
		expect(admin.calls.slice(-2)).toEqual(["createDatabase", "migrate"]);
		expect(admin.databases.has(DB)).toBe(true);
		await result.teardown();

		expect(admin.count("dropDatabase")).toBe(1);
		expect(admin.databases.has(DB)).toBe(false);
		expect(admin.databases).toEqual(new Set(["postgres", "other_app_db"]));
		expect(new Set(admin.names)).toEqual(new Set([DB]));
		expect(
			admin.urls.every((u) => u === target.maintenanceUrl || u === URL_VALUE),
		).toBe(true);
	});

	it("Existing external database is reused and left in place", async () => {
		const { admin, deps } = setup();
		admin.databases.add(DB);

		const result = await provisionRealDb(configFor(DB), deps);
		expect(admin.count("createDatabase")).toBe(0);
		expect(admin.calls.slice(-2)).toEqual(["journalMismatch", "migrate"]);
		expect(result.createdDatabase).toBe(false);
		await result.teardown();

		expect(admin.count("dropDatabase")).toBe(0);
		expect(admin.databases.has(DB)).toBe(true);
	});

	it("Leftover database's journal does not match the checked-out migrations (external): an external hint, no Docker command", async () => {
		const { admin, source, lockPath, deps } = setup();
		admin.databases.add(DB);
		admin.journalReason = "migration X is missing from the database";

		const err = await provisionRealDb(configFor(DB), deps).catch(
			(e: unknown) => e,
		);

		expect(err).toBeInstanceOf(RealDbJournalMismatchError);
		expect((err as Error).message).toContain(source.recoveryHint);
		expect((err as Error).message).not.toMatch(/docker compose/i);
		expect(admin.count("migrate")).toBe(0);
		expect(admin.count("dropDatabase")).toBe(0);
		expect(admin.databases.has(DB)).toBe(true);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it("Role cannot create the absent database: the server's error is rethrown and nothing is dropped", async () => {
		const { admin, deps } = setup();
		const createError = new Error("permission denied to create database");
		admin.createError = createError;

		await expect(provisionRealDb(configFor(DB), deps)).rejects.toBe(
			createError,
		);
		expect(admin.count("dropDatabase")).toBe(0);
		expect(admin.count("migrate")).toBe(0);
	});

	it("Maintenance database is unreachable: the last connection error is rethrown, nothing created, migrated or dropped", async () => {
		const { admin, deps } = setup();
		const readyError = new Error(
			'Real-DB test server did not accept connections within 60000 ms. Last error: no pg_hba.conf entry for host "10.0.0.5", user "ci", database "postgres"',
		);
		admin.readyError = readyError;

		await expect(provisionRealDb(configFor(DB), deps)).rejects.toBe(readyError);
		expect(admin.calls).toEqual(["waitUntilReady"]);
	});

	it("Non-test database name in the URL is rejected before any admin call", async () => {
		const { admin, deps } = setup();

		expect(() =>
			parseExternalDatabaseUrl(
				"postgresql://ci:pw@db.example.org:6543/dts_development",
			),
		).toThrow(/non-test database "dts_development"/);
		await expect(
			provisionRealDb(configFor("dts_development"), deps),
		).rejects.toThrow(/non-test database "dts_development"/);
		expect(admin.calls).toEqual([]);
	});

	it("External URL reaches every worker (orchestrator part): the variable is returned verbatim despite an ambient DATABASE_URL", async () => {
		const { deps } = setup();
		const previous = process.env.DATABASE_URL;
		process.env.DATABASE_URL =
			"postgresql://dev:dev@localhost:5432/dts_development";
		try {
			const result = await provisionRealDb(configFor(DB), deps);

			expect(result.databaseUrl).toBe(URL_VALUE);
			await result.teardown();
		} finally {
			if (previous === undefined) delete process.env.DATABASE_URL;
			else process.env.DATABASE_URL = previous;
		}
	});

	it("Two runs on one machine against the same external database at once: one wins, the loser touches nothing", async () => {
		const admin = new FakeAdmin();
		const lockPath = tempLockPath();
		const run = () =>
			provisionRealDb(configFor(DB), {
				source: externalSource(),
				admin,
				lock: new FileRunLock({ lockPath }),
			});

		const [a, b] = await Promise.allSettled([run(), run()]);

		const winners = [a, b].filter((r) => r.status === "fulfilled");
		const losers = [a, b].filter(
			(r): r is PromiseRejectedResult => r.status === "rejected",
		);
		expect(winners).toHaveLength(1);
		expect(losers).toHaveLength(1);
		expect(losers[0].reason).toBeInstanceOf(RealDbRunInProgressError);
		expect(admin.count("waitUntilReady")).toBe(1);
		expect(admin.count("createDatabase")).toBe(1);
		expect(admin.count("dropDatabase")).toBe(0);
		expect(admin.databases.has(DB)).toBe(true);

		const winner = winners[0] as PromiseFulfilledResult<
			Awaited<ReturnType<typeof provisionRealDb>>
		>;
		await winner.value.teardown();
		expect(admin.count("dropDatabase")).toBe(1);
	});

	it("Runs on different machines use distinct database names: each creates and drops only its own", async () => {
		const server = new FakeAdmin();
		const urlFor = (name: string) =>
			`postgresql://ci:pw@db.example.org:6543/${name}`;
		const runFor = (name: string) =>
			provisionRealDb(configFor(name), {
				source: externalSource(urlFor(name)),
				admin: server,
				lock: new FileRunLock({ lockPath: tempLockPath() }),
			});

		const [a, b] = await Promise.all([
			runFor("ci_1_test"),
			runFor("ci_2_test"),
		]);
		expect(server.databases.has("ci_1_test")).toBe(true);
		expect(server.databases.has("ci_2_test")).toBe(true);

		await a.teardown();
		expect(server.databases.has("ci_1_test")).toBe(false);
		expect(server.databases.has("ci_2_test")).toBe(true);

		await b.teardown();
		expect(server.databases).toEqual(new Set(["postgres", "other_app_db"]));
		expect(server.names.filter((n) => n === "ci_1_test")).toHaveLength(3);
		expect(server.names.filter((n) => n === "ci_2_test")).toHaveLength(3);
	});

	it("Migration fails (external): its own database is dropped and nothing else is touched", async () => {
		const { admin, lockPath, deps } = setup();
		const migrateError = new Error("migration 42 failed");
		admin.migrateError = migrateError;

		await expect(provisionRealDb(configFor(DB), deps)).rejects.toBe(
			migrateError,
		);
		expect(admin.count("dropDatabase")).toBe(1);
		expect(admin.databases).toEqual(new Set(["postgres", "other_app_db"]));
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	describe("External server failure never falls back to Docker", () => {
		it.each([
			[
				"unreachable",
				(admin: FakeAdmin) => {
					admin.readyError = new Error("Last error: connect ECONNREFUSED");
				},
				/ECONNREFUSED/,
			],
			[
				"authentication",
				(admin: FakeAdmin) => {
					admin.readyError = new Error(
						'Last error: password authentication failed for user "ci"',
					);
				},
				/password authentication failed/,
			],
			[
				"version mismatch",
				(admin: FakeAdmin) => {
					admin.info = { ...admin.info, postgisVersion: "3.4.3" };
				},
				/version mismatch/,
			],
		])(
			"External server failure never falls back to Docker (%s)",
			async (_label, breakServer, expected) => {
				const { admin, deps } = setup();
				breakServer(admin);

				const err = await provisionRealDb(configFor(DB), deps).catch(
					(e: unknown) => e,
				);

				expect((err as Error).message).toMatch(expected);
				expect((err as Error).message).not.toMatch(/docker/i);
				expect(admin.count("createDatabase")).toBe(0);
				expect(admin.count("migrate")).toBe(0);
				expect(admin.count("dropDatabase")).toBe(0);
			},
		);

		it("External server failure never falls back to Docker (guard rejection)", () => {
			const run = () =>
				selectServerSource({
					env: {
						REALDB_TEST_DATABASE_URL:
							"postgresql://postgres:postgres@127.0.0.1:45432/foo_dev",
					},
					envFiles: [],
				});

			expect(run).toThrow(/non-test database "foo_dev"/);
			expect(run).not.toThrow(/docker/i);
		});
	});
});
