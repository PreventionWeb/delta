import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createScopedTranslationScript,
	ensureClientTranslationsLoaded,
} from "~/frontend/translations";
import type { Translation } from "~/utils/translator";

type TestTranslationStore = {
	DTS_LANG?: string;
	DTS_TRANSLATIONS?: Record<string, Translation>;
	DTS_LOADED_SCOPES?: Record<string, string>;
	createTranslationGetter?: (
		lang: string,
	) => (p: {
		code: string;
		msg?: string;
		msgs?: Record<string, string>;
	}) => Translation;
};

const store = globalThis as unknown as TestTranslationStore;

function jsonResponse(payload: Record<string, Translation>, status = 200) {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("ensureClientTranslationsLoaded", () => {
	const originalFetch = globalThis.fetch;

	beforeEach(() => {
		delete store.DTS_LANG;
		delete store.DTS_TRANSLATIONS;
		delete store.DTS_LOADED_SCOPES;
		delete store.createTranslationGetter;
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		vi.restoreAllMocks();
	});

	it("skips fetching scopes already loaded with the same version", async () => {
		store.DTS_LANG = "en";
		store.DTS_TRANSLATIONS = { "common.save": { msg: "Save" } };
		store.DTS_LOADED_SCOPES = { "en:core": "v1" };

		const fetchMock = vi.fn();
		globalThis.fetch = fetchMock as unknown as typeof fetch;

		await ensureClientTranslationsLoaded("en", ["core"], { core: "v1" });

		expect(fetchMock).not.toHaveBeenCalled();
		expect(store.DTS_TRANSLATIONS).toEqual({ "common.save": { msg: "Save" } });
	});

	it("fetches only missing or version-changed scopes and merges into DTS_TRANSLATIONS", async () => {
		store.DTS_LANG = "en";
		store.DTS_TRANSLATIONS = { "common.save": { msg: "Save" } };
		store.DTS_LOADED_SCOPES = { "en:core": "v1", "en:events": "old" };

		const fetchMock = vi.fn(async (url: string) => {
			if (url === "/i18n/en/events.json?v=v2") {
				return jsonResponse({ "events.title": { msg: "Events" } });
			}
			if (url === "/i18n/en/settings.json?v=v3") {
				return jsonResponse({ "settings.title": { msg: "Settings" } });
			}
			throw new Error(`Unexpected fetch URL: ${url}`);
		});
		globalThis.fetch = fetchMock as unknown as typeof fetch;

		await ensureClientTranslationsLoaded("en", ["core", "events", "settings"], {
			core: "v1",
			events: "v2",
			settings: "v3",
		});

		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(store.DTS_TRANSLATIONS).toEqual({
			"common.save": { msg: "Save" },
			"events.title": { msg: "Events" },
			"settings.title": { msg: "Settings" },
		});
		expect(store.DTS_LOADED_SCOPES).toEqual({
			"en:core": "v1",
			"en:events": "v2",
			"en:settings": "v3",
		});
	});

	it("clears previous language translations and scopes when switching language", async () => {
		store.DTS_LANG = "en";
		store.DTS_TRANSLATIONS = { "common.save": { msg: "Save" } };
		store.DTS_LOADED_SCOPES = { "en:core": "v1" };

		const fetchMock = vi.fn(async () =>
			jsonResponse({ "common.save": { msg: "Enregistrer" } }),
		);
		globalThis.fetch = fetchMock as unknown as typeof fetch;

		await ensureClientTranslationsLoaded("fr", ["core"], { core: "v1" });

		expect(store.DTS_LANG).toBe("fr");
		expect(store.DTS_TRANSLATIONS).toEqual({
			"common.save": { msg: "Enregistrer" },
		});
		expect(store.DTS_LOADED_SCOPES).toEqual({ "fr:core": "v1" });
	});

	it("discards a stale in-flight response if DTS_LANG switches before it resolves", async () => {
		let resolveEn!: (res: Response) => void;
		const enPromise = new Promise<Response>((resolve) => {
			resolveEn = resolve;
		});

		const fetchMock = vi.fn((url: string) => {
			if (url.startsWith("/i18n/en/")) {
				return enPromise;
			}
			return Promise.resolve(
				jsonResponse({ "common.save": { msg: "Enregistrer" } }),
			);
		});
		globalThis.fetch = fetchMock as unknown as typeof fetch;

		const slowEnLoad = ensureClientTranslationsLoaded("en", ["core"], {
			core: "v1",
		});
		await ensureClientTranslationsLoaded("fr", ["core"], { core: "v1" });

		resolveEn(jsonResponse({ "common.save": { msg: "Save" } }));
		await slowEnLoad;

		expect(store.DTS_LANG).toBe("fr");
		expect(store.DTS_TRANSLATIONS).toEqual({
			"common.save": { msg: "Enregistrer" },
		});
		expect(store.DTS_LOADED_SCOPES).toEqual({ "fr:core": "v1" });
	});

	it("leaves scope unmarked on HTTP failure so a later navigation retries", async () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response("Forbidden", { status: 403 }))
			.mockResolvedValueOnce(
				jsonResponse({
					"settings.access_mgmnt.resend_invitation": {
						msg: "Resend invitation",
					},
				}),
			);
		globalThis.fetch = fetchMock as unknown as typeof fetch;

		await ensureClientTranslationsLoaded("en", ["settings"], {
			settings: "v1",
		});
		expect(store.DTS_LOADED_SCOPES?.["en:settings"]).toBeUndefined();
		expect(warnSpy).toHaveBeenCalledOnce();

		await ensureClientTranslationsLoaded("en", ["settings"], {
			settings: "v1",
		});
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(store.DTS_LOADED_SCOPES?.["en:settings"]).toBe("v1");
		expect(
			store.DTS_TRANSLATIONS?.["settings.access_mgmnt.resend_invitation"],
		).toEqual({ msg: "Resend invitation" });
	});

	it("does not refetch scopes already populated by an SSR boot script", async () => {
		const script = createScopedTranslationScript("en", "core", "v1", {
			"common.save": { msg: "Save" },
		});
		new Function(script)();

		const fetchMock = vi.fn();
		globalThis.fetch = fetchMock as unknown as typeof fetch;

		await ensureClientTranslationsLoaded("en", ["core"], { core: "v1" });

		expect(fetchMock).not.toHaveBeenCalled();
		expect(
			store.createTranslationGetter?.("en")({ code: "common.save" }),
		).toEqual({ msg: "Save" });
	});
});
