import { Client } from "pg";
import { describe, expect, it, vi } from "vitest";
import {
	PgPostgresAdmin,
	withConnectedClient,
} from "../../integration-realdb/provisioning/postgresAdmin";

/** A real, never-connected pg Client whose connect() and end() are stubbed. */
function stubbedClient(endError?: Error) {
	const client = new Client();
	vi.spyOn(client, "connect").mockImplementation(async () => {});
	const end = vi.spyOn(client, "end").mockImplementation(async () => {
		if (endError) throw endError;
	});
	return { client, end };
}

describe("withConnectedClient", () => {
	it("survives an async connection error instead of crashing on an unhandled 'error' event", async () => {
		const { client, end } = stubbedClient();
		const socketError = new Error("socket error");
		const queryError = new Error("Client has encountered a connection error");

		// Unhandled, emit() would throw its argument here; from a socket callback it would crash the run.
		await expect(
			withConnectedClient(client, async () => {
				client.emit("error", socketError);
				throw queryError;
			}),
		).rejects.toBe(queryError);
		expect(queryError.cause).toBe(socketError);
		expect(end).toHaveBeenCalledOnce();
	});

	it("does not call end() when connect() fails", async () => {
		const { client, end } = stubbedClient();
		const refused = new Error("ECONNREFUSED");
		vi.spyOn(client, "connect").mockImplementation(async () => {
			throw refused;
		});

		await expect(withConnectedClient(client, async () => 42)).rejects.toBe(
			refused,
		);
		expect(end).not.toHaveBeenCalled();
	});

	it("keeps the original error when end() also fails", async () => {
		const { client, end } = stubbedClient(new Error("end failed"));
		const primary = new Error("query failed");

		await expect(
			withConnectedClient(client, async () => {
				throw primary;
			}),
		).rejects.toBe(primary);
		expect(end).toHaveBeenCalledOnce();
	});

	it("reports an end() failure when there is no earlier error", async () => {
		const { client } = stubbedClient(new Error("end failed"));

		await expect(withConnectedClient(client, async () => 42)).rejects.toThrow(
			"end failed",
		);
	});

	it("returns the callback's result and closes the client", async () => {
		const { client, end } = stubbedClient();

		await expect(withConnectedClient(client, async () => 42)).resolves.toBe(42);
		expect(end).toHaveBeenCalledOnce();
	});
});

// Nothing listens on port 1, so any connection attempt is refused.
const CLOSED_URL = "postgresql://postgres:postgres@127.0.0.1:1/postgres";

describe("PgPostgresAdmin", () => {
	it("gives up after the bounded timeout with the last connection error", async () => {
		const admin = new PgPostgresAdmin();

		await expect(admin.waitUntilReady(CLOSED_URL, 300)).rejects.toThrow(
			/did not accept connections within 300 ms\. Last error: .+/,
		);
	}, 20_000);

	it.each(["createDatabase", "dropDatabase", "databaseExists"] as const)(
		"%s refuses a non-test database name before connecting",
		async (method) => {
			const admin = new PgPostgresAdmin();

			await expect(
				admin[method](CLOSED_URL, "dts_development"),
			).rejects.toThrow(/non-test database "dts_development"/);
		},
	);
});
