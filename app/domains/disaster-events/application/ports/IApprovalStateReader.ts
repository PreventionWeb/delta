import type { Tx } from "~/db.server";

export interface IApprovalStateReader {
	/**
	 * Returns the stored legacy status unchanged, read through `tx` when given.
	 *
	 * @throws {NotFoundError} when no record with `recordId` belongs to `tenantId`; never resolves
	 *   a default status instead, because a lock check could take it for "unlocked".
	 */
	getRecordApprovalStatus(
		recordId: string,
		tenantId: string,
		tx?: Tx,
	): Promise<string>;
}
