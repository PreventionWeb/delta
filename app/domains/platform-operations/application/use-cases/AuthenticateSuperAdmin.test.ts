import { afterEach, describe, expect, it, vi } from "vitest";
import { NoOpLogger } from "~/shared/logging/NoOpLogger";
import {
	AuthenticationError,
	AuthorizationError,
	ValidationError,
} from "~/shared/errors";
import { EmailAddress } from "../../domain/EmailAddress";
import { SuperAdmin } from "../../domain/SuperAdmin";
import type { SystemConfigSnapshot } from "../../domain/SystemReadinessReport";
import type { IPasswordHasher } from "../ports/IPasswordHasher";
import type { ISuperAdminRepository } from "../ports/ISuperAdminRepository";
import type { ISystemConfigPort } from "../ports/ISystemConfigPort";
import { AuthenticateSuperAdminUseCase } from "./AuthenticateSuperAdmin";

const SUPER_ADMIN_ID = "00000000-0000-4000-8000-000000000042";
const STORED_HASH =
	"$2a$10$storedhashvalueforunitestingonly000000000000000000000";
const VALID_EMAIL = "super.admin@example.org";
const VALID_PASSWORD = "CorrectPassword123!";
const REDIRECT_CANARY = "https://evil.example/canary?next=secret";

function makeSuperAdmin(overrides?: {
	id?: string;
	email?: string;
}): SuperAdmin {
	return SuperAdmin.create({
		id: overrides?.id ?? SUPER_ADMIN_ID,
		email: EmailAddress.create(overrides?.email ?? VALID_EMAIL),
		passwordHash: STORED_HASH,
		firstName: "Super",
		lastName: "Admin",
	});
}

function makeDeps(options?: {
	snapshot?: SystemConfigSnapshot;
	getConfigSnapshot?: () => SystemConfigSnapshot;
	findByEmail?: (email: EmailAddress) => Promise<SuperAdmin | null>;
	compare?: (plaintext: string, hash: string) => Promise<boolean>;
	compareAgainstDummy?: (plaintext: string) => Promise<void>;
}) {
	const logger = new NoOpLogger();
	const logSpies = {
		info: vi.spyOn(logger, "info"),
		warn: vi.spyOn(logger, "warn"),
		error: vi.spyOn(logger, "error"),
		debug: vi.spyOn(logger, "debug"),
	};
	const configPort: ISystemConfigPort & {
		getConfigSnapshot: ReturnType<typeof vi.fn<() => SystemConfigSnapshot>>;
	} = {
		getConfigSnapshot: vi.fn(
			options?.getConfigSnapshot ??
				(() => options?.snapshot ?? { authenticationSupported: "form" }),
		),
	};
	const repository: ISuperAdminRepository & {
		findByEmail: ReturnType<
			typeof vi.fn<(email: EmailAddress) => Promise<SuperAdmin | null>>
		>;
	} = {
		findByEmail: vi.fn(options?.findByEmail ?? (async () => makeSuperAdmin())),
	};
	const passwordHasher: IPasswordHasher & {
		compare: ReturnType<
			typeof vi.fn<(plaintext: string, hash: string) => Promise<boolean>>
		>;
		compareAgainstDummy: ReturnType<
			typeof vi.fn<(plaintext: string) => Promise<void>>
		>;
	} = {
		compare: vi.fn(options?.compare ?? (async () => true)),
		compareAgainstDummy: vi.fn(
			options?.compareAgainstDummy ?? (async () => undefined),
		),
	};
	const useCase = new AuthenticateSuperAdminUseCase(
		logger,
		repository,
		passwordHasher,
		configPort,
	);
	return { useCase, logSpies, configPort, repository, passwordHasher };
}

function expectNoLogLeakage(payload: unknown, extraForbidden: string[] = []) {
	const serialized = JSON.stringify(payload);
	for (const forbidden of [
		VALID_EMAIL,
		VALID_PASSWORD,
		STORED_HASH,
		REDIRECT_CANARY,
		...extraForbidden,
	]) {
		expect(serialized).not.toContain(forbidden);
	}
}

async function expectDomainErrorAsync<T extends Error>(
	promise: Promise<unknown>,
	ErrorClass: abstract new (...args: never[]) => T,
	message: string,
): Promise<T> {
	let caught: unknown;
	try {
		await promise;
	} catch (error) {
		caught = error;
	}
	expect(caught).toBeInstanceOf(ErrorClass);
	if (!(caught instanceof ErrorClass)) {
		throw new Error(`Expected ${ErrorClass.name}`);
	}
	expect(caught.message).toBe(message);
	return caught;
}

async function expectAuthError(
	promise: Promise<unknown>,
): Promise<AuthenticationError> {
	const authError = await expectDomainErrorAsync(
		promise,
		AuthenticationError,
		"Email or password do not match",
	);
	expect(authError.code).toBe("UNAUTHENTICATED");
	expect(authError.statusHint).toBe(401);
	return authError;
}

function expectNoLogs(logSpies: ReturnType<typeof makeDeps>["logSpies"]) {
	expect(logSpies.info).not.toHaveBeenCalled();
	expect(logSpies.warn).not.toHaveBeenCalled();
	expect(logSpies.error).not.toHaveBeenCalled();
	expect(logSpies.debug).not.toHaveBeenCalled();
}

describe("AuthenticateSuperAdminUseCase", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("authenticates mixed-case padded email, preserves redirectTo, skips dummy hash, and logs one non-secret info line", async () => {
		const { useCase, logSpies, repository, passwordHasher } = makeDeps();

		const result = await useCase.execute({
			email: "  Super.Admin@Example.ORG  ",
			password: VALID_PASSWORD,
			lang: "en",
			rawRedirectTo: "/en/admin/fictitious-country-mgmt?view=list",
		});

		expect(result).toEqual({
			superAdminId: SUPER_ADMIN_ID,
			redirectTo: "/en/admin/fictitious-country-mgmt?view=list",
		});
		expect(Object.keys(result).sort()).toEqual(["redirectTo", "superAdminId"]);
		expect(repository.findByEmail).toHaveBeenCalledTimes(1);
		expect(repository.findByEmail.mock.calls[0][0].value).toBe(VALID_EMAIL);
		expect(passwordHasher.compare).toHaveBeenCalledWith(
			VALID_PASSWORD,
			STORED_HASH,
		);
		expect(passwordHasher.compareAgainstDummy).not.toHaveBeenCalled();

		expect(logSpies.info).toHaveBeenCalledTimes(1);
		expect(logSpies.info).toHaveBeenCalledWith({
			msg: "super_admin_login.succeeded",
			superAdminId: SUPER_ADMIN_ID,
			redirectFallbackUsed: false,
		});
		expectNoLogLeakage(logSpies.info.mock.calls[0][0], [
			"Super.Admin@Example.ORG",
			"/en/admin/fictitious-country-mgmt",
		]);
		expect(logSpies.warn).not.toHaveBeenCalled();
		expect(logSpies.error).not.toHaveBeenCalled();
		expect(logSpies.debug).not.toHaveBeenCalled();
	});

	it("supports dual-mode config containing form and sso_azure_b2c", async () => {
		const { useCase, logSpies, passwordHasher } = makeDeps({
			snapshot: { authenticationSupported: "form,sso_azure_b2c" },
		});

		const result = await useCase.execute({
			email: VALID_EMAIL,
			password: VALID_PASSWORD,
			lang: "en",
		});

		expect(result).toEqual({
			superAdminId: SUPER_ADMIN_ID,
			redirectTo: "/en/admin/country-accounts",
		});
		expect(passwordHasher.compareAgainstDummy).not.toHaveBeenCalled();
		expect(logSpies.info).toHaveBeenCalledTimes(1);
		expect(logSpies.info).toHaveBeenCalledWith({
			msg: "super_admin_login.succeeded",
			superAdminId: SUPER_ADMIN_ID,
			redirectFallbackUsed: true,
		});
		expect(logSpies.warn).not.toHaveBeenCalled();
		expect(logSpies.error).not.toHaveBeenCalled();
		expect(logSpies.debug).not.toHaveBeenCalled();
	});

	it.each([
		["null", null],
		["undefined", undefined],
		["external URL", REDIRECT_CANARY],
		["non-admin route", "/en/hazardous-event"],
		["cross-language route", "/fr/admin/country-accounts"],
		["login loop", "/en/admin/login"],
		["logout loop", "/en/admin/logout"],
	])(
		"falls back to /:lang/admin/country-accounts on valid login with %s rawRedirectTo",
		async (_label, rawRedirectTo) => {
			const { useCase, logSpies } = makeDeps();

			const result = await useCase.execute({
				email: VALID_EMAIL,
				password: VALID_PASSWORD,
				lang: "en",
				rawRedirectTo,
			});

			expect(result.redirectTo).toBe("/en/admin/country-accounts");
			expect(logSpies.info).toHaveBeenCalledTimes(1);
			expect(logSpies.info).toHaveBeenCalledWith({
				msg: "super_admin_login.succeeded",
				superAdminId: SUPER_ADMIN_ID,
				redirectFallbackUsed: true,
			});
			expectNoLogLeakage(logSpies.info.mock.calls[0][0]);
			expect(logSpies.warn).not.toHaveBeenCalled();
			expect(logSpies.error).not.toHaveBeenCalled();
			expect(logSpies.debug).not.toHaveBeenCalled();
		},
	);

	it.each([
		["leading and trailing spaces", "  P@ss word  "],
		["whitespace-only non-empty password", "   "],
	])(
		"preserves %s unmodified when calling passwordHasher.compare",
		async (_label, password) => {
			const { useCase, passwordHasher } = makeDeps();

			await useCase.execute({
				email: VALID_EMAIL,
				password,
				lang: "en",
			});

			expect(passwordHasher.compare).toHaveBeenCalledWith(
				password,
				STORED_HASH,
			);
		},
	);

	it("preserves password whitespace unmodified when calling compareAgainstDummy", async () => {
		const spacedPassword = "  P@ss word  ";
		const { useCase, passwordHasher } = makeDeps({
			findByEmail: async () => null,
		});

		await expectAuthError(
			useCase.execute({
				email: VALID_EMAIL,
				password: spacedPassword,
				lang: "en",
			}),
		);

		expect(passwordHasher.compareAgainstDummy).toHaveBeenCalledWith(
			spacedPassword,
		);
		expect(passwordHasher.compare).not.toHaveBeenCalled();
	});

	it.each([
		["empty", "", "lang must not be empty"],
		["path traversal", "../en", "lang must be a valid language segment"],
	])(
		"throws ValidationError for %s lang before calling any dependency or logger",
		async (_label, lang, expectedMessage) => {
			const { useCase, logSpies, configPort, repository, passwordHasher } =
				makeDeps();

			await expectDomainErrorAsync(
				useCase.execute({
					email: VALID_EMAIL,
					password: VALID_PASSWORD,
					lang,
				}),
				ValidationError,
				expectedMessage,
			);

			expect(configPort.getConfigSnapshot).not.toHaveBeenCalled();
			expect(repository.findByEmail).not.toHaveBeenCalled();
			expect(passwordHasher.compare).not.toHaveBeenCalled();
			expect(passwordHasher.compareAgainstDummy).not.toHaveBeenCalled();
			expectNoLogs(logSpies);
		},
	);

	it.each([
		["undefined", undefined],
		["empty string", ""],
		["whitespace only", "   "],
		["wholly invalid", "bogus_mode"],
	])(
		"throws ValidationError when authenticationSupported is %s without calling repo, hasher, or logger",
		async (_label, authenticationSupported) => {
			const { useCase, logSpies, repository, passwordHasher } = makeDeps({
				snapshot: { authenticationSupported },
			});

			await expectDomainErrorAsync(
				useCase.execute({
					email: VALID_EMAIL,
					password: VALID_PASSWORD,
					lang: "en",
				}),
				ValidationError,
				"At least one authentication method must be configured",
			);
			expect(repository.findByEmail).not.toHaveBeenCalled();
			expect(passwordHasher.compare).not.toHaveBeenCalled();
			expect(passwordHasher.compareAgainstDummy).not.toHaveBeenCalled();
			expectNoLogs(logSpies);
		},
	);

	it("throws AuthorizationError when only SSO auth is configured without calling repo, hasher, or logger", async () => {
		const { useCase, logSpies, repository, passwordHasher } = makeDeps({
			snapshot: { authenticationSupported: "sso_azure_b2c" },
		});

		await expectDomainErrorAsync(
			useCase.execute({
				email: VALID_EMAIL,
				password: VALID_PASSWORD,
				lang: "en",
			}),
			AuthorizationError,
			"Form-based authentication is not available",
		);
		expect(repository.findByEmail).not.toHaveBeenCalled();
		expect(passwordHasher.compare).not.toHaveBeenCalled();
		expect(passwordHasher.compareAgainstDummy).not.toHaveBeenCalled();
		expectNoLogs(logSpies);
	});

	it.each([
		["empty string", ""],
		// runtime boundary: exercise non-TS callers passing invalid password types
		["undefined", undefined as unknown as string],
		["null", null as unknown as string],
	])(
		"rejects %s password with uniform AuthenticationError before repo or hasher calls",
		async (_label, password) => {
			const { useCase, logSpies, repository, passwordHasher } = makeDeps();

			await expectAuthError(
				useCase.execute({
					email: VALID_EMAIL,
					password,
					lang: "en",
					rawRedirectTo: REDIRECT_CANARY,
				}),
			);

			expect(repository.findByEmail).not.toHaveBeenCalled();
			expect(passwordHasher.compare).not.toHaveBeenCalled();
			expect(passwordHasher.compareAgainstDummy).not.toHaveBeenCalled();
			expect(logSpies.warn).toHaveBeenCalledTimes(1);
			expect(logSpies.warn).toHaveBeenCalledWith({
				msg: "super_admin_login.failed",
				reason: "invalid_credentials",
			});
			expectNoLogLeakage(logSpies.warn.mock.calls[0][0], [SUPER_ADMIN_ID]);
			expect(logSpies.info).not.toHaveBeenCalled();
			expect(logSpies.error).not.toHaveBeenCalled();
			expect(logSpies.debug).not.toHaveBeenCalled();
		},
	);

	it.each([
		["empty", ""],
		["whitespace", "   "],
		["malformed", "not-an-email"],
		["control char", "a@b\n.com"],
		// runtime boundary: exercise non-TS callers passing invalid email types
		["undefined", undefined as unknown as string],
		["null", null as unknown as string],
	])(
		"rejects %s email with uniform AuthenticationError before repo or hasher calls",
		async (_label, email) => {
			const { useCase, logSpies, repository, passwordHasher } = makeDeps();

			await expectAuthError(
				useCase.execute({
					email,
					password: VALID_PASSWORD,
					lang: "en",
					rawRedirectTo: REDIRECT_CANARY,
				}),
			);

			expect(repository.findByEmail).not.toHaveBeenCalled();
			expect(passwordHasher.compare).not.toHaveBeenCalled();
			expect(passwordHasher.compareAgainstDummy).not.toHaveBeenCalled();
			expect(logSpies.warn).toHaveBeenCalledTimes(1);
			expect(logSpies.warn).toHaveBeenCalledWith({
				msg: "super_admin_login.failed",
				reason: "invalid_credentials",
			});
			const extraForbidden =
				typeof email === "string" && email.length > 0
					? [email, SUPER_ADMIN_ID]
					: [SUPER_ADMIN_ID];
			expectNoLogLeakage(logSpies.warn.mock.calls[0][0], extraForbidden);
			expect(logSpies.info).not.toHaveBeenCalled();
			expect(logSpies.error).not.toHaveBeenCalled();
			expect(logSpies.debug).not.toHaveBeenCalled();
		},
	);

	it("awaits compareAgainstDummy on unknown email before logging and throwing AuthenticationError", async () => {
		// Promise executor runs synchronously, assigning resolveDummy before use.
		let resolveDummy!: () => void;
		const dummyPending = new Promise<void>((resolve) => {
			resolveDummy = resolve;
		});

		const { useCase, logSpies, repository, passwordHasher } = makeDeps({
			findByEmail: async () => null,
			compareAgainstDummy: async () => dummyPending,
		});

		let settled = false;
		const pending = useCase
			.execute({
				email: VALID_EMAIL,
				password: VALID_PASSWORD,
				lang: "en",
				rawRedirectTo: REDIRECT_CANARY,
			})
			.finally(() => {
				settled = true;
			});

		// Flush microtasks so findByEmail resolves and execution reaches compareAgainstDummy.
		await Promise.resolve();
		await Promise.resolve();
		expect(passwordHasher.compareAgainstDummy).toHaveBeenCalledTimes(1);
		expect(passwordHasher.compareAgainstDummy).toHaveBeenCalledWith(
			VALID_PASSWORD,
		);
		expect(passwordHasher.compare).not.toHaveBeenCalled();
		expect(settled).toBe(false);
		expect(logSpies.warn).not.toHaveBeenCalled();

		resolveDummy();
		await expectAuthError(pending);

		expect(repository.findByEmail).toHaveBeenCalledTimes(1);
		expect(logSpies.warn).toHaveBeenCalledTimes(1);
		expect(logSpies.warn).toHaveBeenCalledWith({
			msg: "super_admin_login.failed",
			reason: "invalid_credentials",
		});
		expectNoLogLeakage(logSpies.warn.mock.calls[0][0], [SUPER_ADMIN_ID]);
		expect(logSpies.info).not.toHaveBeenCalled();
		expect(logSpies.error).not.toHaveBeenCalled();
		expect(logSpies.debug).not.toHaveBeenCalled();
	});

	it("rejects wrong password without dummy hashing and emits uniform warn log", async () => {
		const { useCase, logSpies, passwordHasher } = makeDeps({
			compare: async () => false,
		});

		await expectAuthError(
			useCase.execute({
				email: VALID_EMAIL,
				password: VALID_PASSWORD,
				lang: "en",
				rawRedirectTo: REDIRECT_CANARY,
			}),
		);

		expect(passwordHasher.compare).toHaveBeenCalledWith(
			VALID_PASSWORD,
			STORED_HASH,
		);
		expect(passwordHasher.compareAgainstDummy).not.toHaveBeenCalled();
		expect(logSpies.warn).toHaveBeenCalledTimes(1);
		expect(logSpies.warn).toHaveBeenCalledWith({
			msg: "super_admin_login.failed",
			reason: "invalid_credentials",
		});
		expectNoLogLeakage(logSpies.warn.mock.calls[0][0], [SUPER_ADMIN_ID]);
		expect(logSpies.info).not.toHaveBeenCalled();
		expect(logSpies.error).not.toHaveBeenCalled();
		expect(logSpies.debug).not.toHaveBeenCalled();
	});

	it("rethrows unexpected non-ValidationError from EmailAddress.create without logging", async () => {
		const unexpected = new TypeError("unexpected email parser bug");
		vi.spyOn(EmailAddress, "create").mockImplementationOnce(() => {
			throw unexpected;
		});
		const { useCase, logSpies, repository, passwordHasher } = makeDeps();

		await expect(
			useCase.execute({
				email: VALID_EMAIL,
				password: VALID_PASSWORD,
				lang: "en",
			}),
		).rejects.toBe(unexpected);

		expect(repository.findByEmail).not.toHaveBeenCalled();
		expect(passwordHasher.compare).not.toHaveBeenCalled();
		expect(passwordHasher.compareAgainstDummy).not.toHaveBeenCalled();
		expectNoLogs(logSpies);
	});

	it.each([
		["systemConfigPort error", "config", new Error("boom-config")],
		["repository DB/duplicate error", "repo", new Error("boom-repo")],
		[
			"repository corrupt-row ValidationError",
			"repo",
			new ValidationError("corrupt stored super admin row"),
		],
		["passwordHasher.compare error", "compare", new Error("boom-compare")],
		[
			"passwordHasher.compareAgainstDummy error",
			"dummy",
			new Error("boom-dummy"),
		],
	])(
		"propagates %s unmodified without converting to AuthenticationError or logging",
		async (_label, failurePoint, boom) => {
			const { useCase, logSpies } = makeDeps({
				getConfigSnapshot:
					failurePoint === "config"
						? () => {
								throw boom;
							}
						: undefined,
				findByEmail: async () => {
					if (failurePoint === "repo") {
						throw boom;
					}
					return failurePoint === "dummy" ? null : makeSuperAdmin();
				},
				compare: async () => {
					if (failurePoint === "compare") {
						throw boom;
					}
					return true;
				},
				compareAgainstDummy: async () => {
					if (failurePoint === "dummy") {
						throw boom;
					}
				},
			});

			await expect(
				useCase.execute({
					email: VALID_EMAIL,
					password: VALID_PASSWORD,
					lang: "en",
				}),
			).rejects.toBe(boom);
			expectNoLogs(logSpies);
		},
	);
});
