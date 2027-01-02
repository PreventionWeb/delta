import { assertNonEmptyString } from "~/domains/shared/domain/assertNonEmptyString";
import { ValidationError } from "~/shared/errors";
import { EmailAddress } from "./EmailAddress";

export interface SuperAdminProps {
	readonly id: string;
	readonly email: EmailAddress;
	readonly passwordHash: string;
	readonly firstName: string | null;
	readonly lastName: string | null;
}

export interface SuperAdminJson {
	readonly id: string;
	readonly email: string;
	readonly firstName: string | null;
	readonly lastName: string | null;
}

function normalizeOptionalName(
	value: unknown,
	fieldName: string,
): string | null {
	if (value === null) {
		return null;
	}
	if (typeof value !== "string") {
		throw new ValidationError(`${fieldName} must be a string or null`);
	}
	const trimmed = value.trim();
	return trimmed.length === 0 ? null : trimmed;
}

function validateStructure(props: SuperAdminProps): SuperAdminProps {
	assertNonEmptyString(props.id, "id");
	if (!(props.email instanceof EmailAddress)) {
		throw new ValidationError("email must be a valid EmailAddress");
	}
	assertNonEmptyString(props.passwordHash, "passwordHash");

	// Copied by name so extra columns on a raw DB row cannot leak onto the entity.
	return {
		id: props.id,
		email: props.email,
		passwordHash: props.passwordHash,
		firstName: normalizeOptionalName(props.firstName, "firstName"),
		lastName: normalizeOptionalName(props.lastName, "lastName"),
	};
}

// PostgreSQL varchar(N) counts Unicode code points, not UTF-16 code units.
function codePointLength(value: string): number {
	return Array.from(value).length;
}

/** Global platform Super Admin entity (`super_admin_users`); intentionally has zero tenant scope (ADR-010). */
export class SuperAdmin {
	static readonly NAME_MAX_LENGTH = 150;
	static readonly PASSWORD_HASH_MAX_LENGTH = 100;

	private readonly props: SuperAdminProps;

	private constructor(props: SuperAdminProps) {
		this.props = props;
	}

	/** Enforces all single-record `super_admin_users` constraints; cross-record email uniqueness belongs at the repository layer. */
	static create(props: SuperAdminProps): SuperAdmin {
		const normalized = validateStructure(props);

		if (
			codePointLength(normalized.passwordHash) >
			SuperAdmin.PASSWORD_HASH_MAX_LENGTH
		) {
			throw new ValidationError(
				`passwordHash must not exceed ${SuperAdmin.PASSWORD_HASH_MAX_LENGTH} characters`,
			);
		}
		if (
			normalized.firstName !== null &&
			codePointLength(normalized.firstName) > SuperAdmin.NAME_MAX_LENGTH
		) {
			throw new ValidationError(
				`firstName must not exceed ${SuperAdmin.NAME_MAX_LENGTH} characters`,
			);
		}
		if (
			normalized.lastName !== null &&
			codePointLength(normalized.lastName) > SuperAdmin.NAME_MAX_LENGTH
		) {
			throw new ValidationError(
				`lastName must not exceed ${SuperAdmin.NAME_MAX_LENGTH} characters`,
			);
		}

		return new SuperAdmin(normalized);
	}

	/** Structural checks only so legacy rows remain loadable without failing on strict length bounds. */
	static rehydrate(props: SuperAdminProps): SuperAdmin {
		return new SuperAdmin(validateStructure(props));
	}

	get id(): string {
		return this.props.id;
	}

	get email(): EmailAddress {
		return this.props.email;
	}

	get passwordHash(): string {
		return this.props.passwordHash;
	}

	get firstName(): string | null {
		return this.props.firstName;
	}

	get lastName(): string | null {
		return this.props.lastName;
	}

	/** Omits `passwordHash` so JSON serialization (logs, responses) cannot leak credential hashes. */
	toJSON(): SuperAdminJson {
		return {
			id: this.props.id,
			email: this.props.email.value,
			firstName: this.props.firstName,
			lastName: this.props.lastName,
		};
	}
}
