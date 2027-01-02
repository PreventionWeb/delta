/**
 * Raw page-load inputs kept as zero-import primitives so use cases own value-object validation
 * and error mapping. `rawRedirectTo` accepts `null` to match `URLSearchParams`/`FormData`.
 */
export interface GetSuperAdminLoginStateQuery {
	readonly lang: string;
	readonly rawRedirectTo?: string | null;
}

/**
 * Safe login-page state crossing the application-to-presentation boundary.
 * Deliberately omits `csrfToken` (HTTP cookie concern in presentation) and env var names,
 * `ReadinessIssue` details, `invalidEntries`, and raw config or secret values to avoid leaking
 * deployment internals.
 */
export interface SuperAdminLoginStateDto {
	readonly redirectTo: string;
	readonly isFormAuthSupported: boolean;
	readonly isSSOAuthSupported: boolean;
	readonly hasConfigErrors: boolean;
}

/**
 * Raw inbound credentials and redirect input (zero-import primitives); `password` is plaintext
 * and must never be logged or echoed.
 */
export interface AuthenticateSuperAdminCommand {
	readonly email: string;
	readonly password: string;
	readonly lang: string;
	readonly rawRedirectTo?: string | null;
}

/**
 * Deliberately exposes only the Super Admin account identifier (for session creation) and
 * validated redirect path, never `passwordHash`, `SuperAdmin` entity instances, or raw credentials.
 */
export interface AuthenticateSuperAdminResult {
	readonly superAdminId: string;
	readonly redirectTo: string;
}
