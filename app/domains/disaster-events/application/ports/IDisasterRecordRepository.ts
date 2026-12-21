import type { DisasterRecord } from "../../domain/DisasterRecord";
import type { Tx } from "~/db.server";

export interface IDisasterRecordRepository {
	/**
	 * Reads through `tx` when given, so a caller's open transaction sees its own changes.
	 *
	 * @throws {NotFoundError} when no record with `id` belongs to `tenantId`; the error is the same
	 *   when the record exists in another tenant, so callers cannot learn that it does.
	 */
	findById(id: string, tenantId: string, tx?: Tx): Promise<DisasterRecord>;
}
