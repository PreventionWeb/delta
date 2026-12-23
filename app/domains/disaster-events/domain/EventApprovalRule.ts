import { ConflictError } from "~/shared/errors";

/** `context.reason` discriminator, mapped to a translated message by the presentation layer. */
export const EVENT_REQUIRES_APPROVED_RECORD = "EVENT_REQUIRES_APPROVED_RECORD";

/** For targets only: stored statuses stay `string`, as their column has no constraint. */
export type LegacyApprovalStatus =
	| "draft"
	| "waiting-for-validation"
	| "needs-revision"
	| "validated"
	| "published";

export interface EventApprovalInput {
	readonly disasterEventId: string;
	readonly targetStatus: LegacyApprovalStatus;
	/** Only the caller's tenant's records: the rule cannot check the tenant. */
	readonly linkedRecordStatuses: readonly string[];
}

/** Exact match, letter case included, as every legacy copy of the rule compares. */
export function isApprovedStatus(status: string): boolean {
	return status === "validated" || status === "published";
}

/** @throws {ConflictError} when an approved target has no approved linked record. */
export function assertEventMayBeApproved(input: EventApprovalInput): void {
	if (
		isApprovedStatus(input.targetStatus) &&
		!input.linkedRecordStatuses.some(isApprovedStatus)
	) {
		throw new ConflictError(
			"A validated or published disaster event must have at least one associated published or validated disaster record.",
			{
				reason: EVENT_REQUIRES_APPROVED_RECORD,
				disasterEventId: input.disasterEventId,
			},
		);
	}
}
