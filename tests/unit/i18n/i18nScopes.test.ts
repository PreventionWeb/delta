import { describe, expect, it } from "vitest";
import {
	createTranslationGetter,
	loadScopedTranslations,
	loadTranslations,
} from "~/backend.server/translations";
import {
	ADMIN_LOGIN_KEYS,
	getScopesForKey,
	isServerOnlyTranslationKey,
	resolveTranslationScopesForPathname,
	TRANSLATION_SCOPES,
} from "~/utils/i18n-scopes";

const NON_ADMIN_SCOPES = TRANSLATION_SCOPES.filter(
	(scope) => scope !== "admin" && scope !== "admin_login",
);

describe("i18n scoping policy", () => {
	it("treats email templates as server-only and excludes them from all client scopes", () => {
		expect(
			isServerOnlyTranslationKey("email.validation_workflow.subject_validated"),
		).toBe(true);
		expect(
			isServerOnlyTranslationKey(
				"user_forgot_password.reset_password_email_html",
			),
		).toBe(true);
		expect(
			isServerOnlyTranslationKey("user_invite.welcome_email_subject"),
		).toBe(true);
		expect(isServerOnlyTranslationKey("user_login.email_address")).toBe(false);

		for (const lang of ["en", "ar", "fr", "ru"]) {
			for (const scope of TRANSLATION_SCOPES) {
				const bundle = loadScopedTranslations(lang, scope);
				const keys = Object.keys(bundle.translations);
				const leakedEmailKeys = keys.filter((k) =>
					isServerOnlyTranslationKey(k),
				);
				expect(leakedEmailKeys).toEqual([]);
			}
		}
	});

	it("keeps all admin.* keys out of non-admin scopes across languages", () => {
		for (const lang of ["en", "ar", "fr", "ru"]) {
			for (const scope of NON_ADMIN_SCOPES) {
				const bundle = loadScopedTranslations(lang, scope);
				const adminKeys = Object.keys(bundle.translations).filter((k) =>
					k.startsWith("admin."),
				);
				expect(adminKeys).toEqual([]);
			}
		}
	});

	it("limits admin_login scope strictly to allowlisted pre-login keys", () => {
		const bundle = loadScopedTranslations("en", "admin_login");
		const keys = Object.keys(bundle.translations);
		expect(keys.length).toBeGreaterThan(0);
		for (const key of keys) {
			expect(ADMIN_LOGIN_KEYS.has(key)).toBe(true);
		}
		expect(keys).not.toContain("admin.add_country_account");
		expect(keys).not.toContain("admin.clone_country_account");
	});

	it("maps every non-server-only English key to at least one scope", () => {
		const full = loadTranslations("en");
		const unmapped: string[] = [];
		for (const key of Object.keys(full)) {
			if (isServerOnlyTranslationKey(key)) continue;
			if (getScopesForKey(key).length === 0) {
				unmapped.push(key);
			}
		}
		expect(unmapped).toEqual([]);
	});

	it("resolves minimal scopes for signed-out and non-admin routes", () => {
		expect(
			resolveTranslationScopesForPathname("/en/user/login", {
				isSuperAdmin: false,
				isLoggedIn: false,
			}),
		).toEqual(["core", "auth"]);

		expect(
			resolveTranslationScopesForPathname("/en/admin/login", {
				isSuperAdmin: false,
				isLoggedIn: false,
			}),
		).toEqual(["core", "auth", "admin_login"]);

		expect(
			resolveTranslationScopesForPathname("/en/admin/country-accounts", {
				isSuperAdmin: true,
				isLoggedIn: true,
			}),
		).toEqual(["core", "admin"]);

		expect(
			resolveTranslationScopesForPathname("/en/settings/access-mgmnt", {
				isSuperAdmin: false,
				isLoggedIn: true,
			}),
		).toEqual(["core", "settings"]);

		expect(
			resolveTranslationScopesForPathname("/ar/about/support", {
				isSuperAdmin: false,
				isLoggedIn: false,
			}),
		).toEqual(["core"]);
	});

	it("reduces login translation payload substantially vs full catalogue", () => {
		const fullBytes = Buffer.byteLength(
			JSON.stringify(loadTranslations("en")),
			"utf8",
		);
		const coreBundle = loadScopedTranslations("en", "core");
		const authBundle = loadScopedTranslations("en", "auth");
		const loginBytes =
			Buffer.byteLength(coreBundle.json, "utf8") +
			Buffer.byteLength(authBundle.json, "utf8");

		expect(loginBytes).toBeLessThan(fullBytes * 0.4);
	});

	it("preserves localized translations for ar, fr, and ru without English fallback on login/admin keys", () => {
		const enAuth = loadScopedTranslations("en", "auth").translations;
		const enAdminLogin = loadScopedTranslations(
			"en",
			"admin_login",
		).translations;

		for (const lang of ["ar", "fr", "ru"]) {
			const auth = loadScopedTranslations(lang, "auth").translations;
			expect(auth["user_login.sign_in"]).toBeDefined();
			expect(auth["user_login.sign_in"]).not.toEqual(
				enAuth["user_login.sign_in"],
			);
			expect(auth["user_login.email_address"]).toBeDefined();
			expect(auth["user_login.email_address"]).not.toEqual(
				enAuth["user_login.email_address"],
			);

			const adminLogin = loadScopedTranslations(
				lang,
				"admin_login",
			).translations;
			expect(adminLogin["admin.signin_admin_management"]).toBeDefined();
			expect(adminLogin["admin.signin_admin_management"]).not.toEqual(
				enAdminLogin["admin.signin_admin_management"],
			);
		}
	});

	it("keeps server-side createTranslationGetter working for email templates", () => {
		const getter = createTranslationGetter("en");
		const res = getter({
			code: "email.validation_workflow.subject_validated",
			msg: "Fallback",
		});
		expect(res.msg).toBeDefined();
		expect(res.msg).not.toBe("Fallback");
	});
});
