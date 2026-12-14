import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import {
	REALDB_CLUSTER_NAME,
	REALDB_COMPOSE_PROJECT,
	REALDB_RESET_COMMAND,
} from "../../integration-realdb/provisioning/dockerComposeRuntime";

const repoRoot = path.resolve(__dirname, "..", "..", "..");

function dbImage(composeFile: string): unknown {
	const doc = parse(fs.readFileSync(path.join(repoRoot, composeFile), "utf8"));
	return doc?.services?.db?.image;
}

describe("real-DB test compose image pin", () => {
	it("uses exactly the dev stack's db image", () => {
		const devImage = dbImage("docker-compose.yml");
		const testImage = dbImage("docker-compose.realdb-test.yml");

		expect(
			testImage,
			`docker-compose.realdb-test.yml db image (${String(testImage)}) must equal docker-compose.yml db image (${String(devImage)})`,
		).toBe(devImage);
		expect(devImage).toEqual(expect.any(String));
	});
});

// These properties are what keep the test service from ever reaching the dev stack's data.
describe("real-DB test compose isolation", () => {
	const testDoc = parse(
		fs.readFileSync(
			path.join(repoRoot, "docker-compose.realdb-test.yml"),
			"utf8",
		),
	);
	const devDoc = parse(
		fs.readFileSync(path.join(repoRoot, "docker-compose.yml"), "utf8"),
	);
	const db = testDoc.services.db;

	it("has its own project name, matching the runtime and the reset command", () => {
		expect(testDoc.name).toBe(REALDB_COMPOSE_PROJECT);
		expect(REALDB_RESET_COMMAND).toBe(
			`docker compose -p ${REALDB_COMPOSE_PROJECT} -f docker-compose.realdb-test.yml down`,
		);
	});

	it("sets the cluster_name the tier checks for", () => {
		expect(db.command).toEqual([
			"postgres",
			"-c",
			`cluster_name=${REALDB_CLUSTER_NAME}`,
		]);
	});

	it("has its own container name", () => {
		expect(db.container_name).toEqual(expect.any(String));
		expect(db.container_name).not.toBe(devDoc.services.db.container_name);
	});

	it("publishes ports on loopback only", () => {
		expect(db.ports.length).toBeGreaterThan(0);
		for (const port of db.ports) expect(String(port)).toMatch(/^127\.0\.0\.1:/);
	});

	it("keeps data on tmpfs and declares no volumes or networks", () => {
		expect(db.tmpfs).toContain("/var/lib/postgresql/data");
		expect(db.volumes).toBeUndefined();
		expect(testDoc.volumes).toBeUndefined();
		expect(testDoc.networks).toBeUndefined();
	});
});
