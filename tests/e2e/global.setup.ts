import { test as setup } from "@playwright/test";
import { Client } from "pg";
import path from "path";
import { fileURLToPath } from "url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import {
	clearDbCreatedMarker,
	resolvePlaywrightDatabaseConfig,
	writeDbCreatedMarker,
} from "./helpers/e2eDbGuard";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

setup("create new database", async ({}) => {
	console.log("creating new database...");

	clearDbCreatedMarker();
	const cfg = resolvePlaywrightDatabaseConfig(process.env);

	const client = new Client({
		host: cfg.host,
		port: cfg.port,
		user: cfg.user,
		password: cfg.password,
		database: "postgres",
	});

	try {
		await client.connect();
		try {
			await client.query(`DROP DATABASE IF EXISTS "${cfg.dbName}"`);
			await client.query(`CREATE DATABASE "${cfg.dbName}"`);
			writeDbCreatedMarker(cfg.dbName);
		} finally {
			await client.end();
		}

		console.log(`✓ Database '${cfg.dbName}' created successfully`);

		const testDbClient = new Client({
			connectionString: cfg.databaseUrl,
		});

		await testDbClient.connect();
		try {
			console.log("Running Drizzle migrations...");

			const migrationsFolder = path.resolve(
				__dirname,
				"..",
				"..",
				"app",
				"drizzle",
				"migrations",
			);

			const db = drizzle(testDbClient);
			await migrate(db, { migrationsFolder });

			console.log("✓ Drizzle migrations completed successfully");
		} finally {
			await testDbClient.end();
		}
	} catch (error) {
		console.error("Error setting up database:", error);
		throw error;
	}
});

// A cold Vite cache re-bundles dependencies on the first page load and reloads it; do that here.
setup("warm up the dev server", async ({ page }) => {
	// A cold first load can outlast the 60 s default, and that reload can abort it (ERR_ABORTED).
	setup.setTimeout(180_000);
	for (let attempt = 1; ; attempt++) {
		try {
			await page.goto("/en/user/login");
			break;
		} catch (err) {
			if (attempt === 3 || !String(err).includes("ERR_ABORTED")) throw err;
		}
	}
	await page.waitForLoadState("networkidle");
});
