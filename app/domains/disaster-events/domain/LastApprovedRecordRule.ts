import { ConflictError } from "~/shared/errors";
import {
	isApprovedStatus,
	type LegacyApprovalStatus,
} from "./EventApprovalRule";

/** `context.reason` discriminator, mapped to a translated message by the presentation layer. */
export const LAST_APPROVED_RECORD = "LAST_APPROVED_RECORD";

export interface LinkedRecordStatus {
	readonly id: string;
	readonly status: string;
}

export interface LastApprovedRecordInput {
	readonly disasterRecordId: string;
	readonly recordStatus: string;
	/** `null` for no linked event, a missing one or another tenant's: the rule then does not apply. */
	readonly linkedEventStatus: string | null;
	/** The event's linked records in the caller's tenant; the record's own entry is ignored. */
	readonly linkedRecords: readonly LinkedRecordStatus[];
}

/** No unlink kind: unlinking an approved record stays unguarded (DEF-079). */
export type RecordApprovalOperation =
	| { readonly kind: "delete" }
	| {
			readonly kind: "status-change";
			readonly targetStatus: LegacyApprovalStatus;
	  };

const REFUSAL_START =
	"This is the only published or validated disaster record linked to a validated or published disaster event.";

// Keyed by every kind, so a new kind fails the type-check until it has its own text.
const REFUSAL_ENDINGS: Record<RecordApprovalOperation["kind"], string> = {
	delete: "It cannot be deleted.",
	"status-change": "It cannot be returned for edit.",
};

/** @throws {ConflictError} when the operation would leave an approved event without an approved record. */
export function assertNotLastApprovedRecord(
	input: LastApprovedRecordInput,
	operation: RecordApprovalOperation,
): void {
	// A move to an approved status leaves the record approved.
	if (
		operation.kind === "status-change" &&
		isApprovedStatus(operation.targetStatus)
	) {
		return;
	}
	if (
		!isApprovedStatus(input.recordStatus) ||
		input.linkedEventStatus === null ||
		!isApprovedStatus(input.linkedEventStatus)
	) {
		return;
	}
	// Routes accept ids in any case, and the database compares uuids case-insensitively.
	const ownId = input.disasterRecordId.toLowerCase();
	const hasOtherApprovedRecord = input.linkedRecords.some(
		(entry) =>
			entry.id.toLowerCase() !== ownId && isApprovedStatus(entry.status),
	);
	if (hasOtherApprovedRecord) {
		return;
	}

	const ending = REFUSAL_ENDINGS[operation.kind];
	throw new ConflictError(`${REFUSAL_START} ${ending}`, {
		reason: LAST_APPROVED_RECORD,
		disasterRecordId: input.disasterRecordId,
		operation: operation.kind,
	});
}
