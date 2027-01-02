import type { ILogger } from "~/shared/logging/ILogger";
import { AuthCapabilities } from "../../domain/AuthCapabilities";
import { SafeRedirectPath } from "../../domain/SafeRedirectPath";
import { SystemReadinessReport } from "../../domain/SystemReadinessReport";
import type {
	GetSuperAdminLoginStateQuery,
	SuperAdminLoginStateDto,
} from "../dto/SuperAdminLoginDto";
import type { ISystemConfigPort } from "../ports/ISystemConfigPort";

/**
 * Evaluates Super Admin login-page state synchronously because all domain rules and ports
 * are sync, avoiding an unnecessary Promise wrapper.
 *
 * Logs one non-secret boundary outcome per successful evaluation (ADR-004, AP-P0-12);
 * `ValidationError` and config-port failures propagate unlogged (ADR-004 log-or-throw).
 */
export class GetSuperAdminLoginStateUseCase {
	constructor(
		private readonly logger: ILogger,
		private readonly systemConfigPort: ISystemConfigPort,
	) {}

	execute(query: GetSuperAdminLoginStateQuery): SuperAdminLoginStateDto {
		// Validate lang before reading config and require an auth method before readiness evaluation
		// so invalid lang or zero-method configs fail fast without emitting a readiness log.
		const redirect = SafeRedirectPath.resolve(query.lang, query.rawRedirectTo);
		const snapshot = this.systemConfigPort.getConfigSnapshot();
		const parsedAuth = AuthCapabilities.parseConfig(
			snapshot.authenticationSupported,
		);
		parsedAuth.capabilities.assertAtLeastOneSupported();

		const report = SystemReadinessReport.evaluate(snapshot);
		const issues = report.issues;
		const isFormAuthSupported = parsedAuth.capabilities.isFormAuthSupported;
		const isSSOAuthSupported = parsedAuth.capabilities.isSsoAzureB2CSupported;
		const invalidAuthEntryCount = parsedAuth.invalidEntries.length;

		// Emit static codes, variable names, and counts only so secrets, mistyped tokens in
		// invalidEntries, and untrusted rawRedirectTo strings never reach logs (AP-P0-12).
		const logPayload = {
			msg: "super_admin_login.state_evaluated",
			hasConfigErrors: report.hasErrors,
			issueCount: issues.length,
			issueCodes: issues.map((issue) => issue.code),
			issueVariables: issues.map((issue) => issue.variable),
			invalidAuthEntryCount,
			isFormAuthSupported,
			isSSOAuthSupported,
			redirectFallbackUsed: redirect.isFallback,
		};

		// Mixed invalid auth entries do not set report.hasErrors when a valid method exists, so warn
		// here as a tolerated degradation (ADR-004) without blocking login on the DTO.
		if (report.hasErrors || invalidAuthEntryCount > 0) {
			this.logger.warn(logPayload);
		} else {
			this.logger.info(logPayload);
		}

		return {
			redirectTo: redirect.value,
			isFormAuthSupported,
			isSSOAuthSupported,
			hasConfigErrors: report.hasErrors,
		};
	}
}
