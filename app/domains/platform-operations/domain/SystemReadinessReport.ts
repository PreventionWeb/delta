import { AuthCapabilities } from "./AuthCapabilities";
import { EmailAddress } from "./EmailAddress";

export type ReadinessConfigVariable =
	| "DATABASE_URL"
	| "SESSION_SECRET"
	| "EMAIL_TRANSPORT"
	| "SMTP_HOST"
	| "SMTP_PORT"
	| "SMTP_USER"
	| "SMTP_PASS"
	| "EMAIL_FROM"
	| "AUTHENTICATION_SUPPORTED"
	| "SSO_AZURE_B2C_TENANT"
	| "SSO_AZURE_B2C_CLIENT_ID"
	| "SSO_AZURE_B2C_CLIENT_SECRET"
	| "SSO_AZURE_B2C_USERFLOW_LOGIN"
	| "SSO_AZURE_B2C_USERFLOW_LOGIN_REDIRECT_URL"
	| "PUBLIC_URL";

export type ReadinessIssueCode =
	| "DATABASE_URL_MISSING"
	| "DATABASE_URL_INVALID"
	| "SESSION_SECRET_MISSING"
	| "SESSION_SECRET_DEFAULT_IN_PRODUCTION"
	| "EMAIL_TRANSPORT_MISSING"
	| "EMAIL_TRANSPORT_INVALID"
	| "SMTP_HOST_MISSING"
	| "SMTP_PORT_MISSING"
	| "SMTP_USER_MISSING"
	| "SMTP_PASS_MISSING"
	| "EMAIL_FROM_MISSING"
	| "EMAIL_FROM_INVALID"
	| "AUTHENTICATION_SUPPORTED_MISSING"
	| "AUTHENTICATION_SUPPORTED_INVALID"
	| "SSO_AZURE_B2C_TENANT_MISSING"
	| "SSO_AZURE_B2C_CLIENT_ID_MISSING"
	| "SSO_AZURE_B2C_CLIENT_SECRET_MISSING"
	| "SSO_AZURE_B2C_USERFLOW_LOGIN_MISSING"
	| "SSO_AZURE_B2C_USERFLOW_LOGIN_REDIRECT_URL_MISSING"
	| "PUBLIC_URL_MISSING"
	| "PUBLIC_URL_INVALID";

export interface ReadinessIssue {
	readonly variable: ReadinessConfigVariable;
	readonly code: ReadinessIssueCode;
	readonly message: string;
}

export interface SystemConfigSnapshot {
	readonly databaseUrl?: string;
	readonly sessionSecret?: string;
	readonly nodeEnv?: string;
	readonly emailTransport?: string;
	readonly smtpHost?: string;
	readonly smtpPort?: string;
	readonly smtpUser?: string;
	readonly smtpPass?: string;
	readonly emailFrom?: string;
	readonly authenticationSupported?: string;
	readonly ssoAzureB2CTenant?: string;
	readonly ssoAzureB2CClientId?: string;
	readonly ssoAzureB2CClientSecret?: string;
	readonly ssoAzureB2CUserflowLogin?: string;
	readonly ssoAzureB2CUserflowLoginRedirectUrl?: string;
	readonly publicUrl?: string;
}

type RequiredFieldCheck = readonly [
	string | undefined,
	ReadinessConfigVariable,
	ReadinessIssueCode,
	string,
];

const DEFAULT_DEV_SESSION_SECRET = "not-random-dev-secret";
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const ANGLE_ADDR_PATTERN = /^[^<>]*<([^<>]+)>$/;
const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_HOSTNAME_LENGTH = 253;
const HTTP_SCHEME_PREFIX = /^https?:\/\//i;
const HTTP_EMPTY_HOST_PREFIX = /^https?:\/\/[/?#]/i;
const SCHEME_PREFIX = /^[a-z][a-z0-9+.-]*:/i;
const BARE_HOST_PORT_PREFIX =
	/^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?):\d+(?:[/?#]|$)/i;

function isNonBlank(value: string | undefined): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function checkRequiredFields(
	checks: readonly RequiredFieldCheck[],
	issues: ReadinessIssue[],
): void {
	for (const [value, variable, code, message] of checks) {
		if (!isNonBlank(value)) {
			issues.push({ variable, code, message });
		}
	}
}

function checkDatabase(
	snapshot: SystemConfigSnapshot,
	issues: ReadinessIssue[],
): void {
	if (!isNonBlank(snapshot.databaseUrl)) {
		issues.push({
			variable: "DATABASE_URL",
			code: "DATABASE_URL_MISSING",
			message: "Database connection string is missing",
		});
		return;
	}
	if (!snapshot.databaseUrl.startsWith("postgresql://")) {
		issues.push({
			variable: "DATABASE_URL",
			code: "DATABASE_URL_INVALID",
			message: "Database connection string must use postgresql://",
		});
	}
}

function checkSessionSecret(
	snapshot: SystemConfigSnapshot,
	issues: ReadinessIssue[],
): void {
	if (!isNonBlank(snapshot.sessionSecret)) {
		issues.push({
			variable: "SESSION_SECRET",
			code: "SESSION_SECRET_MISSING",
			message: "Session secret is missing",
		});
		return;
	}
	if (
		snapshot.nodeEnv === "production" &&
		snapshot.sessionSecret === DEFAULT_DEV_SESSION_SECRET
	) {
		issues.push({
			variable: "SESSION_SECRET",
			code: "SESSION_SECRET_DEFAULT_IN_PRODUCTION",
			message: "Session secret must not use the default value in production",
		});
	}
}

function checkEmailTransport(
	snapshot: SystemConfigSnapshot,
	issues: ReadinessIssue[],
): void {
	if (!isNonBlank(snapshot.emailTransport)) {
		issues.push({
			variable: "EMAIL_TRANSPORT",
			code: "EMAIL_TRANSPORT_MISSING",
			message: "Email transport configuration is missing",
		});
		return;
	}
	const transport = snapshot.emailTransport.trim();
	if (transport === "file") {
		return;
	}
	if (transport !== "smtp") {
		issues.push({
			variable: "EMAIL_TRANSPORT",
			code: "EMAIL_TRANSPORT_INVALID",
			message: "Email transport must be 'file' or 'smtp'",
		});
		return;
	}

	checkRequiredFields(
		[
			[
				snapshot.smtpHost,
				"SMTP_HOST",
				"SMTP_HOST_MISSING",
				"SMTP host is required when using SMTP transport",
			],
			[
				snapshot.smtpPort,
				"SMTP_PORT",
				"SMTP_PORT_MISSING",
				"SMTP port is required when using SMTP transport",
			],
			[
				snapshot.smtpUser,
				"SMTP_USER",
				"SMTP_USER_MISSING",
				"SMTP username is required when using SMTP transport",
			],
			[
				snapshot.smtpPass,
				"SMTP_PASS",
				"SMTP_PASS_MISSING",
				"SMTP password is required when using SMTP transport",
			],
		],
		issues,
	);
}

// EMAIL_FROM permits RFC 5322 display-name syntax (see example.env), unlike bare EmailAddress.
function isValidEmailFrom(raw: string): boolean {
	if (CONTROL_CHAR_PATTERN.test(raw)) {
		return false;
	}
	const trimmed = raw.trim();
	let candidate = trimmed;
	if (trimmed.includes("<") || trimmed.includes(">")) {
		const match = ANGLE_ADDR_PATTERN.exec(trimmed);
		if (!match) {
			return false;
		}
		candidate = match[1];
	}
	try {
		EmailAddress.create(candidate);
		return true;
	} catch {
		return false;
	}
}

function checkEmailFrom(
	snapshot: SystemConfigSnapshot,
	issues: ReadinessIssue[],
): void {
	if (!isNonBlank(snapshot.emailFrom)) {
		issues.push({
			variable: "EMAIL_FROM",
			code: "EMAIL_FROM_MISSING",
			message: "Email sender address is missing",
		});
		return;
	}
	if (!isValidEmailFrom(snapshot.emailFrom)) {
		issues.push({
			variable: "EMAIL_FROM",
			code: "EMAIL_FROM_INVALID",
			message: "Email sender address appears to be invalid",
		});
	}
}

function checkAuthAndSso(
	snapshot: SystemConfigSnapshot,
	issues: ReadinessIssue[],
): void {
	const parsed = AuthCapabilities.parseConfig(snapshot.authenticationSupported);
	if (parsed.wasEmpty) {
		issues.push({
			variable: "AUTHENTICATION_SUPPORTED",
			code: "AUTHENTICATION_SUPPORTED_MISSING",
			message: "Authentication methods configuration is missing",
		});
		return;
	}
	if (!parsed.capabilities.hasAnySupported) {
		issues.push({
			variable: "AUTHENTICATION_SUPPORTED",
			code: "AUTHENTICATION_SUPPORTED_INVALID",
			message: "No supported authentication methods are configured",
		});
		return;
	}
	if (!parsed.capabilities.isSsoAzureB2CSupported) {
		return;
	}

	checkRequiredFields(
		[
			[
				snapshot.ssoAzureB2CTenant,
				"SSO_AZURE_B2C_TENANT",
				"SSO_AZURE_B2C_TENANT_MISSING",
				"Azure B2C tenant is required when SSO is enabled",
			],
			[
				snapshot.ssoAzureB2CClientId,
				"SSO_AZURE_B2C_CLIENT_ID",
				"SSO_AZURE_B2C_CLIENT_ID_MISSING",
				"Azure B2C client ID is required when SSO is enabled",
			],
			[
				snapshot.ssoAzureB2CClientSecret,
				"SSO_AZURE_B2C_CLIENT_SECRET",
				"SSO_AZURE_B2C_CLIENT_SECRET_MISSING",
				"Azure B2C client secret is required when SSO is enabled",
			],
			[
				snapshot.ssoAzureB2CUserflowLogin,
				"SSO_AZURE_B2C_USERFLOW_LOGIN",
				"SSO_AZURE_B2C_USERFLOW_LOGIN_MISSING",
				"Azure B2C login user flow is required when SSO is enabled",
			],
			[
				snapshot.ssoAzureB2CUserflowLoginRedirectUrl,
				"SSO_AZURE_B2C_USERFLOW_LOGIN_REDIRECT_URL",
				"SSO_AZURE_B2C_USERFLOW_LOGIN_REDIRECT_URL_MISSING",
				"Azure B2C login redirect URL is required when SSO is enabled",
			],
		],
		issues,
	);
}

// WHATWG URL accepts invalid DNS labels (leading/trailing hyphens, underscores, >63-char labels); enforce RFC 1123 on non-IPv6 hosts.
function isValidHostname(hostname: string): boolean {
	if (hostname.length === 0) {
		return false;
	}
	if (hostname.startsWith("[") && hostname.endsWith("]")) {
		return true;
	}
	if (hostname.length > MAX_HOSTNAME_LENGTH) {
		return false;
	}
	return hostname.split(".").every((label) => DNS_LABEL_PATTERN.test(label));
}

function isValidPublicUrl(raw: string): boolean {
	if (CONTROL_CHAR_PATTERN.test(raw)) {
		return false;
	}
	const trimmed = raw.trim();
	if (
		/\s/.test(trimmed) ||
		trimmed.includes("\\") ||
		trimmed.includes("?") ||
		trimmed.includes("#")
	) {
		return false;
	}

	let fullUrl: string;
	if (HTTP_SCHEME_PREFIX.test(trimmed)) {
		if (HTTP_EMPTY_HOST_PREFIX.test(trimmed)) {
			return false;
		}
		fullUrl = trimmed;
	} else if (
		trimmed.startsWith("/") ||
		(SCHEME_PREFIX.test(trimmed) && !BARE_HOST_PORT_PREFIX.test(trimmed))
	) {
		return false;
	} else {
		fullUrl = `https://${trimmed}`;
	}

	// Reject embedded userinfo (`user:pass@`, `@`) so credentials never leak into generated links or settings.
	const authority = fullUrl.slice(fullUrl.indexOf("://") + 3).split("/", 1)[0];
	if (authority.includes("@")) {
		return false;
	}

	try {
		const parsed = new URL(fullUrl);
		return (
			(parsed.protocol === "http:" || parsed.protocol === "https:") &&
			parsed.username === "" &&
			parsed.password === "" &&
			isValidHostname(parsed.hostname)
		);
	} catch {
		return false;
	}
}

function checkPublicUrl(
	snapshot: SystemConfigSnapshot,
	issues: ReadinessIssue[],
): void {
	if (!isNonBlank(snapshot.publicUrl)) {
		issues.push({
			variable: "PUBLIC_URL",
			code: "PUBLIC_URL_MISSING",
			message: "PUBLIC_URL is not set",
		});
		return;
	}
	if (!isValidPublicUrl(snapshot.publicUrl)) {
		issues.push({
			variable: "PUBLIC_URL",
			code: "PUBLIC_URL_INVALID",
			message: "PUBLIC_URL must be a valid HTTP or HTTPS URL",
		});
	}
}

/** Pure Super Admin login readiness evaluator; issues carry static diagnostic metadata only, never raw secret values. */
export class SystemReadinessReport {
	private readonly issueList: readonly ReadinessIssue[];

	private constructor(issues: readonly ReadinessIssue[]) {
		this.issueList = issues.map((issue) => ({ ...issue }));
	}

	static evaluate(snapshot: SystemConfigSnapshot): SystemReadinessReport {
		const issues: ReadinessIssue[] = [];
		checkDatabase(snapshot, issues);
		checkSessionSecret(snapshot, issues);
		checkEmailTransport(snapshot, issues);
		checkEmailFrom(snapshot, issues);
		checkAuthAndSso(snapshot, issues);
		checkPublicUrl(snapshot, issues);
		return new SystemReadinessReport(issues);
	}

	get isReady(): boolean {
		return this.issueList.length === 0;
	}

	get hasErrors(): boolean {
		return this.issueList.length > 0;
	}

	get issues(): readonly ReadinessIssue[] {
		return this.issueList.map((issue) => ({ ...issue }));
	}
}
