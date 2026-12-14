import { parse } from "pg-connection-string";
import {
	assertSafeTestDatabaseName,
	SAFE_IDENTIFIER_RE,
} from "../../helpers/testDatabaseGuard";
import {
	REALDB_GUARD_LABELS,
	type ObtainedServer,
	type ServerSource,
} from "./provisionRealDb";
import { REALDB_URL_VARIABLE } from "./realDbEnv";
const MAINTENANCE_DATABASE = "postgres";

const ACCEPTED_FORM =
	"Use postgresql://<user>:<password>@<host>:<port>/<name>_test, or postgresql://<user>@localhost/<name>_test?host=/socket/dir for a Unix socket.";

export interface ExternalTarget {
	/** As `pg` resolves it, so the guarded name is the connected name. */
	databaseName: string;
	/** The variable's value, verbatim. */
	databaseUrl: string;
	/** Same URL with only the database swapped to `postgres`. */
	maintenanceUrl: string;
	/** Host (or socket directory), port and database only. */
	displayTarget: string;
}

/** Messages never echo the URL: it may carry a password. */
export function parseExternalDatabaseUrl(url: string): ExternalTarget {
	if (url !== url.trim()) throw unusable("has leading or trailing whitespace");
	// Checked on the raw text: parse() treats scheme-less input as relative and a leading "/" as a socket.
	if (!/^postgres(?:ql)?:\/\//i.test(url)) {
		throw unusable("is not a postgres:// or postgresql:// URL");
	}
	const maintenance = whatwgUrl(url);
	// An @ after the host means an unencoded / ? or # cut the userinfo short; the rest could be echoed.
	const afterHost =
		maintenance.pathname + maintenance.search + maintenance.hash;
	if (afterHost.includes("@")) {
		throw unusable(
			"has an @ after the host (percent-encode / ? # @ : in the user name or password, and @ in query values as %40)",
		);
	}
	const resolved = parseOrThrow(url);
	if (!resolved.database) throw unusable("names no database in its path");
	// Not echoed: a path that is not a plain identifier may hold password bytes.
	if (!SAFE_IDENTIFIER_RE.test(resolved.database)) {
		throw unusable(
			"names a database that is not a plain identifier (letters, digits and _ only; percent-encode any / ? # @ : in the password)",
		);
	}
	assertSafeTestDatabaseName(resolved.database, {
		...REALDB_GUARD_LABELS,
		source: REALDB_URL_VARIABLE,
	});

	maintenance.pathname = `/${MAINTENANCE_DATABASE}`;
	const maintenanceUrl = maintenance.toString();
	const check = parseOrThrow(maintenanceUrl);
	if (
		check.database !== MAINTENANCE_DATABASE ||
		withoutDatabase(check) !== withoutDatabase(resolved)
	) {
		throw unusable(
			"cannot be rewritten to reach the postgres maintenance database with the same credentials and options (write a literal % as %25 and a space as %20)",
		);
	}

	return {
		databaseName: resolved.database,
		databaseUrl: url,
		maintenanceUrl,
		displayTarget: describeConnectionTarget(url),
	};
}

/** For logs: never the user, password or query string. */
export function describeConnectionTarget(url: string): string {
	const { host, port, database } = parse(url);
	const server = host || "(default host)";
	return `${port ? `${server}:${port}` : server}/${database ?? ""}`;
}

/** An existing server named by the variable: nothing to start or undo, and no identity check beyond versions. */
export class ExternalServerSource implements ServerSource {
	readonly kind = "external";
	readonly recoveryHint = `Drop that database on the external server, or set ${REALDB_URL_VARIABLE} to a different _test database name.`;

	constructor(
		private readonly target: ExternalTarget,
		private readonly expectedImage: () => string,
	) {}

	async assertAvailable(): Promise<void> {}

	async obtain(databaseName: string): Promise<ObtainedServer> {
		if (databaseName !== this.target.databaseName) {
			throw new Error(
				`Guarded database name "${databaseName}" differs from the database "${this.target.databaseName}" in ${REALDB_URL_VARIABLE}.`,
			);
		}
		return {
			maintenanceUrl: this.target.maintenanceUrl,
			databaseUrl: this.target.databaseUrl,
			expectedImage: this.expectedImage(),
			startedContainer: false,
		};
	}

	verifyIdentity(): void {}

	async release(): Promise<void> {}
}

function whatwgUrl(url: string): URL {
	try {
		return new URL(url);
	} catch {
		// The TypeError's `input` holds the whole URL, password included, so it is not chained.
		throw unusable(
			"is not a valid URL (a URL with no host, such as user@/db, is not supported)",
		);
	}
}

function parseOrThrow(url: string): ReturnType<typeof parse> {
	try {
		return parse(url);
	} catch (e) {
		const fsError = e instanceof Error ? (e as NodeJS.ErrnoException) : null;
		// parse() reads the SSL files the URL names; only those fs errors carry a syscall.
		throw unusable(
			typeof fsError?.syscall === "string"
				? `names an sslrootcert, sslcert or sslkey file that cannot be read (${fsError.code})`
				: "could not be parsed",
		);
	}
}

/** JSON drops function-valued SSL options, which differ per parse. */
function withoutDatabase(options: ReturnType<typeof parse>): string {
	return JSON.stringify({ ...options, database: null });
}

function unusable(problem: string): Error {
	return new Error(`${REALDB_URL_VARIABLE} ${problem}. ${ACCEPTED_FORM}`);
}
