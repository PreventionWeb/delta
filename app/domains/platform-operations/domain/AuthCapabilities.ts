import { AuthorizationError, ValidationError } from "~/shared/errors";

export const AUTH_METHOD_VALUES = ["form", "sso_azure_b2c"] as const;
export type AuthMethod = (typeof AUTH_METHOD_VALUES)[number];

const AUTH_METHOD_SET: ReadonlySet<string> = new Set(AUTH_METHOD_VALUES);

export interface AuthCapabilitiesProps {
	readonly formEnabled: boolean;
	readonly ssoAzureB2CEnabled: boolean;
}

export interface ParsedAuthConfig {
	readonly capabilities: AuthCapabilities;
	readonly invalidEntries: readonly string[];
	readonly wasEmpty: boolean;
}

function isAuthMethod(value: unknown): value is AuthMethod {
	return typeof value === "string" && AUTH_METHOD_SET.has(value);
}

/** Supported Super Admin authentication modes and strict config parser (no silent fallback to `"form"`). */
export class AuthCapabilities {
	private constructor(
		private readonly supportedMethods: ReadonlySet<AuthMethod>,
	) {}

	static create(props: AuthCapabilitiesProps): AuthCapabilities {
		if (typeof props.formEnabled !== "boolean") {
			throw new ValidationError("formEnabled must be a boolean");
		}
		if (typeof props.ssoAzureB2CEnabled !== "boolean") {
			throw new ValidationError("ssoAzureB2CEnabled must be a boolean");
		}

		const supported = new Set<AuthMethod>();
		if (props.formEnabled) {
			supported.add("form");
		}
		if (props.ssoAzureB2CEnabled) {
			supported.add("sso_azure_b2c");
		}
		return new AuthCapabilities(supported);
	}

	static fromMethods(methods: readonly AuthMethod[]): AuthCapabilities {
		if (!Array.isArray(methods)) {
			throw new ValidationError("methods must be an array");
		}

		const supported = new Set<AuthMethod>();
		for (const method of methods) {
			if (!isAuthMethod(method)) {
				const label = typeof method === "string" ? method : typeof method;
				throw new ValidationError(
					`Unsupported authentication method: ${label}`,
				);
			}
			supported.add(method);
		}

		return new AuthCapabilities(supported);
	}

	/** Parses comma-separated `AUTHENTICATION_SUPPORTED` strictly so callers can surface invalid entries instead of silently enabling form login. */
	static parseConfig(raw: string | null | undefined): ParsedAuthConfig {
		const tokens =
			typeof raw === "string"
				? raw
						.split(",")
						.map((token) => token.trim())
						.filter((token) => token.length > 0)
				: [];

		if (tokens.length === 0) {
			return {
				capabilities: AuthCapabilities.fromMethods([]),
				invalidEntries: [],
				wasEmpty: true,
			};
		}

		const validMethods: AuthMethod[] = [];
		const seenInvalid = new Set<string>();

		for (const token of tokens) {
			if (isAuthMethod(token)) {
				validMethods.push(token);
			} else {
				seenInvalid.add(token);
			}
		}

		return {
			capabilities: AuthCapabilities.fromMethods(validMethods),
			invalidEntries: Array.from(seenInvalid),
			wasEmpty: false,
		};
	}

	get isFormAuthSupported(): boolean {
		return this.supportedMethods.has("form");
	}

	get isSsoAzureB2CSupported(): boolean {
		return this.supportedMethods.has("sso_azure_b2c");
	}

	get hasAnySupported(): boolean {
		return this.supportedMethods.size > 0;
	}

	assertAtLeastOneSupported(): void {
		if (!this.hasAnySupported) {
			throw new ValidationError(
				"At least one authentication method must be configured",
			);
		}
	}

	assertFormAuthSupported(): void {
		if (!this.isFormAuthSupported) {
			throw new AuthorizationError(
				"Form-based authentication is not available",
			);
		}
	}
}
