import { createRequire } from "node:module";
import path from "node:path";
import { inspect } from "node:util";
import { parse } from "pg-connection-string";
import { describe, expect, it } from "vitest";
import {
	describeConnectionTarget,
	ExternalServerSource,
	parseExternalDatabaseUrl,
} from "../../integration-realdb/provisioning/externalServerSource";

const PASSWORD = "s3cr3t-pw";
const QUERY_PASSWORD = "qp-s3cr3t";
/** Identifier-shaped, so only a structural check keeps it out of messages. */
const IDENT_SECRET = "SEKRETzz";

/** An unencoded / then ? or # moves part of the password into the path. */
const DISPLACED: [string, string][] = [
	["/ then ? after digits", `postgresql://u:2024/${IDENT_SECRET}?x@h/x_test`],
	["/ then #", `postgresql://u:/${IDENT_SECRET}#x@h:5432/x_test`],
	["/ in the user, then ?", `postgresql://u/${IDENT_SECRET}?@h/x_test`],
	["/ then ? with =", `postgresql://u:/${IDENT_SECRET}?a=@h/x_test`],
	["an earlier @", `postgresql://u:a@b/${IDENT_SECRET}?x@h/x_test`],
	["a _test-shaped part", `postgresql://u:/${IDENT_SECRET}_test#x@h/x_test`],
];

function errorOf(fn: () => unknown): Error {
	try {
		fn();
	} catch (e) {
		if (e instanceof Error) return e;
		throw new Error(`threw a non-Error: ${String(e)}`);
	}
	throw new Error("expected a throw");
}

/** The whole error, including any `cause` or `input` property, must be free of secrets. */
function expectNoSecret(err: Error, ...secrets: string[]) {
	const dump = `${err.message}\n${inspect(err, { depth: 10 })}`;
	for (const secret of secrets) expect(dump).not.toContain(secret);
}

describe("parseExternalDatabaseUrl", () => {
	describe("Unusable URL", () => {
		it.each([
			["unparseable text", `not a url ${PASSWORD}`],
			["the pg dummy-host form", `postgresql://user:${PASSWORD}@/delta_test`],
			[
				"a socket: scheme",
				`socket://user:${PASSWORD}@/var/run/postgresql?db=x_test`,
			],
			["a mysql: scheme", `mysql://user:${PASSWORD}@127.0.0.1:3306/x_test`],
			[
				"a libpq key/value string",
				`host=localhost dbname=x_test password=${PASSWORD}`,
			],
			[
				"a leading-slash socket string",
				`/var/run/postgresql x_test ${PASSWORD}`,
			],
			["no database path", `postgresql://user:${PASSWORD}@127.0.0.1:45432`],
			[
				"an empty database path",
				`postgresql://user:${PASSWORD}@127.0.0.1:45432/`,
			],
			[
				"a database only in the query",
				`postgresql://user:${PASSWORD}@127.0.0.1:45432?database=x_test`,
			],
			[
				"a password with an unencoded / after the colon",
				`postgresql://u:/${PASSWORD}@h:5432/delta_test`,
			],
			[
				"a password with an unencoded / after digits",
				`postgresql://u:2024/${PASSWORD}@h/delta_test`,
			],
			["leading whitespace", ` postgresql://u:${PASSWORD}@h:5432/x_test`],
			["trailing whitespace", `postgresql://u:${PASSWORD}@h:5432/x_test `],
			["a trailing newline", `postgresql://u:${PASSWORD}@h:5432/x_test\n`],
			...DISPLACED,
		])(
			"Unusable URL (%s) names the variable and the accepted form, without the password or URL",
			(_label, url) => {
				const err = errorOf(() => parseExternalDatabaseUrl(url));

				expect(err.message).toContain("REALDB_TEST_DATABASE_URL");
				expect(err.message).toContain("postgresql://");
				expectNoSecret(err, PASSWORD, IDENT_SECRET, url);
			},
		);
	});

	it("Non-test database name in the URL is rejected (dts_development)", () => {
		const url = `postgresql://dev:${PASSWORD}@127.0.0.1:45432/dts_development`;

		const err = errorOf(() => parseExternalDatabaseUrl(url));

		expect(err.message).toMatch(
			/non-test database "dts_development" in REALDB_TEST_DATABASE_URL/,
		);
		expectNoSecret(err, PASSWORD);
	});

	it("A query parameter cannot redirect the guarded name (database=dts_development in the query)", () => {
		const url = `postgresql://u:${PASSWORD}@127.0.0.1:45432/delta_test?database=dts_development`;

		const target = parseExternalDatabaseUrl(url);

		expect(target.databaseName).toBe("delta_test");
		expect(parse(target.databaseUrl).database).toBe("delta_test");
		expect(parse(target.maintenanceUrl).database).toBe("postgres");
	});

	it("Unix-socket URL is accepted, and the maintenance URL keeps host=", () => {
		const url =
			"postgresql://user1@localhost/delta_test?host=/var/run/postgresql";

		const target = parseExternalDatabaseUrl(url);

		expect(target.databaseName).toBe("delta_test");
		expect(target.databaseUrl).toBe(url);
		const maintenance = parse(target.maintenanceUrl);
		expect(maintenance.host).toBe("/var/run/postgresql");
		expect(maintenance.user).toBe("user1");
		expect(maintenance.database).toBe("postgres");
		expect(target.displayTarget).toContain("/var/run/postgresql");
	});

	it("keeps host, port, user, password and every query parameter in the maintenance URL, changing only the database", () => {
		const url = `postgresql://app%40corp:${PASSWORD}@db.example.org:6543/ci_42_test?sslmode=disable&application_name=realdb&options=-c%20statement_timeout%3D0`;

		const target = parseExternalDatabaseUrl(url);

		const original = parse(url);
		const maintenance = parse(target.maintenanceUrl);
		expect(maintenance).toEqual({ ...original, database: "postgres" });
		expect(target.databaseUrl).toBe(url);
		expect(target.databaseName).toBe("ci_42_test");
	});

	it.each([
		[
			"a raw space next to a %3A escape in the password",
			"u:pa ss%3Ax@h:5432/delta_test",
		],
		[
			"a raw space next to %-escapes in the options",
			"u:opt-s3cret@h:5432/delta_test?options=-c%20x%3Dy z",
		],
	])(
		"Maintenance connection keeps the URL's credentials and options: refuses %s",
		(_label, rest) => {
			const err = errorOf(() =>
				parseExternalDatabaseUrl(`postgresql://${rest}`),
			);

			expect(err.message).toMatch(
				/REALDB_TEST_DATABASE_URL .*postgres maintenance database/,
			);
			expectNoSecret(err, "pa ss", "pa%20ss", "opt-s3cret");
		},
	);

	it("reports an unreadable SSL file named in the URL as such, not as an unparseable URL", () => {
		const missing = path.join(__dirname, "no-such-dir", "root.crt");

		const err = errorOf(() =>
			parseExternalDatabaseUrl(
				`postgresql://u:${PASSWORD}@h:5432/x_test?sslrootcert=${missing}`,
			),
		);

		expect(err.message).toMatch(/sslrootcert, sslcert or sslkey.*ENOENT/);
		expect(err.message).not.toMatch(/could not be parsed/);
		expectNoSecret(err, PASSWORD);
	});

	it("guards with the same pg-connection-string copy that pg itself resolves", () => {
		const fromRoot = createRequire(__filename).resolve("pg-connection-string");
		const pgDir = path.dirname(createRequire(__filename).resolve("pg"));
		const fromPg = createRequire(path.join(pgDir, "index.js")).resolve(
			"pg-connection-string",
		);

		expect(fromPg).toBe(fromRoot);
	});

	it("accepts the postgres: scheme as well as postgresql:", () => {
		const target = parseExternalDatabaseUrl(
			"postgres://u:p@127.0.0.1:45432/delta_realdb_test",
		);
		expect(target.databaseName).toBe("delta_realdb_test");
	});
});

describe("describeConnectionTarget", () => {
	it("Startup log line with a password in the URL shows host, port and database only", () => {
		const url = `postgresql://u:${PASSWORD}@db.example.org:6543/delta_test?password=${QUERY_PASSWORD}&sslmode=disable`;

		const shown = describeConnectionTarget(url);

		expect(shown).toBe("db.example.org:6543/delta_test");
		expect(shown).not.toContain(PASSWORD);
		expect(shown).not.toContain(QUERY_PASSWORD);
		expect(shown).not.toContain("?");
	});

	it("shows the Docker-mode loopback target the same way", () => {
		expect(
			describeConnectionTarget(
				"postgresql://postgres:postgres@127.0.0.1:45432/delta_realdb_test",
			),
		).toBe("127.0.0.1:45432/delta_realdb_test");
	});
});

describe("Failure message for an unusable or refused URL", () => {
	it.each([
		["refused by the name guard", `postgresql://u:${PASSWORD}@h:1/prod_db`],
		["with an invalid identifier", `postgresql://u:${PASSWORD}@h:1/x-y_test`],
		["unusable", `postgresql://u:${PASSWORD}@/x_test`],
		[
			"with an unencoded / in the password",
			`postgresql://u:/${PASSWORD}@h/x_test`,
		],
		["with a query password", `postgresql://u@h:1/prod?password=${PASSWORD}`],
		...DISPLACED,
	])(
		"Failure message for an unusable or refused URL (%s) never contains the password",
		(_l, url) => {
			expectNoSecret(
				errorOf(() => parseExternalDatabaseUrl(url)),
				PASSWORD,
				IDENT_SECRET,
			);
		},
	);
});

describe("ExternalServerSource", () => {
	const url = `postgresql://u:${PASSWORD}@127.0.0.1:45432/delta_realdb_test`;
	const target = parseExternalDatabaseUrl(url);

	it("obtains the URL's server with the compose-pinned image and starts nothing", async () => {
		const source = new ExternalServerSource(
			target,
			() => "postgis/postgis:17-3.5",
		);

		await expect(source.obtain("delta_realdb_test")).resolves.toEqual({
			maintenanceUrl: target.maintenanceUrl,
			databaseUrl: url,
			expectedImage: "postgis/postgis:17-3.5",
			startedContainer: false,
		});
		expect(source.kind).toBe("external");
	});

	it("refuses a guarded name that differs from the URL's database", async () => {
		const source = new ExternalServerSource(target, () => "img:17-3.5");

		await expect(source.obtain("other_test")).rejects.toThrow(
			/"other_test"[\s\S]*"delta_realdb_test"/,
		);
	});

	it("gives a recovery hint with no Docker command", () => {
		const source = new ExternalServerSource(target, () => "img:17-3.5");

		expect(source.recoveryHint).toMatch(/drop/i);
		expect(source.recoveryHint).toContain("REALDB_TEST_DATABASE_URL");
		expect(source.recoveryHint).not.toMatch(/docker/i);
	});
});
