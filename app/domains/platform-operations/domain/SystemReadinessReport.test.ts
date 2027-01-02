import { describe, expect, it } from "vitest";
import {
	SystemReadinessReport,
	type ReadinessIssue,
	type SystemConfigSnapshot,
} from "./SystemReadinessReport";

function validSnapshot(
	overrides: Partial<SystemConfigSnapshot> = {},
): SystemConfigSnapshot {
	return {
		databaseUrl: "postgresql://user:pass@localhost:5432/delta",
		sessionSecret: "random-production-grade-secret",
		nodeEnv: "production",
		emailTransport: "file",
		emailFrom: "noreply@example.org",
		authenticationSupported: "form",
		publicUrl: "http://localhost:3000",
		...overrides,
	};
}

describe("SystemReadinessReport", () => {
	it("reports ready for valid file-transport form configuration", () => {
		const report = SystemReadinessReport.evaluate(validSnapshot());

		expect(report.isReady).toBe(true);
		expect(report.hasErrors).toBe(false);
		expect(report.issues).toEqual([]);
	});

	it("reports ready for valid smtp + sso_azure_b2c + display-name EMAIL_FROM + bare hostname PUBLIC_URL", () => {
		const report = SystemReadinessReport.evaluate(
			validSnapshot({
				emailTransport: "smtp",
				smtpHost: "smtp.example.org",
				smtpPort: "587",
				smtpUser: "mailer",
				smtpPass: "secret-smtp-pass",
				emailFrom: '"Example (from example.env file)" <no-reply@example.com>',
				authenticationSupported: "form,sso_azure_b2c",
				ssoAzureB2CTenant: "tenant-name",
				ssoAzureB2CClientId: "client-id",
				ssoAzureB2CClientSecret: "secret-sso-value",
				ssoAzureB2CUserflowLogin: "B2C_1_LOGIN",
				ssoAzureB2CUserflowLoginRedirectUrl:
					"https://delta.example.org/sso/azure-b2c/callback",
				publicUrl: "delta.example.org",
			}),
		);

		expect(report.isReady).toBe(true);
		expect(report.hasErrors).toBe(false);
		expect(report.issues).toEqual([]);
	});

	describe("DATABASE_URL checks", () => {
		it.each([undefined, "", "   "])(
			"reports DATABASE_URL_MISSING for %j",
			(databaseUrl) => {
				const report = SystemReadinessReport.evaluate(
					validSnapshot({ databaseUrl }),
				);
				expect(report.isReady).toBe(false);
				expect(report.hasErrors).toBe(true);
				expect(report.issues).toEqual([
					{
						variable: "DATABASE_URL",
						code: "DATABASE_URL_MISSING",
						message: "Database connection string is missing",
					},
				]);
			},
		);

		it("reports DATABASE_URL_INVALID when not starting with postgresql://", () => {
			const report = SystemReadinessReport.evaluate(
				validSnapshot({ databaseUrl: "mysql://user:pass@localhost/db" }),
			);
			expect(report.issues).toEqual([
				{
					variable: "DATABASE_URL",
					code: "DATABASE_URL_INVALID",
					message: "Database connection string must use postgresql://",
				},
			]);
		});
	});

	describe("SESSION_SECRET checks", () => {
		it.each([undefined, "", "   "])(
			"reports SESSION_SECRET_MISSING for %j",
			(sessionSecret) => {
				const report = SystemReadinessReport.evaluate(
					validSnapshot({ sessionSecret }),
				);
				expect(report.issues).toEqual([
					{
						variable: "SESSION_SECRET",
						code: "SESSION_SECRET_MISSING",
						message: "Session secret is missing",
					},
				]);
			},
		);

		it("reports SESSION_SECRET_DEFAULT_IN_PRODUCTION only when nodeEnv is production", () => {
			const prodReport = SystemReadinessReport.evaluate(
				validSnapshot({
					nodeEnv: "production",
					sessionSecret: "not-random-dev-secret",
				}),
			);
			expect(prodReport.issues).toEqual([
				{
					variable: "SESSION_SECRET",
					code: "SESSION_SECRET_DEFAULT_IN_PRODUCTION",
					message:
						"Session secret must not use the default value in production",
				},
			]);

			const devReport = SystemReadinessReport.evaluate(
				validSnapshot({
					nodeEnv: "development",
					sessionSecret: "not-random-dev-secret",
				}),
			);
			expect(devReport.isReady).toBe(true);

			const unsetEnvReport = SystemReadinessReport.evaluate(
				validSnapshot({
					nodeEnv: undefined,
					sessionSecret: "not-random-dev-secret",
				}),
			);
			expect(unsetEnvReport.isReady).toBe(true);
		});
	});

	describe("EMAIL_TRANSPORT and conditional SMTP checks", () => {
		it.each([undefined, "", "   "])(
			"reports EMAIL_TRANSPORT_MISSING for %j",
			(emailTransport) => {
				const report = SystemReadinessReport.evaluate(
					validSnapshot({ emailTransport }),
				);
				expect(report.issues).toEqual([
					{
						variable: "EMAIL_TRANSPORT",
						code: "EMAIL_TRANSPORT_MISSING",
						message: "Email transport configuration is missing",
					},
				]);
			},
		);

		it.each(["smtp", " smtp "])(
			"requires SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS when emailTransport is %j",
			(emailTransport) => {
				const report = SystemReadinessReport.evaluate(
					validSnapshot({
						emailTransport,
						smtpHost: "   ",
						smtpPort: "",
						smtpUser: undefined,
						smtpPass: undefined,
					}),
				);
				expect(report.issues).toEqual([
					{
						variable: "SMTP_HOST",
						code: "SMTP_HOST_MISSING",
						message: "SMTP host is required when using SMTP transport",
					},
					{
						variable: "SMTP_PORT",
						code: "SMTP_PORT_MISSING",
						message: "SMTP port is required when using SMTP transport",
					},
					{
						variable: "SMTP_USER",
						code: "SMTP_USER_MISSING",
						message: "SMTP username is required when using SMTP transport",
					},
					{
						variable: "SMTP_PASS",
						code: "SMTP_PASS_MISSING",
						message: "SMTP password is required when using SMTP transport",
					},
				]);
			},
		);

		it("skips SMTP checks for trimmed file transport", () => {
			const report = SystemReadinessReport.evaluate(
				validSnapshot({ emailTransport: " file " }),
			);
			expect(report.isReady).toBe(true);
		});

		it.each(["sendgrid", "  sendgrid  ", "SMTP", "FILE"])(
			"reports EMAIL_TRANSPORT_INVALID for unsupported transport %j",
			(emailTransport) => {
				const report = SystemReadinessReport.evaluate(
					validSnapshot({ emailTransport }),
				);
				expect(report.isReady).toBe(false);
				expect(report.issues).toEqual([
					{
						variable: "EMAIL_TRANSPORT",
						code: "EMAIL_TRANSPORT_INVALID",
						message: "Email transport must be 'file' or 'smtp'",
					},
				]);
			},
		);
	});

	describe("EMAIL_FROM checks", () => {
		it.each([undefined, "", "   "])(
			"reports EMAIL_FROM_MISSING for %j",
			(emailFrom) => {
				const report = SystemReadinessReport.evaluate(
					validSnapshot({ emailFrom }),
				);
				expect(report.issues).toEqual([
					{
						variable: "EMAIL_FROM",
						code: "EMAIL_FROM_MISSING",
						message: "Email sender address is missing",
					},
				]);
			},
		);

		it.each([
			"no-at-sign.example.org",
			"no-dot@localhost",
			"@.",
			"foo.bar@",
			"a..b@example.org",
			"admin@exa_mple.org",
			'"Dr. Ops" <admin@localhost>',
			"a@b.org\r\nBcc:evil@evil.com",
			'"Evil\nHeader" <ops@example.org>',
			"<ops@example.org",
			"ops@example.org>",
			"<ops@example.org> trailing",
			"<a@b.org> <c@d.org>",
			"<>",
		])("reports EMAIL_FROM_INVALID for %j", (emailFrom) => {
			const report = SystemReadinessReport.evaluate(
				validSnapshot({ emailFrom }),
			);
			expect(report.issues).toEqual([
				{
					variable: "EMAIL_FROM",
					code: "EMAIL_FROM_INVALID",
					message: "Email sender address appears to be invalid",
				},
			]);
		});

		it.each([
			"noreply@example.org",
			'"Example (from example.env file)" <no-reply@example.com>',
			'  "Example" <no-reply@example.com>  ',
			"<ops@example.org>",
		])("accepts valid EMAIL_FROM %j", (emailFrom) => {
			const report = SystemReadinessReport.evaluate(
				validSnapshot({ emailFrom }),
			);
			expect(report.isReady).toBe(true);
		});
	});

	describe("AUTHENTICATION_SUPPORTED and conditional Azure B2C SSO checks", () => {
		it.each([undefined, "", "   ", " , , "])(
			"reports AUTHENTICATION_SUPPORTED_MISSING for %j",
			(authenticationSupported) => {
				const report = SystemReadinessReport.evaluate(
					validSnapshot({ authenticationSupported }),
				);
				expect(report.issues).toEqual([
					{
						variable: "AUTHENTICATION_SUPPORTED",
						code: "AUTHENTICATION_SUPPORTED_MISSING",
						message: "Authentication methods configuration is missing",
					},
				]);
			},
		);

		it("reports AUTHENTICATION_SUPPORTED_INVALID when non-empty config has zero valid methods", () => {
			const report = SystemReadinessReport.evaluate(
				validSnapshot({
					authenticationSupported: "invalid_provider,unknown_mode",
				}),
			);
			expect(report.issues).toEqual([
				{
					variable: "AUTHENTICATION_SUPPORTED",
					code: "AUTHENTICATION_SUPPORTED_INVALID",
					message: "No supported authentication methods are configured",
				},
			]);
		});

		it("accepts mixed config when at least one valid auth method is present", () => {
			const report = SystemReadinessReport.evaluate(
				validSnapshot({ authenticationSupported: "form,unknown_mode" }),
			);
			expect(report.isReady).toBe(true);
		});

		it.each(["sso_azure_b2c", "form, sso_azure_b2c"])(
			"requires all 5 live Azure B2C SSO settings when authenticationSupported is %j",
			(authenticationSupported) => {
				const report = SystemReadinessReport.evaluate(
					validSnapshot({
						authenticationSupported,
						ssoAzureB2CTenant: "",
						ssoAzureB2CClientId: "   ",
						ssoAzureB2CClientSecret: undefined,
						ssoAzureB2CUserflowLogin: "",
						ssoAzureB2CUserflowLoginRedirectUrl: "   ",
					}),
				);
				expect(report.issues).toEqual([
					{
						variable: "SSO_AZURE_B2C_TENANT",
						code: "SSO_AZURE_B2C_TENANT_MISSING",
						message: "Azure B2C tenant is required when SSO is enabled",
					},
					{
						variable: "SSO_AZURE_B2C_CLIENT_ID",
						code: "SSO_AZURE_B2C_CLIENT_ID_MISSING",
						message: "Azure B2C client ID is required when SSO is enabled",
					},
					{
						variable: "SSO_AZURE_B2C_CLIENT_SECRET",
						code: "SSO_AZURE_B2C_CLIENT_SECRET_MISSING",
						message: "Azure B2C client secret is required when SSO is enabled",
					},
					{
						variable: "SSO_AZURE_B2C_USERFLOW_LOGIN",
						code: "SSO_AZURE_B2C_USERFLOW_LOGIN_MISSING",
						message:
							"Azure B2C login user flow is required when SSO is enabled",
					},
					{
						variable: "SSO_AZURE_B2C_USERFLOW_LOGIN_REDIRECT_URL",
						code: "SSO_AZURE_B2C_USERFLOW_LOGIN_REDIRECT_URL_MISSING",
						message:
							"Azure B2C login redirect URL is required when SSO is enabled",
					},
				]);
			},
		);

		it("rejects false-ready SSO config when tenant/client credentials are present but userflow and login redirect URL are missing", () => {
			const report = SystemReadinessReport.evaluate(
				validSnapshot({
					authenticationSupported: "sso_azure_b2c",
					ssoAzureB2CTenant: "tenant-name",
					ssoAzureB2CClientId: "client-id",
					ssoAzureB2CClientSecret: "secret-sso-value",
					ssoAzureB2CUserflowLogin: undefined,
					ssoAzureB2CUserflowLoginRedirectUrl: undefined,
				}),
			);
			expect(report.isReady).toBe(false);
			expect(report.issues).toEqual([
				{
					variable: "SSO_AZURE_B2C_USERFLOW_LOGIN",
					code: "SSO_AZURE_B2C_USERFLOW_LOGIN_MISSING",
					message: "Azure B2C login user flow is required when SSO is enabled",
				},
				{
					variable: "SSO_AZURE_B2C_USERFLOW_LOGIN_REDIRECT_URL",
					code: "SSO_AZURE_B2C_USERFLOW_LOGIN_REDIRECT_URL_MISSING",
					message:
						"Azure B2C login redirect URL is required when SSO is enabled",
				},
			]);
		});
	});

	describe("PUBLIC_URL checks", () => {
		it.each([undefined, "", "   "])(
			"reports PUBLIC_URL_MISSING for %j",
			(publicUrl) => {
				const report = SystemReadinessReport.evaluate(
					validSnapshot({ publicUrl }),
				);
				expect(report.issues).toEqual([
					{
						variable: "PUBLIC_URL",
						code: "PUBLIC_URL_MISSING",
						message: "PUBLIC_URL is not set",
					},
				]);
			},
		);

		it.each([
			"ftp://invalid.example.org",
			"ftp:21",
			"javascript://evil",
			"javascript:alert(1)",
			"javascript:3000",
			"http:3000",
			"mailto:ops@un.org",
			"https://",
			"https:///path",
			"https://?foo=bar",
			"https://#hash",
			"/just/a/path",
			"//evil.com",
			"\\evil.com",
			"https://\\evil.com",
			"https://example.org/a\u0000b",
			"https://example.org\r\n",
			"https://example.org/a\tb",
			"http://exa mple.org",
			"not a url",
			"https://:3000",
			".",
			"..",
			"https://.",
			"https://..",
			"https://.example.org",
			"https://example..org",
			"https://example.org.",
			"https://-example.org",
			"https://example-.org",
			"https://example_.org",
			"https://a_b.example.org",
			"https://user:password@example.org",
			"https://user@example.org",
			"https://:password@example.org",
			"https://@example.org",
			"user@example.org",
			"user:password@example.org",
			"@example.org",
			"https://example.org?foo=bar",
			"https://example.org?",
			"https://example.org#section",
			"https://example.org#",
			`https://${"a".repeat(64)}.example.org`,
			`https://${Array(5).fill("a".repeat(51)).join(".")}`,
		])("reports PUBLIC_URL_INVALID for %j", (publicUrl) => {
			const report = SystemReadinessReport.evaluate(
				validSnapshot({ publicUrl }),
			);
			expect(report.issues).toEqual([
				{
					variable: "PUBLIC_URL",
					code: "PUBLIC_URL_INVALID",
					message: "PUBLIC_URL must be a valid HTTP or HTTPS URL",
				},
			]);
		});

		it.each([
			"http://localhost:3000",
			"http://127.0.0.1:3000",
			"127.0.0.1:3000",
			"https://delta.example.org",
			"https://delta.example.org/@org",
			"  https://delta.example.org  ",
			"HTTPS://delta.example.org/app",
			"http://[::1]:3000",
			"[::1]:3000",
			"delta.example.org",
			"delta.example.org:8443/app",
			"localhost:3000",
			"localhost:3000/app",
			`https://${"a".repeat(63)}.example.org`,
			`https://${["a".repeat(50), "b".repeat(50), "c".repeat(50), "d".repeat(50), "e".repeat(49)].join(".")}`,
		])("accepts valid PUBLIC_URL %s", (publicUrl) => {
			const report = SystemReadinessReport.evaluate(
				validSnapshot({ publicUrl }),
			);
			expect(report.isReady).toBe(true);
		});
	});

	it("handles non-string runtime snapshot fields safely as missing values", () => {
		// runtime boundary: exercise non-TS callers passing non-string snapshot properties
		const nonStringSnapshot = {
			databaseUrl: 123,
			sessionSecret: null,
			emailTransport: true,
			emailFrom: {},
			authenticationSupported: 99,
			publicUrl: [],
		} as unknown as SystemConfigSnapshot;

		const report = SystemReadinessReport.evaluate(nonStringSnapshot);

		expect(report.isReady).toBe(false);
		expect(report.issues.map((issue) => issue.code)).toEqual([
			"DATABASE_URL_MISSING",
			"SESSION_SECRET_MISSING",
			"EMAIL_TRANSPORT_MISSING",
			"EMAIL_FROM_MISSING",
			"AUTHENTICATION_SUPPORTED_MISSING",
			"PUBLIC_URL_MISSING",
		]);
	});

	it("never leaks secret or raw environment values in issues and isolates returned array and issue objects", () => {
		const secrets = [
			"mysql://user:SUPER_SECRET_DB_PASS@db/app",
			"not-random-dev-secret",
			"SUPER_SECRET_SMTP_PASS",
			"SUPER_SECRET_SSO_CLIENT_SECRET",
			"bad-secret-sender",
			"https://admin:SUPER_SECRET_PUBLIC_URL_PASS@secret-host.example.org",
		];

		const report = SystemReadinessReport.evaluate({
			databaseUrl: secrets[0],
			sessionSecret: secrets[1],
			nodeEnv: "production",
			emailTransport: "smtp",
			smtpHost: "",
			smtpPort: "587",
			smtpUser: "mailer",
			smtpPass: secrets[2],
			emailFrom: secrets[4],
			authenticationSupported: "sso_azure_b2c",
			ssoAzureB2CTenant: "",
			ssoAzureB2CClientId: "client-id",
			ssoAzureB2CClientSecret: secrets[3],
			ssoAzureB2CUserflowLogin: "B2C_1_LOGIN",
			ssoAzureB2CUserflowLoginRedirectUrl:
				"https://delta.example.org/sso/azure-b2c/callback",
			publicUrl: secrets[5],
		});

		expect(report.isReady).toBe(false);
		expect(report.issues).toHaveLength(6);

		const serialized = JSON.stringify(report.issues);
		for (const secret of secrets) {
			expect(serialized).not.toContain(secret);
		}

		const firstRead = report.issues;
		const originalCount = firstRead.length;
		const originalFirstMessage = firstRead[0].message;
		// runtime boundary: verify defensive clone resists downstream mutation of returned array and issue objects
		(firstRead as ReadinessIssue[]).push({
			variable: "PUBLIC_URL",
			code: "PUBLIC_URL_MISSING",
			message: "injected",
		});
		(firstRead[0] as { message: string }).message = "tampered";

		expect(report.issues).toHaveLength(originalCount);
		expect(report.issues[0].message).toBe(originalFirstMessage);
	});

	it("enforces private constructor and readonly getters at compile time", () => {
		function _typeChecks(report: SystemReadinessReport) {
			// @ts-expect-error — constructor is private; callers must use SystemReadinessReport.evaluate()
			new SystemReadinessReport([]);
			// @ts-expect-error — isReady getter is read-only
			report.isReady = true;
			// @ts-expect-error — hasErrors getter is read-only
			report.hasErrors = false;
		}
		expect(typeof _typeChecks).toBe("function");
	});
});
