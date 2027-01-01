import { describe, expect, it } from "vitest";
import { ConflictError } from "~/shared/errors";
import {
	assertNotLastApprovedRecord,
	type LastApprovedRecordInput,
	type LinkedRecordStatus,
	type RecordApprovalOperation,
} from "./LastApprovedRecordRule";
import type { LegacyApprovalStatus } from "./EventApprovalRule";

const RECORD_ID = "dr-1";
const OTHER_ID = "dr-2";
const UUID_LOWER = "3f2a9c1e-7b4d-4e8a-9c0f-5d6e7f8a9b0c";
const UUID_UPPER = UUID_LOWER.toUpperCase();
const MESSAGE_START =
	"This is the only published or validated disaster record linked to a validated or published disaster event.";

const LEGACY_STATUSES = [
	"draft",
	"waiting-for-validation",
	"needs-revision",
	"validated",
	"published",
] as const satisfies readonly LegacyApprovalStatus[];

const APPROVED = new Set<string>(["validated", "published"]);

function input(
	recordStatus: string,
	linkedEventStatus: string | null,
	linkedRecords: LinkedRecordStatus[],
): LastApprovedRecordInput {
	return Object.freeze({
		disasterRecordId: RECORD_ID,
		recordStatus,
		linkedEventStatus,
		linkedRecords: Object.freeze(
			linkedRecords.map((entry) => Object.freeze({ ...entry })),
		),
	});
}

function errorOf(run: () => void): unknown {
	try {
		run();
	} catch (error) {
		return error;
	}
	return expect.fail("expected the call to throw");
}

function throws(run: () => void): boolean {
	try {
		run();
		return false;
	} catch (error) {
		if (error instanceof ConflictError) return true;
		throw error;
	}
}

const DELETE: RecordApprovalOperation = { kind: "delete" };
const statusChange = (
	targetStatus: LegacyApprovalStatus,
): RecordApprovalOperation => ({
	kind: "status-change",
	targetStatus,
});

describe("assertNotLastApprovedRecord() truth table", () => {
	const recordStatuses = [...LEGACY_STATUSES, "Validated"];
	const eventStatuses = [...LEGACY_STATUSES, "Published", null];
	const otherRecordCases: {
		name: string;
		linked: LinkedRecordStatus[];
		hasOtherApproved: boolean;
	}[] = [
		{ name: "none", linked: [], hasOtherApproved: false },
		{
			name: "one approved",
			linked: [
				{ id: RECORD_ID, status: "validated" },
				{ id: OTHER_ID, status: "published" },
			],
			hasOtherApproved: true,
		},
		{
			name: "one unapproved",
			linked: [
				{ id: RECORD_ID, status: "validated" },
				{ id: OTHER_ID, status: "waiting-for-validation" },
			],
			hasOtherApproved: false,
		},
		{
			name: "only own entry",
			linked: [{ id: RECORD_ID, status: "validated" }],
			hasOtherApproved: false,
		},
	];
	const operations: { name: string; operation: RecordApprovalOperation }[] = [
		{ name: "delete", operation: DELETE },
		...LEGACY_STATUSES.map((target) => ({
			name: `status-change to ${target}`,
			operation: statusChange(target),
		})),
	];

	describe.each(recordStatuses)("record %j", (recordStatus) => {
		it.each(eventStatuses)("event %j", (eventStatus) => {
			const mismatches: string[] = [];
			for (const others of otherRecordCases) {
				for (const { name, operation } of operations) {
					const expected =
						APPROVED.has(recordStatus) &&
						eventStatus !== null &&
						APPROVED.has(eventStatus) &&
						!others.hasOtherApproved &&
						(operation.kind === "delete" ||
							!APPROVED.has(operation.targetStatus));
					const actual = throws(() =>
						assertNotLastApprovedRecord(
							input(recordStatus, eventStatus, others.linked),
							operation,
						),
					);
					if (actual !== expected) {
						mismatches.push(`others ${others.name}, ${name}: threw ${actual}`);
					}
				}
			}
			expect(mismatches).toEqual([]);
		});
	});
});

describe("assertNotLastApprovedRecord() other records", () => {
	it.each([
		{ name: "the record's own entry, approved", others: [] },
		{
			name: "an unapproved other",
			others: [{ id: OTHER_ID, status: "needs-revision" }],
		},
		{
			name: "a mixed-case other",
			others: [{ id: OTHER_ID, status: "Published" }],
		},
	])("does not count $name", ({ others }) => {
		const linked = [{ id: RECORD_ID, status: "published" }, ...others];

		expect(() =>
			assertNotLastApprovedRecord(
				input("validated", "validated", linked),
				DELETE,
			),
		).toThrow(ConflictError);
	});

	it.each(["validated", "published"])(
		"counts an approved other record with status %j",
		(status) => {
			const linked = [
				{ id: OTHER_ID, status },
				{ id: RECORD_ID, status: "published" },
			];

			expect(() =>
				assertNotLastApprovedRecord(
					input("published", "published", linked),
					statusChange("needs-revision"),
				),
			).not.toThrow();
		},
	);

	it("counts an approved other record when the record's own entry is absent", () => {
		expect(() =>
			assertNotLastApprovedRecord(
				input("validated", "published", [
					{ id: OTHER_ID, status: "validated" },
				]),
				DELETE,
			),
		).not.toThrow();
	});

	it.each([
		{ recordId: UUID_LOWER, ownEntryId: UUID_UPPER },
		{ recordId: UUID_UPPER, ownEntryId: UUID_LOWER },
	])(
		"ignores the record's own entry $ownEntryId for record $recordId",
		({ recordId, ownEntryId }) => {
			const record: LastApprovedRecordInput = {
				...input("validated", "validated", [
					{ id: ownEntryId, status: "validated" },
				]),
				disasterRecordId: recordId,
			};

			expect(() => assertNotLastApprovedRecord(record, DELETE)).toThrow(
				ConflictError,
			);
		},
	);
});

describe("assertNotLastApprovedRecord() between approved statuses", () => {
	it.each([
		["published", "validated"],
		["validated", "published"],
	] as const)("allows %j to %j", (recordStatus, targetStatus) => {
		expect(() =>
			assertNotLastApprovedRecord(
				input(recordStatus, "validated", []),
				statusChange(targetStatus),
			),
		).not.toThrow();
	});
});

describe("assertNotLastApprovedRecord() refusal", () => {
	it("refuses a delete with the legacy delete message", () => {
		const error = errorOf(() =>
			assertNotLastApprovedRecord(input("published", "published", []), DELETE),
		);

		expect(error).toBeInstanceOf(ConflictError);
		expect((error as ConflictError).message).toBe(
			`${MESSAGE_START} It cannot be deleted.`,
		);
		expect((error as ConflictError).context).toStrictEqual({
			reason: "LAST_APPROVED_RECORD",
			disasterRecordId: "dr-1",
			operation: "delete",
		});
	});

	it("refuses a status change with the legacy return message", () => {
		const error = errorOf(() =>
			assertNotLastApprovedRecord(
				input("published", "published", []),
				statusChange("needs-revision"),
			),
		);

		expect(error).toBeInstanceOf(ConflictError);
		expect((error as ConflictError).message).toBe(
			`${MESSAGE_START} It cannot be returned for edit.`,
		);
		expect((error as ConflictError).context).toStrictEqual({
			reason: "LAST_APPROVED_RECORD",
			disasterRecordId: "dr-1",
			operation: "status-change",
		});
	});
});

describe("assertNotLastApprovedRecord() inputs", () => {
	it("leaves frozen inputs alone, on both the refused and the allowed path", () => {
		const refused = input("validated", "published", [
			{ id: RECORD_ID, status: "validated" },
			{ id: OTHER_ID, status: "draft" },
		]);
		const allowed = input("validated", "published", [
			{ id: RECORD_ID, status: "validated" },
			{ id: OTHER_ID, status: "published" },
		]);

		expect(
			errorOf(() => assertNotLastApprovedRecord(refused, DELETE)),
		).toBeInstanceOf(ConflictError);
		expect(() => assertNotLastApprovedRecord(allowed, DELETE)).not.toThrow();
		expect(refused.linkedRecords).toEqual([
			{ id: RECORD_ID, status: "validated" },
			{ id: OTHER_ID, status: "draft" },
		]);
		expect(allowed.linkedRecords).toEqual([
			{ id: RECORD_ID, status: "validated" },
			{ id: OTHER_ID, status: "published" },
		]);
	});
});

// Never called: `yarn tsc` fails if unlinking or a transition name becomes valid (DEF-079).
function _assertCompileTimeGuards(
	record: LastApprovedRecordInput,
	operation: RecordApprovalOperation,
): void {
	assertNotLastApprovedRecord(record, {
		kind: "status-change",
		// @ts-expect-error -- "publish" is a transition, not a status.
		targetStatus: "publish",
	});
	// @ts-expect-error -- unlinking is not an operation of the rule.
	assertNotLastApprovedRecord(record, { kind: "unlink" });
	// Catches any added kind, even one whose extra fields keep the line above failing.
	switch (operation.kind) {
		case "delete":
		case "status-change":
			return;
		default: {
			const unexpected: never = operation;
			void unexpected;
		}
	}
}
void _assertCompileTimeGuards;
