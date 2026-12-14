export const SAFE_IDENTIFIER_RE = /^[a-zA-Z0-9_]+$/;
export const TEST_DB_SUFFIX_RE = /_(test|e2e|playwright)$/;

export interface TestDatabaseGuardLabels {
	/** Names the caller in the refusal message, e.g. "E2E". */
	operation: string;
	/** Where the name came from, e.g. "PLAYWRIGHT_DATABASE_URL". */
	source?: string;
}

/** Call before building any SQL that names the database. */
export function assertSafeTestDatabaseName(
	dbName: string,
	labels: TestDatabaseGuardLabels = { operation: "test-database" },
): void {
	if (!dbName || !SAFE_IDENTIFIER_RE.test(dbName)) {
		const where = labels.source ? ` in ${labels.source}` : "";
		throw new Error(`Invalid database identifier "${dbName}"${where}.`);
	}

	if (!TEST_DB_SUFFIX_RE.test(dbName)) {
		const where = labels.source ? ` in ${labels.source}` : "";
		throw new Error(
			`Refusing destructive ${labels.operation} operation on non-test database "${dbName}"${where}. Database name must end with _test, _e2e, or _playwright.`,
		);
	}
}
