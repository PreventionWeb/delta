import { describe, expect, it } from "vitest";
import {
	assertSafeTestDatabaseName,
	SAFE_IDENTIFIER_RE,
	TEST_DB_SUFFIX_RE,
} from "../../helpers/testDatabaseGuard";

describe("assertSafeTestDatabaseName", () => {
	it.each(["delta_realdb_test", "delta_e2e", "x_playwright"])(
		"accepts the test database name %s",
		(dbName) => {
			expect(() => assertSafeTestDatabaseName(dbName)).not.toThrow();
		},
	);

	it("refuses a non-test database such as dts_development", () => {
		expect(() => assertSafeTestDatabaseName("dts_development")).toThrow(
			/refusing .*non-test database "dts_development"/i,
		);
	});

	it.each(["delta_test; DROP DATABASE x--", ""])(
		"rejects the unsafe identifier %j before the suffix check",
		(dbName) => {
			expect(() => assertSafeTestDatabaseName(dbName)).toThrow(
				/invalid database identifier/i,
			);
		},
	);

	it("names the operation and the source in its messages when labels are given", () => {
		const labels = { operation: "E2E", source: "PLAYWRIGHT_DATABASE_URL" };
		expect(() => assertSafeTestDatabaseName("bad-name", labels)).toThrow(
			'Invalid database identifier "bad-name" in PLAYWRIGHT_DATABASE_URL.',
		);
		expect(() => assertSafeTestDatabaseName("delta", labels)).toThrow(
			'Refusing destructive E2E operation on non-test database "delta" in PLAYWRIGHT_DATABASE_URL. Database name must end with _test, _e2e, or _playwright.',
		);
	});

	it("exports the identifier and suffix patterns", () => {
		expect(SAFE_IDENTIFIER_RE.test("delta_test")).toBe(true);
		expect(SAFE_IDENTIFIER_RE.test("delta-test")).toBe(false);
		expect(TEST_DB_SUFFIX_RE.test("delta_test")).toBe(true);
		expect(TEST_DB_SUFFIX_RE.test("delta_testing")).toBe(false);
	});
});
