import { assertSafeTestDatabaseName } from "../../helpers/testDatabaseGuard";

export interface ServiceState {
	/** "transitional": paused, restarting or being removed; neither reusable nor safe to start. */
	status: "absent" | "running" | "stopped" | "transitional";
	image?: string;
	/** The raw container state, for messages. */
	state?: string;
}

export interface ContainerRuntime {
	assertAvailable(): Promise<void>;
	pinnedImage(): Promise<string>;
	serviceState(): Promise<ServiceState>;
	startService(waitTimeoutSeconds: number): Promise<void>;
	publishedPort(containerPort: number): Promise<number>;
	removeService(): Promise<void>;
}

export interface ServerInfo {
	postgresMajor: number;
	postgisVersion: string | null;
	clusterName: string;
}

export interface PostgresAdmin {
	waitUntilReady(url: string, timeoutMs: number): Promise<void>;
	serverInfo(url: string): Promise<ServerInfo>;
	databaseExists(url: string, name: string): Promise<boolean>;
	createDatabase(url: string, name: string): Promise<void>;
	dropDatabase(url: string, name: string): Promise<void>;
	/** Why the database's migration journal does not fit the checkout, or null when it does. */
	journalMismatch(
		dbUrl: string,
		migrationsFolder: string,
	): Promise<string | null>;
	migrate(dbUrl: string, migrationsFolder: string): Promise<void>;
}

export interface RunLock {
	acquire(): void;
	release(): void;
}

export interface ProvisionConfig {
	databaseName: string;
	migrationsFolder: string;
	user: string;
	password: string;
	containerPort: number;
	startWaitTimeoutSeconds: number;
	readyTimeoutMs: number;
	/** `cluster_name` the dedicated server is configured with. */
	clusterName: string;
	/** Printed whenever the run refuses to touch something it did not create. */
	resetCommand: string;
}

export interface ProvisionDeps {
	runtime: ContainerRuntime;
	admin: PostgresAdmin;
	lock: RunLock;
}

export interface ProvisionedRealDb {
	databaseUrl: string;
	startedContainer: boolean;
	createdDatabase: boolean;
	teardown(): Promise<void>;
}

/** Labels for every name-guard refusal in this tier. */
export const REALDB_GUARD_LABELS = { operation: "real-DB test" };

export class RealDbJournalMismatchError extends Error {
	constructor(dbName: string, reason: string, resetCommand: string) {
		super(
			`Test database "${dbName}" was migrated from a different checkout: ${reason}. ` +
				`It was not created by this run, so it is not dropped. ${resetHint(resetCommand)}`,
		);
		this.name = "RealDbJournalMismatchError";
	}
}

/** Cleanup (on failure here, or via `teardown`) removes only what this run created. */
export async function provisionRealDb(
	config: ProvisionConfig,
	deps: ProvisionDeps,
): Promise<ProvisionedRealDb> {
	const { runtime, admin, lock } = deps;
	assertSafeTestDatabaseName(config.databaseName, REALDB_GUARD_LABELS);
	await runtime.assertAvailable();
	lock.acquire();

	const owned = { startedContainer: false, createdDatabase: false };
	let maintenanceUrl = "";
	const cleanup = () =>
		releaseOwned(deps, config.databaseName, maintenanceUrl, owned);

	try {
		const pinned = await runtime.pinnedImage();
		if (
			!reuseOrRefuse(await runtime.serviceState(), pinned, config.resetCommand)
		) {
			// Set first: a failed `up` can still leave a container behind.
			owned.startedContainer = true;
			await runtime.startService(config.startWaitTimeoutSeconds);
		}

		const port = await runtime.publishedPort(config.containerPort);
		maintenanceUrl = connectionUrl(config, port, "postgres");
		const databaseUrl = connectionUrl(config, port, config.databaseName);

		await admin.waitUntilReady(maintenanceUrl, config.readyTimeoutMs);
		const server = await admin.serverInfo(maintenanceUrl);
		assertDedicatedServer(server, port, config);
		assertVersions(pinned, server);

		if (await admin.databaseExists(maintenanceUrl, config.databaseName)) {
			const reason = await admin.journalMismatch(
				databaseUrl,
				config.migrationsFolder,
			);
			if (reason) {
				throw new RealDbJournalMismatchError(
					config.databaseName,
					reason,
					config.resetCommand,
				);
			}
		} else {
			await admin.createDatabase(maintenanceUrl, config.databaseName);
			owned.createdDatabase = true;
		}
		await admin.migrate(databaseUrl, config.migrationsFolder);

		let tearingDown: Promise<void> | undefined;
		return {
			databaseUrl,
			...owned,
			teardown: () =>
				(tearingDown ??= cleanup().then((errors) => {
					if (errors.length) throw combineErrors(errors);
				})),
		};
	} catch (error) {
		throw combineErrors([error, ...(await cleanup())]);
	}
}

/** True to reuse a running pinned container; throws if it runs anything else, which is not ours to replace. */
function reuseOrRefuse(
	state: ServiceState,
	pinned: string,
	resetCommand: string,
): boolean {
	if (state.status === "transitional") {
		throw new Error(
			`The real-DB test container is "${state.state}", so it is neither reused nor started. ` +
				`It was not started by this run, so it is left alone. ${resetHint(resetCommand)}`,
		);
	}
	if (state.status !== "running") return false;
	if (state.image === pinned) return true;
	throw new Error(
		`The real-DB test container is running image "${state.image}", expected "${pinned}" (a sha256 ID usually means the tag was re-pulled). ` +
			`It was not started by this run, so it is left alone. ${resetHint(resetCommand)}`,
	);
}

/** The port could belong to another server (another Docker context, another local Postgres). */
function assertDedicatedServer(
	server: ServerInfo,
	port: number,
	config: ProvisionConfig,
): void {
	if (server.clusterName === config.clusterName) return;
	throw new Error(
		`The server on 127.0.0.1:${port} has cluster_name "${server.clusterName}", expected "${config.clusterName}": ` +
			`it is not the real-DB test server, so nothing is created or migrated on it. ${resetHint(config.resetCommand)}`,
	);
}

function resetHint(resetCommand: string): string {
	return `Reset the test service (from the repository root) with:\n  ${resetCommand}`;
}

/** Each step runs even if an earlier one fails; the lock is always released last. */
async function releaseOwned(
	{ runtime, admin, lock }: ProvisionDeps,
	databaseName: string,
	maintenanceUrl: string,
	owned: { startedContainer: boolean; createdDatabase: boolean },
): Promise<unknown[]> {
	const errors: unknown[] = [];
	const attempt = async (step: () => Promise<void> | void) => {
		try {
			await step();
		} catch (e) {
			errors.push(e);
		}
	};
	if (owned.createdDatabase) {
		await attempt(() => {
			assertSafeTestDatabaseName(databaseName, REALDB_GUARD_LABELS);
			return admin.dropDatabase(maintenanceUrl, databaseName);
		});
	}
	if (owned.startedContainer) await attempt(() => runtime.removeService());
	await attempt(() => lock.release());
	return errors;
}

/** The first error is the cause; any later ones come from cleanup. */
function combineErrors(errors: unknown[]): unknown {
	if (errors.length === 1) return errors[0];
	return new AggregateError(
		errors,
		`Real-DB provisioning or cleanup failed with ${errors.length} errors: ` +
			errors
				.map((e) => (e instanceof Error ? e.message : String(e)))
				.join(" | "),
		{ cause: errors[0] },
	);
}

function assertVersions(pinnedImage: string, actual: ServerInfo): void {
	const match = /:(\d+)-(\d+\.\d+)$/.exec(pinnedImage);
	if (!match) {
		throw new Error(
			`Cannot derive the expected PostgreSQL/PostGIS versions from image "${pinnedImage}".`,
		);
	}
	const [, pgMajor, postgis] = match;
	const postgisOk =
		actual.postgisVersion === postgis ||
		(actual.postgisVersion?.startsWith(`${postgis}.`) ?? false);
	if (actual.postgresMajor !== Number(pgMajor) || !postgisOk) {
		throw new Error(
			`Real-DB test server version mismatch for "${pinnedImage}": expected PostgreSQL ${pgMajor} with PostGIS ${postgis}, ` +
				`got PostgreSQL ${actual.postgresMajor} with PostGIS ${actual.postgisVersion ?? "(not available)"}.`,
		);
	}
}

function connectionUrl(
	config: ProvisionConfig,
	port: number,
	database: string,
): string {
	const user = encodeURIComponent(config.user);
	const password = encodeURIComponent(config.password);
	// Literal 127.0.0.1: on Windows `localhost` may resolve to ::1 first, but the port is IPv4-only.
	return `postgresql://${user}:${password}@127.0.0.1:${port}/${database}`;
}
