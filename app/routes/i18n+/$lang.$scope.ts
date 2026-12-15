import type { LoaderFunctionArgs } from "react-router";
import { loadScopedTranslations } from "~/backend.server/translations";
import {
	canLoadSettingsTranslations,
	isValidTranslationScope,
	SCOPE_ACCESS_POLICY,
} from "~/utils/i18n-scopes";
import { VALID_LANGUAGES } from "~/utils/lang.backend";
import { getSuperAdminSession, getUserFromSession } from "~/utils/session";
import { parseLanguageAndDebugFlag } from "~/utils/translator";

export async function loader({ request, params }: LoaderFunctionArgs) {
	const rawLang = params.lang || "";
	const { baseLang } = parseLanguageAndDebugFlag(rawLang);
	if (!VALID_LANGUAGES.includes(baseLang)) {
		return new Response("Not Found", { status: 404 });
	}

	const rawScope = params.scope || "";
	let scopeName = "";
	let format: "js" | "json";

	if (rawScope.endsWith(".json")) {
		scopeName = rawScope.slice(0, -".json".length);
		format = "json";
	} else if (rawScope.endsWith(".js")) {
		scopeName = rawScope.slice(0, -".js".length);
		format = "js";
	} else {
		return new Response("Not Found", { status: 404 });
	}

	if (!isValidTranslationScope(scopeName)) {
		return new Response("Not Found", { status: 404 });
	}

	const policy = SCOPE_ACCESS_POLICY[scopeName];
	if (policy === "super_admin") {
		const superAdmin = await getSuperAdminSession(request);
		if (!superAdmin) {
			return new Response("Forbidden", {
				status: 403,
				headers: { "Cache-Control": "no-store" },
			});
		}
	} else if (policy === "authenticated") {
		const userSession = await getUserFromSession(request);
		if (!canLoadSettingsTranslations(userSession)) {
			return new Response("Forbidden", {
				status: 403,
				headers: { "Cache-Control": "no-store" },
			});
		}
	}

	const bundle = loadScopedTranslations(baseLang, scopeName);
	const etag = `"${bundle.version}"`;
	const url = new URL(request.url);
	const hasMatchingVersion = url.searchParams.get("v") === bundle.version;

	const cacheControl =
		policy === "public"
			? hasMatchingVersion
				? "public, max-age=31536000, immutable"
				: "public, max-age=300"
			: "private, max-age=3600";

	const headers: Record<string, string> = {
		"Content-Type":
			format === "js"
				? "application/javascript; charset=utf-8"
				: "application/json; charset=utf-8",
		"Cache-Control": cacheControl,
		ETag: etag,
		"X-Content-Type-Options": "nosniff",
	};

	if (policy !== "public") {
		headers["Vary"] = "Cookie";
	}

	const ifNoneMatch = request.headers.get("If-None-Match");
	if (ifNoneMatch === etag) {
		return new Response(null, { status: 304, headers });
	}

	return new Response(format === "js" ? bundle.js : bundle.json, {
		status: 200,
		headers,
	});
}
