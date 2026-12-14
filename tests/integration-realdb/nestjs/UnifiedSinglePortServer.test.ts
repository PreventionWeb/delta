import "reflect-metadata";

import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createUnifiedServer } from "../../../server";

type UnifiedServer = Awaited<ReturnType<typeof createUnifiedServer>>;
// The repo's express.d.ts shim types listen(); node:http's Server does not match it.
type Server = ReturnType<UnifiedServer["app"]["listen"]>;

describe("Unified single-port server", () => {
	let server: UnifiedServer;
	let httpServer: Server | undefined;
	let request: ReturnType<typeof supertest>;

	// 300 s: boot plus warm-up took 25 s alone but up to 180 s inside a full run (cause not yet known).
	beforeAll(async () => {
		server = await createUnifiedServer();
		httpServer = await new Promise<Server>((resolve) => {
			const listener = server.app.listen(0, () => resolve(listener));
		});
		request = supertest(server.app);
		// Warm-up: the cold Vite SSR compile and a fresh DB's translation import happen here, not in a test.
		await request.get("/");
	}, 300_000);

	it("keeps the provisioned DATABASE_URL after the app's Vite plugin loads env files", () => {
		expect(process.env.DATABASE_URL).toBe(inject("realDbDatabaseUrl"));
	});

	afterAll(async () => {
		await httpServer?.close();
		await server?.nestApp.close();
	});

	it("keeps health and readiness endpoints on the unified server", async () => {
		const health = await request.get("/healthz");
		expect(health.status).toBe(200);
		expect(health.body.status).toBe("healthy");

		const ready = await request.get("/readyz");
		expect(ready.status).toBe(200);
		expect(ready.body.status).toBe("ready");
	});

	it("routes API requests through NestJS and not React Router", async () => {
		const canonicalDocs = await request.get("/api/v2/docs");
		expect(canonicalDocs.status).toBe(200);
		expect(canonicalDocs.headers["content-type"]).toMatch(/html|text/);

		const aliasDocs = await request.get("/api/docs");
		expect(aliasDocs.status).toBe(308);
		expect(aliasDocs.headers.location).toBe("/api/v2/docs");
	});

	// Runs against the server beforeAll already warmed.
	it("allows non-API requests to fall through to the React Router catch-all", async () => {
		const home = await request.get("/");
		expect(home.status).toBe(200);
		expect(home.headers["content-type"]).toMatch(/html|text/);
		expect(home.text).toContain("DELTA Resilience");

		const deepLink = await request.get("/en/disaster-record");
		expect(deepLink.status).toBeLessThan(500);
	});
});
