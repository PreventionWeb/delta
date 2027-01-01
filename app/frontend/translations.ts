import type { TParams, Translation } from "~/utils/translator";

type TranslationStore = {
	DTS_LANG?: string;
	DTS_TRANSLATIONS?: Record<string, Translation>;
	DTS_LOADED_SCOPES?: Record<string, string>;
	createTranslationGetter?: (lang: string) => (p: TParams) => Translation;
};

function getGlobalStore(): TranslationStore {
	return globalThis as unknown as TranslationStore;
}

function escapeJsLiteral(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, "\\u003c")
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");
}

export function createScopedTranslationScript(
	lang: string,
	scope: string,
	version: string,
	translations: Record<string, Translation>,
): string {
	return `(function(){
var g=globalThis;
var l=${escapeJsLiteral(lang)};
if(g.DTS_LANG&&g.DTS_LANG!==l){g.DTS_TRANSLATIONS={};g.DTS_LOADED_SCOPES={};}
g.DTS_LANG=l;
g.DTS_TRANSLATIONS=g.DTS_TRANSLATIONS||{};
g.DTS_LOADED_SCOPES=g.DTS_LOADED_SCOPES||{};
Object.assign(g.DTS_TRANSLATIONS,${escapeJsLiteral(translations)});
g.DTS_LOADED_SCOPES[l+":"+${escapeJsLiteral(scope)}]=${escapeJsLiteral(version)};
if(typeof g.createTranslationGetter!=="function"){
g.createTranslationGetter=function(_lang){
return function(p){
var t=g.DTS_TRANSLATIONS&&g.DTS_TRANSLATIONS[p.code];
if(t!==undefined){return t;}
if(p.msgs!==undefined){return{msgs:p.msgs};}
if(p.msg!==undefined){return{msg:p.msg};}
throw new Error("Missing translation for code: "+p.code);
};
};
}
})();`;
}

export function installClientTranslationGetter(): void {
	const store = getGlobalStore();
	if (typeof store.createTranslationGetter === "function") {
		return;
	}
	store.createTranslationGetter = function (_lang: string) {
		return function (p: TParams): Translation {
			const translation = store.DTS_TRANSLATIONS?.[p.code];
			if (translation !== undefined) {
				return translation;
			}
			if (p.msgs !== undefined) {
				return { msgs: p.msgs };
			}
			if (p.msg !== undefined) {
				return { msg: p.msg };
			}
			throw new Error("Missing translation for code: " + p.code);
		};
	};
}

export async function ensureClientTranslationsLoaded(
	lang: string,
	scopes: readonly string[],
	versions: Record<string, string>,
): Promise<void> {
	installClientTranslationGetter();
	const store = getGlobalStore();

	if (store.DTS_LANG && store.DTS_LANG !== lang) {
		store.DTS_TRANSLATIONS = {};
		store.DTS_LOADED_SCOPES = {};
	}
	store.DTS_LANG = lang;
	store.DTS_TRANSLATIONS = store.DTS_TRANSLATIONS || {};
	store.DTS_LOADED_SCOPES = store.DTS_LOADED_SCOPES || {};

	const missingScopes = scopes.filter((scope) => {
		const cacheKey = `${lang}:${scope}`;
		return store.DTS_LOADED_SCOPES?.[cacheKey] !== (versions[scope] ?? "");
	});

	if (missingScopes.length === 0) {
		return;
	}

	await Promise.all(
		missingScopes.map(async (scope) => {
			const version = versions[scope] ?? "";
			const url = `/i18n/${encodeURIComponent(lang)}/${encodeURIComponent(scope)}.json?v=${encodeURIComponent(version)}`;
			try {
				const res = await fetch(url, { credentials: "same-origin" });
				if (!res.ok) {
					console.warn(
						`[i18n] Failed to load scope "${scope}" for "${lang}": HTTP ${res.status}`,
					);
					return;
				}
				const payload = (await res.json()) as Record<string, Translation>;
				if (store.DTS_LANG !== lang) {
					return;
				}
				Object.assign(store.DTS_TRANSLATIONS!, payload);
				store.DTS_LOADED_SCOPES![`${lang}:${scope}`] = version;
			} catch (err) {
				console.warn(
					`[i18n] Error loading scope "${scope}" for "${lang}":`,
					err,
				);
			}
		}),
	);
}
