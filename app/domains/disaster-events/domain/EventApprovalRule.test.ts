import { describe, expect, it } from "vitest";
import { ConflictError } from "~/shared/errors";
import {
	assertEventMayBeApproved,
	isApprovedStatus,
	type LegacyApprovalStatus,
} from "./EventApprovalRule";

const EVENT_ID = "de-1";
const MESSAGE =
	"A validated or published disaster event must have at least one associated published or validated disaster record.";

const LEGACY_STATUSES = [
	"draft",
	"waiting-for-validation",
	"needs-revision",
	"validated",
	"published",
] as const satisfies readonly LegacyApprovalStatus[];

function attempt(
	targetStatus: LegacyApprovalStatus,
	linkedRecordStatuses: string[],
) {
	return () =>
		assertEventMayBeApproved({
			disasterEventId: EVENT_ID,
			targetStatus,
			linkedRecordStatuses: Object.freeze([...linkedRecordStatuses]),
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

describe("isApprovedStatus()", () => {
	it.each(["validated", "published"])("is true for %j", (status) => {
		expect(isApprovedStatus(status)).toBe(true);
	});

	it.each([
		"Validated",
		"PUBLISHED",
		" published",
		"published ",
		"",
		"archived",
		"draft",
		"waiting-for-validation",
		"needs-revision",
	])("is false for %j", (status) => {
		expect(isApprovedStatus(status)).toBe(false);
	});
});

describe("assertEventMayBeApproved()", () => {
	const linkedCases: { linked: string[]; hasApproved: boolean }[] = [
		{ linked: [], hasApproved: false },
		{ linked: ["draft"], hasApproved: false },
		{
			linked: ["waiting-for-validation", "needs-revision"],
			hasApproved: false,
		},
		{ linked: ["Validated"], hasApproved: false },
		{ linked: ["validated"], hasApproved: true },
		{ linked: ["published"], hasApproved: true },
		{ linked: ["draft", "published"], hasApproved: true },
		{ linked: ["validated", "draft"], hasApproved: true },
	];

	describe.each(LEGACY_STATUSES)("target %j", (target) => {
		const targetIsApproved = target === "validated" || target === "published";

		it.each(linkedCases)("with linked $linked", ({ linked, hasApproved }) => {
			if (targetIsApproved && !hasApproved) {
				expect(attempt(target, linked)).toThrow(ConflictError);
			} else {
				expect(attempt(target, linked)).not.toThrow();
			}
		});
	});

	it.each(["validated", "published"] as const)(
		"refuses %j with the legacy message and a context without a tenant id",
		(target) => {
			const error = errorOf(attempt(target, ["draft"]));

			expect(error).toBeInstanceOf(ConflictError);
			expect((error as ConflictError).message).toBe(MESSAGE);
			expect((error as ConflictError).context).toStrictEqual({
				reason: "EVENT_REQUIRES_APPROVED_RECORD",
				disasterEventId: "de-1",
			});
		},
	);

	it("leaves frozen inputs alone, on both the refused and the allowed path", () => {
		const refused = Object.freeze({
			disasterEventId: EVENT_ID,
			targetStatus: "published",
			linkedRecordStatuses: Object.freeze(["draft", "needs-revision"]),
		});
		const allowed = Object.freeze({
			disasterEventId: EVENT_ID,
			targetStatus: "published",
			linkedRecordStatuses: Object.freeze(["draft", "validated"]),
		});

		expect(errorOf(() => assertEventMayBeApproved(refused))).toBeInstanceOf(
			ConflictError,
		);
		expect(() => assertEventMayBeApproved(allowed)).not.toThrow();
		expect(refused.linkedRecordStatuses).toEqual(["draft", "needs-revision"]);
		expect(allowed.linkedRecordStatuses).toEqual(["draft", "validated"]);
	});
});

// Never called: `yarn tsc` fails if a transition name becomes a valid target status.
function _assertCompileTimeGuards(): void {
	assertEventMayBeApproved({
		disasterEventId: EVENT_ID,
		// @ts-expect-error -- "publish" is a transition, not a status.
		targetStatus: "publish",
		linkedRecordStatuses: [],
	});
}
void _assertCompileTimeGuards;
