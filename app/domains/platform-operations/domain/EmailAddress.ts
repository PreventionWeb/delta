import { assertNonEmptyString } from "~/domains/shared/domain/assertNonEmptyString";
import { ValidationError } from "~/shared/errors";

// Checked before trim() because trim() strips ASCII control chars like \r, \n, and \t.
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const LOCAL_PART_PATTERN =
	/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isValidEmailSyntax(normalized: string): boolean {
	const atIndex = normalized.indexOf("@");
	if (atIndex <= 0 || atIndex !== normalized.lastIndexOf("@")) {
		return false;
	}
	const localPart = normalized.slice(0, atIndex);
	const domain = normalized.slice(atIndex + 1);
	if (!LOCAL_PART_PATTERN.test(localPart)) {
		return false;
	}
	const labels = domain.split(".");
	return (
		labels.length >= 2 && labels.every((label) => DNS_LABEL_PATTERN.test(label))
	);
}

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

		if (!isValidEmailSyntax(normalized)) {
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
