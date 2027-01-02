import { describe, expect, it, vi } from "vitest";
import { NoOpLogger } from "~/shared/logging/NoOpLogger";
import { ValidationError } from "~/shared/errors";
import { expectDomainError } from "../../../../../tests/helpers/expectDomainError";
import type { SystemConfigSnapshot } from "../../domain/SystemReadinessReport";
import type { ISystemConfigPort } from "../ports/ISystemConfigPort";
import { GetSuperAdminLoginStateUseCase } from "./GetSuperAdminLoginState";

const SENTINEL_DB_URL = "postgresql://user:db-secret@localhost:5432/delta";
const SENTINEL_SESSION_SECRET = "super-secret-session-value";
const SENTINEL_SMTP_PASS = "smtp-secret-value";
const SENTINEL_SSO_SECRET = "sso-secret-value";
const SENTINEL_INVALID_AUTH = "secret_bogus_token";
const SENTINEL_REDIRECT = "https://evil.example/leak-canary?token=xyz";

function makeValidFormSnapshot(
	overrides: Partial<SystemConfigSnapshot> = {},
): SystemConfigSnapshot {
	return {
		databaseUrl: SENTINEL_DB_URL,
		sessionSecret: SENTINEL_SESSION_SECRET,
		nodeEnv: "production",
		emailTransport: "file",
		emailFrom: "no-reply@example.org",
		authenticationSupported: "form",
		publicUrl: "https://delta.example.org",
		...overrides,
	};
}

function makeValidSsoSnapshot(
	overrides: Partial<SystemConfigSnapshot> = {},
): SystemConfigSnapshot {
	return makeValidFormSnapshot({
		authenticationSupported: "sso_azure_b2c",
		ssoAzureB2CTenant: "tenant-name",
		ssoAzureB2CClientId: "client-id",
		ssoAzureB2CClientSecret: SENTINEL_SSO_SECRET,
		ssoAzureB2CUserflowLogin: "B2C_1_signin",
		ssoAzureB2CUserflowLoginRedirectUrl: "https://delta.example.org/sso/cb",
		...overrides,
	});
}

function makeConfigPort(snapshot: SystemConfigSnapshot): ISystemConfigPort & {
	getConfigSnapshot: ReturnType<typeof vi.fn<() => SystemConfigSnapshot>>;
} {
	return {
		getConfigSnapshot: vi.fn(() => snapshot),
	};
}

function makeSpyLogger() {
	const logger = new NoOpLogger();
	return {
		logger,
		info: vi.spyOn(logger, "info"),
		warn: vi.spyOn(logger, "warn"),
		error: vi.spyOn(logger, "error"),
		debug: vi.spyOn(logger, "debug"),
	};
}

function expectNoSecretsInPayload(payload: unknown): void {
	const serialized = JSON.stringify(payload);
	for (const forbidden of [
		SENTINEL_DB_URL,
		"db-secret",
		SENTINEL_SESSION_SECRET,
		SENTINEL_SMTP_PASS,
		SENTINEL_SSO_SECRET,
		SENTINEL_INVALID_AUTH,
		SENTINEL_REDIRECT,
		"leak-canary",
	]) {
		expect(serialized).not.toContain(forbidden);
	}
}

describe("GetSuperAdminLoginStateUseCase", () => {
	it("returns ready login state synchronously for healthy form-only config and preserves safe redirectTo", () => {
		const spies = makeSpyLogger();
		const configPort = makeConfigPort(makeValidFormSnapshot());
		const useCase = new GetSuperAdminLoginStateUseCase(
			spies.logger,
			configPort,
		);

		const dto = useCase.execute({
			lang: "en",
			rawRedirectTo: "/en/admin/fictitious-country-mgmt?tab=1#top",
		});

		expect(dto).toEqual({
			redirectTo: "/en/admin/fictitious-country-mgmt?tab=1#top",
			isFormAuthSupported: true,
			isSSOAuthSupported: false,
			hasConfigErrors: false,
		});
		expect(Object.keys(dto).sort()).toEqual([
			"hasConfigErrors",
			"isFormAuthSupported",
			"isSSOAuthSupported",
			"redirectTo",
		]);
		expect(spies.info).toHaveBeenCalledTimes(1);
		expect(spies.info).toHaveBeenCalledWith({
			msg: "super_admin_login.state_evaluated",
			hasConfigErrors: false,
			issueCount: 0,
			issueCodes: [],
			issueVariables: [],
			invalidAuthEntryCount: 0,
			isFormAuthSupported: true,
			isSSOAuthSupported: false,
			redirectFallbackUsed: false,
		});
		expect(spies.warn).not.toHaveBeenCalled();
		expect(spies.error).not.toHaveBeenCalled();
		expect(spies.debug).not.toHaveBeenCalled();
	});

	it("returns ready state for healthy SSO-only config", () => {
		const spies = makeSpyLogger();
		const useCase = new GetSuperAdminLoginStateUseCase(
			spies.logger,
			makeConfigPort(makeValidSsoSnapshot()),
		);

		const dto = useCase.execute({ lang: "en" });

		expect(dto).toEqual({
			redirectTo: "/en/admin/country-accounts",
			isFormAuthSupported: false,
			isSSOAuthSupported: true,
			hasConfigErrors: false,
		});
		expect(spies.info).toHaveBeenCalledTimes(1);
		expect(spies.info).toHaveBeenCalledWith({
			msg: "super_admin_login.state_evaluated",
			hasConfigErrors: false,
			issueCount: 0,
			issueCodes: [],
			issueVariables: [],
			invalidAuthEntryCount: 0,
			isFormAuthSupported: false,
			isSSOAuthSupported: true,
			redirectFallbackUsed: true,
		});
		expect(spies.warn).not.toHaveBeenCalled();
		expect(spies.error).not.toHaveBeenCalled();
		expect(spies.debug).not.toHaveBeenCalled();
	});

	it("returns ready state for healthy dual-mode config", () => {
		const spies = makeSpyLogger();
		const useCase = new GetSuperAdminLoginStateUseCase(
			spies.logger,
			makeConfigPort(
				makeValidSsoSnapshot({
					authenticationSupported: "form,sso_azure_b2c",
				}),
			),
		);

		const dto = useCase.execute({ lang: "fr" });

		expect(dto).toEqual({
			redirectTo: "/fr/admin/country-accounts",
			isFormAuthSupported: true,
			isSSOAuthSupported: true,
			hasConfigErrors: false,
		});
		expect(spies.info).toHaveBeenCalledTimes(1);
		expect(spies.info).toHaveBeenCalledWith({
			msg: "super_admin_login.state_evaluated",
			hasConfigErrors: false,
			issueCount: 0,
			issueCodes: [],
			issueVariables: [],
			invalidAuthEntryCount: 0,
			isFormAuthSupported: true,
			isSSOAuthSupported: true,
			redirectFallbackUsed: true,
		});
		expect(spies.warn).not.toHaveBeenCalled();
		expect(spies.error).not.toHaveBeenCalled();
		expect(spies.debug).not.toHaveBeenCalled();
	});

	it.each([
		["null", null],
		["undefined", undefined],
		["external URL", SENTINEL_REDIRECT],
		["non-admin path", "/en/hazardous-event"],
		["cross-language path", "/fr/admin/country-accounts"],
		["login loop", "/en/admin/login"],
		["logout loop", "/en/admin/logout"],
	])(
		"falls back to /:lang/admin/country-accounts for %s rawRedirectTo",
		(_label, rawRedirectTo) => {
			const spies = makeSpyLogger();
			const useCase = new GetSuperAdminLoginStateUseCase(
				spies.logger,
				makeConfigPort(makeValidFormSnapshot()),
			);

			const dto = useCase.execute({ lang: "en", rawRedirectTo });

			expect(dto.redirectTo).toBe("/en/admin/country-accounts");
			expect(spies.info).toHaveBeenCalledTimes(1);
			expect(spies.info).toHaveBeenCalledWith(
				expect.objectContaining({ redirectFallbackUsed: true }),
			);
			expectNoSecretsInPayload(spies.info.mock.calls[0][0]);
			expect(spies.warn).not.toHaveBeenCalled();
			expect(spies.error).not.toHaveBeenCalled();
			expect(spies.debug).not.toHaveBeenCalled();
		},
	);

	it("returns hasConfigErrors=true with zero leaked diagnostics on DTO and logs one warn line", () => {
		const spies = makeSpyLogger();
		const useCase = new GetSuperAdminLoginStateUseCase(
			spies.logger,
			makeConfigPort(
				makeValidFormSnapshot({
					emailTransport: "smtp",
					smtpHost: "smtp.example.org",
					smtpPort: "587",
					smtpUser: "smtp-user",
					smtpPass: undefined,
					publicUrl: undefined,
				}),
			),
		);

		const dto = useCase.execute({
			lang: "en",
			rawRedirectTo: SENTINEL_REDIRECT,
		});

		expect(dto).toEqual({
			redirectTo: "/en/admin/country-accounts",
			isFormAuthSupported: true,
			isSSOAuthSupported: false,
			hasConfigErrors: true,
		});
		expect(Object.keys(dto).sort()).toEqual([
			"hasConfigErrors",
			"isFormAuthSupported",
			"isSSOAuthSupported",
			"redirectTo",
		]);
		const dtoJson = JSON.stringify(dto);
		expect(dtoJson).not.toContain("SMTP_PASS");
		expect(dtoJson).not.toContain("PUBLIC_URL");
		expectNoSecretsInPayload(dto);

		expect(spies.warn).toHaveBeenCalledTimes(1);
		expect(spies.warn).toHaveBeenCalledWith({
			msg: "super_admin_login.state_evaluated",
			hasConfigErrors: true,
			issueCount: 2,
			issueCodes: ["SMTP_PASS_MISSING", "PUBLIC_URL_MISSING"],
			issueVariables: ["SMTP_PASS", "PUBLIC_URL"],
			invalidAuthEntryCount: 0,
			isFormAuthSupported: true,
			isSSOAuthSupported: false,
			redirectFallbackUsed: true,
		});
		expectNoSecretsInPayload(spies.warn.mock.calls[0][0]);
		expect(spies.info).not.toHaveBeenCalled();
		expect(spies.error).not.toHaveBeenCalled();
		expect(spies.debug).not.toHaveBeenCalled();
	});

	it("logs one warn line with invalidAuthEntryCount (not raw invalidEntries) for mixed auth config", () => {
		const spies = makeSpyLogger();
		const useCase = new GetSuperAdminLoginStateUseCase(
			spies.logger,
			makeConfigPort(
				makeValidFormSnapshot({
					authenticationSupported: `form,${SENTINEL_INVALID_AUTH}`,
					smtpPass: SENTINEL_SMTP_PASS,
					ssoAzureB2CClientSecret: SENTINEL_SSO_SECRET,
				}),
			),
		);

		const dto = useCase.execute({
			lang: "en",
			rawRedirectTo: SENTINEL_REDIRECT,
		});

		expect(dto).toEqual({
			redirectTo: "/en/admin/country-accounts",
			isFormAuthSupported: true,
			isSSOAuthSupported: false,
			hasConfigErrors: false,
		});
		expectNoSecretsInPayload(dto);
		expect(spies.warn).toHaveBeenCalledTimes(1);
		expect(spies.warn).toHaveBeenCalledWith({
			msg: "super_admin_login.state_evaluated",
			hasConfigErrors: false,
			issueCount: 0,
			issueCodes: [],
			issueVariables: [],
			invalidAuthEntryCount: 1,
			isFormAuthSupported: true,
			isSSOAuthSupported: false,
			redirectFallbackUsed: true,
		});
		expectNoSecretsInPayload(spies.warn.mock.calls[0][0]);
		expect(spies.info).not.toHaveBeenCalled();
		expect(spies.error).not.toHaveBeenCalled();
		expect(spies.debug).not.toHaveBeenCalled();
	});

	it("emits only one warn line when both readiness errors and invalid auth entries occur", () => {
		const spies = makeSpyLogger();
		const useCase = new GetSuperAdminLoginStateUseCase(
			spies.logger,
			makeConfigPort(
				makeValidFormSnapshot({
					authenticationSupported: `form,${SENTINEL_INVALID_AUTH}`,
					emailFrom: undefined,
				}),
			),
		);

		const dto = useCase.execute({ lang: "en" });

		expect(dto.hasConfigErrors).toBe(true);
		expect(spies.warn).toHaveBeenCalledTimes(1);
		expect(spies.warn).toHaveBeenCalledWith(
			expect.objectContaining({
				hasConfigErrors: true,
				issueCount: 1,
				issueCodes: ["EMAIL_FROM_MISSING"],
				issueVariables: ["EMAIL_FROM"],
				invalidAuthEntryCount: 1,
			}),
		);
		expectNoSecretsInPayload(spies.warn.mock.calls[0][0]);
		expect(spies.info).not.toHaveBeenCalled();
		expect(spies.error).not.toHaveBeenCalled();
		expect(spies.debug).not.toHaveBeenCalled();
	});

	it.each([
		["empty", "", "lang must not be empty"],
		["whitespace", "   ", "lang must not be empty"],
		["path traversal", "../en", "lang must be a valid language segment"],
		["uppercase", "EN", "lang must be a valid language segment"],
	])(
		"throws ValidationError for %s lang before reading config or logging",
		(_label, lang, expectedMessage) => {
			const spies = makeSpyLogger();
			const configPort = makeConfigPort(makeValidFormSnapshot());
			const useCase = new GetSuperAdminLoginStateUseCase(
				spies.logger,
				configPort,
			);

			expectDomainError(
				() => useCase.execute({ lang }),
				ValidationError,
				expectedMessage,
			);
			expect(configPort.getConfigSnapshot).not.toHaveBeenCalled();
			expect(spies.info).not.toHaveBeenCalled();
			expect(spies.warn).not.toHaveBeenCalled();
			expect(spies.error).not.toHaveBeenCalled();
			expect(spies.debug).not.toHaveBeenCalled();
		},
	);

	it.each([
		["undefined", undefined],
		["empty string", ""],
		["whitespace only", "   "],
		["wholly invalid", "unknown_provider,legacy_ldap"],
	])(
		"throws ValidationError without logging when authenticationSupported is %s",
		(_label, authenticationSupported) => {
			const spies = makeSpyLogger();
			const useCase = new GetSuperAdminLoginStateUseCase(
				spies.logger,
				makeConfigPort(makeValidFormSnapshot({ authenticationSupported })),
			);

			expectDomainError(
				() => useCase.execute({ lang: "en" }),
				ValidationError,
				"At least one authentication method must be configured",
			);
			expect(spies.info).not.toHaveBeenCalled();
			expect(spies.warn).not.toHaveBeenCalled();
			expect(spies.error).not.toHaveBeenCalled();
			expect(spies.debug).not.toHaveBeenCalled();
		},
	);

	it("propagates config port errors unmodified without logging", () => {
		const spies = makeSpyLogger();
		const portError = new Error("config read failed");
		const configPort: ISystemConfigPort = {
			getConfigSnapshot: () => {
				throw portError;
			},
		};
		const useCase = new GetSuperAdminLoginStateUseCase(
			spies.logger,
			configPort,
		);

		expect(() => useCase.execute({ lang: "en" })).toThrow(portError);
		expect(spies.info).not.toHaveBeenCalled();
		expect(spies.warn).not.toHaveBeenCalled();
		expect(spies.error).not.toHaveBeenCalled();
		expect(spies.debug).not.toHaveBeenCalled();
	});
});
