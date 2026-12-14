import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { RunLock } from "./provisionRealDb";

export const DEFAULT_RUN_LOCK_PATH = path.join(
	os.tmpdir(),
	"delta-realdb-test.lock",
);

export class RealDbRunInProgressError extends Error {
	constructor(
		readonly ownerPid: number | null,
		readonly lockPath: string,
		message = inProgressMessage(ownerPid, lockPath),
	) {
		super(message);
		this.name = "RealDbRunInProgressError";
	}
}

function inProgressMessage(ownerPid: number | null, lockPath: string): string {
	const owner = ownerPid === null ? "an unknown process" : `pid ${ownerPid}`;
	return (
		`Another real-DB test run (${owner}) is in progress: lock file ${lockPath} is held. ` +
		`Wait for it to finish, or delete that file if no run is active.`
	);
}

export class RealDbReclaimGuardError extends Error {
	constructor(
		readonly guardPath: string,
		cause: unknown,
		unreleased?: { lockPath: string; error: unknown },
	) {
		const lockState = unreleased
			? `or release the lock (${errorText(unreleased.error)})`
			: "so the lock was released";
		const toDelete = unreleased
			? `${guardPath} and ${unreleased.lockPath}`
			: guardPath;
		super(
			`Reclaimed a stale real-DB test lock but could not delete its guard file (${errorText(cause)}), ${lockState}. ` +
				`Delete ${toDelete}; until then no run can reclaim a stale lock.`,
			{ cause },
		);
		this.name = "RealDbReclaimGuardError";
	}
}

function errorText(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

export interface FileRunLockOptions {
	lockPath?: string;
	isProcessAlive?: (pid: number) => boolean;
}

interface LockFileContent {
	pid: number;
	token: string;
	startedAt: string;
}

/** `process.kill(pid, 0)` probes without signalling; EPERM still means the process exists. */
export function isProcessAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Cross-process lock file in the OS temp dir; one real-DB provisioning session at a time. */
export class FileRunLock implements RunLock {
	private readonly lockPath: string;
	private readonly reclaimPath: string;
	private readonly isAlive: (pid: number) => boolean;
	private readonly token = randomUUID();
	private acquired = false;

	constructor(options: FileRunLockOptions = {}) {
		this.lockPath = options.lockPath ?? DEFAULT_RUN_LOCK_PATH;
		this.reclaimPath = `${this.lockPath}.reclaim`;
		this.isAlive = options.isProcessAlive ?? isProcessAlive;
	}

	acquire(): void {
		if (this.tryCreate()) return;

		const owner = this.readLockFile();
		if (owner && !this.isAlive(owner.pid)) {
			this.reclaim(owner);
			return;
		}
		if (owner || fs.existsSync(this.lockPath)) {
			throw new RealDbRunInProgressError(owner?.pid ?? null, this.lockPath);
		}
		// The lock vanished between the two reads: one more plain attempt.
		if (this.tryCreate()) return;
		throw new RealDbRunInProgressError(
			this.readLockFile()?.pid ?? null,
			this.lockPath,
		);
	}

	release(): void {
		if (!this.acquired) return;
		this.acquired = false;
		// Safe without the guard: a live owner's lock is never reclaimed.
		if (this.readLockFile()?.token === this.token) {
			fs.rmSync(this.lockPath, { force: true });
		}
	}

	/** Only the holder of the `.reclaim` guard may delete a stale lock, so a fresh lock is never removed. */
	private reclaim(stale: LockFileContent): void {
		try {
			fs.closeSync(fs.openSync(this.reclaimPath, "wx"));
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
			throw new RealDbRunInProgressError(null, this.reclaimPath);
		}
		try {
			if (this.readLockFile()?.token === stale.token) {
				this.removeStaleLock(stale.pid);
			}
			if (!this.tryCreate()) {
				throw new RealDbRunInProgressError(
					this.readLockFile()?.pid ?? null,
					this.lockPath,
				);
			}
		} catch (e) {
			// The reclaim failure wins; a guard left behind names itself to the next run.
			this.removeReclaimGuard();
			throw e;
		}
		const guardError = this.removeReclaimGuard();
		if (guardError !== null) {
			// Callers never release after acquire() throws; releasing here leaves only the guard to delete.
			const releaseError = this.tryRelease();
			throw new RealDbReclaimGuardError(
				this.reclaimPath,
				guardError,
				releaseError === null
					? undefined
					: { lockPath: this.lockPath, error: releaseError },
			);
		}
	}

	private tryRelease(): unknown {
		try {
			this.release();
			return null;
		} catch (e) {
			return e;
		}
	}

	/** Returns the failure, or null, so the caller decides which error to report. */
	private removeReclaimGuard(): unknown {
		try {
			fs.rmSync(this.reclaimPath, { force: true });
			return null;
		} catch (e) {
			return e;
		}
	}

	private removeStaleLock(stalePid: number): void {
		try {
			fs.rmSync(this.lockPath, { force: true });
		} catch (e) {
			const code = (e as NodeJS.ErrnoException).code;
			// e.g. another OS user's lock in a sticky /tmp.
			if (code === "EPERM" || code === "EACCES") {
				throw new RealDbRunInProgressError(
					stalePid,
					this.lockPath,
					`Stale real-DB test lock ${this.lockPath} cannot be removed (${code}); its owner, pid ${stalePid}, is not running. ` +
						`Delete that file (it may belong to another OS user), then retry.`,
				);
			}
			throw e;
		}
	}

	private tryCreate(): boolean {
		let fd: number;
		try {
			fd = fs.openSync(this.lockPath, "wx");
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
			throw e;
		}
		const content: LockFileContent = {
			pid: process.pid,
			token: this.token,
			startedAt: new Date().toISOString(),
		};
		try {
			fs.writeSync(fd, JSON.stringify(content));
		} catch (e) {
			// An empty lock file would block every later run as "unknown owner".
			fs.closeSync(fd);
			fs.rmSync(this.lockPath, { force: true });
			throw e;
		}
		fs.closeSync(fd);
		this.acquired = true;
		return true;
	}

	/** Null when the file is missing or unparseable; an unparseable file is treated as held. */
	private readLockFile(): LockFileContent | null {
		try {
			const parsed = JSON.parse(fs.readFileSync(this.lockPath, "utf8"));
			return typeof parsed?.pid === "number" &&
				typeof parsed?.token === "string"
				? (parsed as LockFileContent)
				: null;
		} catch {
			return null;
		}
	}
}
