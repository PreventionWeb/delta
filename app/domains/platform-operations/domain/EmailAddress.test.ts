import { describe, expect, it } from "vitest";
import { ValidationError } from "~/shared/errors";
import { expectDomainError } from "../../../../tests/helpers/expectDomainError";
import { EmailAddress } from "./EmailAddress";

describe("EmailAddress", () => {
	it("trims whitespace, lowercases, and exposes value, toString(), and equals()", () => {
		const email = EmailAddress.create("  Admin.Ops+1@Sub.UN.ORG  ");

		expect(email.value).toBe("admin.ops+1@sub.un.org");
		expect(email.toString()).toBe("admin.ops+1@sub.un.org");
		expect(email.equals(EmailAddress.create("admin.ops+1@sub.un.org"))).toBe(
			true,
		);
		expect(email.equals(EmailAddress.create("other@un.org"))).toBe(false);
	});

	it.each([
		["empty string", ""],
		["whitespace only", "   "],
		["null", null],
		["undefined", undefined],
		["number", 42],
	])("rejects %s with ValidationError", (_label, input) => {
		expectDomainError(
			// runtime boundary: exercise non-TS callers passing invalid types
			() => EmailAddress.create(input as unknown as string),
			ValidationError,
			"email must not be empty",
		);
	});

	it("accepts a 254-character email, 63-character DNS labels, and rejects a 255-character email", () => {
		const domain = "@example.org";
		const maxValid = `${"a".repeat(EmailAddress.MAX_LENGTH - domain.length)}${domain}`;
		const tooLong = `${"a".repeat(EmailAddress.MAX_LENGTH - domain.length + 1)}${domain}`;
		const maxLabelEmail = `a@b-1.${"c".repeat(63)}.org`;

		expect(maxValid).toHaveLength(254);
		expect(EmailAddress.create(maxValid).value).toBe(maxValid);
		expect(EmailAddress.create(maxLabelEmail).value).toBe(maxLabelEmail);

		expect(tooLong).toHaveLength(255);
		const error = expectDomainError(
			() => EmailAddress.create(tooLong),
			ValidationError,
			"email must not exceed 254 characters",
		);
		expect(error.context).toEqual({ field: "email" });
	});

	it.each([
		["missing @", "not-an-email"],
		["missing local part", "@example.org"],
		["missing domain", "user@"],
		["consecutive dots in local part", "a..b@example.org"],
		["leading dot in local part", ".admin@example.org"],
		["trailing dot in local part", "admin.@example.org"],
		["single-label domain", "user@localhost"],
		["leading dot in domain", "user@.example.org"],
		["consecutive dots in domain", "user@example..org"],
		["trailing dot in domain", "user@example.org."],
		["underscore in domain label", "admin@exa_mple.org"],
		["punctuation in domain label", "admin@example!.org"],
		["leading hyphen in domain label", "admin@-example.org"],
		["trailing hyphen in domain label", "admin@example-.org"],
		["64-char domain label", `admin@${"a".repeat(64)}.org`],
		["internal space", "a b@example.org"],
		["multiple @ signs", "a@@example.org"],
		["newline control character", "user@example.org\n"],
		["tab control character", "user\t@example.org"],
		["DEL control character", "user@example.org\u007f"],
		["NUL control character", "user@example.org\u0000"],
	])("rejects malformed email (%s)", (_label, input) => {
		const error = expectDomainError(
			() => EmailAddress.create(input),
			ValidationError,
			"email must be a valid email address",
		);
		expect(error.context).toEqual({ field: "email" });
	});

	it("enforces private constructor and readonly value at compile time", () => {
		function _typeChecks(email: EmailAddress) {
			// @ts-expect-error — constructor is private; callers must use EmailAddress.create()
			new EmailAddress("ops@un.org");
			// @ts-expect-error — value getter is read-only
			email.value = "other@un.org";
		}
		expect(typeof _typeChecks).toBe("function");
	});
});
