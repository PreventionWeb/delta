import { setTimeout as sleep } from "node:timers/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { assertSafeTestDatabaseName } from "../../helpers/testDatabaseGuard";
import {
	compareMigrationJournal,
	readLocalMigrations,
	type AppliedMigration,
} from "./migrationJournal";
import {
	REALDB_GUARD_LABELS,
	type PostgresAdmin,
	type ServerInfo,
} from "./provisionRealDb";

// Same journal as `yarn dbsync` (drizzle.config.ts); drizzle's default is drizzle.__drizzle_migrations.
const MIGRATIONS_SCHEMA = "public";
const MIGRATIONS_TABLE = "__drizzle_migrations__";

/** `pg`-backed admin operations; each call opens and closes its own connection. */
export class PgPostgresAdmin implements PostgresAdmin {
	async waitUntilReady(url: string, timeoutMs: number): Promise<void> {
		const deadline = Date.now() + timeoutMs;
		let delayMs = 250;
		let lastError: unknown;
		while (Date.now() < deadline) {
			try {
				await withClient(url, (c) => c.query("SELECT 1"));
				return;
			} catch (e) {
				lastError = e;
				await sleep(Math.min(delayMs, Math.max(0, deadline - Date.now())));
				delayMs = Math.min(delayMs * 2, 2000);
			}
		}
		throw new Error(
			`Real-DB test server did not accept connections within ${timeoutMs} ms. Last error: ${errorText(lastError)}`,
		);
	}

	async serverInfo(url: string): Promise<ServerInfo> {
		return withClient(url, async (c) => {
			const cluster = await c.query<{ cluster_name: string }>(
				"SHOW cluster_name",
			);
			const num = await c.query<{ server_version_num: string }>(
				"SHOW server_version_num",
			);
			const postgis = await c.query<{ default_version: string }>(
				"SELECT default_version FROM pg_available_extensions WHERE name = 'postgis'",
			);
			return {
				postgresMajor: Math.floor(
					Number(num.rows[0].server_version_num) / 10000,
				),
				postgisVersion: postgis.rows[0]?.default_version ?? null,
				clusterName: cluster.rows[0]?.cluster_name ?? "",
			};
		});
	}

	async databaseExists(url: string, name: string): Promise<boolean> {
		assertSafeTestDatabaseName(name, REALDB_GUARD_LABELS);
		return withClient(url, async (c) => {
			const r = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [
				name,
			]);
			return (r.rowCount ?? 0) > 0;
		});
	}

	async createDatabase(url: string, name: string): Promise<void> {
		assertSafeTestDatabaseName(name, REALDB_GUARD_LABELS);
		await withClient(url, (c) => c.query(`CREATE DATABASE "${name}"`));
	}

	/** WITH (FORCE) also ends stray sessions, e.g. the server's un-awaited translation import. */
	async dropDatabase(url: string, name: string): Promise<void> {
		assertSafeTestDatabaseName(name, REALDB_GUARD_LABELS);
		await withClient(url, (c) =>
			c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
		);
	}

	async journalMismatch(
		dbUrl: string,
		migrationsFolder: string,
	): Promise<string | null> {
		const applied = await withClient(dbUrl, readAppliedMigrations);
		const result = compareMigrationJournal(
			applied,
			readLocalMigrations(migrationsFolder),
		);
		return result.matches ? null : result.reason;
	}

	async migrate(dbUrl: string, migrationsFolder: string): Promise<void> {
		await withClient(dbUrl, (c) =>
			migrate(drizzle(c), {
				migrationsFolder,
				migrationsSchema: MIGRATIONS_SCHEMA,
				migrationsTable: MIGRATIONS_TABLE,
			}),
		);
	}
}

async function readAppliedMigrations(c: Client): Promise<AppliedMigration[]> {
	const table = `"${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}"`;
	const exists = await c.query<{ t: string | null }>(
		"SELECT to_regclass($1) AS t",
		[table],
	);
	if (!exists.rows[0].t) return [];
	// created_at is bigint, which pg returns as a string.
	const r = await c.query<{ hash: string; created_at: string }>(
		`SELECT hash, created_at FROM ${table} ORDER BY id`,
	);
	return r.rows.map((row) => ({
		hash: row.hash,
		createdAt: Number(row.created_at),
	}));
}

function withClient<T>(url: string, fn: (c: Client) => Promise<T>): Promise<T> {
	return withConnectedClient(
		new Client({ connectionString: url, connectionTimeoutMillis: 5000 }),
		fn,
	);
}

/** Connects `client`, runs `fn`, then closes it; exported as the unit-test seam. */
export async function withConnectedClient<T>(
	client: Client,
	fn: (c: Client) => Promise<T>,
): Promise<T> {
	// pg also fails the pending query; without a listener the 'error' event would crash the run.
	let socketError: unknown;
	client.on("error", (e) => {
		socketError = e;
	});
	// Outside the try per the round-1 review (feared end() hang; not reproduced on pg 8.18.0).
	await client.connect();
	let result: T;
	try {
		result = await fn(client);
	} catch (e) {
		// The original error is the useful one; a failed end() must not replace it.
		await client.end().catch(() => {});
		// pg's follow-up "not queryable" error would otherwise hide the root socket error.
		const addCause = socketError !== undefined && e !== socketError;
		if (addCause && e instanceof Error && e.cause === undefined) {
			e.cause = socketError;
		}
		throw e;
	}
	await client.end();
	return result;
}

function errorText(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}
