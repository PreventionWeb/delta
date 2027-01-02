import type { EmailAddress } from "../../domain/EmailAddress";
import type { SuperAdmin } from "../../domain/SuperAdmin";

/** Global operator lookup with no tenant scope (ADR-010) and no `tx` parameter (single read-only login lookup). */
export interface ISuperAdminRepository {
	/**
	 * Matches `email` case-insensitively (stored rows may be mixed-case) and resolves to `null`
	 * only when no row matches (never throws `NotFoundError`) so callers can run dummy hashing
	 * before raising a uniform `AuthenticationError`. Corrupt rows or ambiguous case-variant
	 * duplicates MUST reject rather than resolving to `null`.
	 */
	findByEmail(email: EmailAddress): Promise<SuperAdmin | null>;
}
