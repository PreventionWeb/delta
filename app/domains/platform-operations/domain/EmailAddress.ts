import { assertNonEmptyString } from "~/domains/shared/domain/assertNonEmptyString";
import { ValidationError } from "~/shared/errors";

// Checked before trim() because trim() strips ASCII control chars like \r, \n, and \t.
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+\.[^\s@.]+(?:\.[^\s@.]+)*$/;

/** Normalized, validated Super Admin email address matching `super_admin_users.email` (`varchar(254)`). */
export class EmailAddress {
	static readonly MAX_LENGTH = 254;

	private constructor(private readonly rawValue: string) {}

	/** @throws {ValidationError} when blank, non-string, over 254 chars, malformed, or containing control chars. */
	static create(raw: string): EmailAddress {
		assertNonEmptyString(raw, "email");

		if (CONTROL_CHAR_PATTERN.test(raw)) {
			throw new ValidationError("email must be a valid email address", {
				field: "email",
			});
		}

		const normalized = raw.trim().toLowerCase();

		if (normalized.length > EmailAddress.MAX_LENGTH) {
			throw new ValidationError(
				`email must not exceed ${EmailAddress.MAX_LENGTH} characters`,
				{ field: "email" },
			);
		}

		if (!EMAIL_PATTERN.test(normalized)) {
			throw new ValidationError("email must be a valid email address", {
				field: "email",
			});
		}

		return new EmailAddress(normalized);
	}

	get value(): string {
		return this.rawValue;
	}

	equals(other: EmailAddress): boolean {
		return this.rawValue === other.rawValue;
	}

	toString(): string {
		return this.rawValue;
	}
}
