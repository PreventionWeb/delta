import path from "node:path";
import type { TestProject } from "vitest/node";
import {
	DockerComposeRuntime,
	readComposeServiceImage,
	REALDB_CLUSTER_NAME,
	REALDB_COMPOSE_FILE,
	REALDB_COMPOSE_SERVICE,
	REALDB_RESET_COMMAND,
	REPO_ROOT,
} from "./provisioning/dockerComposeRuntime";
import { DockerServerSource } from "./provisioning/dockerServerSource";
import {
	describeConnectionTarget,
	ExternalServerSource,
} from "./provisioning/externalServerSource";
import { PgPostgresAdmin } from "./provisioning/postgresAdmin";
import {
	handOverOrTearDown,
	provisionRealDb,
	type ServerSource,
} from "./provisioning/provisionRealDb";
import { FileRunLock } from "./provisioning/runLock";
import {
	readDotenvFiles,
	REALDB_DOTENV_FILES,
	selectServerSource,
	type ServerSelection,
} from "./provisioning/serverSourceSelection";

declare module "vitest" {
	export interface ProvidedContext {
		realDbDatabaseUrl: string;
	}
}

const DOCKER_DATABASE_NAME = "delta_realdb_test";

/** Runs once per Vitest run, in the main process; the returned teardown runs after all files. */
export default async function setup(project: TestProject) {
	const startedAt = Date.now();
	const selection = selectServerSource({
		env: process.env,
		envFiles: readDotenvFiles(REPO_ROOT, REALDB_DOTENV_FILES),
	});
	const { source, databaseName } = serverSourceFor(selection);
	const db = await provisionRealDb(
		{
			databaseName,
			migrationsFolder: path.join(REPO_ROOT, "app", "drizzle", "migrations"),
			readyTimeoutMs: 60_000,
		},
		{ source, admin: new PgPostgresAdmin(), lock: new FileRunLock() },
	);
	return handOverOrTearDown(db, () => {
		const [target, server] =
			selection.kind === "external"
				? [selection.target.displayTarget, "external server"]
				: [
						describeConnectionTarget(db.databaseUrl),
						`docker container ${db.startedContainer ? "started" : "reused"}`,
					];
		console.log(
			`[realdb] ${target} ready in ${Date.now() - startedAt} ms ` +
				`(${server}, database ${db.createdDatabase ? "created" : "reused"})`,
		);
		project.provide("realDbDatabaseUrl", db.databaseUrl);
		return db.teardown;
	});
}

/** Built once from the selection: no provisioning failure ever switches to the other mode. */
function serverSourceFor(selection: ServerSelection): {
	source: ServerSource;
	databaseName: string;
} {
	if (selection.kind === "external") {
		return {
			source: new ExternalServerSource(selection.target, () =>
				readComposeServiceImage(REALDB_COMPOSE_FILE, REALDB_COMPOSE_SERVICE),
			),
			databaseName: selection.target.databaseName,
		};
	}
	return {
		source: new DockerServerSource(new DockerComposeRuntime(), {
			user: "postgres",
			password: "postgres",
			containerPort: 5432,
			startWaitTimeoutSeconds: 120,
			clusterName: REALDB_CLUSTER_NAME,
			resetCommand: REALDB_RESET_COMMAND,
		}),
		databaseName: DOCKER_DATABASE_NAME,
	};
}
