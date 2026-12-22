import type { Tx } from "~/db.server";
import { legacyApprovalStatusToStatus } from "~/domains/validation-workflow/application/approvalStatusMapping";
import { isEditLocked } from "~/domains/validation-workflow/domain/EditLock";
import { AuthorizationError } from "~/shared/errors";
import type { DisasterRecord } from "../domain/DisasterRecord";
import type { IApprovalStateReader } from "./ports/IApprovalStateReader";
import type { IDisasterRecordRepository } from "./ports/IDisasterRecordRepository";

/** `context.reason` discriminator: tells a lock refusal apart from a role refusal. */
export const EDIT_LOCKED = "EDIT_LOCKED";

/**
 * Loads the parent record for a read of its child data; the approval lock does not apply.
 *
 * @throws {NotFoundError} when the record is missing or belongs to another tenant.
 */
export async function loadReadableParentRecord(
	disasterRecordRepository: Pick<IDisasterRecordRepository, "findById">,
	recordId: string,
	tenantId: string,
	tx?: Tx,
): Promise<DisasterRecord> {
	return disasterRecordRepository.findById(recordId, tenantId, tx);
}

/**
 * Loads the parent record for a write to its child data. Call it inside the write's transaction,
 * with `tx`, before the first side effect.
 *
 * @throws {NotFoundError} when the record is missing or belongs to another tenant.
 * @throws {AuthorizationError} when the record's approval status locks it.
 */
export async function loadWritableParentRecord(
	disasterRecordRepository: Pick<IDisasterRecordRepository, "findById">,
	approvalStateReader: IApprovalStateReader,
	recordId: string,
	tenantId: string,
	tx?: Tx,
): Promise<DisasterRecord> {
	// Loaded first, so another tenant's locked record is reported as missing.
	const record = await disasterRecordRepository.findById(
		recordId,
		tenantId,
		tx,
	);
	const storedStatus = await approvalStateReader.getRecordApprovalStatus(
		recordId,
		tenantId,
		tx,
	);

	// Lower-cased because the mapping is case-sensitive and the lock must not be.
	const workflowStatus = legacyApprovalStatusToStatus(
		storedStatus.toLowerCase(),
	);
	if (isEditLocked(workflowStatus)) {
		throw new AuthorizationError(
			"Record cannot be edited in its current workflow status",
			{ reason: EDIT_LOCKED, disasterRecordId: recordId, workflowStatus },
		);
	}
	return record;
}
