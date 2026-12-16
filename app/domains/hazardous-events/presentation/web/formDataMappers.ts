export type MappedWorkflowAction =
	| "submit-draft"
	| "direct-validate"
	| "direct-publish"
	| "submit-validation";

/** Legacy's own ApprovalAction union (approvalWorkflowService.ts) -- `submit-return` maps to
 * null, confirmed out of scope for 6c (design.md Decision 7, DEF-053). */
export function mapTempActionToWorkflowAction(
	tempAction: string | null,
): MappedWorkflowAction | null {
	switch (tempAction) {
		case "submit-draft":
			return "submit-draft";
		case "submit-validate":
			return "direct-validate";
		case "submit-publish":
			return "direct-publish";
		case "submit-validation":
			return "submit-validation";
		default:
			return null;
	}
}

/** Mirrors emailValidationWorkflowService.ts:94-99 exactly (design.md Decision 9). */
export function deriveRecordDate(startDate: string, endDate: string): string {
	if (!startDate && !endDate) {
		return "";
	}
	let recordDate = startDate;
	if (endDate && endDate !== startDate) {
		recordDate += ` to ${endDate}`;
	}
	return recordDate;
}

/** Legacy View.tsx's reviewer form actions, posted by the detail page (field names kept). */
export const DETAIL_WORKFLOW_ACTIONS = [
	"submit-validate",
	"submit-publish",
	"submit-reject",
	"submit-return",
] as const;
export type DetailWorkflowAction = (typeof DETAIL_WORKFLOW_ACTIONS)[number];

export type DetailWorkflowActionMessageKey =
	| "workflow_actions.errors.forbidden"
	| "workflow_actions.errors.not_found"
	| "workflow_actions.errors.status_changed"
	| "workflow_actions.errors.invalid_request";

/** The detail route action's body: shared with the page, so it lives in this isomorphic file. */
export type DetailWorkflowActionResult =
	| { ok: true; action: DetailWorkflowAction }
	| { ok: false; messageKey: DetailWorkflowActionMessageKey };

export interface ParsedDetailWorkflowActionForm {
	action: DetailWorkflowAction | null;
	rejectionComments: string;
	assigneeUserIds: string[];
}

function isDetailWorkflowAction(
	value: FormDataEntryValue | null,
): value is DetailWorkflowAction {
	return (
		typeof value === "string" &&
		(DETAIL_WORKFLOW_ACTIONS as readonly string[]).includes(value)
	);
}

/** Untrimmed comment: the use case owns the non-empty/length rule. */
export function parseDetailWorkflowActionForm(
	formData: FormData,
): ParsedDetailWorkflowActionForm {
	const action = formData.get("action");
	const comments = formData.get("rejection-comments");
	const assignees = formData.get("assignedToUserIds");
	return {
		action: isDetailWorkflowAction(action) ? action : null,
		rejectionComments: typeof comments === "string" ? comments : "",
		assigneeUserIds:
			typeof assignees === "string"
				? assignees
						.split(",")
						.map((id) => id.trim())
						.filter((id) => id !== "")
				: [],
	};
}
