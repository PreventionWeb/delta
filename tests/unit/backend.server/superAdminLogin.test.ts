import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	getSuperAdminUserByEmail: vi.fn(),
	updateSuperAdminUser: vi.fn(),
	warn: vi.fn(),
	credentials: {
		FORMER_DEFAULT_PASSWORD_VERIFIER: "",
		PUBLISHED_SEED_HASH_FINGERPRINTS: new Set<string>(),
	},
}));
vi.mock("~/db/queries/superAdminUsers", () => ({
	getSuperAdminUserByEmail: mocks.getSuperAdminUserByEmail,
	updateSuperAdminUser: mocks.updateSuperAdminUser,
}));
vi.mock("~/db/queries/UserRepository", () => ({ UserRepository: {} }));
vi.mock("~/utils/logger.server", () => ({
	default: () => ({ warn: mocks.warn }),
}));
vi.mock(
	"~/backend.server/models/user/publishedDefaultCredentials",
	() => mocks.credentials,
);

import { superAdminLogin } from "~/backend.server/models/user/auth";
import { passwordHash } from "~/utils/passwordUtil";

const formerDefault = "synthetic-former-default";
const otherSeed = "synthetic-other-seed";
const rotated = "synthetic-rotated";
const otherSeedHash = passwordHash(otherSeed);
mocks.credentials.FORMER_DEFAULT_PASSWORD_VERIFIER =
	passwordHash(formerDefault);
mocks.credentials.PUBLISHED_SEED_HASH_FINGERPRINTS.add(
	createHash("sha256").update(otherSeedHash).digest("hex"),
);

function account(password: string) {
	mocks.getSuperAdminUserByEmail.mockResolvedValue({ id: "sa-1", password });
}

describe("superAdminLogin", () => {
	beforeEach(() => vi.clearAllMocks());

	it("accepts a rotated password", async () => {
		account(passwordHash(rotated));
		expect(await superAdminLogin("a@example.test", rotated)).toEqual({
			ok: true,
			superAdminId: "sa-1",
		});
		expect(mocks.warn).not.toHaveBeenCalled();
	});

	it("refuses an independently salted former default and logs no credential", async () => {
		const stored = passwordHash(formerDefault);
		account(stored);
		expect(await superAdminLogin("a@example.test", formerDefault)).toEqual({
			ok: false,
		});
		const logged = JSON.stringify(mocks.warn.mock.calls);
		expect(mocks.warn).toHaveBeenCalledOnce();
		expect(logged).not.toContain(formerDefault);
		expect(logged).not.toContain(stored);
		expect(mocks.updateSuperAdminUser).not.toHaveBeenCalled();
	});

	it("refuses an account whose stored hash is a published seed", async () => {
		account(otherSeedHash);
		expect(await superAdminLogin("a@example.test", otherSeed)).toEqual({
			ok: false,
		});
	});

	it.each([
		["a wrong password", passwordHash(rotated), "wrong"],
		[
			"the former default on a rotated account",
			passwordHash(rotated),
			formerDefault,
		],
		["a disabled password", "", formerDefault],
	])("refuses %s without a warning", async (_name, stored, attempt) => {
		account(stored);
		expect(await superAdminLogin("a@example.test", attempt)).toEqual({
			ok: false,
		});
		expect(mocks.warn).not.toHaveBeenCalled();
	});
});
