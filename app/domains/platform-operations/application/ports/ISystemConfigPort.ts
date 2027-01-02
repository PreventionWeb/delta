import type { SystemConfigSnapshot } from "../../domain/SystemReadinessReport";

/** Synchronous point-in-time config reader keeping runtime environment reads out of domain and application code. */
export interface ISystemConfigPort {
	/**
	 * Returns raw optional config values (missing keys as `undefined`) without policy parsing,
	 * fallback defaults, or logging so policy evaluation stays single-sourced in the domain layer
	 * (`AuthCapabilities.parseConfig`, `SystemReadinessReport.evaluate`) and secrets are never logged.
	 */
	getConfigSnapshot(): SystemConfigSnapshot;
}
