import type { Tx } from "~/db.server";

export interface IEventCostProjection {
	/**
	 * Pass the transaction of the caller's own write, so the totals include it and roll back with
	 * it. Resolves without writing when the record has no linked event.
	 *
	 * @throws {NotFoundError} when no record with `disasterRecordId` belongs to `tenantId`, writing
	 *   nothing; the error is the same for a missing record and for another tenant's.
	 */
	recalculateForRecord(
		disasterRecordId: string,
		tenantId: string,
		tx: Tx,
	): Promise<void>;
}
