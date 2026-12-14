import fs from "node:fs";
import nodePath from "node:path";
import dotenv from "dotenv";
import {
	parseExternalDatabaseUrl,
	type ExternalTarget,
} from "./externalServerSource";
import { REALDB_URL_VARIABLE } from "./realDbEnv";

// What Vite's loadEnv reads for mode "test" from the repo root (yarn test:run3's cwd); `--mode <x>` files go unchecked.
export const REALDB_DOTENV_FILES = [
	".env",
	".env.local",
	".env.test",
	".env.test.local",
] as const;

export type ServerSelection =
	{ kind: "docker" } | { kind: "external"; target: ExternalTarget };

export interface DotenvFile {
	path: string;
	/** null when the path is missing or not a regular file. */
	content: string | null;
}

export interface ServerSelectionInput {
	env: Record<string, string | undefined>;
	envFiles: ReadonlyArray<DotenvFile>;
}

/** Like Vite's loadEnv, skips anything that is not a file; stricter on stat errors, which fail the run. */
export function readDotenvFiles(
	root: string,
	names: readonly string[],
): DotenvFile[] {
	return names.map((name) => {
		const file = nodePath.join(root, name);
		const isFile = fs.statSync(file, { throwIfNoEntry: false })?.isFile();
		return {
			path: name,
			content: isFile ? fs.readFileSync(file, "utf8") : null,
		};
	});
}

/**
 * External mode only from the process environment. The React Router Vite plugin merges dotenv files
 * into process.env before globalSetup, so a file definition is refused rather than silently honoured.
 */
export function selectServerSource({
	env,
	envFiles,
}: ServerSelectionInput): ServerSelection {
	for (const { path, content } of envFiles) {
		if (content !== null && definesUrlVariable(content)) {
			throw new Error(
				`${REALDB_URL_VARIABLE} is defined in "${path}". It is read only from the shell or CI environment: ` +
					`remove it from "${path}" and export it in the shell (or set it in the CI job) instead.`,
			);
		}
	}
	const value = env[REALDB_URL_VARIABLE];
	if (!value?.trim()) return { kind: "docker" };
	return { kind: "external", target: parseExternalDatabaseUrl(value) };
}

/** Any letter case: process.env is case-insensitive on Windows, so `realdb_…` would still be read. */
function definesUrlVariable(content: string): boolean {
	return Object.keys(dotenv.parse(content)).some(
		(key) => key.toUpperCase() === REALDB_URL_VARIABLE,
	);
}
