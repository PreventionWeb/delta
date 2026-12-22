import type { Status } from "~/domains/validation-workflow/domain/WorkflowInstance";

/** CA statuses a legacy `approvalStatus` can name; REJECTED has no legacy value (DEF-022). */
export type ImportableStatus = Exclude<Status, "REJECTED">;

const LEGACY_TO_STATUS: ReadonlyMap<string, ImportableStatus> = new Map([
	["", "DRAFT"],
	["draft", "DRAFT"],
	["waiting-for-validation", "SUBMITTED"],
	["needs-revision", "REVISION_REQUESTED"],
	["validated", "APPROVED"],
	["published", "PUBLISHED"],
]);

const STATUS_TO_LEGACY: Readonly<Record<Status, string>> = {
	DRAFT: "draft",
	SUBMITTED: "waiting-for-validation",
	REVISION_REQUESTED: "needs-revision",
	APPROVED: "validated",
	PUBLISHED: "published",
	REJECTED: "",
};

/** `null` for an unknown value; empty means DRAFT. The match is exact, including letter case. */
export function legacyApprovalStatusToStatus(
	value: string,
): ImportableStatus | null {
	return LEGACY_TO_STATUS.get(value) ?? null;
}

/** REJECTED has no legacy value, so it becomes "": valid in a CSV cell, never in a status column. */
export function statusToLegacyApprovalStatus(status: Status): string {
	return STATUS_TO_LEGACY[status];
}
