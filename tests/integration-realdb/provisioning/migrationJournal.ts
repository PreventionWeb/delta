import fs from "node:fs";
import path from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";

export interface LocalMigration {
	tag: string;
	hash: string;
	folderMillis: number;
}

/** A `__drizzle_migrations__` row; `createdAt` is the migration's journal `when`. */
export interface AppliedMigration {
	hash: string;
	createdAt: number;
}

export type JournalComparison =
	| { matches: true; pending: LocalMigration[] }
	| { matches: false; reason: string };

/** Hashes come from drizzle's own reader so they always match what `migrate()` records. */
export function readLocalMigrations(
	migrationsFolder: string,
): LocalMigration[] {
	const journal = JSON.parse(
		fs.readFileSync(
			path.join(migrationsFolder, "meta", "_journal.json"),
			"utf8",
		),
	) as { entries: { tag: string }[] };
	return readMigrationFiles({ migrationsFolder }).map((m, i) => ({
		tag: journal.entries[i].tag,
		hash: m.hash,
		folderMillis: m.folderMillis,
	}));
}

/**
 * Drizzle's migrator only compares the newest applied `created_at`, so the database's
 * rows (in applied order) must be an exact prefix of the local list or migrating is unsafe.
 */
export function compareMigrationJournal(
	applied: AppliedMigration[],
	local: LocalMigration[],
): JournalComparison {
	for (const [i, row] of applied.entries()) {
		const expected = local[i];
		if (expected && expected.folderMillis === row.createdAt) {
			if (expected.hash === row.hash) continue;
			return {
				matches: false,
				reason: `migration ${expected.tag} has a different hash in the database than in the checkout`,
			};
		}
		if (!expected || !local.some((m) => m.folderMillis === row.createdAt)) {
			return {
				matches: false,
				reason: `the database has a migration (created_at ${row.createdAt}, hash ${row.hash.slice(0, 12)}) that is not in the checked-out app/drizzle/migrations`,
			};
		}
		return {
			matches: false,
			reason: `checked-out migration ${expected.tag} is missing from the database although newer ones are applied`,
		};
	}
	const pending = local.slice(applied.length);
	// Drizzle compares against the largest applied created_at, not the last row.
	const newestApplied = Math.max(-Infinity, ...applied.map((r) => r.createdAt));
	const stale = pending.find((m) => m.folderMillis <= newestApplied);
	if (stale) {
		return {
			matches: false,
			reason: `pending migration ${stale.tag} is not newer than the newest applied one, so drizzle would skip it`,
		};
	}
	return { matches: true, pending };
}
