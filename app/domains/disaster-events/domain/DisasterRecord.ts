import { ValidationError } from "~/shared/errors";

export interface DisasterRecordProps {
	readonly id: string;
	readonly tenantId: string;
	readonly disasterEventId: string | null;
}

function assertNonEmptyString(value: unknown, fieldName: string): void {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new ValidationError(`${fieldName} must not be empty`);
	}
}

function emptyToNull(value: string | null): string | null {
	return value == null || value === "" ? null : value;
}

export class DisasterRecord {
	private readonly props: DisasterRecordProps;

	private constructor(props: DisasterRecordProps) {
		this.props = props;
	}

	/**
	 * Checks structure only: a business rule here would make older stored rows impossible to load.
	 *
	 * @throws {ValidationError} when id or tenantId is blank or not a string.
	 */
	static rehydrate(props: DisasterRecordProps): DisasterRecord {
		assertNonEmptyString(props.id, "id");
		assertNonEmptyString(props.tenantId, "tenantId");

		// Copied by name: a spread would also keep any extra columns of a stored row.
		return new DisasterRecord({
			id: props.id,
			tenantId: props.tenantId,
			disasterEventId: emptyToNull(props.disasterEventId),
		});
	}

	get id(): string {
		return this.props.id;
	}

	get tenantId(): string {
		return this.props.tenantId;
	}

	get disasterEventId(): string | null {
		return this.props.disasterEventId;
	}
}
