import type { ProcessWorkflowActionCommand } from "./use-cases/ProcessWorkflowAction";

const EDIT_CAPABLE_ROLES = new Set([
	"data-collector",
	"data-validator",
	"admin",
]);

// The ValidateData holders (app/frontend/user/roles.ts), kept local so this layer never imports ~/frontend.
const REVIEWER_ROLES = new Set(["data-validator", "admin"]);

/** Single role gate for workflow actions, shared by the HE guards, the HE detail route and
 * ProcessWorkflowActionUseCase (authoritative) so they can't drift. submit-draft: Decision 26
 * backstop. */
export function isWorkflowActionAuthorized(
	action: ProcessWorkflowActionCommand["action"],
	actingUserRole: string | undefined,
): boolean {
	if (action === "direct-validate" || action === "direct-publish") {
		return actingUserRole === "admin";
	}
	if (action === "submit-draft") {
		return (
			actingUserRole !== undefined && EDIT_CAPABLE_ROLES.has(actingUserRole)
		);
	}
	if (action === "validate" || action === "publish" || action === "return") {
		return actingUserRole !== undefined && REVIEWER_ROLES.has(actingUserRole);
	}
	return true;
}
