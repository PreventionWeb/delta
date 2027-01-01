import type { DisasterEvent } from "../../domain/DisasterEvent";
import type { Tx } from "~/db.server";

/** `true` syncs that part's rows by id; `false` leaves them alone. */
export interface DisasterEventUpdateParts {
	readonly attachments: boolean;
	readonly links: boolean;
}

/** Writes run in the caller's `tx`, so they commit or roll back with its other writes. */
export interface IDisasterEventRepository {
	/** @throws {NotFoundError} when `id` is not in `tenantId`; the same error for another tenant's event. */
	findById(id: string, tenantId: string, tx?: Tx): Promise<DisasterEvent>;

	/** Resolves `false`, never rejects, when `id` is not in `tenantId`. */
	existsInTenant(id: string, tenantId: string, tx?: Tx): Promise<boolean>;

	/** Also writes the `event` row; skips division ids outside the tenant. Resolves the stored event. */
	insert(entity: DisasterEvent, tx: Tx): Promise<DisasterEvent>;

	/**
	 * Always replaces geometries and division ids. Never writes creation, approval or `*_calc`
	 * columns, or division ids outside the tenant. Resolves the stored event.
	 *
	 * @throws {NotFoundError} when the event is not in the entity's tenant.
	 */
	update(
		entity: DisasterEvent,
		parts: DisasterEventUpdateParts,
		tx: Tx,
	): Promise<DisasterEvent>;

	/**
	 * Keeps the `event` row (DEF-075).
	 *
	 * @throws {NotFoundError} when `id` is not in `tenantId`.
	 */
	delete(id: string, tenantId: string, tx: Tx): Promise<void>;
}
