import type {
	ContainerRuntime,
	ObtainedServer,
	ServerInfo,
	ServerSource,
	ServiceState,
} from "./provisionRealDb";

export interface DockerServerSourceConfig {
	user: string;
	password: string;
	containerPort: number;
	startWaitTimeoutSeconds: number;
	/** `cluster_name` the dedicated server is configured with. */
	clusterName: string;
	/** Printed whenever the run refuses to touch something it did not create. */
	resetCommand: string;
}

/** The dedicated compose service: reused when it runs the pinned image, otherwise started and later removed. Single-use: one obtain()/release() per instance. */
export class DockerServerSource implements ServerSource {
	readonly kind = "docker";
	readonly recoveryHint: string;
	private startedContainer = false;
	private port = 0;

	constructor(
		private readonly runtime: ContainerRuntime,
		private readonly config: DockerServerSourceConfig,
	) {
		this.recoveryHint = resetHint(config.resetCommand);
	}

	assertAvailable(): Promise<void> {
		return this.runtime.assertAvailable();
	}

	async obtain(databaseName: string): Promise<ObtainedServer> {
		const pinned = await this.runtime.pinnedImage();
		if (
			!reuseOrRefuse(
				await this.runtime.serviceState(),
				pinned,
				this.config.resetCommand,
			)
		) {
			// Set first: a failed `up` can still leave a container behind.
			this.startedContainer = true;
			await this.runtime.startService(this.config.startWaitTimeoutSeconds);
		}

		this.port = await this.runtime.publishedPort(this.config.containerPort);
		return {
			maintenanceUrl: connectionUrl(this.config, this.port, "postgres"),
			databaseUrl: connectionUrl(this.config, this.port, databaseName),
			expectedImage: pinned,
			startedContainer: this.startedContainer,
		};
	}

	verifyIdentity(server: ServerInfo): void {
		assertDedicatedServer(server, this.port, this.config);
	}

	async release(): Promise<void> {
		if (this.startedContainer) await this.runtime.removeService();
	}
}

/** True to reuse a running pinned container; throws if it runs anything else, which is not ours to replace. */
function reuseOrRefuse(
	state: ServiceState,
	pinned: string,
	resetCommand: string,
): boolean {
	if (state.status === "transitional") {
		throw new Error(
			`The real-DB test container is "${state.state}", so it is neither reused nor started. ` +
				`It was not started by this run, so it is left alone. ${resetHint(resetCommand)}`,
		);
	}
	if (state.status !== "running") return false;
	if (state.image === pinned) return true;
	throw new Error(
		`The real-DB test container is running image "${state.image}", expected "${pinned}" (a sha256 ID usually means the tag was re-pulled). ` +
			`It was not started by this run, so it is left alone. ${resetHint(resetCommand)}`,
	);
}

/** The port could belong to another server (another Docker context, another local Postgres). */
function assertDedicatedServer(
	server: ServerInfo,
	port: number,
	config: DockerServerSourceConfig,
): void {
	if (server.clusterName === config.clusterName) return;
	throw new Error(
		`The server on 127.0.0.1:${port} has cluster_name "${server.clusterName}", expected "${config.clusterName}": ` +
			`it is not the real-DB test server, so nothing is created or migrated on it. ${resetHint(config.resetCommand)}`,
	);
}

function resetHint(resetCommand: string): string {
	return `Reset the test service (from the repository root) with:\n  ${resetCommand}`;
}

function connectionUrl(
	config: DockerServerSourceConfig,
	port: number,
	database: string,
): string {
	const user = encodeURIComponent(config.user);
	const password = encodeURIComponent(config.password);
	// Literal 127.0.0.1: on Windows `localhost` may resolve to ::1 first, but the port is IPv4-only.
	return `postgresql://${user}:${password}@127.0.0.1:${port}/${database}`;
}
