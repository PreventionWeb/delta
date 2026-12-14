import path from "node:path";
import type { TestProject } from "vitest/node";
import {
	DockerComposeRuntime,
	REALDB_CLUSTER_NAME,
	REALDB_RESET_COMMAND,
	REPO_ROOT,
} from "./provisioning/dockerComposeRuntime";
import { PgPostgresAdmin } from "./provisioning/postgresAdmin";
import { provisionRealDb } from "./provisioning/provisionRealDb";
import { FileRunLock } from "./provisioning/runLock";

declare module "vitest" {
	export interface ProvidedContext {
		realDbDatabaseUrl: string;
	}
}

/** Runs once per Vitest run, in the main process; the returned teardown runs after all files. */
export default async function setup(project: TestProject) {
	const startedAt = Date.now();
	const db = await provisionRealDb(
		{
			databaseName: "delta_realdb_test",
			migrationsFolder: path.join(REPO_ROOT, "app", "drizzle", "migrations"),
			user: "postgres",
			password: "postgres",
			containerPort: 5432,
			startWaitTimeoutSeconds: 120,
			readyTimeoutMs: 60_000,
			clusterName: REALDB_CLUSTER_NAME,
			resetCommand: REALDB_RESET_COMMAND,
		},
		{
			runtime: new DockerComposeRuntime(),
			admin: new PgPostgresAdmin(),
			lock: new FileRunLock(),
		},
	);
	console.log(
		`[realdb] ${db.databaseUrl.replace(/\/\/[^@]*@/, "//")} ready in ${Date.now() - startedAt} ms ` +
			`(container ${db.startedContainer ? "started" : "reused"}, database ${db.createdDatabase ? "created" : "reused"})`,
	);
	project.provide("realDbDatabaseUrl", db.databaseUrl);
	return db.teardown;
}
