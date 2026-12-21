import { describe, expect, it } from "vitest";
import { ValidationError } from "~/shared/errors";
import { DisasterRecord, type DisasterRecordProps } from "./DisasterRecord";

const baseProps: DisasterRecordProps = {
	id: "record-1",
	tenantId: "tenant-1",
	disasterEventId: "event-1",
};

describe("DisasterRecord.rehydrate()", () => {
	it("exposes the id, tenantId and disasterEventId it was given", () => {
		const record = DisasterRecord.rehydrate(baseProps);

		expect(record).toBeInstanceOf(DisasterRecord);
		expect(record.id).toBe("record-1");
		expect(record.tenantId).toBe("tenant-1");
		expect(record.disasterEventId).toBe("event-1");
	});

	// Casts from here on build inputs the type forbids but an untyped caller could still pass.
	it.each([null, undefined, ""])(
		"exposes disasterEventId as null when it is given as %j",
		(disasterEventId) => {
			const props = {
				...baseProps,
				disasterEventId,
			} as unknown as DisasterRecordProps;

			expect(DisasterRecord.rehydrate(props).disasterEventId).toBeNull();
		},
	);

	describe.each(["id", "tenantId"] as const)("required %s", (field) => {
		it.each(["", "   ", null, undefined, 42])(
			"throws ValidationError naming the field when it is %j",
			(value) => {
				const props = {
					...baseProps,
					[field]: value,
				} as unknown as DisasterRecordProps;

				expect(() => DisasterRecord.rehydrate(props)).toThrow(
					new ValidationError(`${field} must not be empty`),
				);
				expect(() => DisasterRecord.rehydrate(props)).toThrow(ValidationError);
			},
		);
	});

	it("keeps its values when the caller changes the props object afterwards", () => {
		const props = {
			id: "record-1",
			tenantId: "tenant-1",
			disasterEventId: "event-1",
		};
		const record = DisasterRecord.rehydrate(props);

		props.id = "changed";
		props.tenantId = "changed";
		props.disasterEventId = "changed";

		expect(record.id).toBe("record-1");
		expect(record.tenantId).toBe("tenant-1");
		expect(record.disasterEventId).toBe("event-1");
	});

	it("drops approval status when the caller supplies a stored row", () => {
		const row = { ...baseProps, approvalStatus: "published" };

		const serialised = JSON.stringify(DisasterRecord.rehydrate(row));

		// Proves the serialised form holds the entity's state, so the absence below means something.
		expect(serialised).toContain("record-1");
		expect(serialised).not.toContain("approvalStatus");
		expect(serialised).not.toContain("published");
	});

	// Never called: `yarn tsc` fails if any of these lines starts to compile.
	function _assertCompileTimeGuards(record: DisasterRecord): void {
		// @ts-expect-error -- the constructor is private.
		new DisasterRecord(baseProps);
		// @ts-expect-error -- id is read-only.
		record.id = "changed";
		// @ts-expect-error -- tenantId is read-only.
		record.tenantId = "changed";
		// @ts-expect-error -- disasterEventId is read-only.
		record.disasterEventId = "changed";
	}
	void _assertCompileTimeGuards;
});
