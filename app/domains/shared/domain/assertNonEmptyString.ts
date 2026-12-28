import { ValidationError } from "~/shared/errors";

export function assertNonEmptyString(value: unknown, fieldName: string): void {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new ValidationError(`${fieldName} must not be empty`);
	}
}
