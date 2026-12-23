import { describe, expect, it } from "vitest";
import { ValidationError } from "~/shared/errors";
import {
	assertDisasterEventDateFormat,
	assertDisasterEventDateOrder,
	isValidDisasterEventDate,
} from "./DisasterEventDates";

const ORDER_MESSAGE = "startDate must not be later than endDate";

describe("isValidDisasterEventDate()", () => {
	it.each([
		"1883",
		"9999",
		"0000",
		"2024-02-29",
		"1883-08-27",
		"2026-05",
		"2026-12",
		"2026-01",
		"0000-01",
		"9999-12",
		"0000-01-01",
		"9999-12-31",
	])("is true for %j", (value) => {
		expect(isValidDisasterEventDate(value)).toBe(true);
	});

	it.each([
		"2026-02-30",
		"2023-02-29",
		"2026-13-01",
		"2026-00-10",
		"2026-9-1",
		"2026-00",
		"2026-13",
		" 2026",
		"2026 ",
		"2026/05/20",
		"2026-05-20T00:00",
		"May 2026",
		"20260",
		"",
		"+012026-05-20",
		"2026-05-20T00:00:00.000Z",
		" 2026-05",
		"+2026-05",
	])("is false for %j", (value) => {
		expect(isValidDisasterEventDate(value)).toBe(false);
	});

	// The type forbids these, but an untyped caller could still pass them.
	it.each([2026, ["2026"], ["2026-05"], null])(
		"is false for the non-string %j",
		(value) => {
			expect(isValidDisasterEventDate(value as unknown as string)).toBe(false);
		},
	);
});

describe("assertDisasterEventDateFormat()", () => {
	describe.each(["startDate", "endDate"] as const)("for %s", (field) => {
		it("accepts an empty date", () => {
			expect(() => assertDisasterEventDateFormat("", field)).not.toThrow();
		});

		// The type forbids these, but an untyped caller could still pass them.
		it.each([2026, null, undefined])(
			"throws ValidationError naming the field for the non-string %j",
			(value) => {
				expect(() =>
					assertDisasterEventDateFormat(value as unknown as string, field),
				).toThrow(
					new ValidationError(`${field} must be YYYY, YYYY-MM or YYYY-MM-DD`),
				);
			},
		);

		it.each(["2026", "2026-05", "2026-05-20"])("accepts %j", (value) => {
			expect(() => assertDisasterEventDateFormat(value, field)).not.toThrow();
		});

		it.each([
			"2026-9-1",
			"2026-13",
			" 2026",
			"2026/05/20",
			"2026-05-20T00:00",
			"2026-02-30",
		])("throws ValidationError naming the field for %j", (value) => {
			const expected = new ValidationError(
				`${field} must be YYYY, YYYY-MM or YYYY-MM-DD`,
			);

			expect(() => assertDisasterEventDateFormat(value, field)).toThrow(
				expected,
			);
			expect(() => assertDisasterEventDateFormat(value, field)).toThrow(
				ValidationError,
			);
		});
	});
});

describe("assertDisasterEventDateOrder()", () => {
	it.each([
		["2026-05", "2026"],
		["2026-05-20", "2026-05"],
		["2026-05-20", "2026-05-20"],
		["2026", "2026"],
		["2026-05", "2026-05"],
		["2026-05-19", "2026-05-20"],
		["2026-12-31", "2026"],
		["2026-02-28", "2026-02"],
		["2024-02-29", "2024-02"],
		// A coarse start compares from its first day, so a finer end inside it passes.
		["2026", "2026-06"],
		["2026", "2026-06-15"],
		["2026-05", "2026-05-20"],
		["1883-08", "1883"],
		["", "2026"],
		["2026", ""],
		["", ""],
		// Malformed dates skip the order check; the format check refuses them.
		["2026-9-1", "2026"],
		["2027", "2026-9-1"],
		[["2026-05"] as unknown as string, "2026"],
		["2026-02-30", "2026-02-01"],
	])("passes %j to %j", (startDate, endDate) => {
		expect(() =>
			assertDisasterEventDateOrder(startDate, endDate),
		).not.toThrow();
	});

	it.each([
		["2026-05-20", "2026-05-19"],
		["2027", "2026"],
		["2027-01", "2026"],
		["2026-06", "2026-05-31"],
		["2026-03-01", "2026-02"],
		["2024-03-01", "2024-02"],
		["2027-01-01", "2026"],
		["1884", "1883"],
	])("throws ValidationError for %j to %j", (startDate, endDate) => {
		expect(() => assertDisasterEventDateOrder(startDate, endDate)).toThrow(
			new ValidationError(ORDER_MESSAGE),
		);
		expect(() => assertDisasterEventDateOrder(startDate, endDate)).toThrow(
			ValidationError,
		);
	});

	// The spec's update scenarios: the caller checks only the date it sets, then the pair.
	it("passes a set end date beside a malformed stored start", () => {
		expect(() =>
			assertDisasterEventDateFormat("2026", "endDate"),
		).not.toThrow();
		expect(() =>
			assertDisasterEventDateOrder("2026-9-1", "2026"),
		).not.toThrow();
	});

	it("refuses a set end date before the stored start", () => {
		expect(() =>
			assertDisasterEventDateOrder("2026-05-20", "2026-05-19"),
		).toThrow(new ValidationError(ORDER_MESSAGE));
	});
});
