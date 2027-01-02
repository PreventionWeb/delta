import { describe, expect, it } from "vitest";
import { ValidationError } from "~/shared/errors";
import { expectDomainError } from "../../../../tests/helpers/expectDomainError";
import { EmailAddress } from "./EmailAddress";
import { SuperAdmin, type SuperAdminProps } from "./SuperAdmin";

function validProps(overrides: Partial<SuperAdminProps> = {}): SuperAdminProps {
	return {
		id: "sa-1",
		email: EmailAddress.create("ops@un.org"),
		passwordHash: "$2b$10$validhashedpasswordstring",
		firstName: "Ada",
		lastName: "Lovelace",
		...overrides,
	};
}

describe("SuperAdmin", () => {
	describe.each([
		["create", (props: SuperAdminProps) => SuperAdmin.create(props)],
		["rehydrate", (props: SuperAdminProps) => SuperAdmin.rehydrate(props)],
	])("%s()", (_label, build) => {
		it("exposes valid fields, trims optional names, normalizes blank names to null, and carries no tenant field", () => {
			const admin = build(
				validProps({
					firstName: "  Ada  ",
					lastName: "   ",
				}),
			);

			expect(admin.id).toBe("sa-1");
			expect(admin.email.value).toBe("ops@un.org");
			expect(admin.passwordHash).toBe("$2b$10$validhashedpasswordstring");
			expect(admin.firstName).toBe("Ada");
			expect(admin.lastName).toBeNull();
			expect("countryAccountsId" in admin).toBe(false);

			const nullNames = build(validProps({ firstName: null, lastName: "" }));
			expect(nullNames.firstName).toBeNull();
			expect(nullNames.lastName).toBeNull();
		});

		it.each([
			["empty string", ""],
			["whitespace only", "   "],
			["null", null],
			["undefined", undefined],
			["number", 42],
		])("rejects invalid id (%s)", (_case, badId) => {
			expectDomainError(
				// runtime boundary: exercise non-TS callers passing invalid id types
				() => build(validProps({ id: badId as unknown as string })),
				ValidationError,
				"id must not be empty",
			);
		});

		it.each([
			["empty string", ""],
			["whitespace only", "   "],
			["null", null],
			["undefined", undefined],
			["number", 42],
		])("rejects invalid passwordHash (%s)", (_case, badHash) => {
			expectDomainError(
				// runtime boundary: exercise non-TS callers passing invalid passwordHash types
				() => build(validProps({ passwordHash: badHash as unknown as string })),
				ValidationError,
				"passwordHash must not be empty",
			);
		});

		it.each([
			["raw string", "ops@un.org"],
			["null", null],
			["plain object", { value: "ops@un.org" }],
		])("rejects non-EmailAddress email (%s)", (_case, badEmail) => {
			expectDomainError(
				// runtime boundary: exercise non-TS callers bypassing EmailAddress VO
				() => build(validProps({ email: badEmail as unknown as EmailAddress })),
				ValidationError,
				"email must be a valid EmailAddress",
			);
		});

		it.each([
			["firstName", 42],
			["firstName", undefined],
			["lastName", 42],
			["lastName", undefined],
		])("rejects non-string non-null %s", (field, badValue) => {
			expectDomainError(
				// runtime boundary: exercise non-TS callers passing non-string optional names
				() =>
					build(validProps({ [field]: badValue } as Partial<SuperAdminProps>)),
				ValidationError,
				`${field} must be a string or null`,
			);
		});

		it("copies fields by name, strips extra properties, and resists caller mutation", () => {
			const input = {
				...validProps(),
				countryAccountsId: "tenant-should-not-leak",
				legacyCol: "ignored",
			};
			const admin = build(input);

			input.id = "mutated-id";
			input.firstName = "Mutated";

			expect(admin.id).toBe("sa-1");
			expect(admin.firstName).toBe("Ada");
			// Inspect runtime own property values directly so stripping is proven even with custom toJSON().
			const internalSnapshot = JSON.stringify(Object.values(admin));
			expect(internalSnapshot).toContain("sa-1");
			expect(internalSnapshot).not.toContain("tenant-should-not-leak");
			expect(internalSnapshot).not.toContain("legacyCol");
		});

		it("serializes only non-secret fields via toJSON() and JSON.stringify(), excluding passwordHash", () => {
			const admin = build(validProps());
			const serialized = JSON.stringify(admin);

			expect(admin.toJSON()).toEqual({
				id: "sa-1",
				email: "ops@un.org",
				firstName: "Ada",
				lastName: "Lovelace",
			});
			expect(JSON.parse(serialized)).toEqual({
				id: "sa-1",
				email: "ops@un.org",
				firstName: "Ada",
				lastName: "Lovelace",
			});
			expect(serialized).not.toContain("passwordHash");
			expect(serialized).not.toContain(admin.passwordHash);

			const nullableNames = build(
				validProps({ firstName: null, lastName: "  " }),
			);
			expect(JSON.parse(JSON.stringify(nullableNames))).toEqual({
				id: "sa-1",
				email: "ops@un.org",
				firstName: null,
				lastName: null,
			});
		});
	});

	describe("create() DB column length bounds", () => {
		it("accepts passwordHash of 100 chars and rejects 101 chars", () => {
			const maxHash = "h".repeat(SuperAdmin.PASSWORD_HASH_MAX_LENGTH);
			const overHash = "h".repeat(SuperAdmin.PASSWORD_HASH_MAX_LENGTH + 1);

			expect(
				SuperAdmin.create(validProps({ passwordHash: maxHash })).passwordHash,
			).toBe(maxHash);
			expectDomainError(
				() => SuperAdmin.create(validProps({ passwordHash: overHash })),
				ValidationError,
				"passwordHash must not exceed 100 characters",
			);
		});

		it.each(["firstName", "lastName"] as const)(
			"accepts trimmed %s of 150 chars and rejects 151 chars",
			(field) => {
				const maxName = "a".repeat(SuperAdmin.NAME_MAX_LENGTH);
				const overName = "a".repeat(SuperAdmin.NAME_MAX_LENGTH + 1);

				const ok = SuperAdmin.create(validProps({ [field]: `  ${maxName}  ` }));
				expect(ok[field]).toBe(maxName);

				expectDomainError(
					() => SuperAdmin.create(validProps({ [field]: overName })),
					ValidationError,
					`${field} must not exceed 150 characters`,
				);
			},
		);

		it.each(["firstName", "lastName"] as const)(
			"counts Unicode code points rather than UTF-16 code units for %s",
			(field) => {
				// Supplementary-plane CJK ideograph (2 UTF-16 units per code point).
				const maxUnicodeName = "\u{20000}".repeat(SuperAdmin.NAME_MAX_LENGTH);
				const overUnicodeName = "\u{20000}".repeat(
					SuperAdmin.NAME_MAX_LENGTH + 1,
				);

				expect(maxUnicodeName.length).toBe(300);
				const ok = SuperAdmin.create(validProps({ [field]: maxUnicodeName }));
				expect(ok[field]).toBe(maxUnicodeName);

				expectDomainError(
					() => SuperAdmin.create(validProps({ [field]: overUnicodeName })),
					ValidationError,
					`${field} must not exceed 150 characters`,
				);
			},
		);
	});

	describe("rehydrate() legacy-row tolerance", () => {
		it("allows legacy rows exceeding create() max-length bounds", () => {
			const longHash = "h".repeat(SuperAdmin.PASSWORD_HASH_MAX_LENGTH + 20);
			const longFirst = "a".repeat(SuperAdmin.NAME_MAX_LENGTH + 30);
			const longLast = "b".repeat(SuperAdmin.NAME_MAX_LENGTH + 30);

			const admin = SuperAdmin.rehydrate(
				validProps({
					passwordHash: longHash,
					firstName: longFirst,
					lastName: longLast,
				}),
			);

			expect(admin.passwordHash).toBe(longHash);
			expect(admin.firstName).toBe(longFirst);
			expect(admin.lastName).toBe(longLast);
		});
	});

	it("enforces private constructor and readonly getters at compile time", () => {
		function _typeChecks(admin: SuperAdmin) {
			// @ts-expect-error — constructor is private; callers must use create() or rehydrate()
			new SuperAdmin(validProps());
			// @ts-expect-error — id getter is read-only
			admin.id = "other";
			// @ts-expect-error — email getter is read-only
			admin.email = EmailAddress.create("other@un.org");
		}
		expect(typeof _typeChecks).toBe("function");
	});
});
