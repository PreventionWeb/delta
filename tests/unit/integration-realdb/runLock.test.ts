import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	FileRunLock,
	isProcessAlive,
	RealDbReclaimGuardError,
	RealDbRunInProgressError,
} from "../../integration-realdb/provisioning/runLock";
import { removeTempLockFiles, tempLockPath } from "./tempLockPath";

function readLock(p: string): {
	pid: number;
	token: string;
	startedAt: string;
} {
	return JSON.parse(fs.readFileSync(p, "utf8"));
}

const alive = () => true;
const dead = () => false;

afterEach(() => {
	vi.restoreAllMocks();
	removeTempLockFiles();
});

describe("FileRunLock", () => {
	it("acquire writes the owner pid, a token and the start time", () => {
		const lockPath = tempLockPath();
		new FileRunLock({ lockPath, isProcessAlive: alive }).acquire();

		const content = readLock(lockPath);
		expect(content.pid).toBe(process.pid);
		expect(content.token).toMatch(/^[0-9a-f-]{36}$/);
		expect(Number.isNaN(Date.parse(content.startedAt))).toBe(false);
	});

	it("refuses a second acquire while the owner is alive, naming its pid and the lock path", () => {
		const lockPath = tempLockPath();
		fs.writeFileSync(
			lockPath,
			JSON.stringify({ pid: 424242, token: "other", startedAt: "x" }),
		);
		const isProcessAlive = (pid: number) => pid === 424242;

		let caught: unknown;
		try {
			new FileRunLock({ lockPath, isProcessAlive }).acquire();
		} catch (e) {
			caught = e;
		}

		expect(caught).toBeInstanceOf(RealDbRunInProgressError);
		const err = caught as RealDbRunInProgressError;
		expect(err.ownerPid).toBe(424242);
		expect(err.message).toContain("424242");
		expect(err.message).toContain(lockPath);
		expect(readLock(lockPath).token).toBe("other");
	});

	it("reclaims a lock whose owner pid is dead", () => {
		const lockPath = tempLockPath();
		fs.writeFileSync(
			lockPath,
			JSON.stringify({ pid: 999999, token: "stale", startedAt: "x" }),
		);

		new FileRunLock({ lockPath, isProcessAlive: dead }).acquire();

		const content = readLock(lockPath);
		expect(content.pid).toBe(process.pid);
		expect(content.token).not.toBe("stale");
	});

	it("refuses an unreadable lock file rather than guessing it is stale", () => {
		const lockPath = tempLockPath();
		fs.writeFileSync(lockPath, "");

		expect(() =>
			new FileRunLock({ lockPath, isProcessAlive: dead }).acquire(),
		).toThrow(RealDbRunInProgressError);
		expect(fs.existsSync(lockPath)).toBe(true);
	});

	it("removes the lock file when writing its content fails, so later runs are not blocked", () => {
		const lockPath = tempLockPath();
		vi.spyOn(fs, "writeSync").mockImplementationOnce(() => {
			throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
		});

		expect(() =>
			new FileRunLock({ lockPath, isProcessAlive: alive }).acquire(),
		).toThrow("ENOSPC");
		expect(fs.existsSync(lockPath)).toBe(false);

		new FileRunLock({ lockPath, isProcessAlive: alive }).acquire();
		expect(readLock(lockPath).pid).toBe(process.pid);
	});

	it("release removes the lock file this instance acquired", () => {
		const lockPath = tempLockPath();
		const lock = new FileRunLock({ lockPath, isProcessAlive: alive });
		lock.acquire();

		lock.release();

		expect(fs.existsSync(lockPath)).toBe(false);
	});

	it("release is a no-op for an instance that never acquired", () => {
		const lockPath = tempLockPath();
		const owner = new FileRunLock({ lockPath, isProcessAlive: alive });
		owner.acquire();

		new FileRunLock({ lockPath, isProcessAlive: alive }).release();

		expect(fs.existsSync(lockPath)).toBe(true);
	});

	it("release leaves a lock file whose token is not this instance's", () => {
		const lockPath = tempLockPath();
		const lock = new FileRunLock({ lockPath, isProcessAlive: alive });
		lock.acquire();
		fs.writeFileSync(
			lockPath,
			JSON.stringify({
				pid: process.pid,
				token: "someone-else",
				startedAt: "x",
			}),
		);

		lock.release();

		expect(readLock(lockPath).token).toBe("someone-else");
	});

	it("release does not throw when the lock file has already vanished", () => {
		const lockPath = tempLockPath();
		const lock = new FileRunLock({ lockPath, isProcessAlive: alive });
		lock.acquire();
		fs.rmSync(lockPath);

		expect(() => lock.release()).not.toThrow();
	});

	it("lets exactly one of two same-process callers win, and the loser's release keeps the winner's lock", async () => {
		const lockPath = tempLockPath();
		const a = new FileRunLock({ lockPath });
		const b = new FileRunLock({ lockPath });

		const results = await Promise.allSettled([
			Promise.resolve().then(() => a.acquire()),
			Promise.resolve().then(() => b.acquire()),
		]);

		const fulfilled = results.filter((r) => r.status === "fulfilled");
		const rejected = results.filter(
			(r): r is PromiseRejectedResult => r.status === "rejected",
		);
		expect(fulfilled).toHaveLength(1);
		expect(rejected).toHaveLength(1);
		expect(rejected[0].reason).toBeInstanceOf(RealDbRunInProgressError);

		const [winner, loser] = results[0].status === "fulfilled" ? [a, b] : [b, a];
		const winnerToken = readLock(lockPath).token;
		loser.release();
		expect(readLock(lockPath).token).toBe(winnerToken);

		winner.release();
		expect(fs.existsSync(lockPath)).toBe(false);
	});
});

describe("FileRunLock stale-lock reclaim", () => {
	const STALE_PID = 999_991;
	const onlySelfAlive = (pid: number) => pid === process.pid;

	function writeStaleLock(lockPath: string): void {
		fs.writeFileSync(
			lockPath,
			JSON.stringify({ pid: STALE_PID, token: "stale", startedAt: "x" }),
		);
	}

	function ownsLock(lock: FileRunLock, lockPath: string): boolean {
		const token = readLock(lockPath).token;
		lock.release();
		const released = !fs.existsSync(lockPath);
		if (!released) expect(readLock(lockPath).token).toBe(token);
		return released;
	}

	it("lets exactly one of two reclaimers win when the second arrives between the token check and the delete", () => {
		const lockPath = tempLockPath();
		writeStaleLock(lockPath);
		const first = new FileRunLock({ lockPath, isProcessAlive: onlySelfAlive });
		const second = new FileRunLock({
			lockPath,
			isProcessAlive: onlySelfAlive,
		});
		const realRm = fs.rmSync.bind(fs);
		let secondError: unknown;
		vi.spyOn(fs, "rmSync").mockImplementationOnce((p, o) => {
			try {
				second.acquire();
			} catch (e) {
				secondError = e;
			}
			realRm(p, o);
		});

		first.acquire();

		expect(secondError).toBeInstanceOf(RealDbRunInProgressError);
		expect((secondError as RealDbRunInProgressError).lockPath).toBe(
			`${lockPath}.reclaim`,
		);
		expect(readLock(lockPath).pid).toBe(process.pid);
		expect(fs.existsSync(`${lockPath}.reclaim`)).toBe(false);
		expect(ownsLock(second, lockPath)).toBe(false);
		expect(ownsLock(first, lockPath)).toBe(true);
	});

	it("lets exactly one of two reclaimers win when the second finishes before the first takes the guard", () => {
		const lockPath = tempLockPath();
		writeStaleLock(lockPath);
		const winner = new FileRunLock({ lockPath, isProcessAlive: onlySelfAlive });
		let interleaved = false;
		const loser = new FileRunLock({
			lockPath,
			isProcessAlive: (pid) => {
				if (pid === STALE_PID && !interleaved) {
					interleaved = true;
					winner.acquire();
				}
				return onlySelfAlive(pid);
			},
		});

		expect(() => loser.acquire()).toThrow(RealDbRunInProgressError);

		expect(fs.existsSync(`${lockPath}.reclaim`)).toBe(false);
		expect(ownsLock(loser, lockPath)).toBe(false);
		expect(ownsLock(winner, lockPath)).toBe(true);
	});

	it("backs off, naming the guard file, while another run holds the reclaim guard", () => {
		const lockPath = tempLockPath();
		writeStaleLock(lockPath);
		fs.writeFileSync(`${lockPath}.reclaim`, "");

		expect(() =>
			new FileRunLock({ lockPath, isProcessAlive: onlySelfAlive }).acquire(),
		).toThrow(`${lockPath}.reclaim`);
		expect(readLock(lockPath).token).toBe("stale");
	});

	it.each(["EPERM", "EACCES"])(
		"reports a stale lock it may not delete (%s) as undeletable, not in progress, and releases the guard",
		(code) => {
			const lockPath = tempLockPath();
			writeStaleLock(lockPath);
			vi.spyOn(fs, "rmSync").mockImplementationOnce(() => {
				throw Object.assign(new Error(code), { code });
			});

			let caught: unknown;
			try {
				new FileRunLock({ lockPath, isProcessAlive: onlySelfAlive }).acquire();
			} catch (e) {
				caught = e;
			}

			expect(caught).toBeInstanceOf(RealDbRunInProgressError);
			const err = caught as RealDbRunInProgressError;
			expect(err.ownerPid).toBe(STALE_PID);
			expect(err.message).toContain(`${lockPath} cannot be removed (${code})`);
			expect(err.message).not.toContain("in progress");
			expect(readLock(lockPath).token).toBe("stale");
			expect(fs.existsSync(`${lockPath}.reclaim`)).toBe(false);
		},
	);

	function failGuardRemoval(lockPath: string): void {
		const realRm = fs.rmSync.bind(fs);
		vi.spyOn(fs, "rmSync").mockImplementation((p, o) => {
			if (p === `${lockPath}.reclaim`) {
				throw Object.assign(new Error("EPERM"), { code: "EPERM" });
			}
			realRm(p, o);
		});
	}

	it("releases the reclaimed lock and names the guard file to delete when the guard cannot be removed", () => {
		const lockPath = tempLockPath();
		writeStaleLock(lockPath);
		failGuardRemoval(lockPath);

		let caught: unknown;
		try {
			new FileRunLock({ lockPath, isProcessAlive: onlySelfAlive }).acquire();
		} catch (e) {
			caught = e;
		}

		expect(caught).toBeInstanceOf(RealDbReclaimGuardError);
		const err = caught as RealDbReclaimGuardError;
		expect(err.guardPath).toBe(`${lockPath}.reclaim`);
		expect(err.message).toContain(`Delete ${lockPath}.reclaim;`);
		expect(err.cause).toMatchObject({ code: "EPERM" });
		expect(fs.existsSync(lockPath)).toBe(false);
		expect(fs.existsSync(`${lockPath}.reclaim`)).toBe(true);
	});

	it("keeps the reclaim failure as the error when the guard also cannot be removed", () => {
		const lockPath = tempLockPath();
		writeStaleLock(lockPath);
		failGuardRemoval(lockPath);
		const isAlive = (pid: number) => {
			if (pid === STALE_PID) {
				fs.writeFileSync(
					lockPath,
					JSON.stringify({ pid: 424242, token: "winner", startedAt: "x" }),
				);
			}
			return pid === process.pid;
		};

		expect(() =>
			new FileRunLock({ lockPath, isProcessAlive: isAlive }).acquire(),
		).toThrow(RealDbRunInProgressError);
		expect(readLock(lockPath).token).toBe("winner");
		expect(fs.existsSync(`${lockPath}.reclaim`)).toBe(true);
	});

	it("names both the guard and the lock file when releasing the reclaimed lock also fails", () => {
		const lockPath = tempLockPath();
		writeStaleLock(lockPath);
		const realRm = fs.rmSync.bind(fs);
		let lockRemovals = 0;
		vi.spyOn(fs, "rmSync").mockImplementation((p, o) => {
			// The first lock removal is the stale lock's; the second is release()'s.
			const failLock = p === lockPath && ++lockRemovals > 1;
			if (p === `${lockPath}.reclaim` || failLock) {
				throw Object.assign(new Error("EPERM"), { code: "EPERM" });
			}
			realRm(p, o);
		});

		let caught: unknown;
		try {
			new FileRunLock({ lockPath, isProcessAlive: onlySelfAlive }).acquire();
		} catch (e) {
			caught = e;
		}

		expect(caught).toBeInstanceOf(RealDbReclaimGuardError);
		const err = caught as RealDbReclaimGuardError;
		expect(err.message).toContain(
			`Delete ${lockPath}.reclaim and ${lockPath};`,
		);
		expect(err.message).not.toContain("was released");
		expect(readLock(lockPath).pid).toBe(process.pid);
		expect(fs.existsSync(`${lockPath}.reclaim`)).toBe(true);
	});
});

describe("isProcessAlive", () => {
	it("reports the current process as alive", () => {
		expect(isProcessAlive(process.pid)).toBe(true);
	});

	it("reports a pid with no process as dead", () => {
		expect(isProcessAlive(2 ** 22 + 7)).toBe(false);
	});
});
