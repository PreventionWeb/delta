import { ValidationError } from "~/shared/errors";
import {
	normalizeFlexibleDateCeiling,
	normalizeFlexibleDateFloor,
} from "~/domains/shared/domain/flexibleDateFormat";

/** Copy of the legacy `isValidDateFormat`, not HE's rule (DEF-086): the domain can't import `app/utils`. */
export function isValidDisasterEventDate(value: string): boolean {
	// RegExp.test coerces, so 2026 would otherwise pass.
	if (typeof value !== "string") return false;

	const fullDateRegex = /^\d{4}-\d{2}-\d{2}$/;
	const yearMonthRegex = /^\d{4}-\d{2}$/;
	const yearRegex = /^\d{4}$/;

	if (fullDateRegex.test(value)) {
		const date = new Date(value);
		// The round trip refuses a rolled-over day such as "2026-02-30".
		return !isNaN(date.getTime()) && date.toISOString().startsWith(value);
	}

	if (yearMonthRegex.test(value)) {
		const [year, month] = value.split("-").map(Number);
		return year >= 0 && year <= 9999 && month >= 1 && month <= 12;
	}

	if (yearRegex.test(value)) {
		const year = parseInt(value, 10);
		return year >= 0 && year <= 9999;
	}

	return false;
}

/** Allows "": each entry point decides whether a date is required. */
export function assertDisasterEventDateFormat(
	value: string,
	fieldName: "startDate" | "endDate",
): void {
	if (value !== "" && !isValidDisasterEventDate(value)) {
		throw new ValidationError(
			`${fieldName} must be YYYY, YYYY-MM or YYYY-MM-DD`,
		);
	}
}

/** Start's first day against end's last day. Skips empty or malformed dates: the format check's job. */
export function assertDisasterEventDateOrder(
	startDate: string,
	endDate: string,
): void {
	if (
		isValidDisasterEventDate(startDate) &&
		isValidDisasterEventDate(endDate) &&
		normalizeFlexibleDateFloor(startDate) >
			normalizeFlexibleDateCeiling(endDate)
	) {
		throw new ValidationError("startDate must not be later than endDate");
	}
}
