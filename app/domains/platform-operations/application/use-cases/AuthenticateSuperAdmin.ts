import { AuthenticationError, ValidationError } from "~/shared/errors";
import type { ILogger } from "~/shared/logging/ILogger";
import { AuthCapabilities } from "../../domain/AuthCapabilities";
import { EmailAddress } from "../../domain/EmailAddress";
import { SafeRedirectPath } from "../../domain/SafeRedirectPath";
import type {
	AuthenticateSuperAdminCommand,
	AuthenticateSuperAdminResult,
} from "../dto/SuperAdminLoginDto";
import type { IPasswordHasher } from "../ports/IPasswordHasher";
import type { ISuperAdminRepository } from "../ports/ISuperAdminRepository";
import type { ISystemConfigPort } from "../ports/ISystemConfigPort";

const INVALID_CREDENTIALS_MESSAGE = "Email or password do not match";

/**
 * Orchestrates Super Admin form authentication with auth-mode gating, email-enumeration timing
 * mitigation, and uniform failure semantics (ADR-003, ADR-004, ADR-010).
 *
 * Phase 4a handoff: this use case emits the single `super_admin_login.failed` warning before
 * throwing `AuthenticationError` (deliberate exception to ADR-004's log-or-throw rule); HTTP
 * route handlers must map `AuthenticationError` without re-logging it. `ValidationError`,
 * `AuthorizationError`, and unexpected errors propagate unlogged.
 */
export class AuthenticateSuperAdminUseCase {
	constructor(
		private readonly logger: ILogger,
		private readonly superAdminRepository: ISuperAdminRepository,
		private readonly passwordHasher: IPasswordHasher,
		private readonly systemConfigPort: ISystemConfigPort,
	) {}

	async execute(
		command: AuthenticateSuperAdminCommand,
	): Promise<AuthenticateSuperAdminResult> {
		// Gate lang and auth modes before credential checks or lookup so zero-method configs raise
		// ValidationError (not AuthorizationError) and SSO-only deployments never query storage.
		const redirect = SafeRedirectPath.resolve(
			command.lang,
			command.rawRedirectTo,
		);
		const snapshot = this.systemConfigPort.getConfigSnapshot();
		const { capabilities } = AuthCapabilities.parseConfig(
			snapshot.authenticationSupported,
		);
		capabilities.assertAtLeastOneSupported();
		capabilities.assertFormAuthSupported();

		// Reject empty or non-string passwords before lookup so neither existing nor unknown accounts
		// hit storage or hashing, avoiding empty-password timing asymmetry. Check length without
		// trimming so spaces remain valid password characters.
		if (typeof command.password !== "string" || command.password.length === 0) {
			this.failInvalidCredentials();
		}

		const email = this.parseEmailOrFail(command.email);
		const superAdmin = await this.superAdminRepository.findByEmail(email);

		if (superAdmin === null) {
			// Await dummy verification so unknown emails match wrong-password hashing latency.
			await this.passwordHasher.compareAgainstDummy(command.password);
			this.failInvalidCredentials();
		}

		const isPasswordValid = await this.passwordHasher.compare(
			command.password,
			superAdmin.passwordHash,
		);
		if (!isPasswordValid) {
			this.failInvalidCredentials();
		}

		this.logger.info({
			msg: "super_admin_login.succeeded",
			superAdminId: superAdmin.id,
			redirectFallbackUsed: redirect.isFallback,
		});

		return {
			superAdminId: superAdmin.id,
			redirectTo: redirect.value,
		};
	}

	private parseEmailOrFail(rawEmail: string): EmailAddress {
		try {
			return EmailAddress.create(rawEmail);
		} catch (error) {
			// Collapse syntax failures into uniform AuthenticationError before lookup (no validation-vs-auth
			// oracle, matching legacy login), while letting unexpected errors bubble unlogged (ADR-003).
			if (error instanceof ValidationError) {
				this.failInvalidCredentials();
			}
			throw error;
		}
	}

	private failInvalidCredentials(): never {
		this.logger.warn({
			msg: "super_admin_login.failed",
			reason: "invalid_credentials",
		});
		throw new AuthenticationError(INVALID_CREDENTIALS_MESSAGE);
	}
}
