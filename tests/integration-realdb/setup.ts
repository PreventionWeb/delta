import { afterAll, beforeAll, inject, vi } from "vitest";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "~/drizzle/schema";
import { initCookieStorage } from "~/utils/session";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "..", "..", ".env.test") });

// Unconditional: neither the shell nor .env.test may route this tier to another database.
const realDbDatabaseUrl = inject("realDbDatabaseUrl");
if (!realDbDatabaseUrl) {
	throw new Error(
		"realDbDatabaseUrl was not provided — is globalSetup registered in vitest.integration-realdb.config.ts?",
	);
}
process.env.DATABASE_URL = realDbDatabaseUrl;

let pool: Pool | null = null;

let _dr: ReturnType<typeof drizzle<typeof schema>> | null = null;

vi.mock("~/db.server", async (importOriginal) => {
	const original = await importOriginal<any>();
	return {
		...original,
		get dr() {
			return _dr;
		},
	};
});

export { _dr as dr };

beforeAll(async () => {
	pool = new Pool({ connectionString: realDbDatabaseUrl });
	_dr = drizzle(pool, { schema });

	globalThis.createTranslationGetter = (_lang: string) => {
		return (params: { code: string }) => ({ msg: params.code });
	};

	initCookieStorage();
});

afterAll(async () => {
	if (pool) {
		await pool.end();
	}
});
