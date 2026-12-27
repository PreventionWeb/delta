// Translation loader and translator
// Loads JSON translation files by lang code
// Fallbacks to English (en) and provided msg

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "fs";
// import { fileURLToPath } from "url";
import { join } from "path";
import {
	parseLanguageAndDebugFlag,
	TParams,
	Translation,
	TranslationGetter,
} from "~/utils/translator";
import {
	getScopesForKey,
	isServerOnlyTranslationKey,
	TranslationScope,
} from "~/utils/i18n-scopes";
import { createScopedTranslationScript } from "~/frontend/translations";
import { VALID_LANGUAGES } from "~/utils/lang.backend";
import path from "path";

const __dirname = path.resolve(process.cwd());

// Cache loaded languages
// file -> lang -> value
const loadedLangs: Record<string, Record<string, any>> = {};

const DEBUG_SUFFIX = "-debug";

const localeDirs = [join(__dirname, "locales")];

const localeDirApp = "app";
const localeDirContent = "content";

const subDirs = [localeDirApp, localeDirContent];

function loadLang(langWithDebug: string): Record<string, any> {
	const lang = langWithDebug.endsWith(DEBUG_SUFFIX)
		? langWithDebug.slice(0, -DEBUG_SUFFIX.length)
		: langWithDebug;

	if (loadedLangs[lang]) return loadedLangs[lang];

	const fileName = `${lang}.json`;
	const result: Record<string, any> = {};

	for (const subDir of subDirs) {
		let found = false;

		for (const localeDir of localeDirs) {
			const filePath = join(localeDir, subDir, fileName);
			try {
				const content = readFileSync(filePath, "utf-8");
				result[subDir] = JSON.parse(content);
				found = true;
				break; // Exit localeDir loop on success
			} catch (err) {
				continue;
			}
		}

		if (!found) {
			console.warn(
				`Failed to load locale "${lang}" for subdir "${subDir}" from any location.`,
			);
		}
	}

	loadedLangs[lang] = result;
	return result;
}

export function loadTranslations(lang: string): Record<string, Translation> {
	const raw: any = loadLang(lang)[localeDirApp];
	const result: Record<string, Translation> = {};

	if (!Array.isArray(raw)) {
		console.warn(`Expected translations for ${lang} to be an array`);
		return result;
	}

	for (const entry of raw) {
		if (
			typeof entry !== "object" ||
			entry === null ||
			typeof entry.id !== "string"
		) {
			continue;
		}

		if (typeof entry.translation === "string") {
			result[entry.id] = { msg: entry.translation };
		} else if (
			typeof entry.translation === "object" &&
			entry.translation !== null
		) {
			result[entry.id] = { msgs: { ...entry.translation } };
		}
	}

	return result;
}

export type ScopedTranslationBundle = {
	translations: Record<string, Translation>;
	json: string;
	js: string;
	version: string;
};

const scopedBundleCache = new Map<string, ScopedTranslationBundle>();

export function loadScopedTranslations(
	lang: string,
	scope: TranslationScope,
): ScopedTranslationBundle {
	const { baseLang } = parseLanguageAndDebugFlag(lang);
	const cacheKey = `${baseLang}:${scope}`;
	const cached = scopedBundleCache.get(cacheKey);
	if (cached) {
		return cached;
	}

	const full = loadTranslations(baseLang);
	const scoped: Record<string, Translation> = {};

	for (const [key, value] of Object.entries(full)) {
		if (isServerOnlyTranslationKey(key)) {
			continue;
		}
		if (getScopesForKey(key).includes(scope)) {
			scoped[key] = value;
		}
	}

	const json = JSON.stringify(scoped);
	const version = createHash("sha256").update(json).digest("hex").slice(0, 12);
	const js = createScopedTranslationScript(baseLang, scope, version, scoped);
	const bundle: ScopedTranslationBundle = {
		translations: scoped,
		json,
		js,
		version,
	};

	scopedBundleCache.set(cacheKey, bundle);
	return bundle;
}

export function getScopeVersions(
	lang: string,
	scopes: readonly TranslationScope[],
): Record<string, string> {
	const versions: Record<string, string> = {};
	for (const scope of scopes) {
		versions[scope] = loadScopedTranslations(lang, scope).version;
	}
	return versions;
}

type RawEntry = {
	id: string;
	description?: string;
	translation: string | Record<string, string>;
};

type ProcessedEntry = { msg: string } | { msgs: Record<string, string> };

export function createTranslationGetter(lang: string): TranslationGetter {
	// Build a simple map: id → translation
	const translations = new Map<string, ProcessedEntry>();

	const rawData: RawEntry[] = loadLang(lang)[localeDirApp]; // Now returns the array
	if (Array.isArray(rawData)) {
		for (const entry of rawData) {
			if (typeof entry.id === "string" && entry.translation !== undefined) {
				if (typeof entry.translation === "string") {
					translations.set(entry.id, { msg: entry.translation });
				} else if (typeof entry.translation === "object") {
					// Assume it's a plural object: { one: "...", other: "..." }
					translations.set(entry.id, { msgs: entry.translation });
				}
			}
		}
	}

	return function (p: TParams): Translation {
		// Try to get by id
		const translation = translations.get(p.code);
		if (translation) {
			return translation;
		}
		// Fallback to inline msg / msgs
		return fallback(p);
	};
}

function fallback(p: TParams): Translation {
	if (p.msgs !== undefined) {
		return { msgs: p.msgs };
	}
	if (p.msg !== undefined) {
		return { msg: p.msg };
	}
	throw new Error("Missing both translation msg and msgs for code: " + p.code);
}

// Sole source of truth for supported languages (see ca-shared-language-registry spec).
export function getAvailableLanguages(): string[] {
	const langSet = new Set<string>();

	for (const subDir of subDirs) {
		for (const localeDir of localeDirs) {
			const dirPath = join(localeDir, subDir);
			try {
				const files = readdirSync(dirPath);
				for (const file of files) {
					if (file.endsWith(".json")) {
						langSet.add(removeFileExtension(file));
					}
				}
			} catch (err) {
				continue;
			}
		}
	}

	return Array.from(langSet).filter((lang) => VALID_LANGUAGES.includes(lang));
}

function removeFileExtension(filename: string): string {
	return filename.replace(/\.[^/.]+$/, "");
}
