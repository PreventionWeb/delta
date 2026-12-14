import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ContainerRuntime, ServiceState } from "./provisionRealDb";

export const REPO_ROOT = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
	"..",
	"..",
);

export const REALDB_COMPOSE_PROJECT = "delta-realdb-test";
export const REALDB_COMPOSE_FILE = path.join(
	REPO_ROOT,
	"docker-compose.realdb-test.yml",
);
/** The compose file sets the server's `cluster_name` to this, so the tier can tell it apart. */
export const REALDB_CLUSTER_NAME = REALDB_COMPOSE_PROJECT;
/** Safe: the project is dedicated to this tier, so `down` cannot reach the dev stack. */
export const REALDB_RESET_COMMAND = `docker compose -p ${REALDB_COMPOSE_PROJECT} -f ${path.basename(REALDB_COMPOSE_FILE)} down`;
const SERVICE = "db";
// Bounds every docker call except `up`; its health wait has --wait-timeout, but pull/create do not.
const DEFAULT_COMMAND_TIMEOUT_MS = 60_000;

export class CommandError extends Error {
	readonly exitCode: number | null;
	readonly stderr: string;
	/** Set when the process could not be spawned at all, e.g. "ENOENT". */
	readonly spawnErrorCode?: string;
	readonly timedOut: boolean;

	constructor(
		message: string,
		details: {
			exitCode?: number | null;
			stderr?: string;
			spawnErrorCode?: string;
			timedOut?: boolean;
		},
	) {
		super(message);
		this.name = "CommandError";
		this.exitCode = details.exitCode ?? null;
		this.stderr = details.stderr ?? "";
		this.spawnErrorCode = details.spawnErrorCode;
		this.timedOut = details.timedOut ?? false;
	}
}

export interface CommandOptions {
	/** Kill the command after this long; omitted means no limit. */
	timeoutMs?: number;
}

export type CommandRunner = (
	file: string,
	args: readonly string[],
	options?: CommandOptions,
) => Promise<{ stdout: string; stderr: string }>;

/** No shell, so the same argv works from PowerShell, cmd, Git Bash and bash. */
export const execFileRunner: CommandRunner = (file, args, options = {}) =>
	new Promise((resolve, reject) => {
		execFile(
			file,
			[...args],
			{
				windowsHide: true,
				maxBuffer: 16 * 1024 * 1024,
				timeout: options.timeoutMs ?? 0,
			},
			(error, stdout, stderr) => {
				if (!error) return resolve({ stdout, stderr });
				const code = (error as NodeJS.ErrnoException).code;
				// A maxBuffer overflow also kills the child; that is not a timeout.
				const timedOut =
					error.killed === true &&
					options.timeoutMs !== undefined &&
					code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
				reject(
					new CommandError(
						timedOut
							? `${file} ${args.join(" ")} timed out after ${options.timeoutMs} ms`
							: error.message,
						{
							exitCode: typeof code === "number" ? code : null,
							spawnErrorCode: typeof code === "string" ? code : undefined,
							stderr,
							timedOut,
						},
					),
				);
			},
		);
	});

export interface DockerComposeRuntimeOptions {
	run?: CommandRunner;
	commandTimeoutMs?: number;
}

interface ComposePsEntry {
	Service?: string;
	State?: string;
	Image?: string;
}

/** Service-scoped `docker compose` adapter for the dedicated real-DB test project. */
export class DockerComposeRuntime implements ContainerRuntime {
	private readonly run: CommandRunner;
	private readonly composeFile: string;
	private readonly projectName: string;
	private readonly bounded: CommandOptions;

	constructor(options: DockerComposeRuntimeOptions = {}) {
		this.run = options.run ?? execFileRunner;
		this.composeFile = REALDB_COMPOSE_FILE;
		this.projectName = REALDB_COMPOSE_PROJECT;
		this.bounded = {
			timeoutMs: options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
		};
	}

	async assertAvailable(): Promise<void> {
		try {
			await this.run(
				"docker",
				["version", "--format", "{{.Server.Version}}"],
				this.bounded,
			);
		} catch (e) {
			if (e instanceof CommandError && e.spawnErrorCode === "ENOENT") {
				throw new Error(
					"Docker CLI not found on PATH. The real-DB test tier (yarn test:run3) needs Docker: " +
						"install Docker Desktop (Windows/macOS) or Docker Engine (Linux) and retry.",
				);
			}
			throw new Error(
				"Docker engine not running or not reachable: `docker version` failed. The real-DB test tier needs a running " +
					`Docker engine: start Docker Desktop or the Docker service and retry.\n${detail(e)}`,
			);
		}
		try {
			await this.run("docker", ["compose", "version"], this.bounded);
		} catch (e) {
			throw new Error(
				"Docker Compose v2 required: `docker compose version` failed. Install the Docker Compose v2 " +
					`plugin (bundled with Docker Desktop) and retry.\n${detail(e)}`,
			);
		}
	}

	async pinnedImage(): Promise<string> {
		const { stdout } = await this.compose(["config", "--format", "json"]);
		const image = JSON.parse(stdout)?.services?.[SERVICE]?.image;
		if (typeof image !== "string" || !image) {
			throw new Error(
				`No image for service "${SERVICE}" in ${this.composeFile}.`,
			);
		}
		return image;
	}

	async serviceState(): Promise<ServiceState> {
		const { stdout } = await this.compose([
			"ps",
			"--all",
			"--format",
			"json",
			SERVICE,
		]);
		const entry = parsePsOutput(stdout).find((e) => e.Service === SERVICE);
		if (!entry) return { status: "absent" };
		return {
			status: toStatus(entry.State),
			image: entry.Image ?? "",
			state: entry.State,
		};
	}

	async startService(waitTimeoutSeconds: number): Promise<void> {
		try {
			await this.compose(
				[
					"up",
					"-d",
					"--wait",
					"--wait-timeout",
					String(waitTimeoutSeconds),
					SERVICE,
				],
				{},
			);
		} catch (e) {
			throw new Error(
				`Starting the real-DB test service failed (docker compose -p ${this.projectName} up).\n${detail(e)}`,
			);
		}
	}

	async publishedPort(containerPort: number): Promise<number> {
		const { stdout } = await this.compose([
			"port",
			SERVICE,
			String(containerPort),
		]);
		const match = /:(\d+)\s*$/.exec(stdout.trim().split(/\r?\n/)[0] ?? "");
		if (!match) {
			throw new Error(
				`Could not read the published port for ${SERVICE}:${containerPort} from "${stdout.trim()}".`,
			);
		}
		return Number(match[1]);
	}

	async removeService(): Promise<void> {
		await this.compose(["rm", "--stop", "--force", "--volumes", SERVICE]);
	}

	private compose(args: string[], options: CommandOptions = this.bounded) {
		return this.run(
			"docker",
			["compose", "-p", this.projectName, "-f", this.composeFile, ...args],
			options,
		);
	}
}

const STOPPED_STATES = new Set(["exited", "created", "dead"]);

function toStatus(state: string | undefined): ServiceState["status"] {
	if (state === "running") return "running";
	return state && STOPPED_STATES.has(state) ? "stopped" : "transitional";
}

/** Compose emits a JSON array in older versions and NDJSON in newer ones. */
function parsePsOutput(stdout: string): ComposePsEntry[] {
	const text = stdout.trim();
	if (!text) return [];
	if (text.startsWith("[")) return JSON.parse(text) as ComposePsEntry[];
	return text
		.split(/\r?\n/)
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line) as ComposePsEntry);
}

function detail(e: unknown): string {
	if (e instanceof CommandError) return e.stderr.trim() || e.message;
	return e instanceof Error ? e.message : String(e);
}
