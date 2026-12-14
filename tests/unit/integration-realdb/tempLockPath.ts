import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const created: string[] = [];

/** A unique lock path in the OS temp dir; call `removeTempLockFiles` in `afterEach`. */
export function tempLockPath(): string {
	const p = path.join(
		os.tmpdir(),
		`delta-realdb-lock-test-${randomUUID()}.lock`,
	);
	created.push(p);
	return p;
}

/** Deletes every path `tempLockPath` returned, and its `.reclaim` guard. */
export function removeTempLockFiles(): void {
	for (const p of created.splice(0)) {
		fs.rmSync(p, { force: true });
		fs.rmSync(`${p}.reclaim`, { force: true });
	}
}
