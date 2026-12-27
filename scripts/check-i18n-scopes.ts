import fs from "node:fs";
import path from "node:path";
import {
	ImportDeclaration,
	Node,
	Project,
	SourceFile,
	SyntaxKind,
	ts,
} from "ts-morph";
import {
	ADMIN_LOGIN_KEYS,
	getScopesForKey,
	isServerOnlyTranslationKey,
	resolveTranslationScopesForPathname,
	TRANSLATION_SCOPES,
	TranslationScope,
} from "../app/utils/i18n-scopes";

type LocaleEntry = {
	id: string;
	translation: string | Record<string, string>;
	description?: string;
};

const ROOT_DIR = process.cwd();
const APP_DIR = path.join(ROOT_DIR, "app");
const LOCALES_APP_DIR = path.join(ROOT_DIR, "locales", "app");

const SERVER_ONLY_ROUTE_EXPORTS = new Set([
	"loader",
	"action",
	"middleware",
	"headers",
]);

function isServerOnlyPath(filePath: string): boolean {
	const rel = path.relative(APP_DIR, filePath).replace(/\\/g, "/");
	return (
		rel.startsWith("backend.server/") ||
		rel.startsWith("db/") ||
		rel.startsWith("infrastructure/") ||
		/\.server\.(ts|tsx)$/.test(rel)
	);
}

function isUiRouteFile(sf: SourceFile): boolean {
	const filePath = sf.getFilePath();
	const rel = path
		.relative(path.join(APP_DIR, "routes"), filePath)
		.replace(/\\/g, "/");
	if (isServerOnlyPath(filePath)) return false;
	if (rel.startsWith("$lang+/api+/") || rel.startsWith("api+/")) return false;
	if (rel.startsWith("i18n+/")) return false;
	if (rel.startsWith("sso+/")) return false;
	if (!filePath.endsWith(".tsx") && rel !== "$.tsx") return false;
	// Resource routes (no default UI component export, e.g. content-picker-datasource) never run on the client
	return (
		sf.getDefaultExportSymbol() !== undefined ||
		sf.getExportAssignment(() => true) !== undefined
	);
}

function routeFileToPathname(filePath: string): string {
	const rel = path
		.relative(path.join(APP_DIR, "routes"), filePath)
		.replace(/\\/g, "/")
		.replace(/\.(tsx|ts)$/, "");

	if (rel === "_index") return "/";
	if (rel === "$") return "/non-existent-route";

	const rawParts = rel.split("/");
	const urlParts: string[] = [];

	for (const part of rawParts) {
		const clean = part.endsWith("+") ? part.slice(0, -1) : part;
		if (clean === "$lang") {
			urlParts.push("en");
			continue;
		}
		if (clean.startsWith("_") || clean === "route") {
			continue;
		}
		const dotSegments = clean.split(".").map((seg) => {
			if (seg === "_index" || seg === "_layout") return "";
			if (seg.startsWith("$")) return "sample";
			return seg;
		});
		for (const seg of dotSegments) {
			if (seg) urlParts.push(seg);
		}
	}

	return "/" + urlParts.join("/");
}

function isInsideServerOnlyRouteExport(node: Node): boolean {
	let current: Node | undefined = node;
	while (current) {
		if (Node.isVariableStatement(current)) {
			const decls = current.getDeclarations();
			if (decls.some((d) => SERVER_ONLY_ROUTE_EXPORTS.has(d.getName()))) {
				return true;
			}
		}
		if (Node.isFunctionDeclaration(current)) {
			const name = current.getName();
			if (name && SERVER_ONLY_ROUTE_EXPORTS.has(name)) {
				return true;
			}
		}
		current = current.getParent();
	}
	return false;
}

function isImportValueUsed(
	imp: ImportDeclaration,
	sf: SourceFile,
	skipServerExports: boolean,
): boolean {
	const valueNames: string[] = [];

	const def = imp.getDefaultImport();
	if (def) {
		const sym = def.getSymbol();
		const targetSym = sym?.getAliasedSymbol() ?? sym;
		if (!targetSym || targetSym.hasFlags(ts.SymbolFlags.Value)) {
			valueNames.push(def.getText());
		}
	}

	const ns = imp.getNamespaceImport();
	if (ns) {
		valueNames.push(ns.getText());
	}

	for (const named of imp.getNamedImports()) {
		if (named.isTypeOnly()) continue;
		const nameNode = named.getAliasNode() ?? named.getNameNode();
		const sym = nameNode.getSymbol();
		const targetSym = sym?.getAliasedSymbol() ?? sym;
		if (targetSym && !targetSym.hasFlags(ts.SymbolFlags.Value)) {
			continue;
		}
		valueNames.push(nameNode.getText());
	}

	// Only type-only or side-effect CSS imports: nothing runtime to traverse into app TS modules
	if (valueNames.length === 0) return false;
	if (!skipServerExports) return true;

	const nameSet = new Set(valueNames);
	for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
		if (!nameSet.has(id.getText())) continue;
		if (id.getFirstAncestorByKind(SyntaxKind.ImportDeclaration) === imp) {
			continue;
		}
		if (!isInsideServerOnlyRouteExport(id)) {
			return true;
		}
	}

	return false;
}

function collectClientCodesFromSourceFile(
	sf: SourceFile,
	skipServerExports: boolean,
): { codes: Set<string>; clientImports: SourceFile[] } {
	const codes = new Set<string>();
	const clientImports: SourceFile[] = [];

	for (const imp of sf.getImportDeclarations()) {
		if (imp.isTypeOnly()) continue;
		const resolved = imp.getModuleSpecifierSourceFile();
		if (!resolved) continue;
		const filePath = resolved.getFilePath();
		if (!filePath.startsWith(APP_DIR)) continue;
		if (isServerOnlyPath(filePath)) continue;
		if (!isImportValueUsed(imp, sf, skipServerExports)) {
			continue;
		}
		clientImports.push(resolved);
	}

	for (const exp of sf.getExportDeclarations()) {
		if (exp.isTypeOnly()) continue;
		const resolved = exp.getModuleSpecifierSourceFile();
		if (!resolved) continue;
		const filePath = resolved.getFilePath();
		if (!filePath.startsWith(APP_DIR)) continue;
		if (isServerOnlyPath(filePath)) continue;
		clientImports.push(resolved);
	}

	const propAssignments = sf.getDescendantsOfKind(
		SyntaxKind.PropertyAssignment,
	);
	for (const prop of propAssignments) {
		const nameNode = prop.getNameNode();
		const nameText = Node.isIdentifier(nameNode)
			? nameNode.getText()
			: Node.isStringLiteral(nameNode)
				? nameNode.getLiteralText()
				: "";
		if (nameText !== "code") continue;
		if (skipServerExports && isInsideServerOnlyRouteExport(prop)) continue;

		const init = prop.getInitializer();
		if (init && Node.isStringLiteral(init)) {
			codes.add(init.getLiteralText());
		}
	}

	return { codes, clientImports };
}

function main() {
	const errors: string[] = [];

	// 1. Validate all locale files against scope policies
	const localeFiles = fs
		.readdirSync(LOCALES_APP_DIR)
		.filter((f) => f.endsWith(".json"))
		.sort();

	const enEntries: LocaleEntry[] = JSON.parse(
		fs.readFileSync(path.join(LOCALES_APP_DIR, "en.json"), "utf8"),
	);
	const enKeySet = new Set(enEntries.map((e) => e.id));

	for (const file of localeFiles) {
		const entries: LocaleEntry[] = JSON.parse(
			fs.readFileSync(path.join(LOCALES_APP_DIR, file), "utf8"),
		);

		for (const entry of entries) {
			const scopes = getScopesForKey(entry.id);
			if (isServerOnlyTranslationKey(entry.id)) {
				if (scopes.length > 0) {
					errors.push(
						`[${file}] Server-only key "${entry.id}" was assigned scopes: ${scopes.join(", ")}`,
					);
				}
				continue;
			}

			if (entry.id.startsWith("admin.")) {
				const nonAdminScopes = scopes.filter(
					(s) => s !== "admin" && s !== "admin_login",
				);
				if (nonAdminScopes.length > 0) {
					errors.push(
						`[${file}] Admin key "${entry.id}" leaked into non-admin scopes: ${nonAdminScopes.join(", ")}`,
					);
				}
				if (scopes.includes("admin_login") && !ADMIN_LOGIN_KEYS.has(entry.id)) {
					errors.push(
						`[${file}] Admin key "${entry.id}" in admin_login is not allowlisted in ADMIN_LOGIN_KEYS`,
					);
				}
			} else if (scopes.includes("admin") || scopes.includes("admin_login")) {
				errors.push(
					`[${file}] Non-admin key "${entry.id}" assigned to admin scope`,
				);
			}

			if (file === "en.json" && scopes.length === 0) {
				errors.push(
					`[${file}] Key "${entry.id}" is not server-only and has no scope mapping`,
				);
			}
		}
	}

	// 2. Analyze every UI route + root.tsx for client-side key coverage
	const project = new Project({
		tsConfigFilePath: path.join(ROOT_DIR, "tsconfig.json"),
	});

	const fileAnalysisCache = new Map<
		string,
		{ codes: Set<string>; clientImports: SourceFile[] }
	>();

	function getTransitiveClientCodes(
		entrySf: SourceFile,
		entryIsRoute: boolean,
	): Set<string> {
		const visited = new Set<string>();
		const allCodes = new Set<string>();
		const queue: Array<{ sf: SourceFile; isRoute: boolean }> = [
			{ sf: entrySf, isRoute: entryIsRoute },
		];

		while (queue.length > 0) {
			const item = queue.shift()!;
			const filePath = item.sf.getFilePath();
			const cacheKey = `${filePath}:${item.isRoute ? "route" : "mod"}`;
			if (visited.has(cacheKey)) continue;
			visited.add(cacheKey);

			let analyzed = fileAnalysisCache.get(cacheKey);
			if (!analyzed) {
				analyzed = collectClientCodesFromSourceFile(item.sf, item.isRoute);
				fileAnalysisCache.set(cacheKey, analyzed);
			}

			for (const c of analyzed.codes) allCodes.add(c);
			for (const imp of analyzed.clientImports) {
				queue.push({ sf: imp, isRoute: false });
			}
		}

		return allCodes;
	}

	const rootSf = project.getSourceFileOrThrow(path.join(APP_DIR, "root.tsx"));
	const routeFiles = project
		.getSourceFiles()
		.filter((sf) =>
			sf.getFilePath().startsWith(path.join(APP_DIR, "routes") + path.sep),
		)
		.filter((sf) => isUiRouteFile(sf))
		.sort((a, b) => a.getFilePath().localeCompare(b.getFilePath()));

	const targets: Array<{ label: string; pathname: string; sf: SourceFile }> = [
		{ label: "app/root.tsx", pathname: "/en/", sf: rootSf },
		...routeFiles.map((sf) => ({
			label: path.relative(ROOT_DIR, sf.getFilePath()).replace(/\\/g, "/"),
			pathname: routeFileToPathname(sf.getFilePath()),
			sf,
		})),
	];

	for (const target of targets) {
		const isAdminConsole =
			target.pathname.startsWith("/en/admin") &&
			!target.pathname.startsWith("/en/admin/login") &&
			!target.pathname.startsWith("/en/admin/logout");

		const allowedScopes = new Set<TranslationScope>(
			resolveTranslationScopesForPathname(target.pathname, {
				isSuperAdmin: isAdminConsole,
				isLoggedIn: true,
			}),
		);

		const usedCodes = getTransitiveClientCodes(target.sf, true);

		for (const code of usedCodes) {
			if (isServerOnlyTranslationKey(code)) {
				errors.push(
					`[route ${target.label} -> ${target.pathname}] Client code references server-only key "${code}"`,
				);
				continue;
			}

			if (
				code.startsWith("admin.") &&
				!isAdminConsole &&
				!ADMIN_LOGIN_KEYS.has(code)
			) {
				errors.push(
					`[route ${target.label} -> ${target.pathname}] Non-admin route references admin key "${code}"`,
				);
				continue;
			}

			if (!enKeySet.has(code)) {
				continue;
			}

			const keyScopes = getScopesForKey(code);
			const covered = keyScopes.some((s) => allowedScopes.has(s));
			if (!covered) {
				errors.push(
					`[route ${target.label} -> ${target.pathname}] Key "${code}" (scopes: ${keyScopes.join(", ") || "none"}) is not in route scopes [${[...allowedScopes].join(", ")}]`,
				);
			}
		}
	}

	if (errors.length > 0) {
		console.error(
			`[i18n-scopes] Found ${errors.length} scope coverage/policy error(s):`,
		);
		for (const err of errors) {
			console.error("  - " + err);
		}
		process.exit(1);
	}

	console.log(
		`[i18n-scopes] OK: checked ${localeFiles.length} locale files (${enEntries.length} en keys), ${TRANSLATION_SCOPES.length} scopes, and ${targets.length} routes.`,
	);
}

main();
