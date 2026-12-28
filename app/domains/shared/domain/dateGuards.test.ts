import { describe, expect, it } from "vitest";
import { cloneDate, cloneRequiredDate, isInvalidDate } from "./dateGuards";

describe("isInvalidDate", () => {
	it("accepts a real date, the epoch included", () => {
		expect(isInvalidDate(new Date("2026-12-28T10:00:00Z"))).toBe(false);
		expect(isInvalidDate(new Date(0))).toBe(false);
	});

	it("refuses a Date with no valid time", () => {
		expect(isInvalidDate(new Date("garbage"))).toBe(true);
	});

	it.each([
		["a date string", "2026-12-28"],
		["a timestamp", 1798452000000],
		["a look-alike object", { getTime: () => 0 }],
		["null", null],
		["undefined", undefined],
	])("refuses %s", (_label, value) => {
		expect(isInvalidDate(value)).toBe(true);
	});
});

describe.each([
	["cloneDate", cloneDate],
	["cloneRequiredDate", cloneRequiredDate],
])("%s", (_name, clone) => {
	it("returns an equal date that is a separate object", () => {
		const original = new Date("2026-12-28T10:00:00.123Z");

		const copy = clone(original);

		expect(copy).toEqual(original);
		expect(copy).not.toBe(original);
	});

	it("is unaffected when the original is mutated", () => {
		const original = new Date("2026-12-28T10:00:00Z");

		const copy = clone(original);
		original.setUTCFullYear(1999);

		expect(copy?.toISOString()).toBe("2026-12-28T10:00:00.000Z");
	});
});

describe("cloneDate", () => {
	it("keeps null as null", () => {
		expect(cloneDate(null)).toBeNull();
	});
});
