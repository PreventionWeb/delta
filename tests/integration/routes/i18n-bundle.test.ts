import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoaderFunctionArgs } from "react-router";
import { RouterContextProvider } from "react-router";
import { loadScopedTranslations } from "~/backend.server/translations";
import { loader as i18nBundleLoader } from "~/routes/i18n+/$lang.$scope";

vi.mock("~/utils/session", () => ({
	getSuperAdminSession: vi.fn(),
	getUserFromSession: vi.fn(),
}));

import * as sessionModule from "~/utils/session";

function makeLoaderArgs(
	lang: string,
	scope: string,
	opts?: { query?: string; headers?: Record<string, string> },
): LoaderFunctionArgs {
	const query = opts?.query ? `?${opts.query}` : "";
	const url = `http://localhost:3000/i18n/${lang}/${scope}${query}`;
	return {
		request: new Request(url, { headers: opts?.headers }),
		url: new URL(url),
		pattern: "/i18n/:lang/:scope",
		params: { lang, scope },
		context: new RouterContextProvider(),
	};
}

describe("/i18n/:lang/:scope resource route", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(sessionModule.getSuperAdminSession).mockResolvedValue(undefined);
		vi.mocked(sessionModule.getUserFromSession).mockResolvedValue(undefined);
	});

	it("serves versioned public core.js with immutable cache headers and no admin/email keys", async () => {
		const expected = loadScopedTranslations("en", "core");
		const res = await i18nBundleLoader(
			makeLoaderArgs("en", "core.js", { query: `v=${expected.version}` }),
		);

		expect(res.status).toBe(200);
		expect(res.headers.get("Content-Type")).toContain("application/javascript");
		expect(res.headers.get("Cache-Control")).toBe(
			"public, max-age=31536000, immutable",
		);
		expect(res.headers.get("ETag")).toBe(`"${expected.version}"`);
		expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");

		const body = await res.text();
		expect(body).toContain("DTS_TRANSLATIONS");
		expect(body).not.toContain("admin.add_country_account");
		expect(body).not.toContain("email.validation_workflow");
		expect(body).not.toContain("reset_password_email_html");
	});

	it("returns 304 Not Modified when If-None-Match matches ETag", async () => {
		const expected = loadScopedTranslations("en", "auth");
		const res = await i18nBundleLoader(
			makeLoaderArgs("en", "auth.json", {
				headers: { "If-None-Match": `"${expected.version}"` },
			}),
		);

		expect(res.status).toBe(304);
		expect(res.headers.get("ETag")).toBe(`"${expected.version}"`);
	});

	it("blocks anonymous access to admin scope with 403", async () => {
		const resJs = await i18nBundleLoader(makeLoaderArgs("en", "admin.js"));
		expect(resJs.status).toBe(403);
		expect(resJs.headers.get("Cache-Control")).toBe("no-store");

		const resJson = await i18nBundleLoader(makeLoaderArgs("en", "admin.json"));
		expect(resJson.status).toBe(403);
	});

	it("allows super admin to fetch admin.json with private caching", async () => {
		vi.mocked(sessionModule.getSuperAdminSession).mockResolvedValue({
			superAdminId: "sa-1",
		});

		const res = await i18nBundleLoader(makeLoaderArgs("en", "admin.json"));
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("private, max-age=3600");
		expect(res.headers.get("Vary")).toBe("Cookie");

		const payload = await res.json();
		expect(payload["admin.add_country_account"]).toBeDefined();
	});

	it("blocks anonymous access to settings scope and allows authenticated users", async () => {
		const anonRes = await i18nBundleLoader(
			makeLoaderArgs("en", "settings.json"),
		);
		expect(anonRes.status).toBe(403);

		vi.mocked(sessionModule.getUserFromSession, {
			partial: true,
			deep: true,
		}).mockResolvedValue({
			user: { totpEnabled: false },
			session: { totpAuthed: false },
		});

		const authRes = await i18nBundleLoader(
			makeLoaderArgs("en", "settings.json"),
		);
		expect(authRes.status).toBe(200);
		expect(authRes.headers.get("Cache-Control")).toBe("private, max-age=3600");
		expect(authRes.headers.get("Vary")).toBe("Cookie");

		const payload = await authRes.json();
		expect(payload["settings.access_mgmnt.resend_invitation"]).toBeDefined();
		expect(Object.keys(payload).filter((k) => k.startsWith("admin."))).toEqual(
			[],
		);
	});

	it.each(["settings.js", "settings.json"])(
		"denies %s while TOTP verification is pending",
		async (scope) => {
			vi.mocked(sessionModule.getUserFromSession, {
				partial: true,
				deep: true,
			}).mockResolvedValue({
				user: { totpEnabled: true },
				session: { totpAuthed: false },
			});

			const res = await i18nBundleLoader(makeLoaderArgs("en", scope));
			expect(res.status).toBe(403);
			expect(res.headers.get("Cache-Control")).toBe("no-store");
		},
	);

	it("allows the settings bundle after TOTP verification", async () => {
		vi.mocked(sessionModule.getUserFromSession, {
			partial: true,
			deep: true,
		}).mockResolvedValue({
			user: { totpEnabled: true },
			session: { totpAuthed: true },
		});

		const res = await i18nBundleLoader(makeLoaderArgs("en", "settings.json"));
		expect(res.status).toBe(200);
	});

	it("serves localized JSON bundles for ar, fr, and ru", async () => {
		for (const lang of ["ar", "fr", "ru"]) {
			const res = await i18nBundleLoader(makeLoaderArgs(lang, "auth.json"));
			expect(res.status).toBe(200);
			const payload = await res.json();
			expect(payload["user_login.sign_in"]).toBeDefined();
			expect(
				Object.keys(payload).filter((k) => k.startsWith("email.")),
			).toEqual([]);
		}
	});

	it("returns 404 for unknown language, scope, or extension", async () => {
		expect(
			(await i18nBundleLoader(makeLoaderArgs("xx", "core.json"))).status,
		).toBe(404);
		expect(
			(await i18nBundleLoader(makeLoaderArgs("en", "unknown.json"))).status,
		).toBe(404);
		expect(
			(await i18nBundleLoader(makeLoaderArgs("en", "core.txt"))).status,
		).toBe(404);
	});
});
