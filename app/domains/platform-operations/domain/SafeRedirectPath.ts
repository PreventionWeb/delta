import { assertNonEmptyString } from "~/domains/shared/domain/assertNonEmptyString";
import { ValidationError } from "~/shared/errors";

const SAFE_LANG_PATTERN = /^[a-z]{2}(?:-[a-z0-9]+)*$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const ENCODED_UNSAFE_PATTERN = /%(?:[01][0-9a-f]|7f|5c)/i;
const MAX_DECODE_PASSES = 3;
const PLACEHOLDER_ORIGIN = "http://placeholder.invalid";
const BLOCKED_ADMIN_SUBPATHS = new Set(["login", "logout", "login-preview"]);

function isSafeRawCandidate(candidate: unknown): candidate is string {
	if (typeof candidate !== "string") {
		return false;
	}
	return (
		candidate === candidate.trim() &&
		candidate.startsWith("/") &&
		!candidate.includes("\\") &&
		!CONTROL_CHAR_PATTERN.test(candidate) &&
		!ENCODED_UNSAFE_PATTERN.test(candidate)
	);
}

function decodeSegmentOrNull(segment: string): string | null {
	let current = segment;
	for (let pass = 0; pass < MAX_DECODE_PASSES; pass++) {
		let next: string;
		try {
			next = decodeURIComponent(current);
		} catch {
			return null;
		}
		if (
			next === "." ||
			next === ".." ||
			next.includes("/") ||
			next.includes("\\") ||
			CONTROL_CHAR_PATTERN.test(next)
		) {
			return null;
		}
		if (next === current) {
			return current;
		}
		current = next;
	}
	return null;
}

function decodeSegmentsOrNull(rawPath: string): string[] | null {
	const rawSegments = rawPath
		.split("/")
		.filter((segment) => segment.length > 0);
	const decoded: string[] = [];

	for (const segment of rawSegments) {
		const value = decodeSegmentOrNull(segment);
		if (value === null) {
			return null;
		}
		decoded.push(value);
	}

	return decoded;
}

/** Post-login redirect target confined strictly to same-language `/:lang/admin/<subpath>` routes. */
export class SafeRedirectPath {
	static readonly DEFAULT_ADMIN_SUBPATH = "/admin/country-accounts";

	private constructor(
		private readonly resolvedValue: string,
		private readonly fallbackUsed: boolean,
	) {}

	/** Resolves a safe Super Admin redirect path or falls back to `/${lang}/admin/country-accounts`. */
	static resolve(
		lang: string,
		rawRedirectTo?: string | null,
	): SafeRedirectPath {
		assertNonEmptyString(lang, "lang");
		if (!SAFE_LANG_PATTERN.test(lang)) {
			throw new ValidationError("lang must be a valid language segment");
		}

		const fallback = `/${lang}${SafeRedirectPath.DEFAULT_ADMIN_SUBPATH}`;

		if (!isSafeRawCandidate(rawRedirectTo)) {
			return new SafeRedirectPath(fallback, true);
		}

		// Reject `//` and single/multi-encoded traversal or specials before URL parsing and segment filtering normalize them.
		const rawPath = rawRedirectTo.split(/[?#]/, 1)[0];
		if (rawPath.includes("//")) {
			return new SafeRedirectPath(fallback, true);
		}
		const decodedSegments = decodeSegmentsOrNull(rawPath);
		if (decodedSegments === null) {
			return new SafeRedirectPath(fallback, true);
		}

		let parsed: URL;
		try {
			parsed = new URL(rawRedirectTo, PLACEHOLDER_ORIGIN);
		} catch {
			return new SafeRedirectPath(fallback, true);
		}

		const segments = parsed.pathname
			.split("/")
			.filter((segment) => segment.length > 0);

		if (
			parsed.origin !== PLACEHOLDER_ORIGIN ||
			decodedSegments.length !== segments.length ||
			segments.length < 3 ||
			segments[0] !== lang ||
			segments[1] !== "admin" ||
			BLOCKED_ADMIN_SUBPATHS.has(decodedSegments[2].toLowerCase())
		) {
			return new SafeRedirectPath(fallback, true);
		}

		return new SafeRedirectPath(
			`${parsed.pathname}${parsed.search}${parsed.hash}`,
			false,
		);
	}

	get value(): string {
		return this.resolvedValue;
	}

	get isFallback(): boolean {
		return this.fallbackUsed;
	}

	equals(other: SafeRedirectPath): boolean {
		return this.resolvedValue === other.resolvedValue;
	}

	toString(): string {
		return this.resolvedValue;
	}
}
