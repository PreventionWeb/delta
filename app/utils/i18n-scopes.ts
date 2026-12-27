import { VALID_LANGUAGES } from "~/utils/lang.backend";
import type { UserSession } from "~/utils/session";
import { parseLanguageAndDebugFlag } from "~/utils/translator";

export const TRANSLATION_SCOPES = [
	"core",
	"auth",
	"admin_login",
	"admin",
	"events",
	"disaster_record",
	"analysis",
	"settings",
] as const;

export type TranslationScope = (typeof TRANSLATION_SCOPES)[number];

export type ScopeAccessPolicy = "public" | "authenticated" | "super_admin";

export const SCOPE_ACCESS_POLICY: Record<TranslationScope, ScopeAccessPolicy> =
	{
		core: "public",
		auth: "public",
		admin_login: "public",
		admin: "super_admin",
		events: "public",
		disaster_record: "public",
		analysis: "public",
		settings: "authenticated",
	};

const VALID_SCOPE_SET = new Set<string>(TRANSLATION_SCOPES);

export function canLoadSettingsTranslations(
	userSession?: UserSession,
): boolean {
	return (
		userSession !== undefined &&
		(!userSession.user.totpEnabled || userSession.session.totpAuthed)
	);
}

export function isValidTranslationScope(
	value: string,
): value is TranslationScope {
	return VALID_SCOPE_SET.has(value);
}

export function isServerOnlyTranslationKey(key: string): boolean {
	return key.startsWith("email.") || /_email_(html|text|subject)$/.test(key);
}

export const ADMIN_LOGIN_KEYS: ReadonlySet<string> = new Set([
	"admin.system_config_errors",
	"admin.config_incomplete_contact_admin",
	"admin.signin_admin_management",
	"admin.use_sso_for_access",
	"admin.signin_with_azure_b2c_sso",
	"admin.email_password_dont_match",
	"admin.db_connection_string_missing",
	"admin.required_config_missing_in_env_file",
	"admin.update_env_file",
	"admin.email_address_label",
	"admin.email_address_placeholder",
]);

const CORE_PREFIXES = new Set([
	"common",
	"common_err_msg",
	"nav",
	"footer",
	"meta",
	"record",
	"session",
]);

const CORE_EXACT_KEYS = new Set([
	"go_back",
	"go_to_home",
	"page_not_found",
	"page_not_found_message",
	"home",
	"sign_in",
]);

const AUTH_PREFIXES = new Set([
	"user",
	"users",
	"user_login",
	"user_forgot_password",
	"user_reset_password",
	"user_invite",
	"user_password",
	"user_change_password",
	"user_select_instance",
	"profile",
]);

const AUTH_EXACT_KEYS = new Set([
	"your_account_has_been_set_up_successfully",
	"your_account_has_been_set_up_successfully.",
]);

const EVENTS_PREFIXES = new Set([
	"hazardous_event",
	"hazardous_events",
	"disaster_event",
	"disaster_events",
	"event",
	"events",
	"hip",
	"approval_status",
	"attachments",
	"audit_log",
	"audit_log_history",
	"content_repeater",
	"geodata",
	"geographies",
	"list",
	"record",
	"spatial_footprint",
	"validationflow",
	"sector",
	"sectors",
]);

const EVENTS_EXACT_KEYS = new Set([
	"all_statuses",
	"all_types",
	"copied",
	"could_not_copy_to_clipboard",
	"disaster_event_data_management",
	"disaster_event_name",
	"end_time",
	"enter_hazard_name_or_hips_code",
	"failed",
	"hazardous_events_count_in_instance",
	"linked_records",
	"no_disaster_events_found",
	"of",
	"rows_per_page",
	"search_by_event_name",
	"start_time",
	"time_placeholder_24h",
	"upload_files",
	"upload_supporting_documents",
	"uuid_copied_to_clipboard",
]);

const DISASTER_RECORD_PREFIXES = new Set([
	"disaster_record",
	"disaster_records",
	"human_effects",
	"disruption",
	"sector_effects",
	"assets",
	"unit",
	"non_economic_losses",
	"recovery_cost",
]);

const ANALYSIS_PREFIXES = new Set(["analysis"]);

const SETTINGS_PREFIXES = new Set([
	"settings",
	"access_management",
	"api_keys",
	"assets",
	"geographies",
	"human_effects",
	"organizations",
	"organization",
	"organization_added",
	"sectors",
	"user",
	"users",
	"user_login",
]);

export function getScopesForKey(key: string): TranslationScope[] {
	if (isServerOnlyTranslationKey(key)) {
		return [];
	}

	if (key.startsWith("admin.")) {
		return ADMIN_LOGIN_KEYS.has(key) ? ["admin", "admin_login"] : ["admin"];
	}

	const dotIdx = key.indexOf(".");
	const prefix = dotIdx === -1 ? key : key.slice(0, dotIdx);
	const scopes: TranslationScope[] = [];

	if (CORE_PREFIXES.has(prefix) || CORE_EXACT_KEYS.has(key)) {
		scopes.push("core");
	}
	if (AUTH_PREFIXES.has(prefix) || AUTH_EXACT_KEYS.has(key)) {
		scopes.push("auth");
	}
	if (EVENTS_PREFIXES.has(prefix) || EVENTS_EXACT_KEYS.has(key)) {
		scopes.push("events");
	}
	if (DISASTER_RECORD_PREFIXES.has(prefix)) {
		scopes.push("disaster_record");
	}
	if (ANALYSIS_PREFIXES.has(prefix)) {
		scopes.push("analysis");
	}
	if (SETTINGS_PREFIXES.has(prefix)) {
		scopes.push("settings");
	}

	return scopes;
}

export function stripLanguagePrefix(pathname: string): string {
	const trimmed = pathname.replace(/\/+$/, "") || "/";
	const segments = trimmed.split("/").filter((s) => s.length > 0);
	if (segments.length === 0) {
		return "/";
	}

	const { baseLang } = parseLanguageAndDebugFlag(segments[0]);
	if (VALID_LANGUAGES.includes(baseLang)) {
		const rest = segments.slice(1);
		return rest.length === 0 ? "/" : `/${rest.join("/")}`;
	}

	return `/${segments.join("/")}`;
}

function matchesSegment(path: string, prefix: string): boolean {
	return path === prefix || path.startsWith(`${prefix}/`);
}

export function resolveTranslationScopesForPathname(
	pathname: string,
	opts: { isSuperAdmin: boolean; isLoggedIn: boolean },
): TranslationScope[] {
	const p = stripLanguagePrefix(pathname);

	if (matchesSegment(p, "/admin/login")) {
		return ["core", "auth", "admin_login"];
	}
	if (matchesSegment(p, "/admin/logout")) {
		return ["core"];
	}
	if (matchesSegment(p, "/admin")) {
		return opts.isSuperAdmin
			? ["core", "admin"]
			: ["core", "auth", "admin_login"];
	}
	if (
		matchesSegment(p, "/user") ||
		matchesSegment(p, "/sso") ||
		matchesSegment(p, "/setup")
	) {
		return ["core", "auth"];
	}
	if (matchesSegment(p, "/settings")) {
		return opts.isLoggedIn ? ["core", "settings"] : ["core"];
	}
	if (matchesSegment(p, "/disaster-record")) {
		return ["core", "events", "disaster_record", "analysis"];
	}
	if (matchesSegment(p, "/disaster-event")) {
		return ["core", "events", "disaster_record", "analysis"];
	}
	if (matchesSegment(p, "/hazardous-event")) {
		return ["core", "events", "disaster_record", "analysis"];
	}
	if (matchesSegment(p, "/analytics")) {
		return ["core", "events", "disaster_record", "analysis"];
	}

	return ["core"];
}
