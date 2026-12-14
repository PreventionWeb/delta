import { describe, expect, inject, it } from "vitest";

// setup.ts's override is the only thing keeping workers off a shell or .env database.
describe("real-DB tier DATABASE_URL", () => {
	it("is the provisioned loopback test database in every worker", () => {
		const url = inject("realDbDatabaseUrl");

		expect(process.env.DATABASE_URL).toBe(url);
		expect(url).toMatch(
			/^postgresql:\/\/postgres:postgres@127\.0\.0\.1:\d+\/delta_realdb_test$/,
		);
	});
});
