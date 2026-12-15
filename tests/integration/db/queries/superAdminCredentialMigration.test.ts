import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

function readSql(path: string) {
	return readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8");
}

const migration = readSql(
	"app/drizzle/migrations/20261209120000_disable_legacy_super_admin_password.sql",
);
const legacyUpgrade = readSql("scripts/dts_database/upgrade_database.sql");
const legacyPassword = "synthetic-legacy-password";
const rotatedPassword = "synthetic-rotated-password";

async function migrationWithSyntheticVerifier(db: PGlite) {
	const declaration =
		/legacy_password_verifier CONSTANT text := '\$2a\$\d{2}\$[./A-Za-z0-9]{53}';/g;
	const {
		rows: [result],
	} = await db.query<{ verifier: string }>(
		"SELECT public.crypt($1, public.gen_salt('bf', 4)) AS verifier",
		[legacyPassword],
	);
	if ([...migration.matchAll(declaration)].length !== 1 || !result) {
		throw new Error("Expected one fixed verifier to replace");
	}
	return migration.replace(
		declaration,
		() => `legacy_password_verifier CONSTANT text := '${result.verifier}';`,
	);
}

async function applyMigrations(db: PGlite, ...sources: string[]) {
	const migrations = sources.map((source, index) => ({
		sql: source.split("--> statement-breakpoint"),
		bps: true,
		folderMillis: index + 1,
		hash: createHash("sha256").update(source).digest("hex"),
	}));
	const { session } = drizzle(db, { schema: {} })._;
	await new PgDialect().migrate(migrations, session, {
		migrationsFolder: "",
		migrationsSchema: "public",
		migrationsTable: "__drizzle_migrations__",
	});
}

async function supplyPassword(db: PGlite, password: string) {
	await db.query(
		"SELECT pg_catalog.set_config('delta.legacy_super_admin_password', $1, false)",
		[password],
	);
}

describe("super-admin credential migration", () => {
	const db = new PGlite({ extensions: { pgcrypto } });

	beforeAll(async () => {
		await db.exec(`
			CREATE EXTENSION pgcrypto;
			CREATE TABLE public.super_admin_users (
				email text primary key,
				password text not null
			);
		`);
	});

	beforeEach(async () => {
		await db.exec(`
			DROP SCHEMA IF EXISTS delta_migrations CASCADE;
			DROP TABLE IF EXISTS public.__drizzle_migrations__;
			TRUNCATE public.super_admin_users;
			RESET delta.legacy_super_admin_password;
		`);
	});

	afterAll(async () => {
		await db.close();
	});

	it("creates the organization table without seeding a super admin after earlier migrations clear the search path", async () => {
		await applyMigrations(
			db,
			"SELECT pg_catalog.set_config('search_path', '', false);",
			readSql(
				"app/drizzle/migrations/20250909065957_populate_initial_super_admin_user.sql",
			),
			readSql("app/drizzle/migrations/20251125105439_organization_table.sql"),
			migration,
		);
		expect((await db.query("SELECT * FROM public.organization")).rows).toEqual(
			[],
		);
		expect(
			(await db.query("SELECT * FROM public.super_admin_users")).rows,
		).toEqual([]);
		expect(readSql("scripts/dts_database/dts_db_schema.sql")).not.toMatch(
			/(?:INSERT INTO|COPY)\s+public\.super_admin_users\b/i,
		);
	});

	it.each([
		{ account: "legacy", password: legacyPassword },
		{ account: "rotated", password: rotatedPassword },
	])(
		"rejects incorrect input and permits retry for a $account account",
		async ({ account, password }) => {
			const original = await db.query(
				`INSERT INTO public.super_admin_users (email, password)
			VALUES ('admin@example.test', public.crypt($1, public.gen_salt('bf', 4)))
			RETURNING email, password`,
				[password],
			);
			await supplyPassword(db, "synthetic-incorrect-password");
			await expect(applyMigrations(db, migration)).rejects.toMatchObject({
				cause: { message: expect.stringContaining("Incorrect former default") },
			});
			expect(
				(await db.query("SELECT * FROM public.super_admin_users")).rows,
			).toEqual(original.rows);
			expect(
				(await db.query("SELECT * FROM public.__drizzle_migrations__")).rows,
			).toEqual([]);
			expect(
				(
					await db.query(
						"SELECT to_regclass('delta_migrations.applied') IS NULL AS absent",
					)
				).rows,
			).toEqual([{ absent: true }]);

			await supplyPassword(db, legacyPassword);
			await applyMigrations(db, await migrationWithSyntheticVerifier(db));
			expect(
				(await db.query("SELECT * FROM public.super_admin_users")).rows,
			).toEqual(
				account === "legacy"
					? [{ email: "admin@example.test", password: "" }]
					: original.rows,
			);
			expect(
				(await db.query("SELECT * FROM public.__drizzle_migrations__")).rows,
			).toHaveLength(1);
			expect(
				(await db.query("SELECT name FROM delta_migrations.applied")).rows,
			).toEqual([{ name: "disable_legacy_super_admin_password" }]);
		},
	);

	it("disables legacy bcrypt passwords but preserves rotated and SSO-only accounts", async () => {
		const inserted = await db.query<{ password: string }>(
			`INSERT INTO public.super_admin_users (email, password) VALUES
				('rotated@example.test', crypt('synthetic-rotated-password', gen_salt('bf', 4)))
			RETURNING password`,
		);
		await db.query(
			`INSERT INTO public.super_admin_users (email, password) VALUES
				('legacy@example.test', crypt($1, gen_salt('bf', 4))),
				('other@example.test', '$2b$' || substr(crypt($1, gen_salt('bf', 4)), 5)),
				('sso@example.test', '')`,
			[legacyPassword],
		);

		await supplyPassword(db, legacyPassword);
		await db.exec(await migrationWithSyntheticVerifier(db));
		await db.exec("RESET delta.legacy_super_admin_password");
		await db.exec(migration);

		const result = await db.query(
			"SELECT email, password FROM public.super_admin_users ORDER BY email",
		);
		expect(result.rows).toEqual([
			{ email: "legacy@example.test", password: "" },
			{ email: "other@example.test", password: "" },
			{
				email: "rotated@example.test",
				password: inserted.rows[0].password,
			},
			{ email: "sso@example.test", password: "" },
		]);
	});

	it("blocks the first upgrade without operator input when password accounts exist", async () => {
		await db.query(
			`INSERT INTO public.super_admin_users (email, password)
			VALUES ('legacy@example.test', crypt($1, gen_salt('bf', 4)))`,
			[legacyPassword],
		);
		await expect(db.exec(migration)).rejects.toThrow("requires operator input");
	});

	it("records completion without input for an SSO-only account", async () => {
		await db.exec(
			"INSERT INTO public.super_admin_users VALUES ('sso@example.test', '')",
		);
		await applyMigrations(db, migration);
		expect(
			(await db.query("SELECT * FROM public.super_admin_users")).rows,
		).toEqual([{ email: "sso@example.test", password: "" }]);
		expect(
			(await db.query("SELECT name FROM delta_migrations.applied")).rows,
		).toEqual([{ name: "disable_legacy_super_admin_password" }]);
	});

	it("applies the same remediation in the binary upgrade", () => {
		expect(legacyUpgrade).toContain(
			"\\ir 20261209120000_disable_legacy_super_admin_password.sql",
		);
	});
});
