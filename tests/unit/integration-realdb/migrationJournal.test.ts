import path from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { describe, expect, it } from "vitest";
import {
	compareMigrationJournal,
	readLocalMigrations,
	type AppliedMigration,
	type LocalMigration,
} from "../../integration-realdb/provisioning/migrationJournal";

const local: LocalMigration[] = [
	{ tag: "0001_a", hash: "h1", folderMillis: 1000 },
	{ tag: "0002_b", hash: "h2", folderMillis: 2000 },
	{ tag: "0003_c", hash: "h3", folderMillis: 3000 },
];

const applied = (...entries: LocalMigration[]): AppliedMigration[] =>
	entries.map((m) => ({ hash: m.hash, createdAt: m.folderMillis }));

describe("compareMigrationJournal", () => {
	it("treats an empty database journal as a match with everything pending", () => {
		expect(compareMigrationJournal([], local)).toEqual({
			matches: true,
			pending: local,
		});
	});

	it("treats an in-order prefix as a match and reports the rest as pending", () => {
		expect(compareMigrationJournal(applied(local[0], local[1]), local)).toEqual(
			{
				matches: true,
				pending: [local[2]],
			},
		);
	});

	it("treats an identical journal as a match with nothing pending", () => {
		expect(compareMigrationJournal(applied(...local), local)).toEqual({
			matches: true,
			pending: [],
		});
	});

	it("refuses a database row absent from the checkout, naming it", () => {
		const result = compareMigrationJournal(
			[...applied(...local), { hash: "h9", createdAt: 9000 }],
			local,
		);

		expect(result.matches).toBe(false);
		expect(!result.matches && result.reason).toMatch(/9000/);
		expect(!result.matches && result.reason).toMatch(/not in the checked-out/i);
	});

	it("refuses a journal longer than the checkout even when its extra row repeats a local one", () => {
		const result = compareMigrationJournal(applied(...local, local[2]), local);

		expect(result.matches).toBe(false);
		expect(!result.matches && result.reason).toMatch(/not in the checked-out/i);
	});

	it("refuses a local migration older than the database's newest row but missing from it", () => {
		const result = compareMigrationJournal(applied(local[0], local[2]), local);

		expect(result.matches).toBe(false);
		expect(!result.matches && result.reason).toMatch(/0002_b/);
		expect(!result.matches && result.reason).toMatch(
			/missing from the database/i,
		);
	});

	it("refuses a prefix whose pending migration is not newer than the newest applied one", () => {
		const outOfOrder: LocalMigration[] = [local[0], local[2], local[1]];

		const result = compareMigrationJournal(
			applied(local[0], local[2]),
			outOfOrder,
		);

		expect(result.matches).toBe(false);
		expect(!result.matches && result.reason).toMatch(/0002_b.*skip/);
	});

	it("compares pending migrations with the largest applied created_at, not the last applied row", () => {
		const a = { tag: "a", hash: "ha", folderMillis: 1000 };
		const c = { tag: "c", hash: "hc", folderMillis: 3000 };
		const b = { tag: "b", hash: "hb", folderMillis: 2000 };
		const d = { tag: "d", hash: "hd", folderMillis: 2500 };

		const result = compareMigrationJournal(applied(a, c, b), [a, c, b, d]);

		expect(result.matches).toBe(false);
		expect(!result.matches && result.reason).toMatch(
			/pending migration d .*skip/,
		);
	});

	it("refuses a hash difference for the same created_at, naming the migration", () => {
		const result = compareMigrationJournal(
			[...applied(local[0]), { hash: "changed", createdAt: 2000 }],
			local,
		);

		expect(result.matches).toBe(false);
		expect(!result.matches && result.reason).toMatch(/0002_b/);
		expect(!result.matches && result.reason).toMatch(/hash/i);
	});
});

describe("readLocalMigrations", () => {
	it("matches drizzle's own readMigrationFiles for the real migrations folder", () => {
		const migrationsFolder = path.resolve(
			__dirname,
			"..",
			"..",
			"..",
			"app",
			"drizzle",
			"migrations",
		);

		const ours = readLocalMigrations(migrationsFolder);
		const drizzles = readMigrationFiles({ migrationsFolder });

		expect(ours.length).toBeGreaterThan(0);
		expect(ours.map((m) => [m.hash, m.folderMillis])).toEqual(
			drizzles.map((m) => [m.hash, m.folderMillis]),
		);
		expect(ours.every((m) => /^\d{14}_/.test(m.tag))).toBe(true);
	});
});
