import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "pg-connection-string";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	readDotenvFiles,
	REALDB_DOTENV_FILES,
	selectServerSource,
} from "../../integration-realdb/provisioning/serverSourceSelection";

const URL_VALUE =
	"postgresql://ci:file-s3cret@db.example.org:5432/ci_42_test?sslmode=disable";
const DOTENV_FILES = [".env", ".env.local", ".env.test", ".env.test.local"];

function noFiles() {
	return DOTENV_FILES.map((path) => ({ path, content: null }));
}

function withFile(path: string, content: string) {
	return noFiles().map((f) => (f.path === path ? { path, content } : f));
}

describe("selectServerSource", () => {
	it("Variable set in the shell selects external mode without Docker (selection part)", () => {
		const selection = selectServerSource({
			env: { REALDB_TEST_DATABASE_URL: URL_VALUE },
			envFiles: noFiles(),
		});

		expect(selection.kind).toBe("external");
		if (selection.kind !== "external") return;
		expect(selection.target.databaseName).toBe("ci_42_test");
		expect(selection.target.databaseUrl).toBe(URL_VALUE);
	});

	it.each([
		["unset", undefined],
		["empty", ""],
		["whitespace-only", "   "],
	])("Unset or empty variable keeps Docker mode (%s)", (_label, value) => {
		expect(
			selectServerSource({
				env: { REALDB_TEST_DATABASE_URL: value },
				envFiles: noFiles(),
			}),
		).toEqual({ kind: "docker" });
	});

	it.each(DOTENV_FILES)(
		"Variable defined in a dotenv file (%s) fails fast, naming the file",
		(file) => {
			const content = `PORT="3000"\nREALDB_TEST_DATABASE_URL="${URL_VALUE}"\n`;

			const run = () =>
				selectServerSource({ env: {}, envFiles: withFile(file, content) });

			expect(run).toThrow(`"${file}"`);
			expect(run).toThrow(/shell or CI/);
			expect(run).not.toThrow(/file-s3cret/);
		},
	);

	it("Variable defined in a dotenv file fails fast even when the shell also sets it", () => {
		expect(() =>
			selectServerSource({
				env: { REALDB_TEST_DATABASE_URL: URL_VALUE },
				envFiles: withFile(
					".env.test",
					`REALDB_TEST_DATABASE_URL=${URL_VALUE}`,
				),
			}),
		).toThrow('".env.test"');
	});

	it.each(["realdb_test_database_url", "Realdb_Test_Database_Url"])(
		"Variable defined in a dotenv file fails fast whatever the key's letter case (%s)",
		(key) => {
			expect(() =>
				selectServerSource({
					env: {},
					envFiles: withFile(".env", `${key}=${URL_VALUE}\n`),
				}),
			).toThrow('".env"');
		},
	);

	it("Variable defined in a dotenv file with an empty value still fails fast", () => {
		expect(() =>
			selectServerSource({
				env: {},
				envFiles: withFile(".env", "REALDB_TEST_DATABASE_URL=\n"),
			}),
		).toThrow('".env"');
	});

	it("does not refuse a comment line that only mentions the variable", () => {
		const content =
			"# To use an existing server, export REALDB_TEST_DATABASE_URL in the shell.\nPORT=3000\n";

		expect(
			selectServerSource({ env: {}, envFiles: withFile(".env.test", content) }),
		).toEqual({ kind: "docker" });
	});

	it("DELTA_REALDB_TEST_PORT has no effect in external mode", () => {
		const selection = selectServerSource({
			env: {
				REALDB_TEST_DATABASE_URL: URL_VALUE,
				DELTA_REALDB_TEST_PORT: "45433",
			},
			envFiles: noFiles(),
		});

		if (selection.kind !== "external") throw new Error("expected external");
		expect(selection.target.databaseUrl).toBe(URL_VALUE);
		expect(parse(selection.target.maintenanceUrl).port).toBe("5432");
	});

	it("checks exactly the four dotenv files Vite loads for mode test", () => {
		expect([...REALDB_DOTENV_FILES]).toEqual(DOTENV_FILES);
	});

	it("ignores absent dotenv files", () => {
		expect(selectServerSource({ env: {}, envFiles: noFiles() })).toEqual({
			kind: "docker",
		});
	});

	it("Unusable URL: refuses a shell value with surrounding whitespace instead of trimming it", () => {
		expect(() =>
			selectServerSource({
				env: { REALDB_TEST_DATABASE_URL: `${URL_VALUE} ` },
				envFiles: noFiles(),
			}),
		).toThrow(/REALDB_TEST_DATABASE_URL has leading or trailing whitespace/);
	});

	it("rejects an unusable shell URL before choosing a mode", () => {
		expect(() =>
			selectServerSource({
				env: { REALDB_TEST_DATABASE_URL: "mysql://u:p@h/x_test" },
				envFiles: noFiles(),
			}),
		).toThrow(/REALDB_TEST_DATABASE_URL/);
	});
});

describe("readDotenvFiles", () => {
	let root: string;

	beforeEach(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), "delta-dotenv-files-test-"));
	});

	afterEach(() => {
		fs.rmSync(root, { recursive: true, force: true });
	});

	it("returns a file's content and null for a missing path", () => {
		fs.writeFileSync(path.join(root, ".env"), "PORT=3000\n");

		expect(readDotenvFiles(root, [".env", ".env.local"])).toEqual([
			{ path: ".env", content: "PORT=3000\n" },
			{ path: ".env.local", content: null },
		]);
	});

	it("treats a path that is a directory as absent, as Vite does", () => {
		fs.mkdirSync(path.join(root, ".env.local"));

		expect(readDotenvFiles(root, [".env.local"])).toEqual([
			{ path: ".env.local", content: null },
		]);
	});
});
