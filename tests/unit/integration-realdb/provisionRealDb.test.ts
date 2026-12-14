import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
	handOverOrTearDown,
	provisionRealDb,
	RealDbJournalMismatchError,
	type ContainerRuntime,
	type PostgresAdmin,
	type ProvisionConfig,
	type ServerInfo,
	type ServiceState,
} from "../../integration-realdb/provisioning/provisionRealDb";
import {
	DockerServerSource,
	type DockerServerSourceConfig,
} from "../../integration-realdb/provisioning/dockerServerSource";
import {
	FileRunLock,
	RealDbRunInProgressError,
} from "../../integration-realdb/provisioning/runLock";
import { removeTempLockFiles, tempLockPath } from "./tempLockPath";

const PINNED = "postgis/postgis:17-3.5";
const DB = "delta_realdb_test";
const PORT = 45432;

afterEach(removeTempLockFiles);

const config: ProvisionConfig = {
	databaseName: DB,
	migrationsFolder: "/repo/app/drizzle/migrations",
	readyTimeoutMs: 60_000,
};

const dockerConfig: DockerServerSourceConfig = {
	user: "postgres",
	password: "postgres",
	containerPort: 5432,
	startWaitTimeoutSeconds: 120,
	clusterName: "delta-realdb-test",
	resetCommand:
		"docker compose -p delta-realdb-test -f docker-compose.realdb-test.yml down",
};

class FakeRuntime implements ContainerRuntime {
	calls: string[] = [];
	state: ServiceState = { status: "absent" };
	pinned = PINNED;
	availableError: Error | null = null;
	startError: Error | null = null;
	removeError: Error | null = null;

	async assertAvailable() {
		this.calls.push("assertAvailable");
		if (this.availableError) throw this.availableError;
	}
	async pinnedImage() {
		this.calls.push("pinnedImage");
		return this.pinned;
	}
	async serviceState() {
		this.calls.push("serviceState");
		return this.state;
	}
	async startService(waitTimeoutSeconds: number) {
		this.calls.push(`startService:${waitTimeoutSeconds}`);
		if (this.startError) throw this.startError;
		this.state = { status: "running", image: this.pinned };
	}
	async publishedPort(containerPort: number) {
		this.calls.push(`publishedPort:${containerPort}`);
		return PORT;
	}
	async removeService() {
		this.calls.push("removeService");
		if (this.removeError) throw this.removeError;
		this.state = { status: "absent" };
	}
	count(name: string) {
		return this.calls.filter((c) => c.split(":")[0] === name).length;
	}
}

class FakeAdmin implements PostgresAdmin {
	calls: string[] = [];
	urls: string[] = [];
	databases = new Set<string>();
	info: ServerInfo = {
		postgresMajor: 17,
		postgisVersion: "3.5.2",
		clusterName: "delta-realdb-test",
	};
	journalReason: string | null = null;
	migrateError: Error | null = null;
	dropError: Error | null = null;

	private record(name: string, url: string) {
		this.calls.push(name);
		this.urls.push(url);
	}
	async waitUntilReady(url: string) {
		this.record("waitUntilReady", url);
	}
	async serverInfo(url: string) {
		this.record("serverInfo", url);
		return this.info;
	}
	async databaseExists(url: string, name: string) {
		this.record("databaseExists", url);
		return this.databases.has(name);
	}
	async createDatabase(url: string, name: string) {
		this.record("createDatabase", url);
		this.databases.add(name);
	}
	async dropDatabase(url: string, name: string) {
		this.record("dropDatabase", url);
		if (this.dropError) throw this.dropError;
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

function setup() {
	const runtime = new FakeRuntime();
	const admin = new FakeAdmin();
	const lockPath = tempLockPath();
	const lock = new FileRunLock({ lockPath });
	const source = new DockerServerSource(runtime, dockerConfig);
	return { runtime, admin, lockPath, lock, deps: { source, admin, lock } };
}

describe("provisionRealDb", () => {
	it("fails fast when Docker is unavailable, touching nothing else", async () => {
		const { runtime, admin, lockPath, deps } = setup();
		runtime.availableError = new Error("Docker engine not running");

		await expect(provisionRealDb(config, deps)).rejects.toThrow(
			"Docker engine not running",
		);
		expect(runtime.calls).toEqual(["assertAvailable"]);
		expect(admin.calls).toEqual([]);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it("starts the service when absent and records that it did", async () => {
		const { runtime, deps } = setup();

		const result = await provisionRealDb(config, deps);

		expect(runtime.calls).toContain("startService:120");
		expect(runtime.count("startService")).toBe(1);
		expect(result.startedContainer).toBe(true);
		await result.teardown();
	});

	it("starts the service when its container exists but is stopped", async () => {
		const { runtime, deps } = setup();
		runtime.state = { status: "stopped", image: PINNED };

		const result = await provisionRealDb(config, deps);

		expect(runtime.count("startService")).toBe(1);
		expect(result.startedContainer).toBe(true);
		await result.teardown();
	});

	it("reuses a container already running the pinned image without starting it", async () => {
		const { runtime, deps } = setup();
		runtime.state = { status: "running", image: PINNED };

		const result = await provisionRealDb(config, deps);

		expect(runtime.count("startService")).toBe(0);
		expect(result.startedContainer).toBe(false);
		await result.teardown();
	});

	it("refuses a container running another image, naming both, and never removes it", async () => {
		const { runtime, admin, lockPath, deps } = setup();
		runtime.state = { status: "running", image: "postgis/postgis:16-3.4" };

		await expect(provisionRealDb(config, deps)).rejects.toThrow(
			/postgis\/postgis:16-3\.4[\s\S]*postgis\/postgis:17-3\.5|postgis\/postgis:17-3\.5[\s\S]*postgis\/postgis:16-3\.4/,
		);
		await expect(provisionRealDb(config, deps)).rejects.toThrow(
			/docker compose -p delta-realdb-test .* down/,
		);
		expect(runtime.count("removeService")).toBe(0);
		expect(admin.calls).toEqual([]);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it("refuses a paused container without starting or removing it", async () => {
		const { runtime, admin, lockPath, deps } = setup();
		runtime.state = { status: "transitional", image: PINNED, state: "paused" };

		await expect(provisionRealDb(config, deps)).rejects.toThrow(
			/container is "paused"[\s\S]*docker compose -p delta-realdb-test/,
		);
		expect(runtime.count("startService")).toBe(0);
		expect(runtime.count("removeService")).toBe(0);
		expect(admin.calls).toEqual([]);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it("removes the container and releases the lock when starting it fails", async () => {
		const { runtime, admin, lockPath, deps } = setup();
		runtime.startError = new Error("port is already allocated");

		await expect(provisionRealDb(config, deps)).rejects.toThrow(
			"port is already allocated",
		);
		expect(runtime.count("removeService")).toBe(1);
		expect(admin.calls).toEqual([]);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it.each([
		[
			"PostgreSQL major",
			{ postgresMajor: 16, postgisVersion: "3.5.2" },
			/17[\s\S]*16|16[\s\S]*17/,
		],
		[
			"PostGIS major.minor",
			{ postgresMajor: 17, postgisVersion: "3.4.3" },
			/3\.5[\s\S]*3\.4\.3|3\.4\.3[\s\S]*3\.5/,
		],
		[
			"PostGIS minor prefix",
			{ postgresMajor: 17, postgisVersion: "3.50.0" },
			/3\.50\.0/,
		],
		["missing PostGIS", { postgresMajor: 17, postgisVersion: null }, /PostGIS/],
	])(
		"refuses a %s version mismatch, creates nothing and cleans up the container it started",
		async (_label, versions, message) => {
			const { runtime, admin, lockPath, deps } = setup();
			admin.info = { ...admin.info, ...versions };

			await expect(provisionRealDb(config, deps)).rejects.toThrow(message);
			expect(admin.count("createDatabase")).toBe(0);
			expect(admin.count("migrate")).toBe(0);
			expect(runtime.count("removeService")).toBe(1);
			expect(fs.existsSync(lockPath)).toBe(false);
		},
	);

	it.each([
		["started", { status: "absent" } as ServiceState, 1],
		["reused", { status: "running", image: PINNED } as ServiceState, 0],
	])(
		"refuses a server with another cluster_name before any database step (container %s)",
		async (_label, state, removals) => {
			const { runtime, admin, lockPath, deps } = setup();
			runtime.state = state;
			admin.info = { ...admin.info, clusterName: "" };

			await expect(provisionRealDb(config, deps)).rejects.toThrow(
				/cluster_name "", expected "delta-realdb-test"[\s\S]*docker compose -p delta-realdb-test/,
			);
			expect(admin.calls).toEqual(["waitUntilReady", "serverInfo"]);
			expect(runtime.count("removeService")).toBe(removals);
			expect(fs.existsSync(lockPath)).toBe(false);
		},
	);

	it("rejects a non-test database name before any PostgresAdmin call", async () => {
		const { runtime, admin, deps } = setup();

		await expect(
			provisionRealDb({ ...config, databaseName: "dts_development" }, deps),
		).rejects.toThrow(/non-test database "dts_development"/);
		expect(admin.calls).toEqual([]);
		expect(runtime.calls).toEqual([]);
	});

	it("creates and then migrates an absent database, skipping the journal check", async () => {
		const { admin, deps } = setup();

		const result = await provisionRealDb(config, deps);

		expect(admin.calls.slice(-2)).toEqual(["createDatabase", "migrate"]);
		expect(admin.count("journalMismatch")).toBe(0);
		expect(result.createdDatabase).toBe(true);
		await result.teardown();
	});

	it("checks the journal and migrates an existing database without creating it", async () => {
		const { admin, deps } = setup();
		admin.databases.add(DB);

		const result = await provisionRealDb(config, deps);

		expect(admin.count("createDatabase")).toBe(0);
		expect(admin.calls.slice(-2)).toEqual(["journalMismatch", "migrate"]);
		expect(result.createdDatabase).toBe(false);
		await result.teardown();
	});

	it("refuses an existing database whose journal mismatches, never migrating or dropping it", async () => {
		const { runtime, admin, lockPath, deps } = setup();
		runtime.state = { status: "running", image: PINNED };
		admin.databases.add(DB);
		admin.journalReason = "migration X is missing from the database";

		const err = await provisionRealDb(config, deps).catch((e: unknown) => e);

		expect(err).toBeInstanceOf(RealDbJournalMismatchError);
		expect((err as Error).message).toContain(`"${DB}"`);
		expect((err as Error).message).toContain(
			"migration X is missing from the database",
		);
		expect((err as Error).message).toContain(dockerConfig.resetCommand);
		expect(admin.count("migrate")).toBe(0);
		expect(admin.count("dropDatabase")).toBe(0);
		expect(runtime.count("removeService")).toBe(0);
		expect(admin.databases.has(DB)).toBe(true);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it.each([
		[true, true],
		[true, false],
		[false, true],
		[false, false],
	])(
		"cleans up a failed migrate by ownership (started container: %s, created database: %s) and rethrows",
		async (startContainer, createDatabase) => {
			const { runtime, admin, lockPath, deps } = setup();
			if (!startContainer) runtime.state = { status: "running", image: PINNED };
			if (!createDatabase) admin.databases.add(DB);
			const migrateError = new Error("migration 42 failed");
			admin.migrateError = migrateError;

			await expect(provisionRealDb(config, deps)).rejects.toBe(migrateError);
			expect(admin.count("dropDatabase")).toBe(createDatabase ? 1 : 0);
			expect(runtime.count("removeService")).toBe(startContainer ? 1 : 0);
			expect(fs.existsSync(lockPath)).toBe(false);
		},
	);

	it("reports cleanup failures alongside the original provisioning error", async () => {
		const { runtime, admin, lockPath, deps } = setup();
		admin.migrateError = new Error("migration 42 failed");
		runtime.removeError = new Error("rm failed");

		const err = await provisionRealDb(config, deps).catch((e: unknown) => e);

		expect(err).toBeInstanceOf(AggregateError);
		const messages = (err as AggregateError).errors.map(
			(e: Error) => e.message,
		);
		expect(messages).toEqual(["migration 42 failed", "rm failed"]);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it.each([
		[true, true],
		[true, false],
		[false, true],
		[false, false],
	])(
		"teardown removes only what this run created (started container: %s, created database: %s)",
		async (startContainer, createDatabase) => {
			const { runtime, admin, lockPath, deps } = setup();
			if (!startContainer) runtime.state = { status: "running", image: PINNED };
			if (!createDatabase) admin.databases.add(DB);

			const result = await provisionRealDb(config, deps);
			expect(fs.existsSync(lockPath)).toBe(true);
			await result.teardown();

			expect(admin.count("dropDatabase")).toBe(createDatabase ? 1 : 0);
			expect(runtime.count("removeService")).toBe(startContainer ? 1 : 0);
			expect(fs.existsSync(lockPath)).toBe(false);
		},
	);

	it("teardown runs cleanup once even when called concurrently", async () => {
		const { runtime, admin, deps } = setup();
		const result = await provisionRealDb(config, deps);

		await Promise.all([result.teardown(), result.teardown()]);
		await result.teardown();

		expect(admin.count("dropDatabase")).toBe(1);
		expect(runtime.count("removeService")).toBe(1);
	});

	it("teardown drops the database before removing the container", async () => {
		const { runtime, admin, deps } = setup();
		const order: string[] = [];
		const drop = admin.dropDatabase.bind(admin);
		const remove = runtime.removeService.bind(runtime);
		admin.dropDatabase = async (u, n) => {
			order.push("drop");
			return drop(u, n);
		};
		runtime.removeService = async () => {
			order.push("remove");
			return remove();
		};

		await (await provisionRealDb(config, deps)).teardown();

		expect(order).toEqual(["drop", "remove"]);
	});

	it("teardown still removes the container and releases the lock when the drop fails, then rethrows", async () => {
		const { runtime, admin, lockPath, deps } = setup();
		const result = await provisionRealDb(config, deps);
		admin.dropError = new Error("drop failed");

		await expect(result.teardown()).rejects.toThrow("drop failed");
		expect(runtime.count("removeService")).toBe(1);
		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it("returns the provisioned loopback URL even when an ambient DATABASE_URL is set", async () => {
		const { admin, deps } = setup();
		const previous = process.env.DATABASE_URL;
		process.env.DATABASE_URL =
			"postgresql://dev:dev@localhost:5432/dts_development";
		try {
			const result = await provisionRealDb(config, deps);

			expect(result.databaseUrl).toBe(
				`postgresql://postgres:postgres@127.0.0.1:${PORT}/${DB}`,
			);
			expect(admin.urls.every((u) => u.includes(`@127.0.0.1:${PORT}/`))).toBe(
				true,
			);
			expect(admin.urls.some((u) => u.includes("dts_development"))).toBe(false);
			await result.teardown();
		} finally {
			if (previous === undefined) delete process.env.DATABASE_URL;
			else process.env.DATABASE_URL = previous;
		}
	});

	it("lets exactly one of two concurrent runs provision; the loser leaves the winner intact", async () => {
		const runtime = new FakeRuntime();
		const admin = new FakeAdmin();
		const lockPath = tempLockPath();
		const depsA = {
			source: new DockerServerSource(runtime, dockerConfig),
			admin,
			lock: new FileRunLock({ lockPath }),
		};
		const depsB = {
			source: new DockerServerSource(runtime, dockerConfig),
			admin,
			lock: new FileRunLock({ lockPath }),
		};

		const [a, b] = await Promise.allSettled([
			provisionRealDb(config, depsA),
			provisionRealDb(config, depsB),
		]);

		const winner = [a, b].find(
			(r) => r.status === "fulfilled",
		) as PromiseFulfilledResult<Awaited<ReturnType<typeof provisionRealDb>>>;
		const losers = [a, b].filter(
			(r): r is PromiseRejectedResult => r.status === "rejected",
		);
		expect(winner).toBeDefined();
		expect(losers).toHaveLength(1);
		expect(losers[0].reason).toBeInstanceOf(RealDbRunInProgressError);
		expect(runtime.count("startService")).toBe(1);
		expect(admin.count("createDatabase")).toBe(1);
		expect(admin.count("dropDatabase")).toBe(0);
		expect(runtime.count("removeService")).toBe(0);
		expect(fs.existsSync(lockPath)).toBe(true);

		await winner.value.teardown();

		expect(admin.count("dropDatabase")).toBe(1);
		expect(runtime.count("removeService")).toBe(1);
		expect(fs.existsSync(lockPath)).toBe(false);
	});
});

function fakeTeardownDb(teardownError: Error | null = null) {
	const db = {
		teardowns: 0,
		async teardown() {
			db.teardowns++;
			if (teardownError) throw teardownError;
		},
	};
	return db;
}

describe("handOverOrTearDown", () => {
	it("returns the step's result and leaves teardown to the caller when the step succeeds", async () => {
		const db = fakeTeardownDb();

		await expect(handOverOrTearDown(db, () => "handed over")).resolves.toBe(
			"handed over",
		);
		expect(db.teardowns).toBe(0);
	});

	it("Setup fails after provisioning: tears down, then rethrows the original error", async () => {
		const db = fakeTeardownDb();
		const stepError = new Error("provide failed");

		await expect(
			handOverOrTearDown(db, () => {
				throw stepError;
			}),
		).rejects.toBe(stepError);
		expect(db.teardowns).toBe(1);
	});

	it("Setup fails after provisioning: also tears down when an async step rejects", async () => {
		const db = fakeTeardownDb();
		const stepError = new Error("async step failed");

		await expect(
			handOverOrTearDown(db, async () => {
				throw stepError;
			}),
		).rejects.toBe(stepError);
		expect(db.teardowns).toBe(1);
	});

	it("Setup fails after provisioning: reports both errors when the teardown also fails", async () => {
		const db = fakeTeardownDb(new Error("drop failed"));
		const stepError = new Error("provide failed");

		const err = await handOverOrTearDown(db, () => {
			throw stepError;
		}).catch((e: unknown) => e);

		expect(err).toBeInstanceOf(AggregateError);
		expect((err as AggregateError).message).toMatch(
			/provide failed \| drop failed/,
		);
		expect((err as AggregateError).cause).toBe(stepError);
		expect((err as AggregateError).errors.map((e: Error) => e.message)).toEqual(
			["provide failed", "drop failed"],
		);
		expect(db.teardowns).toBe(1);
	});
});
