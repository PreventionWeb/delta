import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

function readSql(path: string) {
	return readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8");
}

const migration = readSql(
	"app/drizzle/migrations/20261209120000_disable_legacy_super_admin_password.sql",
);
const legacyUpgrade = readSql("scripts/dts_database/upgrade_database.sql");
const legacyPassword = "synthetic-legacy-password";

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
			TRUNCATE public.super_admin_users;
			RESET delta.legacy_super_admin_password;
		`);
	});

	afterAll(async () => {
		await db.close();
	});

	it("does not create a super admin on a fresh installation", async () => {
		await db.exec(
			readSql(
				"app/drizzle/migrations/20250909065957_populate_initial_super_admin_user.sql",
			),
		);
		await db.exec(migration);
		expect(
			(await db.query("SELECT * FROM public.super_admin_users")).rows,
		).toEqual([]);
		expect(readSql("scripts/dts_database/dts_db_schema.sql")).not.toMatch(
			/(?:INSERT INTO|COPY)\s+public\.super_admin_users\b/i,
		);
	});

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

		await db.query(
			"SELECT set_config('delta.legacy_super_admin_password', $1, false)",
			[legacyPassword],
		);
		await db.exec(migration);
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

	it("applies the same remediation in the binary upgrade", () => {
		expect(legacyUpgrade).toContain(
			"\\ir 20261209120000_disable_legacy_super_admin_password.sql",
		);
	});
});
