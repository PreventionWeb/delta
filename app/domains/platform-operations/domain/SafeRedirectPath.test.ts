import { describe, expect, it } from "vitest";
import { ValidationError } from "~/shared/errors";
import { expectDomainError } from "../../../../tests/helpers/expectDomainError";
import { SafeRedirectPath } from "./SafeRedirectPath";

describe("SafeRedirectPath", () => {
	it("preserves a valid same-language Super Admin subpath including query string and hash", () => {
		const resolved = SafeRedirectPath.resolve(
			"en",
			"/en/admin/fictitious-country-mgmt?page=2&sort=asc#list",
		);

		expect(resolved.value).toBe(
			"/en/admin/fictitious-country-mgmt?page=2&sort=asc#list",
		);
		expect(resolved.toString()).toBe(
			"/en/admin/fictitious-country-mgmt?page=2&sort=asc#list",
		);
		expect(resolved.isFallback).toBe(false);
		expect(
			resolved.equals(
				SafeRedirectPath.resolve(
					"en",
					"/en/admin/fictitious-country-mgmt?page=2&sort=asc#list",
				),
			),
		).toBe(true);
		expect(resolved.equals(SafeRedirectPath.resolve("en", null))).toBe(false);
	});

	it("accepts nested subpaths, trailing slash, encoded safe segment, query double-slash, and debug language tags", () => {
		const nested = SafeRedirectPath.resolve(
			"en-debug",
			"/en-debug/admin/country-accounts/new",
		);
		expect(nested.value).toBe("/en-debug/admin/country-accounts/new");
		expect(nested.isFallback).toBe(false);

		const debugFallback = SafeRedirectPath.resolve("en-debug", null);
		expect(debugFallback.value).toBe("/en-debug/admin/country-accounts");
		expect(debugFallback.isFallback).toBe(true);

		const queryWithDoubleSlash = SafeRedirectPath.resolve(
			"en",
			"/en/admin/country-accounts?ref=https://example.org",
		);
		expect(queryWithDoubleSlash.value).toBe(
			"/en/admin/country-accounts?ref=https://example.org",
		);
		expect(queryWithDoubleSlash.isFallback).toBe(false);

		const encodedSpace = SafeRedirectPath.resolve(
			"en",
			"/en/admin/search/hello%20world",
		);
		expect(encodedSpace.value).toBe("/en/admin/search/hello%20world");
		expect(encodedSpace.isFallback).toBe(false);

		const doubleEncodedSpace = SafeRedirectPath.resolve(
			"en",
			"/en/admin/search/hello%2520world",
		);
		expect(doubleEncodedSpace.value).toBe("/en/admin/search/hello%2520world");
		expect(doubleEncodedSpace.isFallback).toBe(false);

		const trailingSlash = SafeRedirectPath.resolve(
			"en",
			"/en/admin/country-accounts/",
		);
		expect(trailingSlash.value).toBe("/en/admin/country-accounts/");
		expect(trailingSlash.isFallback).toBe(false);
	});

	it.each([
		["null", null],
		["undefined", undefined],
		["empty string", ""],
		["whitespace only", "   "],
		// runtime boundary: exercise non-TS callers passing non-string redirectTo
		["non-string runtime input", 123 as unknown as string],
		["bare /:lang/admin", "/fr/admin"],
		["bare /:lang/admin/", "/fr/admin/"],
	])("falls back to /fr/admin/country-accounts for %s", (_label, input) => {
		const resolved = SafeRedirectPath.resolve("fr", input);

		expect(resolved.value).toBe("/fr/admin/country-accounts");
		expect(resolved.isFallback).toBe(true);
	});

	it.each([
		["https absolute URL", "https://evil.com"],
		[
			"http absolute URL with admin path",
			"http://evil.com/en/admin/country-accounts",
		],
		["javascript scheme", "javascript:alert(1)"],
		["relative path without leading slash", "en/admin/country-accounts"],
		["protocol-relative URL", "//evil.com/en/admin/country-accounts"],
		["interior double slash after lang", "/en//admin/country-accounts"],
		["interior double slash after admin", "/en/admin//country-accounts"],
		["leading backslash", "/\\evil.com"],
		["embedded backslash", "/en/admin/foo\\bar"],
		["percent-encoded backslash lowercase", "/en/admin/foo%5cbar"],
		["percent-encoded backslash uppercase", "/en/admin/foo%5Cbar"],
		["CRLF header injection", "/en/admin/country-accounts\r\nX-Test:1"],
		["NUL byte", "/en/admin/country-accounts\u0000"],
		["DEL control char", "/en/admin/country-accounts\u007f"],
		["percent-encoded tab", "/en/admin/country-accounts%09"],
		["percent-encoded newline", "/en/admin/country-accounts%0a"],
		["percent-encoded carriage return", "/en/admin/country-accounts%0D"],
		["percent-encoded NUL", "/en/admin/country-accounts%00"],
		["percent-encoded unit separator", "/en/admin/country-accounts%1f"],
		["percent-encoded DEL", "/en/admin/country-accounts%7f"],
		["dot-dot traversal", "/en/admin/../user/login"],
		["single-dot segment", "/en/admin/./country-accounts"],
		["percent-encoded dot-dot traversal", "/en/admin/%2e%2e/user/login"],
		["percent-encoded uppercase dot-dot", "/en/admin/%2E%2E/user/login"],
		["double-encoded single-dot segment", "/en/admin/%252e/country-accounts"],
		["double-encoded dot-dot traversal", "/en/admin/%252e%252e/user/login"],
		["double-encoded backslash", "/en/admin/foo%255cbar"],
		["double-encoded slash", "/en/admin/foo%252fbar"],
		["double-encoded control char", "/en/admin/foo%250abar"],
		[
			"triple-encoded non-stabilizing segment",
			"/en/admin/search/hello%252520world",
		],
		["percent-encoded slash inside segment", "/en/admin/foo%2fbar"],
		["malformed percent-encoding", "/en/admin/%ZZ"],
		["leading whitespace", " /en/admin/country-accounts"],
		["trailing whitespace", "/en/admin/country-accounts "],
	])("falls back on unsafe redirect vector (%s)", (_label, input) => {
		const resolved = SafeRedirectPath.resolve("en", input);

		expect(resolved.value).toBe("/en/admin/country-accounts");
		expect(resolved.isFallback).toBe(true);
	});

	it.each([
		["tenant hazardous-event route", "/en/hazardous-event"],
		["tenant user login route", "/en/user/login"],
		["cross-language admin route", "/fr/admin/country-accounts"],
		["bogus language prefix", "/notalang/admin/country-accounts"],
		["encoded admin segment", "/en/%61dmin/country-accounts"],
	])("falls back on non-admin or cross-language path (%s)", (_label, input) => {
		const resolved = SafeRedirectPath.resolve("en", input);

		expect(resolved.value).toBe("/en/admin/country-accounts");
		expect(resolved.isFallback).toBe(true);
	});

	it.each([
		["exact login route", "/en/admin/login"],
		[
			"uppercase login with query",
			"/en/admin/LOGIN?redirectTo=/en/admin/country-accounts",
		],
		["login subpath", "/en/admin/login/extra"],
		["logout route", "/en/admin/logout"],
		["login-preview route", "/en/admin/login-preview"],
		["encoded login loop", "/en/admin/%6cogin"],
		["double-encoded login loop", "/en/admin/%256cogin"],
		["triple-encoded login loop", "/en/admin/%25256cogin"],
	])("falls back on redirect-loop path (%s)", (_label, input) => {
		const resolved = SafeRedirectPath.resolve("en", input);

		expect(resolved.value).toBe("/en/admin/country-accounts");
		expect(resolved.isFallback).toBe(true);
	});

	it.each([
		["empty string", "", "lang must not be empty"],
		["whitespace only", "   ", "lang must not be empty"],
		["null", null, "lang must not be empty"],
		["uppercase lang", "EN", "lang must be a valid language segment"],
		[
			"lang with surrounding spaces",
			" en ",
			"lang must be a valid language segment",
		],
		["path traversal lang", "../evil", "lang must be a valid language segment"],
		["slash inside lang", "en/admin", "lang must be a valid language segment"],
		["query inside lang", "en?x=1", "lang must be a valid language segment"],
		["single letter lang", "e", "lang must be a valid language segment"],
		[
			"three letter invalid segment",
			"eng",
			"lang must be a valid language segment",
		],
	])(
		"throws ValidationError naming lang on invalid or unsafe lang (%s)",
		(_label, badLang, expectedMessage) => {
			expectDomainError(
				// runtime boundary: exercise non-TS callers passing invalid lang types
				() =>
					SafeRedirectPath.resolve(
						badLang as unknown as string,
						"/en/admin/country-accounts",
					),
				ValidationError,
				expectedMessage,
			);
		},
	);

	it("enforces private constructor and readonly getters at compile time", () => {
		function _typeChecks(path: SafeRedirectPath) {
			// @ts-expect-error — constructor is private; callers must use SafeRedirectPath.resolve()
			new SafeRedirectPath("/en/admin/country-accounts", false);
			// @ts-expect-error — value getter is read-only
			path.value = "/en/admin/other";
			// @ts-expect-error — isFallback getter is read-only
			path.isFallback = true;
		}
		expect(typeof _typeChecks).toBe("function");
	});
});
