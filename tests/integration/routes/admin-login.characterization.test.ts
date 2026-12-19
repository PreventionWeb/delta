import "../db/setup";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RouterContextProvider } from "react-router";
import { eq } from "drizzle-orm";
import { dr } from "~/db.server";
import { superAdminUsersTable } from "../db/testSchema/superAdminUsersTable";
import { passwordHash } from "~/utils/passwordUtil";
import {
	createSuperAdminSession,
	getSuperAdminSession,
	initCookieStorage,
	sessionCookie,
} from "~/utils/session";
import { createTranslationGetter } from "~/backend.server/translations";
import {
	action as adminLoginAction,
	getSafeRedirectTo,
	loader as adminLoginLoader,
} from "~/routes/$lang+/admin+/login";

const MANAGED_ENV_KEYS = [
	"DATABASE_URL",
	"SESSION_SECRET",
	"EMAIL_TRANSPORT",
	"SMTP_HOST",
	"SMTP_PORT",
	"SMTP_USER",
	"SMTP_PASS",
	"EMAIL_FROM",
	"AUTHENTICATION_SUPPORTED",
	"SSO_AZURE_B2C_TENANT",
	"SSO_AZURE_B2C_CLIENT_ID",
	"SSO_AZURE_B2C_CLIENT_SECRET",
	"PUBLIC_URL",
] as const;

type EnvSnapshot = Partial<Record<(typeof MANAGED_ENV_KEYS)[number], string>>;

function snapshotEnv(): EnvSnapshot {
	const snap: EnvSnapshot = {};
	for (const key of MANAGED_ENV_KEYS) {
		snap[key] = process.env[key];
	}
	return snap;
}

function restoreEnv(snap: EnvSnapshot) {
	for (const key of MANAGED_ENV_KEYS) {
		const value = snap[key];
		if (value === undefined) {
			delete process.env[key];
		} else {
			process.env[key] = value;
		}
	}
}

function setValidEnv(overrides: EnvSnapshot = {}) {
	process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/delta_test";
	process.env.SESSION_SECRET = "test-session-secret-value";
	process.env.EMAIL_TRANSPORT = "file";
	process.env.EMAIL_FROM = "noreply@example.org";
	process.env.AUTHENTICATION_SUPPORTED = "form";
	process.env.PUBLIC_URL = "http://localhost:3000";
	delete process.env.SMTP_HOST;
	delete process.env.SMTP_PORT;
	delete process.env.SMTP_USER;
	delete process.env.SMTP_PASS;
	delete process.env.SSO_AZURE_B2C_TENANT;
	delete process.env.SSO_AZURE_B2C_CLIENT_ID;
	delete process.env.SSO_AZURE_B2C_CLIENT_SECRET;

	for (const [key, value] of Object.entries(overrides)) {
		if (value === undefined) {
			delete process.env[key];
		} else {
			process.env[key] = value;
		}
	}
}

function cookiePair(setCookieHeader: string | null): string {
	expect(setCookieHeader).toBeTruthy();
	return (setCookieHeader as string).split(";")[0];
}

function makeLoaderArgs(
	url: string,
	options?: { lang?: string; cookie?: string },
) {
	const lang = options?.lang ?? "en";
	const headers: HeadersInit = options?.cookie
		? { Cookie: options.cookie }
		: {};
	return {
		request: new Request(url, { headers }),
		params: { lang },
		context: new RouterContextProvider(),
		unstable_pattern: "/:lang/admin/login",
	} as any;
}

function makeActionArgs(
	url: string,
	formEntries: Record<string, string>,
	options?: { lang?: string; cookie?: string },
) {
	const lang = options?.lang ?? "en";
	const formData = new FormData();
	for (const [key, value] of Object.entries(formEntries)) {
		formData.append(key, value);
	}
	const headers: HeadersInit = options?.cookie
		? { Cookie: options.cookie }
		: {};
	return {
		request: new Request(url, {
			method: "POST",
			headers,
			body: formData,
		}),
		params: { lang },
		context: new RouterContextProvider(),
		unstable_pattern: "/:lang/admin/login",
	} as any;
}

async function issueCsrfFromLoader(lang = "en") {
	const res = (await adminLoginLoader(
		makeLoaderArgs(`http://localhost:3000/${lang}/admin/login`, { lang }),
	)) as Response;
	const body = (await res.json()) as {
		redirectTo: string;
		isFormAuthSupported: boolean;
		isSSOAuthSupported: boolean;
		hasConfigErrors: boolean;
		csrfToken: string;
	};
	return {
		body,
		cookie: cookiePair(res.headers.get("Set-Cookie")),
	};
}

describe("admin/login route characterization (baseline before CA migration)", () => {
	let savedEnv: EnvSnapshot;
	const createdAdminIds: string[] = [];

	beforeAll(() => {
		initCookieStorage();
		globalThis.createTranslationGetter = createTranslationGetter;
	});

	beforeEach(() => {
		savedEnv = snapshotEnv();
		setValidEnv();
	});

	afterEach(async () => {
		restoreEnv(savedEnv);
		while (createdAdminIds.length > 0) {
			const id = createdAdminIds.pop()!;
			await dr
				.delete(superAdminUsersTable)
				.where(eq(superAdminUsersTable.id, id));
		}
	});

	async function seedSuperAdmin(
		email?: string,
		plainPassword = "Password123!",
	) {
		const finalEmail = email ?? `sa-${crypto.randomUUID()}@example.org`;
		const [row] = await dr
			.insert(superAdminUsersTable)
			.values({
				email: finalEmail,
				password: passwordHash(plainPassword),
				firstName: "Super",
				lastName: "Admin",
			})
			.returning({
				id: superAdminUsersTable.id,
				email: superAdminUsersTable.email,
			});
		createdAdminIds.push(row.id);
		return { id: row.id, email: row.email, password: plainPassword };
	}

	describe("loader (GET /:lang/admin/login)", () => {
		it("redirects an already-authenticated Super Admin to /en/admin/country-accounts by default", async () => {
			const { "Set-Cookie": saSetCookie } =
				await createSuperAdminSession("sa-existing-id");
			const res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login", {
					cookie: cookiePair(saSetCookie),
				}),
			)) as Response;

			expect(res.status).toBe(302);
			expect(res.headers.get("Location")).toBe("/en/admin/country-accounts");
		});

		it("redirects an already-authenticated Super Admin to a safe redirectTo query param", async () => {
			const { "Set-Cookie": saSetCookie } =
				await createSuperAdminSession("sa-existing-id");
			const res = (await adminLoginLoader(
				makeLoaderArgs(
					"http://localhost:3000/en/admin/login?redirectTo=%2Fen%2Fadmin%2Ffictitious-country-mgmt",
					{ cookie: cookiePair(saSetCookie) },
				),
			)) as Response;

			expect(res.status).toBe(302);
			expect(res.headers.get("Location")).toBe(
				"/en/admin/fictitious-country-mgmt",
			);
		});

		it("returns auth flags, redirectTo, csrfToken and sets loginOrigin='admin' + csrfToken in __session", async () => {
			const res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;

			expect(res.status).toBe(200);
			const body = (await res.json()) as Record<string, unknown>;
			expect(body.redirectTo).toBe("/en/admin/country-accounts");
			expect(body.isFormAuthSupported).toBe(true);
			expect(body.isSSOAuthSupported).toBe(false);
			expect(body.hasConfigErrors).toBe(false);
			expect(typeof body.csrfToken).toBe("string");
			expect((body.csrfToken as string).length).toBeGreaterThan(0);

			const setCookie = res.headers.get("Set-Cookie");
			expect(setCookie).toContain("__session=");
			const session = await sessionCookie().getSession(cookiePair(setCookie));
			expect(session.get("loginOrigin")).toBe("admin");
			expect(session.get("csrfToken")).toBe(body.csrfToken);
		});

		it("reports hasConfigErrors=true without leaking env var names or secret values", async () => {
			setValidEnv({ EMAIL_FROM: "" });
			let res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;
			let body = (await res.json()) as Record<string, unknown>;
			expect(res.status).toBe(200);
			expect(body.hasConfigErrors).toBe(true);
			expect(JSON.stringify(body)).not.toContain("EMAIL_FROM");
			expect(JSON.stringify(body)).not.toContain("SESSION_SECRET");

			setValidEnv({ PUBLIC_URL: "" });
			res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;
			body = (await res.json()) as Record<string, unknown>;
			expect(body.hasConfigErrors).toBe(true);
			expect(JSON.stringify(body)).not.toContain("PUBLIC_URL");

			// Characterization quirk: configIsPublicUrlValid prepends "https://" when
			// a value lacks http(s)://, so "ftp://..." parses as https://ftp/... (valid).
			setValidEnv({ PUBLIC_URL: "ftp://invalid.example.org" });
			res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;
			body = (await res.json()) as Record<string, unknown>;
			expect(body.hasConfigErrors).toBe(false);

			setValidEnv({ EMAIL_TRANSPORT: "smtp" });
			res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;
			body = (await res.json()) as Record<string, unknown>;
			expect(body.hasConfigErrors).toBe(true);
			expect(JSON.stringify(body)).not.toContain("SMTP_HOST");

			setValidEnv({ AUTHENTICATION_SUPPORTED: "sso_azure_b2c" });
			res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;
			body = (await res.json()) as Record<string, unknown>;
			expect(body.hasConfigErrors).toBe(true);
			expect(JSON.stringify(body)).not.toContain("SSO_AZURE_B2C_TENANT");
		});

		it("reflects AUTHENTICATION_SUPPORTED combinations and empty/invalid fallback to form", async () => {
			setValidEnv({
				AUTHENTICATION_SUPPORTED: "form,sso_azure_b2c",
				SSO_AZURE_B2C_TENANT: "tenant",
				SSO_AZURE_B2C_CLIENT_ID: "client-id",
				SSO_AZURE_B2C_CLIENT_SECRET: "client-secret",
			});
			let res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;
			let body = (await res.json()) as Record<string, unknown>;
			expect(body.isFormAuthSupported).toBe(true);
			expect(body.isSSOAuthSupported).toBe(true);
			expect(body.hasConfigErrors).toBe(false);

			setValidEnv({
				AUTHENTICATION_SUPPORTED: "sso_azure_b2c",
				SSO_AZURE_B2C_TENANT: "tenant",
				SSO_AZURE_B2C_CLIENT_ID: "client-id",
				SSO_AZURE_B2C_CLIENT_SECRET: "client-secret",
			});
			res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;
			body = (await res.json()) as Record<string, unknown>;
			expect(body.isFormAuthSupported).toBe(false);
			expect(body.isSSOAuthSupported).toBe(true);
			expect(body.hasConfigErrors).toBe(false);

			// config.ts defaults empty AUTHENTICATION_SUPPORTED back to ["form"]
			setValidEnv({ AUTHENTICATION_SUPPORTED: "" });
			res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;
			body = (await res.json()) as Record<string, unknown>;
			expect(body.isFormAuthSupported).toBe(true);
			expect(body.isSSOAuthSupported).toBe(false);
			expect(body.hasConfigErrors).toBe(true);

			// Characterization quirk: _configAuthSupported() discards invalid entries and
			// defaults to ["form"], while validateRequiredEnvVars() only checks emptiness.
			setValidEnv({
				AUTHENTICATION_SUPPORTED: "invalid_provider,unknown_mode",
			});
			res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login"),
			)) as Response;
			body = (await res.json()) as Record<string, unknown>;
			expect(body.isFormAuthSupported).toBe(true);
			expect(body.isSSOAuthSupported).toBe(false);
			expect(body.hasConfigErrors).toBe(false);
		});

		it("falls back to /:lang/admin/country-accounts for unsafe redirectTo values", async () => {
			for (const unsafe of ["https://evil.com", "//evil.com"]) {
				const res = (await adminLoginLoader(
					makeLoaderArgs(
						`http://localhost:3000/en/admin/login?redirectTo=${encodeURIComponent(unsafe)}`,
					),
				)) as Response;
				const body = (await res.json()) as { redirectTo: string };
				expect(body.redirectTo).toBe("/en/admin/country-accounts");
			}

			const frRes = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/fr/admin/login", { lang: "fr" }),
			)) as Response;
			const frBody = (await frRes.json()) as { redirectTo: string };
			expect(frBody.redirectTo).toBe("/fr/admin/country-accounts");
		});

		it("[LEGACY QUIRK — Phase 4a fix] wipes existing regular-user __session sessionId on GET", async () => {
			const existingSession = await sessionCookie().getSession();
			existingSession.set("sessionId", "regular-user-sess");
			const existingCookie = cookiePair(
				await sessionCookie().commitSession(existingSession),
			);

			const res = (await adminLoginLoader(
				makeLoaderArgs("http://localhost:3000/en/admin/login", {
					cookie: existingCookie,
				}),
			)) as Response;

			const updatedSession = await sessionCookie().getSession(
				cookiePair(res.headers.get("Set-Cookie")),
			);
			expect(updatedSession.get("sessionId")).toBeUndefined();
			expect(updatedSession.get("loginOrigin")).toBe("admin");
		});

		it("[LEGACY QUIRK — Phase 1b/4a fix] getSafeRedirectTo currently allows backslash and non-admin paths", () => {
			expect(
				getSafeRedirectTo("en", "/\\evil.com", "/admin/country-accounts"),
			).toBe("/\\evil.com");
			expect(
				getSafeRedirectTo(
					"en",
					"/en/hazardous-event",
					"/admin/country-accounts",
				),
			).toBe("/en/hazardous-event");
		});
	});

	describe("action (POST /:lang/admin/login)", () => {
		it("returns 400 when form authentication is disabled", async () => {
			setValidEnv({
				AUTHENTICATION_SUPPORTED: "sso_azure_b2c",
				SSO_AZURE_B2C_TENANT: "tenant",
				SSO_AZURE_B2C_CLIENT_ID: "client-id",
				SSO_AZURE_B2C_CLIENT_SECRET: "client-secret",
			});

			const res = (await adminLoginAction(
				makeActionArgs("http://localhost:3000/en/admin/login", {
					email: "sa@example.org",
					password: "Password123!",
				}),
			)) as Response;

			expect(res.status).toBe(400);
			const body = (await res.json()) as { errors: { general: string[] } };
			expect(body.errors.general[0]).toContain(
				"Form-based authentication is not available",
			);
		});

		it("returns 400 on missing or mismatched CSRF token", async () => {
			const missingRes = (await adminLoginAction(
				makeActionArgs("http://localhost:3000/en/admin/login", {
					email: "sa@example.org",
					password: "Password123!",
				}),
			)) as Response;
			expect(missingRes.status).toBe(400);
			const missingBody = (await missingRes.json()) as {
				errors: { general: string[] };
			};
			expect(missingBody.errors.general[0]).toContain("CSRF validation failed");

			const { cookie } = await issueCsrfFromLoader();
			const mismatchRes = (await adminLoginAction(
				makeActionArgs(
					"http://localhost:3000/en/admin/login",
					{
						email: "sa@example.org",
						password: "Password123!",
						csrfToken: "wrong-csrf-token",
					},
					{ cookie },
				),
			)) as Response;
			expect(mismatchRes.status).toBe(400);
			const mismatchBody = (await mismatchRes.json()) as {
				errors: { general: string[] };
			};
			expect(mismatchBody.errors.general[0]).toContain(
				"CSRF validation failed",
			);
		});

		it("returns the same generic 400 error for unknown email and wrong password", async () => {
			const sa = await seedSuperAdmin();
			const { body: loaderBody, cookie } = await issueCsrfFromLoader();

			const unknownEmailRes = (await adminLoginAction(
				makeActionArgs(
					"http://localhost:3000/en/admin/login",
					{
						email: "nobody@example.org",
						password: "Password123!",
						csrfToken: loaderBody.csrfToken,
					},
					{ cookie },
				),
			)) as Response;
			expect(unknownEmailRes.status).toBe(400);
			const unknownBody = (await unknownEmailRes.json()) as {
				errors: { general: string[] };
			};

			const wrongPassRes = (await adminLoginAction(
				makeActionArgs(
					"http://localhost:3000/en/admin/login",
					{
						email: sa.email,
						password: "WrongPassword!",
						csrfToken: loaderBody.csrfToken,
					},
					{ cookie },
				),
			)) as Response;
			expect(wrongPassRes.status).toBe(400);
			const wrongPassBody = (await wrongPassRes.json()) as {
				errors: { general: string[] };
			};

			expect(unknownBody.errors.general[0]).toBe(
				"Email or password do not match",
			);
			expect(wrongPassBody.errors.general[0]).toBe(
				unknownBody.errors.general[0],
			);
		});

		it("sets __super_admin_session and redirects to /en/admin/country-accounts on valid credentials", async () => {
			const sa = await seedSuperAdmin();
			const { body: loaderBody, cookie } = await issueCsrfFromLoader();

			const res = (await adminLoginAction(
				makeActionArgs(
					"http://localhost:3000/en/admin/login",
					{
						email: sa.email,
						password: sa.password,
						csrfToken: loaderBody.csrfToken,
					},
					{ cookie },
				),
			)) as Response;

			expect(res.status).toBe(302);
			expect(res.headers.get("Location")).toBe("/en/admin/country-accounts");

			const saCookieHeader = cookiePair(res.headers.get("Set-Cookie"));
			expect(saCookieHeader).toContain("__super_admin_session=");
			const resolved = await getSuperAdminSession(
				new Request("http://localhost:3000/en/admin/country-accounts", {
					headers: { Cookie: saCookieHeader },
				}),
			);
			expect(resolved).toEqual({ superAdminId: sa.id });
		});

		it("honors a safe redirectTo URL query parameter on successful login", async () => {
			const sa = await seedSuperAdmin();
			const { body: loaderBody, cookie } = await issueCsrfFromLoader();

			const res = (await adminLoginAction(
				makeActionArgs(
					"http://localhost:3000/en/admin/login?redirectTo=%2Fen%2Fadmin%2Ffictitious-country-mgmt",
					{
						email: sa.email,
						password: sa.password,
						csrfToken: loaderBody.csrfToken,
					},
					{ cookie },
				),
			)) as Response;

			expect(res.status).toBe(302);
			expect(res.headers.get("Location")).toBe(
				"/en/admin/fictitious-country-mgmt",
			);
		});

		it("rejects unsafe redirectTo URL query values on successful POST login and falls back to /:lang/admin/country-accounts", async () => {
			const sa = await seedSuperAdmin();

			for (const unsafe of ["https://evil.com", "//evil.com"]) {
				const { body: loaderBody, cookie } = await issueCsrfFromLoader();
				const res = (await adminLoginAction(
					makeActionArgs(
						`http://localhost:3000/en/admin/login?redirectTo=${encodeURIComponent(unsafe)}`,
						{
							email: sa.email,
							password: sa.password,
							csrfToken: loaderBody.csrfToken,
						},
						{ cookie },
					),
				)) as Response;

				expect(res.status).toBe(302);
				expect(res.headers.get("Location")).toBe("/en/admin/country-accounts");
			}
		});

		it("[LEGACY QUIRK — Phase 4a fix] ignores redirectTo when supplied only in FormData", async () => {
			const sa = await seedSuperAdmin();
			const { body: loaderBody, cookie } = await issueCsrfFromLoader();

			const res = (await adminLoginAction(
				makeActionArgs(
					"http://localhost:3000/en/admin/login",
					{
						email: sa.email,
						password: sa.password,
						csrfToken: loaderBody.csrfToken,
						redirectTo: "/en/admin/fictitious-country-mgmt",
					},
					{ cookie },
				),
			)) as Response;

			expect(res.status).toBe(302);
			expect(res.headers.get("Location")).toBe("/en/admin/country-accounts");
		});
	});
});
