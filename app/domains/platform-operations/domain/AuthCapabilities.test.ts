import { describe, expect, it } from "vitest";
import { AuthorizationError, ValidationError } from "~/shared/errors";
import { expectDomainError } from "../../../../tests/helpers/expectDomainError";
import {
	AUTH_METHOD_VALUES,
	AuthCapabilities,
	type AuthMethod,
} from "./AuthCapabilities";

describe("AuthCapabilities", () => {
	it("exposes the canonical supported auth method list", () => {
		expect(AUTH_METHOD_VALUES).toEqual(["form", "sso_azure_b2c"]);
	});

	describe("create()", () => {
		it.each([
			[true, false, true],
			[false, true, true],
			[true, true, true],
			[false, false, false],
		])(
			"sets flags for formEnabled=%s, ssoAzureB2CEnabled=%s",
			(formEnabled, ssoAzureB2CEnabled, expectedAny) => {
				const caps = AuthCapabilities.create({
					formEnabled,
					ssoAzureB2CEnabled,
				});

				expect(caps.isFormAuthSupported).toBe(formEnabled);
				expect(caps.isSsoAzureB2CSupported).toBe(ssoAzureB2CEnabled);
				expect(caps.hasAnySupported).toBe(expectedAny);
			},
		);

		it.each([
			["formEnabled", "true"],
			["formEnabled", null],
			["formEnabled", 1],
			["ssoAzureB2CEnabled", "false"],
			["ssoAzureB2CEnabled", undefined],
			["ssoAzureB2CEnabled", 0],
		])("rejects non-boolean %s (%s)", (field, badValue) => {
			const input = {
				formEnabled: true,
				ssoAzureB2CEnabled: false,
				[field]: badValue,
			};
			expectDomainError(
				// runtime boundary: exercise non-TS callers passing non-boolean flags
				() =>
					AuthCapabilities.create(
						input as unknown as Parameters<typeof AuthCapabilities.create>[0],
					),
				ValidationError,
				`${field} must be a boolean`,
			);
		});
	});

	describe("fromMethods()", () => {
		it("builds capabilities from valid method arrays including duplicates and empty array", () => {
			const empty = AuthCapabilities.fromMethods([]);
			expect(empty.isFormAuthSupported).toBe(false);
			expect(empty.isSsoAzureB2CSupported).toBe(false);
			expect(empty.hasAnySupported).toBe(false);

			const both = AuthCapabilities.fromMethods([
				"form",
				"sso_azure_b2c",
				"form",
			]);
			expect(both.isFormAuthSupported).toBe(true);
			expect(both.isSsoAzureB2CSupported).toBe(true);
			expect(both.hasAnySupported).toBe(true);

			const ssoOnly = AuthCapabilities.fromMethods(["sso_azure_b2c"]);
			expect(ssoOnly.isFormAuthSupported).toBe(false);
			expect(ssoOnly.isSsoAzureB2CSupported).toBe(true);
		});

		it.each([
			["non-array string", "form", "methods must be an array"],
			["null", null, "methods must be an array"],
			["unknown method", ["ldap"], "Unsupported authentication method: ldap"],
			[
				"mixed valid and unknown",
				["form", "oauth2"],
				"Unsupported authentication method: oauth2",
			],
			["non-string entry", [42], "Unsupported authentication method: number"],
			[
				"null-prototype object entry",
				[Object.create(null)],
				"Unsupported authentication method: object",
			],
		])(
			"rejects invalid methods input (%s)",
			(_label, badInput, expectedMessage) => {
				expectDomainError(
					// runtime boundary: exercise non-TS callers passing invalid method inputs
					() =>
						AuthCapabilities.fromMethods(badInput as unknown as AuthMethod[]),
					ValidationError,
					expectedMessage,
				);
			},
		);
	});

	describe("parseConfig()", () => {
		it("parses form-only, sso-only, duplicate, and combined comma-separated config strings", () => {
			const formOnly = AuthCapabilities.parseConfig("form");
			expect(formOnly.capabilities.isFormAuthSupported).toBe(true);
			expect(formOnly.capabilities.isSsoAzureB2CSupported).toBe(false);
			expect(formOnly.invalidEntries).toEqual([]);
			expect(formOnly.wasEmpty).toBe(false);

			const ssoOnly = AuthCapabilities.parseConfig("sso_azure_b2c");
			expect(ssoOnly.capabilities.isFormAuthSupported).toBe(false);
			expect(ssoOnly.capabilities.isSsoAzureB2CSupported).toBe(true);
			expect(ssoOnly.invalidEntries).toEqual([]);
			expect(ssoOnly.wasEmpty).toBe(false);

			const combined = AuthCapabilities.parseConfig(
				" form , sso_azure_b2c , form , ",
			);
			expect(combined.capabilities.isFormAuthSupported).toBe(true);
			expect(combined.capabilities.isSsoAzureB2CSupported).toBe(true);
			expect(combined.invalidEntries).toEqual([]);
			expect(combined.wasEmpty).toBe(false);
		});

		it.each([
			["empty string", ""],
			["whitespace only", "   "],
			["commas only", " , , "],
			["null", null],
			["undefined", undefined],
			// runtime boundary: exercise non-TS callers passing non-string config values
			["non-string runtime input", 42 as unknown as string],
		])(
			"returns wasEmpty=true with zero silent fallback for %s",
			(_label, input) => {
				const parsed = AuthCapabilities.parseConfig(input);

				expect(parsed.capabilities.isFormAuthSupported).toBe(false);
				expect(parsed.capabilities.isSsoAzureB2CSupported).toBe(false);
				expect(parsed.capabilities.hasAnySupported).toBe(false);
				expect(parsed.invalidEntries).toEqual([]);
				expect(parsed.wasEmpty).toBe(true);
			},
		);

		it("records deduplicated unrecognized entries without silently falling back to form", () => {
			const mixed = AuthCapabilities.parseConfig("form, bogus, bogus");
			expect(mixed.capabilities.isFormAuthSupported).toBe(true);
			expect(mixed.capabilities.isSsoAzureB2CSupported).toBe(false);
			expect(mixed.invalidEntries).toEqual(["bogus"]);
			expect(mixed.wasEmpty).toBe(false);

			const whollyInvalid = AuthCapabilities.parseConfig(
				"bogus, unknown, bogus",
			);
			expect(whollyInvalid.capabilities.isFormAuthSupported).toBe(false);
			expect(whollyInvalid.capabilities.isSsoAzureB2CSupported).toBe(false);
			expect(whollyInvalid.capabilities.hasAnySupported).toBe(false);
			expect(whollyInvalid.invalidEntries).toEqual(["bogus", "unknown"]);
			expect(whollyInvalid.wasEmpty).toBe(false);
		});
	});

	describe("invariant assertions", () => {
		it("assertAtLeastOneSupported throws ValidationError only when neither mode is enabled", () => {
			const none = AuthCapabilities.create({
				formEnabled: false,
				ssoAzureB2CEnabled: false,
			});
			expectDomainError(
				() => none.assertAtLeastOneSupported(),
				ValidationError,
				"At least one authentication method must be configured",
			);

			expect(() =>
				AuthCapabilities.fromMethods(["form"]).assertAtLeastOneSupported(),
			).not.toThrow();
			expect(() =>
				AuthCapabilities.fromMethods([
					"sso_azure_b2c",
				]).assertAtLeastOneSupported(),
			).not.toThrow();
		});

		it("assertFormAuthSupported throws AuthorizationError only when form auth is disabled", () => {
			const ssoOnly = AuthCapabilities.fromMethods(["sso_azure_b2c"]);
			expectDomainError(
				() => ssoOnly.assertFormAuthSupported(),
				AuthorizationError,
				"Form-based authentication is not available",
			);

			const none = AuthCapabilities.fromMethods([]);
			expectDomainError(
				() => none.assertFormAuthSupported(),
				AuthorizationError,
				"Form-based authentication is not available",
			);

			expect(() =>
				AuthCapabilities.fromMethods(["form"]).assertFormAuthSupported(),
			).not.toThrow();
			expect(() =>
				AuthCapabilities.fromMethods([
					"form",
					"sso_azure_b2c",
				]).assertFormAuthSupported(),
			).not.toThrow();
		});
	});

	it("enforces private constructor and readonly getters at compile time", () => {
		function _typeChecks(caps: AuthCapabilities) {
			// @ts-expect-error — constructor is private; callers must use factory methods
			new AuthCapabilities(new Set());
			// @ts-expect-error — isFormAuthSupported getter is read-only
			caps.isFormAuthSupported = false;
			// @ts-expect-error — isSsoAzureB2CSupported getter is read-only
			caps.isSsoAzureB2CSupported = true;
		}
		expect(typeof _typeChecks).toBe("function");
	});
});
