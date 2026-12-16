import "../../../db/setup";
import "reflect-metadata";

import { randomUUID } from "crypto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Test, type TestingModule } from "@nestjs/testing";
import { RouterContextProvider } from "react-router";

import { HazardousEventsModule } from "~/domains/hazardous-events/infrastructure/HazardousEventsModule.server";
import { HAZARDOUS_EVENT_REPOSITORY } from "~/domains/hazardous-events/infrastructure/HazardousEventRepositoryToken";
import type { IHazardousEventRepository } from "~/domains/hazardous-events/application/ports/IHazardousEventRepository";
import { HazardousEvent } from "~/domains/hazardous-events/domain/HazardousEvent";
import { CreateHazardousEventUseCase } from "~/domains/hazardous-events/application/use-cases/CreateHazardousEvent";
import {
	seedCountryAccount,
	seedSpecificHazard,
	seedUser,
} from "../../../db/models/hazardousEventTestHelpers";
import { dr } from "~/db.server";
import { WorkflowInstanceCorruptedError } from "~/domains/validation-workflow/application/errors/WorkflowInstanceErrors";
import { workflowInstanceTable } from "~/domains/validation-workflow/infrastructure/workflowInstanceTable";
import { ProcessWorkflowActionUseCase } from "~/domains/validation-workflow/application/use-cases/ProcessWorkflowAction";
import { FindReturnAssigneesUseCase } from "~/domains/validation-workflow/application/use-cases/FindReturnAssignees";
import type { Status } from "~/domains/validation-workflow/domain/WorkflowInstance";
import { userTable } from "~/drizzle/schema/userTable";
import { userCountryAccountsTable } from "~/drizzle/schema/userCountryAccountsTable";
import { auditLogsTable } from "~/drizzle/schema/auditLogsTable";
import { and, eq, inArray } from "drizzle-orm";
import {
	getPinoLogger,
	LOG_SERIALIZERS,
} from "~/infrastructure/logging/PinoLogger.server";
import type { ErrorResponse } from "~/shared/errors/ErrorResponse";
import {
	withRequestContext,
	getRequestContext,
} from "~/utils/requestContext.server";
import { getInstance, i18nextMiddleware } from "~/middleware/i18next.server";

let testingModule: TestingModule;

vi.mock("~/init.server", () => ({
	getAppContext: () => ({
		get: (token: Parameters<TestingModule["get"]>[0]) =>
			testingModule.get(token),
	}),
}));

vi.mock("~/utils/session", async (importOriginal) => {
	const original = await importOriginal<Record<string, unknown>>();
	return {
		...original,
		getCountryAccountsIdFromSession: vi.fn(),
		getUserRoleFromSession: vi.fn(),
	};
});

vi.mock("~/utils/auth", async (importOriginal) => {
	const original = await importOriginal<Record<string, unknown>>();
	return { ...original, requireUser: vi.fn() };
});

// The real EmailNotificationAdapter runs; only the transport is replaced.
vi.mock("~/utils/email", () => ({ sendEmail: vi.fn() }));

import {
	getCountryAccountsIdFromSession,
	getUserRoleFromSession,
} from "~/utils/session";
import { requireUser } from "~/utils/auth";
import { sendEmail } from "~/utils/email";
import {
	loader,
	action,
} from "~/routes/$lang+/_authenticated+/he-preview+/$id";
import { loader as editLoader } from "~/routes/$lang+/_authenticated+/he-preview+/edit.$id";

const mockGetCountryAccountsIdFromSession = vi.mocked(
	getCountryAccountsIdFromSession,
);
const mockGetUserRoleFromSession = vi.mocked(getUserRoleFromSession);
const mockRequireUser = vi.mocked(requireUser);
const mockSendEmail = vi.mocked(sendEmail);

function baseEventProps(
	id: string,
	tenantId: string,
	specificHazardId: string,
) {
	return {
		id,
		tenantId,
		specificHazardId,
		startDate: "2026-01-01",
		endDate: "",
		nationalSpecification: "",
		description: "",
		chainsExplanation: "",
		magnitude: "",
		recordOriginator: "",
		dataSource: "",
		hazardousEventStatus: null,
		specificHazardLocalName: null,
		specificHazardNationalName: null,
		apiImportId: null,
		createdByUserId: null,
		updatedByUserId: null,
		submittedByUserId: null,
		submittedAt: null,
		createdAt: new Date("2026-01-01T00:00:00.000Z"),
		updatedAt: null,
		hazardDriverIds: [],
		attachments: [],
		fieldValues: [],
		customFieldValues: [],
	};
}

async function seedEventWithoutWorkflow(
	tenantId: string,
	specificHazardId: string,
): Promise<string> {
	const id = randomUUID();
	const repository = testingModule.get<IHazardousEventRepository>(
		HAZARDOUS_EVENT_REPOSITORY,
	);
	const entity = HazardousEvent.create(
		baseEventProps(id, tenantId, specificHazardId),
		new Set(),
		new Set(),
	);
	await repository.insert(entity);
	return id;
}

async function seedEventWithWorkflow(
	tenantId: string,
	specificHazardId: string,
): Promise<string> {
	const useCase = testingModule.get(CreateHazardousEventUseCase);
	const dto = await useCase.execute({
		tenantId,
		specificHazardId,
		startDate: "2026-01-01",
		endDate: "",
		nationalSpecification: "",
		description: "",
		chainsExplanation: "",
		magnitude: "",
		recordOriginator: "",
		dataSource: "",
		hazardousEventStatus: null,
		specificHazardLocalName: null,
		specificHazardNationalName: null,
		apiImportId: null,
		actingUserId: await seedUser(),
		hazardDriverIds: [],
		attachments: [],
		fieldValues: [],
		customFieldValues: [],
	});
	return dto.id;
}

async function makeI18nContext(url: string): Promise<RouterContextProvider> {
	const context = new RouterContextProvider();
	await i18nextMiddleware(
		{
			request: new Request(url),
			params: {},
			context,
		} as unknown as Parameters<typeof i18nextMiddleware>[0],
		async () => new Response(),
	);
	return context;
}

async function makeArgs(
	id: string | undefined,
	tenantIdForSession: string | null,
	// null (not the default "data-viewer" param), not undefined, so callers can explicitly request
	// "no role" without JS default-parameter substitution silently overriding an explicit undefined.
	role: string | null = "data-viewer",
) {
	mockGetCountryAccountsIdFromSession.mockResolvedValue(
		tenantIdForSession ?? undefined,
	);
	mockGetUserRoleFromSession.mockResolvedValue((role ?? undefined) as never);
	mockRequireUser.mockResolvedValue({} as never);
	const url = `http://localhost/en/he-preview/${id}`;
	const context = await makeI18nContext(url);
	return {
		request: new Request(url),
		params: { lang: "en", id },
		context,
	} as unknown as Parameters<typeof loader>[0];
}

describe("Hazardous event detail route loader", () => {
	let tenantId: string;
	let specificHazardId: string;

	beforeEach(async () => {
		testingModule = await Test.createTestingModule({
			imports: [HazardousEventsModule],
		}).compile();

		mockGetCountryAccountsIdFromSession.mockReset();
		mockGetUserRoleFromSession.mockReset();
		mockRequireUser.mockReset();
		tenantId = await seedCountryAccount();
		specificHazardId = await seedSpecificHazard();
	});

	afterEach(async () => {
		await testingModule.close();
	});

	it("returns the plain detail DTO with no success wrapper for a known id with a WorkflowInstance", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);

		const result = await loader(await makeArgs(id, tenantId));

		expect(result).toMatchObject({ id, tenantId });
		expect(
			(result as { workflowStatus: unknown }).workflowStatus,
		).not.toBeNull();
		expect(result).not.toHaveProperty("success");
	});

	// design.md Decision 11: role no longer surfaced (Edit/add-cause links removed);
	// requireViewDataPermission() still runs for its 403 gate (covered below), just not captured.
	it("does not include a role field alongside the detail DTO (design.md Decision 11)", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);

		const result = await loader(await makeArgs(id, tenantId, "data-collector"));

		expect(result).not.toHaveProperty("role");
	});

	it("returns workflowStatus null (DEF-031), not a thrown error, for a known id with no WorkflowInstance", async () => {
		const id = await seedEventWithoutWorkflow(tenantId, specificHazardId);

		const result = await loader(await makeArgs(id, tenantId));

		expect(result).toMatchObject({ id, tenantId });
		expect((result as { workflowStatus: unknown }).workflowStatus).toBeNull();
	});

	it("throws a 404 Response with error.code NOT_FOUND for an unknown id", async () => {
		const unknownId = randomUUID();

		let thrown: unknown;
		try {
			await loader(await makeArgs(unknownId, tenantId));
		} catch (err) {
			thrown = err;
		}

		expect(thrown).toBeInstanceOf(Response);
		const response = thrown as Response;
		expect(response.status).toBe(404);
		const body = (await response.json()) as ErrorResponse;
		expect(body.success).toBe(false);
		expect(body.error.code).toBe("NOT_FOUND");
	});

	it("sends no details and not the requested id in a not-found body (6b, D8)", async () => {
		const unknownId = randomUUID();

		const thrown = await loader(await makeArgs(unknownId, tenantId)).catch(
			(e: unknown) => e,
		);

		expect((thrown as Response).status).toBe(404);
		const text = await (thrown as Response).text();
		expect((JSON.parse(text) as ErrorResponse).error).not.toHaveProperty(
			"details",
		);
		expect(text).not.toContain(unknownId);
	});

	it("throws a 404, not the other tenant's data, when the event belongs to a different tenant", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);
		const otherTenantId = await seedCountryAccount();

		let thrown: unknown;
		try {
			await loader(await makeArgs(id, otherTenantId));
		} catch (err) {
			thrown = err;
		}

		expect(thrown).toBeInstanceOf(Response);
		const response = thrown as Response;
		expect(response.status).toBe(404);
		const body = (await response.json()) as ErrorResponse;
		expect(body.error.code).toBe("NOT_FOUND");
	});

	it("throws a redirect to /{lang}/user/select-instance when no tenant can be resolved", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);

		let thrown: unknown;
		try {
			await loader(await makeArgs(id, null));
		} catch (err) {
			thrown = err;
		}

		expect(thrown).toBeInstanceOf(Response);
		const response = thrown as Response;
		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe("/en/user/select-instance");
	});

	// Regression: ViewData must be checked after tenant resolution, not before -- see
	// requireViewDataPermission.server.ts for why checking order matters here.
	it("redirects to select-instance (not 403) when no tenant can be resolved, even with no ViewData role", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);

		let thrown: unknown;
		try {
			await loader(await makeArgs(id, null, null));
		} catch (err) {
			thrown = err;
		}

		expect(thrown).toBeInstanceOf(Response);
		const response = thrown as Response;
		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe("/en/user/select-instance");
	});

	it("uses getRequestContext().tenantId and skips the session fallback when context is active", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);
		const url = `http://localhost/en/he-preview/${id}`;
		const context = await makeI18nContext(url);
		mockGetUserRoleFromSession.mockResolvedValue("data-viewer" as never);
		mockRequireUser.mockResolvedValue({} as never);
		const result = await withRequestContext(async () => {
			const ctx = getRequestContext();
			if (ctx) ctx.tenantId = tenantId;
			return loader({
				request: new Request(url),
				params: { lang: "en", id },
				context,
			} as unknown as Parameters<typeof loader>[0]);
		});

		expect(result).toMatchObject({ id, tenantId });
		expect(mockGetCountryAccountsIdFromSession).not.toHaveBeenCalled();
	});

	it("sources the ADR-003 envelope's traceId from the active request context", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);
		const url = `http://localhost/en/he-preview/${id}`;
		const context = await makeI18nContext(url);
		const { GetHazardousEventByIdUseCase } =
			await import("~/domains/hazardous-events/application/use-cases/GetHazardousEventById");
		const { ValidationError } = await import("~/shared/errors/DomainError");
		const executeSpy = vi
			.spyOn(testingModule.get(GetHazardousEventByIdUseCase), "execute")
			.mockRejectedValueOnce(new ValidationError("bad id"));

		let thrown: unknown;
		await withRequestContext(
			async () => {
				const ctx = getRequestContext();
				if (ctx) ctx.tenantId = tenantId;
				try {
					await loader({
						request: new Request(url),
						params: { lang: "en", id },
						context,
					} as unknown as Parameters<typeof loader>[0]);
				} catch (err) {
					thrown = err;
				}
			},
			{ traceId: "trace-123" },
		);

		const body = (await (thrown as Response).json()) as ErrorResponse;
		expect(body.error.traceId).toBe("trace-123");
		executeSpy.mockRestore();
	});

	it("generates a fresh traceId when no request context is active", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);
		const { GetHazardousEventByIdUseCase } =
			await import("~/domains/hazardous-events/application/use-cases/GetHazardousEventById");
		const { ValidationError } = await import("~/shared/errors/DomainError");
		const executeSpy = vi
			.spyOn(testingModule.get(GetHazardousEventByIdUseCase), "execute")
			.mockRejectedValueOnce(new ValidationError("bad id"));

		let thrown: unknown;
		try {
			await loader(await makeArgs(id, tenantId));
		} catch (err) {
			thrown = err;
		}

		const body = (await (thrown as Response).json()) as ErrorResponse;
		expect(body.error.traceId).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
		);
		executeSpy.mockRestore();
	});

	it("loads the French hazardous-events namespace before a 403 is thrown (6b, D5)", async () => {
		const id = randomUUID();
		const url = `http://localhost/fr/he-preview/${id}`;
		mockGetCountryAccountsIdFromSession.mockResolvedValue(tenantId);
		mockGetUserRoleFromSession.mockResolvedValue(undefined as never);
		mockRequireUser.mockResolvedValue({} as never);
		const context = await makeI18nContext(url);

		const thrown = await loader({
			request: new Request(url),
			params: { lang: "fr", id },
			context,
		} as unknown as Parameters<typeof loader>[0]).catch((e: unknown) => e);

		expect((thrown as Response).status).toBe(403);
		const i18n = getInstance(context);
		expect(i18n.language).toBe("fr");
		expect(i18n.hasLoadedNamespace("hazardous-events")).toBe(true);
		expect(i18n.getResource("fr", "hazardous-events", "title")).toBe(
			"Événements dangereux",
		);
	});

	it("calls requireUser before resolving the tenant (session gate runs first)", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);

		await loader(await makeArgs(id, tenantId));

		expect(mockRequireUser).toHaveBeenCalledTimes(1);
	});

	it("propagates requireUser's own redirect unmodified when unauthenticated", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);
		const redirect = new Response(null, {
			status: 302,
			headers: { Location: "/en/user/login" },
		});
		mockRequireUser.mockRejectedValueOnce(redirect);
		const { GetHazardousEventByIdUseCase } =
			await import("~/domains/hazardous-events/application/use-cases/GetHazardousEventById");
		const executeSpy = vi.spyOn(
			testingModule.get(GetHazardousEventByIdUseCase),
			"execute",
		);

		let thrown: unknown;
		try {
			await loader(await makeArgs(id, tenantId));
		} catch (err) {
			thrown = err;
		}

		expect(thrown).toBe(redirect);
		expect(executeSpy).not.toHaveBeenCalled();
		executeSpy.mockRestore();
	});

	/** Silences error logs, recording each call's argument and the active request traceId. */
	async function spyOnErrorLog() {
		const { getPinoLogger } =
			await import("~/infrastructure/logging/PinoLogger.server");
		const loggedTraceIds: (string | undefined)[] = [];
		const loggedArgs: unknown[] = [];
		const spy = vi.spyOn(getPinoLogger(), "error").mockImplementation((arg) => {
			loggedArgs.push(arg);
			loggedTraceIds.push(getRequestContext()?.traceId);
		});
		return { spy, loggedTraceIds, loggedArgs };
	}

	/** Runs the loader under a request context with `traceId`; the use case rejects with `failure`. */
	async function loaderFailingWith(
		failure: unknown,
		traceId: string,
	): Promise<{ thrown: unknown; url: string }> {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);
		const url = `http://localhost/en/he-preview/${id}`;
		const context = await makeI18nContext(url);
		const { GetHazardousEventByIdUseCase } =
			await import("~/domains/hazardous-events/application/use-cases/GetHazardousEventById");
		vi.spyOn(
			testingModule.get(GetHazardousEventByIdUseCase),
			"execute",
		).mockRejectedValueOnce(failure);

		let thrown: unknown;
		await withRequestContext(
			async () => {
				const ctx = getRequestContext();
				if (ctx) ctx.tenantId = tenantId;
				try {
					await loader({
						request: new Request(url),
						params: { lang: "en", id },
						context,
					} as unknown as Parameters<typeof loader>[0]);
				} catch (err) {
					thrown = err;
				}
			},
			{ traceId },
		);
		return { thrown, url };
	}

	describe("non-DomainError failures (6b, D4)", () => {
		beforeEach(() => {
			mockGetUserRoleFromSession.mockResolvedValue("data-viewer" as never);
			mockRequireUser.mockResolvedValue({} as never);
		});

		afterEach(() => {
			vi.restoreAllMocks();
		});

		it("throws a 500 INTERNAL_ERROR envelope with the request traceId, no details and nothing from the error", async () => {
			const log = await spyOnErrorLog();

			const { thrown } = await loaderFailingWith(
				new Error("DB connection lost"),
				"trace-500",
			);

			expect(thrown).toBeInstanceOf(Response);
			const response = thrown as Response;
			expect(response.status).toBe(500);
			const text = await response.text();
			const body = JSON.parse(text) as ErrorResponse;
			expect(body.success).toBe(false);
			expect(body.error.code).toBe("INTERNAL_ERROR");
			expect(body.error.traceId).toBe("trace-500");
			expect(body.error.message).toBe(
				"An unexpected error occurred. Please try again later.",
			);
			expect(typeof body.error.timestamp).toBe("string");
			expect(body.error).not.toHaveProperty("details");
			expect(text).not.toContain("DB connection lost");
			expect(log.loggedTraceIds).toEqual(["trace-500"]);
		});

		it("logs the original error and the request URL exactly once", async () => {
			const log = await spyOnErrorLog();
			const dbError = new Error("DB connection lost");

			const { url } = await loaderFailingWith(dbError, "trace-log");

			expect(log.loggedArgs).toHaveLength(1);
			expect(log.loggedArgs[0]).toMatchObject({ err: dbError, url });
		});

		it("propagates a thrown redirect Response unchanged without logging", async () => {
			const log = await spyOnErrorLog();
			const redirect = new Response(null, {
				status: 302,
				headers: { Location: "/en/somewhere" },
			});

			const { thrown } = await loaderFailingWith(redirect, "trace-302");

			expect(thrown).toBe(redirect);
			expect(log.loggedArgs).toEqual([]);
		});

		it("keeps each of two concurrent failing requests' own trace id", async () => {
			await spyOnErrorLog();

			const [a, b] = await Promise.all([
				loaderFailingWith(new Error("a"), "trace-a"),
				loaderFailingWith(new Error("b"), "trace-b"),
			]);

			const bodyA = (await (a.thrown as Response).json()) as ErrorResponse;
			const bodyB = (await (b.thrown as Response).json()) as ErrorResponse;
			expect(bodyA.error.traceId).toBe("trace-a");
			expect(bodyB.error.traceId).toBe("trace-b");
		});
	});

	it("serves concurrent malformed-id detail and edit requests each a 404 with its own trace id", async () => {
		mockGetCountryAccountsIdFromSession.mockResolvedValue(tenantId);
		mockGetUserRoleFromSession.mockResolvedValue("admin" as never);
		mockRequireUser.mockResolvedValue({ user: { id: randomUUID() } } as never);
		const run = async (
			path: string,
			id: string,
			traceId: string,
			call: (args: never) => Promise<unknown>,
		) => {
			const url = `http://localhost/en/he-preview/${path}`;
			const context = await makeI18nContext(url);
			let thrown: unknown;
			await withRequestContext(
				async () => {
					try {
						await call({
							request: new Request(url),
							params: { lang: "en", id },
							context,
						} as never);
					} catch (err) {
						thrown = err;
					}
				},
				{ traceId },
			);
			return thrown as Response;
		};

		const [detail, edit] = await Promise.all([
			run("not-a-uuid", "not-a-uuid", "trace-detail", loader),
			run("edit/also-bad", "also-bad", "trace-edit", editLoader),
		]);

		expect([detail.status, edit.status]).toEqual([404, 404]);
		const detailBody = (await detail.json()) as ErrorResponse;
		const editBody = (await edit.json()) as ErrorResponse;
		expect(detailBody.error.traceId).toBe("trace-detail");
		expect(editBody.error.traceId).toBe("trace-edit");
	});

	it("rejects a session without ViewData with a 403 FORBIDDEN, without calling the use case", async () => {
		const id = await seedEventWithWorkflow(tenantId, specificHazardId);
		const { GetHazardousEventByIdUseCase } =
			await import("~/domains/hazardous-events/application/use-cases/GetHazardousEventById");
		const executeSpy = vi.spyOn(
			testingModule.get(GetHazardousEventByIdUseCase),
			"execute",
		);

		let thrown: unknown;
		try {
			await loader(await makeArgs(id, tenantId, null));
		} catch (err) {
			thrown = err;
		}

		expect(thrown).toBeInstanceOf(Response);
		const response = thrown as Response;
		expect(response.status).toBe(403);
		const body = (await response.json()) as ErrorResponse;
		expect(body.error.code).toBe("FORBIDDEN");
		expect(executeSpy).not.toHaveBeenCalled();

		executeSpy.mockRestore();
	});

	it("throws a 404 NOT_FOUND, with no SQL text, for a malformed, non-UUID id param", async () => {
		let thrown: unknown;
		try {
			await loader(await makeArgs("not-a-uuid", tenantId));
		} catch (err) {
			thrown = err;
		}

		expect(thrown).toBeInstanceOf(Response);
		const response = thrown as Response;
		expect(response.status).toBe(404);
		const text = await response.text();
		expect((JSON.parse(text) as ErrorResponse).error.code).toBe("NOT_FOUND");
		expect(text).not.toMatch(/select|Failed query/i);
	});

	describe("a corrupt workflow (6n D14)", () => {
		const LEVELS = ["debug", "info", "warn", "error"] as const;

		/** SUBMITTED with a null submitted pair breaks WorkflowInstance's invariants. */
		async function seedCorruptEvent(forTenantId = tenantId) {
			const id = await seedEventWithoutWorkflow(forTenantId, specificHazardId);
			const [row] = await dr
				.insert(workflowInstanceTable)
				.values({ entityId: id, entityType: "HE", status: "SUBMITTED" })
				.returning({ id: workflowInstanceTable.id });
			return { id, workflowRowId: row.id };
		}

		afterEach(() => {
			vi.restoreAllMocks();
		});

		it("opens with a null status and one warn, revealing neither the error, its cause nor the workflow row's id", async () => {
			const { id, workflowRowId } = await seedCorruptEvent();
			const missingId = await seedEventWithoutWorkflow(
				tenantId,
				specificHazardId,
			);
			for (const level of LEVELS) {
				vi.spyOn(getPinoLogger(), level).mockImplementation(() => {});
			}

			const corrupt = await loader(await makeArgs(id, tenantId));

			const errorLines = LEVELS.flatMap((level) =>
				vi
					.mocked(getPinoLogger()[level])
					.mock.calls.filter(([data]) => data.err !== undefined)
					.map(([data]) => ({ level, data })),
			);
			expect(errorLines).toHaveLength(1);
			const [{ level, data }] = errorLines;
			expect(level).toBe("warn");
			expect(data.msg).toBe("hazardous_event.workflow_corrupted");
			expect(data.err).toBeInstanceOf(WorkflowInstanceCorruptedError);
			const { message } = (data.err as Error).cause as Error;
			expect(JSON.stringify(LOG_SERIALIZERS.err(data.err))).toContain(message);
			expect(getPinoLogger().error).not.toHaveBeenCalled();

			expect(corrupt.workflowStatus).toBeNull();
			const missing = await loader(await makeArgs(missingId, tenantId));
			expect(Object.keys(corrupt).sort()).toEqual(Object.keys(missing).sort());
			const text = JSON.stringify(corrupt);
			expect(text).not.toContain(message);
			expect(text).not.toContain(workflowRowId);
			expect(text).not.toContain("WorkflowInstanceCorrupted");
		});

		it("answers another tenant's corrupt event with the same 404 as an unknown id", async () => {
			const { id: foreignId } = await seedCorruptEvent(
				await seedCountryAccount(),
			);

			const answer = async (id: string) => {
				const response = (await loader(await makeArgs(id, tenantId)).catch(
					(err: unknown) => err,
				)) as Response;
				const { error } = (await response.json()) as ErrorResponse;
				return {
					status: response.status,
					...error,
					traceId: "",
					timestamp: "",
				};
			};

			const foreign = await answer(foreignId);
			expect(foreign).toMatchObject({ status: 404, code: "NOT_FOUND" });
			expect(foreign).toEqual(await answer(randomUUID()));
		});
	});
});

// ---------------------------------------------------------------------------
// 6m — reviewer actions: loader canReview/returnAssignees and the workflow action
// ---------------------------------------------------------------------------

describe("Hazardous event detail route — reviewer actions (6m)", () => {
	let tenantId: string;
	let specificHazardId: string;

	beforeEach(async () => {
		testingModule = await Test.createTestingModule({
			imports: [HazardousEventsModule],
		}).compile();
		mockGetCountryAccountsIdFromSession.mockReset();
		mockGetUserRoleFromSession.mockReset();
		mockRequireUser.mockReset();
		mockSendEmail.mockReset();
		tenantId = await seedCountryAccount();
		specificHazardId = await seedSpecificHazard();
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await testingModule.close();
	});

	/** A user of `forTenantId` (email-verified unless overridden) that the adapter can send to. */
	async function seedTenantUser(
		forTenantId: string,
		role: string,
		firstName: string,
		options: { emailVerified?: boolean } = {},
	): Promise<string> {
		const [user] = await dr
			.insert(userTable)
			.values({
				email: `${firstName.toLowerCase()}-${randomUUID()}@test.com`,
				emailVerified: options.emailVerified ?? true,
				firstName,
				lastName: "Test",
			})
			.returning();
		await dr.insert(userCountryAccountsTable).values({
			userId: user.id,
			countryAccountsId: forTenantId,
			role,
		});
		return user.id;
	}

	/** Reaches `status` through the real use case; `submitterId` submits and, as admin, validates. */
	async function seedEventAt(
		status: Status,
		submitterId: string,
		forTenantId = tenantId,
	): Promise<string> {
		const dto = await testingModule.get(CreateHazardousEventUseCase).execute({
			tenantId: forTenantId,
			specificHazardId,
			startDate: "2026-01-01",
			endDate: "",
			nationalSpecification: "",
			description: "",
			chainsExplanation: "",
			magnitude: "",
			recordOriginator: "",
			dataSource: "",
			hazardousEventStatus: null,
			specificHazardLocalName: null,
			specificHazardNationalName: null,
			apiImportId: null,
			actingUserId: submitterId,
			hazardDriverIds: [],
			attachments: [],
			fieldValues: [],
			customFieldValues: [],
		});
		const process = testingModule.get(ProcessWorkflowActionUseCase);
		const base = {
			entityId: dto.id,
			entityType: "HE" as const,
			tenantId: forTenantId,
		};
		if (status !== "DRAFT") {
			await process.execute({
				...base,
				action: "submit-validation",
				actingUserId: submitterId,
				validatorUserIds: [submitterId],
				recordDisplayName: "Flood",
				recordDate: "2026-01-01",
			});
		}
		if (status === "APPROVED" || status === "PUBLISHED") {
			await process.execute({
				...base,
				action: "validate",
				alsoApprove: true,
				alsoPublish: status === "PUBLISHED",
				actingUserId: submitterId,
				actingUserRole: "admin",
			});
		}
		// Seeding emails are not part of any scenario.
		mockSendEmail.mockReset();
		return dto.id;
	}

	function sessionAs(userId: string, role: string | null, forTenantId: string) {
		mockGetCountryAccountsIdFromSession.mockResolvedValue(forTenantId);
		mockGetUserRoleFromSession.mockResolvedValue((role ?? undefined) as never);
		mockRequireUser.mockResolvedValue({
			user: { id: userId },
			session: {},
		} as never);
	}

	async function loadAs(
		id: string,
		userId: string,
		role: string,
	): Promise<Record<string, unknown>> {
		sessionAs(userId, role, tenantId);
		const url = `http://localhost/en/he-preview/${id}`;
		return (await loader({
			request: new Request(url),
			params: { lang: "en", id },
			context: await makeI18nContext(url),
		} as unknown as Parameters<typeof loader>[0])) as Record<string, unknown>;
	}

	async function postAs(
		id: string,
		userId: string,
		role: string | null,
		fields: Record<string, string>,
		forTenantId = tenantId,
	): Promise<{ status: number; body: Record<string, unknown> }> {
		sessionAs(userId, role, forTenantId);
		const url = `http://localhost/en/he-preview/${id}`;
		const result = await action({
			request: new Request(url, {
				method: "POST",
				body: new URLSearchParams(fields),
			}),
			params: { lang: "en", id },
			context: await makeI18nContext(url),
		} as unknown as Parameters<typeof action>[0]);
		const { data: body, init } = result as unknown as {
			data: Record<string, unknown>;
			init: { status?: number } | null;
		};
		return { status: init?.status ?? 200, body };
	}

	async function workflowRow(id: string) {
		const [row] = await dr
			.select()
			.from(workflowInstanceTable)
			.where(eq(workflowInstanceTable.entityId, id));
		return row;
	}

	async function workflowAuditRows(id: string) {
		return dr
			.select()
			.from(auditLogsTable)
			.where(
				and(
					eq(auditLogsTable.recordId, id),
					inArray(auditLogsTable.action, ["validate", "return"]),
				),
			);
	}

	function emailRecipients(): string[] {
		return mockSendEmail.mock.calls.map((call) => call[0]);
	}

	async function emailOf(userId: string): Promise<string> {
		const [user] = await dr
			.select({ email: userTable.email })
			.from(userTable)
			.where(eq(userTable.id, userId));
		return user.email;
	}

	describe("loader", () => {
		it("gives a data-collector canReview false and no assignees, and never the raw role or emails", async () => {
			const collector = await seedTenantUser(tenantId, "data-collector", "Col");
			const id = await seedEventAt("PUBLISHED", collector);

			const result = await loadAs(id, collector, "data-collector");

			expect(result.canReview).toBe(false);
			expect(result.returnAssignees).toEqual([]);
			expect(result).not.toHaveProperty("role");
		});

		it("gives a data-validator on a PUBLISHED event the tenant's non-viewer users, without emails or itself", async () => {
			const validator = await seedTenantUser(tenantId, "data-validator", "Val");
			const ann = await seedTenantUser(tenantId, "data-collector", "Ann");
			await seedTenantUser(tenantId, "data-viewer", "Dee");
			const id = await seedEventAt("PUBLISHED", ann);

			const result = await loadAs(id, validator, "data-validator");

			expect(result.canReview).toBe(true);
			expect(result.returnAssignees).toEqual([{ id: ann, name: "Ann Test" }]);
			expect(JSON.stringify(result.returnAssignees)).not.toContain("@");
		});

		it("gives an admin on an APPROVED event the assignee list too", async () => {
			const admin = await seedTenantUser(tenantId, "admin", "Ada");
			const ann = await seedTenantUser(tenantId, "data-collector", "Ann");
			const id = await seedEventAt("APPROVED", ann);

			const result = await loadAs(id, admin, "admin");

			expect(result.canReview).toBe(true);
			expect(result.returnAssignees).toEqual([{ id: ann, name: "Ann Test" }]);
		});

		it("gives an admin on a SUBMITTED event canReview true and no assignees, without querying users", async () => {
			const admin = await seedTenantUser(tenantId, "admin", "Ada");
			const ann = await seedTenantUser(tenantId, "data-collector", "Ann");
			const id = await seedEventAt("SUBMITTED", ann);
			const lookup = vi.spyOn(
				testingModule.get(FindReturnAssigneesUseCase),
				"execute",
			);

			const result = await loadAs(id, admin, "admin");

			expect(result.canReview).toBe(true);
			expect(result.returnAssignees).toEqual([]);
			expect(lookup).not.toHaveBeenCalled();
		});

		it("never sends a data-viewer the assignee list", async () => {
			const viewer = await seedTenantUser(tenantId, "data-viewer", "Vic");
			const ann = await seedTenantUser(tenantId, "data-collector", "Ann");
			const id = await seedEventAt("APPROVED", ann);
			const lookup = vi.spyOn(
				testingModule.get(FindReturnAssigneesUseCase),
				"execute",
			);

			const result = await loadAs(id, viewer, "data-viewer");

			expect(result.canReview).toBe(false);
			expect(result.returnAssignees).toEqual([]);
			expect(lookup).not.toHaveBeenCalled();
		});
	});

	describe("action — successful transitions", () => {
		it("validates a SUBMITTED event for a data-validator, emailing only the submitter", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const validator = await seedTenantUser(tenantId, "data-validator", "Val");
			const id = await seedEventAt("SUBMITTED", submitter);

			const response = await postAs(id, validator, "data-validator", {
				action: "submit-validate",
			});

			expect(response).toEqual({
				status: 200,
				body: { ok: true, action: "submit-validate" },
			});
			const row = await workflowRow(id);
			expect(row.status).toBe("APPROVED");
			expect(row.submittedByUserId).toBe(submitter);
			expect(row.validatedByUserId).toBe(validator);
			expect(row.approvedByUserId).toBe(validator);
			expect(emailRecipients()).toEqual([await emailOf(submitter)]);
			expect(mockSendEmail.mock.calls[0][1]).toBe(
				"Your record has been validated",
			);
			const audit = await workflowAuditRows(id);
			expect(audit).toHaveLength(1);
			expect(audit[0]).toMatchObject({
				userId: validator,
				action: "validate",
				oldValues: { status: "SUBMITTED" },
				newValues: { status: "APPROVED" },
				countryAccountsId: tenantId,
			});
		});

		it("validates and publishes a SUBMITTED event for an admin in one write, with one published email", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const admin = await seedTenantUser(tenantId, "admin", "Ada");
			const id = await seedEventAt("SUBMITTED", submitter);

			const response = await postAs(id, admin, "admin", {
				action: "submit-publish",
			});

			expect(response.body).toEqual({ ok: true, action: "submit-publish" });
			const row = await workflowRow(id);
			expect(row.status).toBe("PUBLISHED");
			expect(row.publishedByUserId).toBe(admin);
			expect(row.validatedByUserId).toBe(admin);
			expect(emailRecipients()).toEqual([await emailOf(submitter)]);
			expect(mockSendEmail.mock.calls[0][1]).toBe(
				"Your record has been published",
			);
			expect(await workflowAuditRows(id)).toHaveLength(1);
		});

		it("returns a SUBMITTED event to its submitter with the comment (submit-reject)", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const validator = await seedTenantUser(tenantId, "data-validator", "Val");
			const id = await seedEventAt("SUBMITTED", submitter);

			const response = await postAs(id, validator, "data-validator", {
				action: "submit-reject",
				"rejection-comments": "Fix the dates",
			});

			expect(response.body).toEqual({ ok: true, action: "submit-reject" });
			expect((await workflowRow(id)).status).toBe("REVISION_REQUESTED");
			expect(emailRecipients()).toEqual([await emailOf(submitter)]);
			expect(mockSendEmail.mock.calls[0][2]).toContain("Fix the dates");
			const audit = await workflowAuditRows(id);
			expect(audit).toHaveLength(1);
			expect(audit[0].newValues).toEqual({
				status: "REVISION_REQUESTED",
				rejectionComments: "Fix the dates",
			});
		});

		it("returns a PUBLISHED event to the picked user, naming the admin, and it becomes editable", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const collector = await seedTenantUser(tenantId, "data-collector", "Cal");
			const admin = await seedTenantUser(tenantId, "admin", "Ada");
			const id = await seedEventAt("PUBLISHED", submitter);

			const response = await postAs(id, admin, "admin", {
				action: "submit-return",
				"rejection-comments": "Wrong area",
				assignedToUserIds: collector,
			});

			expect(response.body).toEqual({ ok: true, action: "submit-return" });
			const row = await workflowRow(id);
			expect(row.status).toBe("REVISION_REQUESTED");
			expect(row.submittedByUserId).toBe(submitter);
			expect(row.validatedByUserId).toBeNull();
			expect(row.approvedByUserId).toBeNull();
			expect(row.publishedByUserId).toBeNull();
			expect(emailRecipients()).toEqual([await emailOf(collector)]);
			expect(mockSendEmail.mock.calls[0][2]).toContain("Returned by: Ada Test");

			sessionAs(collector, "data-collector", tenantId);
			const editUrl = `http://localhost/en/he-preview/edit/${id}`;
			await expect(
				editLoader({
					request: new Request(editUrl),
					params: { lang: "en", id },
					context: await makeI18nContext(editUrl),
				} as unknown as Parameters<typeof editLoader>[0]),
			).resolves.toBeDefined();
		});

		it("returns an APPROVED event for a data-validator", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const validator = await seedTenantUser(tenantId, "data-validator", "Val");
			const id = await seedEventAt("APPROVED", submitter);

			const response = await postAs(id, validator, "data-validator", {
				action: "submit-return",
				"rejection-comments": "Recheck",
				assignedToUserIds: submitter,
			});

			expect(response.status).toBe(200);
			expect((await workflowRow(id)).status).toBe("REVISION_REQUESTED");
		});
	});

	describe("action — refusals", () => {
		it.each([
			["submit-validate", "SUBMITTED"],
			["submit-publish", "SUBMITTED"],
			["submit-reject", "SUBMITTED"],
			["submit-return", "PUBLISHED"],
		] as const)(
			"refuses %s from a data-collector with 403 and changes nothing",
			async (formAction, status) => {
				const submitter = await seedTenantUser(
					tenantId,
					"data-collector",
					"Sam",
				);
				const collector = await seedTenantUser(
					tenantId,
					"data-collector",
					"Cal",
				);
				const id = await seedEventAt(status, submitter);
				// Seeding PUBLISHED writes its own validate row.
				const seededAuditRows = (await workflowAuditRows(id)).length;

				const response = await postAs(id, collector, "data-collector", {
					action: formAction,
					"rejection-comments": "Fix",
					assignedToUserIds: submitter,
				});

				expect(response).toEqual({
					status: 403,
					body: { ok: false, messageKey: "workflow_actions.errors.forbidden" },
				});
				expect((await workflowRow(id)).status).toBe(status);
				expect(mockSendEmail).not.toHaveBeenCalled();
				expect(await workflowAuditRows(id)).toHaveLength(seededAuditRows);
			},
		);

		it("refuses a data-viewer with 403", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const viewer = await seedTenantUser(tenantId, "data-viewer", "Vic");
			const id = await seedEventAt("SUBMITTED", submitter);

			const response = await postAs(id, viewer, "data-viewer", {
				action: "submit-validate",
			});

			expect(response.status).toBe(403);
			expect((await workflowRow(id)).status).toBe("SUBMITTED");
		});

		it.each([
			["submit-validate", "APPROVED"],
			["submit-return", "DRAFT"],
		] as const)(
			"refuses %s on a %s event with 409 status_changed",
			async (formAction, status) => {
				const submitter = await seedTenantUser(
					tenantId,
					"data-collector",
					"Sam",
				);
				const validator = await seedTenantUser(
					tenantId,
					"data-validator",
					"Val",
				);
				const id = await seedEventAt(status, submitter);

				const response = await postAs(id, validator, "data-validator", {
					action: formAction,
					"rejection-comments": "Fix",
					assignedToUserIds: submitter,
				});

				expect(response).toEqual({
					status: 409,
					body: {
						ok: false,
						messageKey: "workflow_actions.errors.status_changed",
					},
				});
				expect((await workflowRow(id)).status).toBe(status);
				expect(mockSendEmail).not.toHaveBeenCalled();
			},
		);

		it("answers another tenant's event with 404 and leaves it unchanged", async () => {
			const otherTenantId = await seedCountryAccount();
			const foreignSubmitter = await seedTenantUser(
				otherTenantId,
				"data-collector",
				"Fay",
			);
			const id = await seedEventAt(
				"SUBMITTED",
				foreignSubmitter,
				otherTenantId,
			);
			const admin = await seedTenantUser(tenantId, "admin", "Ada");

			const response = await postAs(id, admin, "admin", {
				action: "submit-validate",
			});

			expect(response).toEqual({
				status: 404,
				body: { ok: false, messageKey: "workflow_actions.errors.not_found" },
			});
			expect((await workflowRow(id)).status).toBe("SUBMITTED");
			expect(mockSendEmail).not.toHaveBeenCalled();
			expect(await workflowAuditRows(id)).toHaveLength(0);
		});

		it("refuses a blank comment with 422 before any status change", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const validator = await seedTenantUser(tenantId, "data-validator", "Val");
			const id = await seedEventAt("SUBMITTED", submitter);

			const response = await postAs(id, validator, "data-validator", {
				action: "submit-reject",
				"rejection-comments": "   ",
			});

			expect(response).toEqual({
				status: 422,
				body: {
					ok: false,
					messageKey: "workflow_actions.errors.invalid_request",
				},
			});
			expect((await workflowRow(id)).status).toBe("SUBMITTED");
		});

		it.each(["direct-publish", "submit-draft", ""])(
			"refuses the unknown action %j with 422",
			async (formAction) => {
				const submitter = await seedTenantUser(
					tenantId,
					"data-collector",
					"Sam",
				);
				const admin = await seedTenantUser(tenantId, "admin", "Ada");
				const id = await seedEventAt("SUBMITTED", submitter);

				const response = await postAs(id, admin, "admin", {
					action: formAction,
				});

				expect(response.status).toBe(422);
				expect((await workflowRow(id)).status).toBe("SUBMITTED");
			},
		);

		it("filters tampered assignee ids to the tenant's assignee list", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const collector = await seedTenantUser(tenantId, "data-collector", "Cal");
			const viewer = await seedTenantUser(tenantId, "data-viewer", "Vic");
			const foreign = await seedTenantUser(
				await seedCountryAccount(),
				"data-validator",
				"Xan",
			);
			const admin = await seedTenantUser(tenantId, "admin", "Ada");
			const id = await seedEventAt("APPROVED", submitter);

			const response = await postAs(id, admin, "admin", {
				action: "submit-return",
				"rejection-comments": "Fix",
				assignedToUserIds: [collector, viewer, foreign, "not-a-user"].join(","),
			});

			expect(response.status).toBe(200);
			expect((await workflowRow(id)).status).toBe("REVISION_REQUESTED");
			expect(emailRecipients()).toEqual([await emailOf(collector)]);
		});

		it.each([[""], ["foreign-only"]])(
			"refuses a return with no valid assignee (%s) with 422",
			async (kind) => {
				const submitter = await seedTenantUser(
					tenantId,
					"data-collector",
					"Sam",
				);
				const admin = await seedTenantUser(tenantId, "admin", "Ada");
				const id = await seedEventAt("PUBLISHED", submitter);
				const posted =
					kind === ""
						? ""
						: await seedTenantUser(await seedCountryAccount(), "admin", "Xan");

				const response = await postAs(id, admin, "admin", {
					action: "submit-return",
					"rejection-comments": "Fix",
					assignedToUserIds: posted,
				});

				expect(response.status).toBe(422);
				expect(response.body).toEqual({
					ok: false,
					messageKey: "workflow_actions.errors.invalid_request",
				});
				expect((await workflowRow(id)).status).toBe("PUBLISHED");
			},
		);

		it("never echoes the event id, user ids or the comment", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const collector = await seedTenantUser(tenantId, "data-collector", "Cal");
			const id = await seedEventAt("SUBMITTED", submitter);

			const response = await postAs(id, collector, "data-collector", {
				action: "submit-reject",
				"rejection-comments": "secret comment",
			});

			const text = JSON.stringify(response.body);
			expect(text).not.toContain(id);
			expect(text).not.toContain(collector);
			expect(text).not.toContain("secret comment");
		});

		it("propagates requireUser's redirect when unauthenticated and changes nothing", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const id = await seedEventAt("SUBMITTED", submitter);
			const redirect = new Response(null, {
				status: 302,
				headers: { Location: "/en/user/login" },
			});
			sessionAs(submitter, "admin", tenantId);
			mockRequireUser.mockRejectedValueOnce(redirect);
			const url = `http://localhost/en/he-preview/${id}`;

			const thrown = await action({
				request: new Request(url, {
					method: "POST",
					body: new URLSearchParams({ action: "submit-validate" }),
				}),
				params: { lang: "en", id },
				context: await makeI18nContext(url),
			} as unknown as Parameters<typeof action>[0]).catch((e: unknown) => e);

			expect(thrown).toBe(redirect);
			expect((await workflowRow(id)).status).toBe("SUBMITTED");
		});

		it("answers a body that is not form data with 400 invalid_request and changes nothing", async () => {
			const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
			const admin = await seedTenantUser(tenantId, "admin", "Ada");
			const id = await seedEventAt("SUBMITTED", submitter);
			sessionAs(admin, "admin", tenantId);
			const url = `http://localhost/en/he-preview/${id}`;

			const result = await action({
				request: new Request(url, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ action: "submit-validate" }),
				}),
				params: { lang: "en", id },
				context: await makeI18nContext(url),
			} as unknown as Parameters<typeof action>[0]);

			const { data: body, init } = result as unknown as {
				data: Record<string, unknown>;
				init: { status?: number } | null;
			};
			expect({ status: init?.status, body }).toEqual({
				status: 400,
				body: {
					ok: false,
					messageKey: "workflow_actions.errors.invalid_request",
				},
			});
			expect((await workflowRow(id)).status).toBe("SUBMITTED");
		});

		it("throws a 500 for a corrupt workflow instead of returning a message key", async () => {
			const admin = await seedTenantUser(tenantId, "admin", "Ada");
			const id = await seedEventWithoutWorkflow(tenantId, specificHazardId);
			await dr
				.insert(workflowInstanceTable)
				.values({ entityId: id, entityType: "HE", status: "SUBMITTED" });
			for (const level of ["warn", "error"] as const) {
				vi.spyOn(getPinoLogger(), level).mockImplementation(() => {});
			}

			const thrown = await postAs(id, admin, "admin", {
				action: "submit-validate",
			}).catch((e: unknown) => e);

			expect(thrown).toBeInstanceOf(Response);
			expect((thrown as Response).status).toBe(500);
		});
	});

	it("lets exactly one of two concurrent reviewers win, and every effect is the winner's", async () => {
		const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
		const validator = await seedTenantUser(tenantId, "data-validator", "Val");
		const admin = await seedTenantUser(tenantId, "admin", "Ada");
		const id = await seedEventAt("SUBMITTED", submitter);
		mockGetCountryAccountsIdFromSession.mockResolvedValue(tenantId);
		// Both roles may review, so whichever request consumes which mock does not matter.
		mockGetUserRoleFromSession.mockResolvedValue("admin" as never);
		mockRequireUser
			.mockResolvedValueOnce({ user: { id: validator }, session: {} } as never)
			.mockResolvedValueOnce({ user: { id: admin }, session: {} } as never);
		const url = `http://localhost/en/he-preview/${id}`;
		const post = async (formAction: string) =>
			action({
				request: new Request(url, {
					method: "POST",
					body: new URLSearchParams({ action: formAction }),
				}),
				params: { lang: "en", id },
				context: await makeI18nContext(url),
			} as unknown as Parameters<typeof action>[0]);
		const formActions = ["submit-validate", "submit-publish"] as const;

		const results = await Promise.allSettled(formActions.map(post));

		const statuses = results.map((r) => {
			expect(r.status).toBe("fulfilled");
			const value = (r as PromiseFulfilledResult<unknown>).value as {
				init: { status?: number } | null;
			};
			return value.init?.status ?? 200;
		});
		expect([...statuses].sort()).toEqual([200, 409]);
		const winner = formActions[statuses.indexOf(200)];
		const winnerStatus = winner === "submit-publish" ? "PUBLISHED" : "APPROVED";
		expect((await workflowRow(id)).status).toBe(winnerStatus);
		expect(mockSendEmail).toHaveBeenCalledTimes(1);
		expect(mockSendEmail.mock.calls[0][1]).toBe(
			winner === "submit-publish"
				? "Your record has been published"
				: "Your record has been validated",
		);
		const audit = await workflowAuditRows(id);
		expect(audit).toHaveLength(1);
		expect(audit[0].newValues).toEqual({ status: winnerStatus });
	});

	it("answers an event with no workflow instance with 404 not_found", async () => {
		const admin = await seedTenantUser(tenantId, "admin", "Ada");
		const id = await seedEventWithoutWorkflow(tenantId, specificHazardId);

		const response = await postAs(id, admin, "admin", {
			action: "submit-validate",
		});

		expect(response).toEqual({
			status: 404,
			body: { ok: false, messageKey: "workflow_actions.errors.not_found" },
		});
	});

	it("refuses a comment over 500 characters with 422 before any status change", async () => {
		const submitter = await seedTenantUser(tenantId, "data-collector", "Sam");
		const validator = await seedTenantUser(tenantId, "data-validator", "Val");
		const id = await seedEventAt("SUBMITTED", submitter);

		const response = await postAs(id, validator, "data-validator", {
			action: "submit-reject",
			"rejection-comments": "x".repeat(501),
		});

		expect(response.status).toBe(422);
		expect((await workflowRow(id)).status).toBe("SUBMITTED");
	});
});
