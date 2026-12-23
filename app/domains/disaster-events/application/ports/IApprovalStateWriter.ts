import type { Tx } from "~/db.server";

/** The values stored in the legacy approval tables' entity-type column. */
export type ApprovalEntityType = "disaster_event" | "disaster_records";

/** Named transitions, not statuses, so no call can write an empty or rejected status (DEF-022). */
export type ApprovalTransition =
	| "submit-for-validation"
	| "reset-to-draft"
	| "validate"
	// Not a duplicate: keeps published by / at, as the edit form does; `validate` clears them.
	| "validate-from-form"
	| "publish"
	| "return";

/**
 * Checks only the tenant: the approval rules, role and from-status checks are the caller's.
 * Writes in the caller's `tx` with no locking read; the last commit wins.
 */
export interface IApprovalStateWriter {
	/**
	 * Sets the status, attribution columns and `updated_at`, all with one "now" from the database clock.
	 *
	 * @throws {NotFoundError} when the entity is not in `tenantId`; the same error for another tenant's.
	 */
	setStatus(
		entityId: string,
		entityType: ApprovalEntityType,
		tenantId: string,
		transition: ApprovalTransition,
		actingUserId: string,
		tx: Tx,
	): Promise<void>;

	/**
	 * Writes one row per validator. Checks no id: one the database refuses rejects the call.
	 * Resolves without writing for an empty validator list, once the tenant check passes.
	 *
	 * @throws {NotFoundError} when the entity is not in `tenantId`; the same error for another tenant's.
	 */
	createValidationAssignments(
		entityId: string,
		entityType: ApprovalEntityType,
		tenantId: string,
		assignedByUserId: string,
		validatorUserIds: readonly string[],
		tx: Tx,
	): Promise<void>;

	/**
	 * Deletes every assignment row of the entity, a record's legacy `disaster_record` rows included.
	 * Resolves when the entity has no assignment rows.
	 *
	 * @throws {NotFoundError} when the entity is not in `tenantId`; the same error for another tenant's.
	 */
	deleteValidationAssignments(
		entityId: string,
		entityType: ApprovalEntityType,
		tenantId: string,
		tx: Tx,
	): Promise<void>;

	/**
	 * Writes one rejection row with the message as given.
	 *
	 * @throws {NotFoundError} when the entity is not in `tenantId`; the same error for another tenant's.
	 */
	insertRejection(
		entityId: string,
		entityType: ApprovalEntityType,
		tenantId: string,
		rejectedByUserId: string,
		rejectionMessage: string,
		tx: Tx,
	): Promise<void>;
}
