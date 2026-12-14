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

/** Where the PostgreSQL server comes from; the orchestrator keeps every database safeguard. */
export interface ServerSource {
	readonly kind: "docker" | "external";
	/** Appended to refusals of things this run did not create. */
	readonly recoveryHint: string;
	/** Fails fast, before the lock, when this source cannot be used. */
	assertAvailable(): Promise<void>;
	/** Reaches a server for the already-guarded name; records anything it starts so release() can undo exactly that. */
	obtain(databaseName: string): Promise<ObtainedServer>;
	/** Runs before the version check, so a wrong server is reported as such, not as a version mismatch. */
	verifyIdentity(server: ServerInfo): void;
	/** Undoes only what obtain() started. */
	release(): Promise<void>;
}

export interface ObtainedServer {
	maintenanceUrl: string;
	databaseUrl: string;
	/** Image reference whose tag gives the expected PostgreSQL major and PostGIS major.minor. */
	expectedImage: string;
	startedContainer: boolean;
}

export interface ProvisionConfig {
	databaseName: string;
	migrationsFolder: string;
	readyTimeoutMs: number;
}

export interface ProvisionDeps {
	source: ServerSource;
	admin: PostgresAdmin;
	lock: RunLock;
}

export interface ProvisionedRealDb {
	databaseUrl: string;
	serverKind: ServerSource["kind"];
	startedContainer: boolean;
	createdDatabase: boolean;
	teardown(): Promise<void>;
}

/** Labels for every name-guard refusal in this tier. */
export const REALDB_GUARD_LABELS = { operation: "real-DB test" };

export class RealDbJournalMismatchError extends Error {
	constructor(dbName: string, reason: string, recoveryHint: string) {
		super(
			`Test database "${dbName}" was migrated from a different checkout: ${reason}. ` +
				`It was not created by this run, so it is not dropped. ${recoveryHint}`,
		);
		this.name = "RealDbJournalMismatchError";
	}
}

/** Cleanup (on failure here, or via `teardown`) removes only what this run created. */
export async function provisionRealDb(
	config: ProvisionConfig,
	deps: ProvisionDeps,
): Promise<ProvisionedRealDb> {
	const { source, admin, lock } = deps;
	assertSafeTestDatabaseName(config.databaseName, REALDB_GUARD_LABELS);
	await source.assertAvailable();
	lock.acquire();

	const owned = { createdDatabase: false };
	let maintenanceUrl = "";
	const cleanup = () =>
		releaseOwned(deps, config.databaseName, maintenanceUrl, owned);

	try {
		const server = await source.obtain(config.databaseName);
		maintenanceUrl = server.maintenanceUrl;
		const { databaseUrl } = server;

		await admin.waitUntilReady(maintenanceUrl, config.readyTimeoutMs);
		const info = await admin.serverInfo(maintenanceUrl);
		source.verifyIdentity(info);
		assertVersions(server.expectedImage, info);

		if (await admin.databaseExists(maintenanceUrl, config.databaseName)) {
			const reason = await admin.journalMismatch(
				databaseUrl,
				config.migrationsFolder,
			);
			if (reason) {
				throw new RealDbJournalMismatchError(
					config.databaseName,
					reason,
					source.recoveryHint,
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
			serverKind: source.kind,
			startedContainer: server.startedContainer,
			createdDatabase: owned.createdDatabase,
			teardown: () =>
				(tearingDown ??= cleanup().then((errors) => {
					if (errors.length) throw combineErrors(errors);
				})),
		};
	} catch (error) {
		throw combineErrors([error, ...(await cleanup())]);
	}
}

/** Each step runs even if an earlier one fails; the lock is always released last. */
async function releaseOwned(
	{ source, admin, lock }: ProvisionDeps,
	databaseName: string,
	maintenanceUrl: string,
	owned: { createdDatabase: boolean },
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
	await attempt(() => source.release());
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

/** Vitest only gets the teardown if setup returns, so a later failure must release what was provisioned. */
export async function handOverOrTearDown<T>(
	db: { teardown(): Promise<void> },
	step: () => T | Promise<T>,
): Promise<T> {
	try {
		return await step();
	} catch (error) {
		try {
			await db.teardown();
		} catch (teardownError) {
			throw new AggregateError(
				[error, teardownError],
				"Real-DB setup failed after provisioning, and so did its cleanup: " +
					[error, teardownError]
						.map((e) => (e instanceof Error ? e.message : String(e)))
						.join(" | "),
				{ cause: error },
			);
		}
		throw error;
	}
}
