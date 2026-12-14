import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	CommandError,
	DockerComposeRuntime,
	execFileRunner,
	type CommandOptions,
	type CommandRunner,
} from "../../integration-realdb/provisioning/dockerComposeRuntime";

const repoRoot = path.resolve(__dirname, "..", "..", "..");
const composeFile = path.join(repoRoot, "docker-compose.realdb-test.yml");

function fixture(name: string): string {
	return fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
}

type Responder = (args: readonly string[]) => string | Error;

function fakeRunner(respond: Responder = () => "") {
	const calls: {
		file: string;
		args: readonly string[];
		options?: CommandOptions;
	}[] = [];
	const run: CommandRunner = async (file, args, options) => {
		calls.push({ file, args, options });
		const out = respond(args);
		if (out instanceof Error) throw out;
		return { stdout: out, stderr: "" };
	};
	return { run, calls };
}

/** Responds by matching the compose subcommand, i.e. the arg after `-f <file>`. */
function bySubcommand(map: Record<string, string>): Responder {
	return (args) => map[args[5]] ?? "";
}

describe("DockerComposeRuntime", () => {
	it("bounds every docker call with the command timeout except `up`, which has --wait-timeout", async () => {
		const { run, calls } = fakeRunner(
			bySubcommand({
				config: fixture("compose-config.json.txt"),
				port: fixture("compose-port.txt"),
			}),
		);
		const runtime = new DockerComposeRuntime({ run, commandTimeoutMs: 1234 });

		await runtime.assertAvailable();
		await runtime.pinnedImage();
		await runtime.serviceState();
		await runtime.startService(120);
		await runtime.publishedPort(5432);
		await runtime.removeService();

		const bounded = calls.filter((c) => !c.args.includes("up"));
		expect(bounded).toHaveLength(6);
		for (const c of bounded) expect(c.options).toEqual({ timeoutMs: 1234 });
		const up = calls.find((c) => c.args.includes("up"));
		expect(up?.options?.timeoutMs).toBeUndefined();
	});

	it("defaults the command timeout to 60 s", async () => {
		const { run, calls } = fakeRunner();
		await new DockerComposeRuntime({ run }).removeService();
		expect(calls[0].options).toEqual({ timeoutMs: 60_000 });
	});

	it("scopes every compose call to the dedicated project and absolute compose file, and never runs down or --remove-orphans", async () => {
		const { run, calls } = fakeRunner(
			bySubcommand({
				config: fixture("compose-config.json.txt"),
				ps: fixture("compose-ps-running.txt"),
				port: fixture("compose-port.txt"),
			}),
		);
		const runtime = new DockerComposeRuntime({ run });

		await runtime.pinnedImage();
		await runtime.serviceState();
		await runtime.startService(120);
		await runtime.publishedPort(5432);
		await runtime.removeService();

		expect(calls).toHaveLength(5);
		for (const { file, args } of calls) {
			expect(file).toBe("docker");
			expect(args.slice(0, 5)).toEqual([
				"compose",
				"-p",
				"delta-realdb-test",
				"-f",
				composeFile,
			]);
			expect(path.isAbsolute(args[4])).toBe(true);
			expect(args).not.toContain("down");
			expect(args).not.toContain("--remove-orphans");
		}
	});

	it("starts only the db service, detached and waiting for health", async () => {
		const { run, calls } = fakeRunner();
		await new DockerComposeRuntime({ run }).startService(120);

		expect(calls[0].args.slice(5)).toEqual([
			"up",
			"-d",
			"--wait",
			"--wait-timeout",
			"120",
			"db",
		]);
	});

	it("puts the compose error output in the message when the service fails to start", async () => {
		const { run } = fakeRunner(
			() =>
				new CommandError("failed", {
					exitCode: 1,
					stderr: "Bind for 127.0.0.1:45432 failed: port is already allocated",
				}),
		);

		await expect(
			new DockerComposeRuntime({ run }).startService(120),
		).rejects.toThrow(/port is already allocated/);
	});

	it("removes only the db service, stopping it and its anonymous volumes", async () => {
		const { run, calls } = fakeRunner();
		await new DockerComposeRuntime({ run }).removeService();

		expect(calls[0].args.slice(5)).toEqual([
			"rm",
			"--stop",
			"--force",
			"--volumes",
			"db",
		]);
	});

	it("reads the pinned image from compose config", async () => {
		const { run, calls } = fakeRunner(() => fixture("compose-config.json.txt"));

		await expect(new DockerComposeRuntime({ run }).pinnedImage()).resolves.toBe(
			"postgis/postgis:17-3.5",
		);
		expect(calls[0].args.slice(5)).toEqual(["config", "--format", "json"]);
	});

	describe("serviceState", () => {
		const runningLine = fixture("compose-ps-running.txt").trim();

		it("queries ps for the db service including stopped containers", async () => {
			const { run, calls } = fakeRunner(() => "");
			await new DockerComposeRuntime({ run }).serviceState();
			expect(calls[0].args.slice(5)).toEqual([
				"ps",
				"--all",
				"--format",
				"json",
				"db",
			]);
		});

		it("maps empty output to absent", async () => {
			const { run } = fakeRunner(() => fixture("compose-ps-absent.txt"));
			await expect(
				new DockerComposeRuntime({ run }).serviceState(),
			).resolves.toEqual({ status: "absent" });
		});

		it("maps an empty JSON array to absent", async () => {
			const { run } = fakeRunner(() => "[]\n");
			await expect(
				new DockerComposeRuntime({ run }).serviceState(),
			).resolves.toEqual({ status: "absent" });
		});

		it("parses the NDJSON running shape with its image", async () => {
			const { run } = fakeRunner(() => fixture("compose-ps-running.txt"));
			await expect(
				new DockerComposeRuntime({ run }).serviceState(),
			).resolves.toEqual({
				status: "running",
				image: "postgis/postgis:17-3.5",
				state: "running",
			});
		});

		it("parses the JSON array shape older Compose versions emit", async () => {
			const { run } = fakeRunner(() => `[${runningLine}]`);
			await expect(
				new DockerComposeRuntime({ run }).serviceState(),
			).resolves.toEqual({
				status: "running",
				image: "postgis/postgis:17-3.5",
				state: "running",
			});
		});

		it("maps an exited container to stopped", async () => {
			const { run } = fakeRunner(() => fixture("compose-ps-exited.txt"));
			await expect(
				new DockerComposeRuntime({ run }).serviceState(),
			).resolves.toEqual({
				status: "stopped",
				image: "postgis/postgis:17-3.5",
				state: "exited",
			});
		});

		it.each(["paused", "restarting", "removing"])(
			"maps a %s container to transitional rather than stopped",
			async (state) => {
				const line = runningLine.replace(
					'"State":"running"',
					`"State":"${state}"`,
				);
				const { run } = fakeRunner(() => line);
				await expect(
					new DockerComposeRuntime({ run }).serviceState(),
				).resolves.toEqual({
					status: "transitional",
					image: "postgis/postgis:17-3.5",
					state,
				});
			},
		);
	});

	it("parses the published loopback port", async () => {
		const { run, calls } = fakeRunner(() => fixture("compose-port.txt"));

		await expect(
			new DockerComposeRuntime({ run }).publishedPort(5432),
		).resolves.toBe(45432);
		expect(calls[0].args.slice(5)).toEqual(["port", "db", "5432"]);
	});

	it("rejects unparseable port output", async () => {
		const { run } = fakeRunner(() => "\n");
		await expect(
			new DockerComposeRuntime({ run }).publishedPort(5432),
		).rejects.toThrow(/published port/i);
	});

	describe("assertAvailable", () => {
		it("checks the engine and then compose", async () => {
			const { run, calls } = fakeRunner();
			await new DockerComposeRuntime({ run }).assertAvailable();

			expect(calls.map((c) => c.args[0])).toEqual(["version", "compose"]);
			expect(calls[1].args).toEqual(["compose", "version"]);
		});

		it("reports a missing CLI with how to install Docker", async () => {
			const { run } = fakeRunner(
				() =>
					new CommandError("spawn docker ENOENT", { spawnErrorCode: "ENOENT" }),
			);

			await expect(
				new DockerComposeRuntime({ run }).assertAvailable(),
			).rejects.toThrow(/Docker CLI not found on PATH.*install Docker/is);
		});

		it("reports a stopped engine with how to start it", async () => {
			const { run } = fakeRunner(
				() =>
					new CommandError("failed", {
						exitCode: 1,
						stderr: "Cannot connect to the Docker daemon",
					}),
			);

			await expect(
				new DockerComposeRuntime({ run }).assertAvailable(),
			).rejects.toThrow(/Docker engine not running.*start Docker/is);
		});

		it("reports a missing Compose v2 plugin with how to install it", async () => {
			const { run } = fakeRunner((args) =>
				args[0] === "compose"
					? new CommandError("failed", {
							exitCode: 1,
							stderr: "docker: 'compose' is not a docker command.",
						})
					: "27.0.0",
			);

			await expect(
				new DockerComposeRuntime({ run }).assertAvailable(),
			).rejects.toThrow(/Compose v2 required.*install/is);
		});
	});
});

describe("execFileRunner", () => {
	it("kills a command that outlives its timeout and reports it as timed out", async () => {
		const err = await execFileRunner(
			process.execPath,
			["-e", "setTimeout(() => {}, 30000)"],
			{ timeoutMs: 300 },
		).catch((e: unknown) => e);

		expect(err).toBeInstanceOf(CommandError);
		expect((err as CommandError).timedOut).toBe(true);
		expect((err as CommandError).message).toMatch(/timed out after 300 ms/);
	}, 20_000);

	it("reports an ordinary non-zero exit without marking it as timed out", async () => {
		const err = await execFileRunner(
			process.execPath,
			["-e", "process.exit(3)"],
			{
				timeoutMs: 10_000,
			},
		).catch((e: unknown) => e);

		expect(err).toBeInstanceOf(CommandError);
		expect((err as CommandError).timedOut).toBe(false);
		expect((err as CommandError).exitCode).toBe(3);
	}, 20_000);

	it("does not report a maxBuffer overflow as a timeout", async () => {
		const err = await execFileRunner(
			process.execPath,
			["-e", "process.stdout.write('x'.repeat(17 * 1024 * 1024))"],
			{ timeoutMs: 60_000 },
		).catch((e: unknown) => e);

		expect(err).toBeInstanceOf(CommandError);
		expect((err as CommandError).timedOut).toBe(false);
	}, 60_000);
});
