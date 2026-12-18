import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { ActionFunctionArgs, RouterContextProvider } from "react-router";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
	TEST_BASE_URL,
	createOtherTenant,
	cleanupOtherTenant,
} from "../../test-helpers";
import { createTestHazardousEvent } from "./test-helpers";
import {
	createApiKey,
	deleteApiKeysForUser,
	deleteDisasterEventsByCountryAccounts,
	insertDisasterEvent,
	readDisasterEvent,
} from "./characterization-helpers";
import { dr } from "~/db.server";
import { createTestBackendContext } from "~/backend.server/context";
import {
	disasterEventCreate,
	disasterEventUpdate,
	DisasterEventFields,
} from "~/backend.server/models/event";
import { logAudit } from "~/backend.server/models/auditLogs";
import { disasterEventGeomTable } from "~/drizzle/schema/disasterEventGeomTable";
import { eventTable } from "~/drizzle/schema/eventTable";
import { action as editAction } from "~/routes/$lang+/disaster-event+/edit.$id";
import { action as apiAddAction } from "~/routes/$lang+/api+/disaster-event+/add";
import { action as apiUpdateAction } from "~/routes/$lang+/api+/disaster-event+/update";

// Pins DE create/update in models/event.ts and its callers (current behaviour).

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-de-create-update@");

setupSessionMocks();

type FieldsWithFootprint = DisasterEventFields & { spatialFootprint?: unknown };

const POINT_FOOTPRINT = [
	{
		map_option: "Map coordinates",
		title: "Point",
		geojson: { type: "Point", coordinates: [1, 2] },
	},
];

function baseFields(): FieldsWithFootprint {
	return {
		countryAccountsId: testIds.countryAccountId,
		nameNational: "Model DE",
		startDate: "2023-01-01",
		endDate: "2023-01-02",
		approvalStatus: "draft",
	};
}

function runCreate(fields: FieldsWithFootprint) {
	return dr.transaction((tx) =>
		disasterEventCreate(createTestBackendContext(), tx, fields),
	);
}

function runUpdate(id: string, fields: Partial<FieldsWithFootprint>) {
	return dr.transaction((tx) =>
		disasterEventUpdate(createTestBackendContext(), tx, id, fields),
	);
}

async function geomCount(disasterEventId: string) {
	const rows = await dr
		.select({ id: disasterEventGeomTable.id })
		.from(disasterEventGeomTable)
		.where(eq(disasterEventGeomTable.disasterEventId, disasterEventId));
	return rows.length;
}

function apiArgs(
	routeName: "add" | "update",
	secret: string,
	body: unknown,
): ActionFunctionArgs {
	const url = `${TEST_BASE_URL}/en/api/disaster-event/${routeName}`;
	return {
		request: new Request(url, {
			method: "POST",
			headers: { "X-Auth": secret, "Content-Type": "application/json" },
			body: JSON.stringify(body),
		}),
		url: new URL(url),
		pattern: `/:lang/api/disaster-event/${routeName}`,
		params: { lang: "en" },
		context: new RouterContextProvider(),
	};
}

async function callEditAction(id: string, formData: Record<string, string>) {
	const url = `${TEST_BASE_URL}/en/disaster-event/edit/${id}`;
	const request = new Request(url, {
		method: "POST",
		body: new URLSearchParams(formData),
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
	});
	return editAction({
		request,
		params: { lang: "en", id },
		context: new RouterContextProvider(),
		url: new URL(request.url),
		pattern: "/:lang/disaster-event/edit/:id",
	});
}

const otherTenantIds: string[] = [];

async function newOtherTenant() {
	const id = await createOtherTenant();
	otherTenantIds.push(id);
	return id;
}

describe("disaster event create/update", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await mockSessionValues(testIds);
		await createTestUser(testIds);
	});

	afterEach(async () => {
		await deleteApiKeysForUser(testIds.userId);
		await deleteDisasterEventsByCountryAccounts([
			testIds.countryAccountId,
			...otherTenantIds.splice(0),
		]);
		await cleanupOtherTenant();
		await cleanupTestUser(testIds);
	});

	describe("disasterEventCreate (models/event.ts)", () => {
		it("inserts an empty event row, then the disaster_event row with the same id", async () => {
			const result = await runCreate(baseFields());
			if (!result.ok) throw new Error("expected ok:true");

			const [event] = await dr
				.select()
				.from(eventTable)
				.where(eq(eventTable.id, result.id));
			expect(event).toEqual({ id: result.id, name: "", description: "" });
			const row = await readDisasterEvent(result.id);
			expect(row.countryAccountsId).toBe(testIds.countryAccountId);
			expect(row.nameNational).toBe("Model DE");
		});

		it("writes one disaster_event_geom row per 'Map coordinates' footprint item", async () => {
			const result = await runCreate({
				...baseFields(),
				spatialFootprint: POINT_FOOTPRINT,
			});
			if (!result.ok) throw new Error("expected ok:true");

			expect(await geomCount(result.id)).toBe(1);
		});

		it("calls logAudit without awaiting it when createdByUserId is set", async () => {
			// A never-settling promise: create can only resolve if it does not await.
			vi.mocked(logAudit).mockReturnValueOnce(new Promise(() => {}));

			const result = await runCreate({
				...baseFields(),
				createdByUserId: testIds.userId,
			});
			if (!result.ok) throw new Error("expected ok:true");

			expect(logAudit).toHaveBeenCalledTimes(1);
			const [entry] = vi.mocked(logAudit).mock.calls[0];
			expect(entry).toMatchObject({
				tableName: "disaster_event",
				recordId: result.id,
				action: "Create disaster event",
				oldValues: null,
				userId: testIds.userId,
			});
			expect(typeof entry.newValues).toBe("string");
		});

		it("does not call logAudit when createdByUserId is absent", async () => {
			const result = await runCreate(baseFields());

			expect(result.ok).toBe(true);
			expect(logAudit).not.toHaveBeenCalled();
		});

		it("refuses another tenant's hazardousEventId before writing any row", async () => {
			const otherTenantId = await newOtherTenant();
			const { hazardousEventId } =
				await createTestHazardousEvent(otherTenantId);
			const before = await dr.$count(eventTable);

			const result = await runCreate({ ...baseFields(), hazardousEventId });

			expect(result).toEqual({
				ok: false,
				errors: {
					fields: {
						hazardousEventId: ["hazardous_event.cannot_reference_other_tenant"],
					},
					form: [],
				},
			});
			expect(await dr.$count(eventTable)).toBe(before);
		});

		it("returns hazardous_event.not_found for an unknown hazardousEventId", async () => {
			const result = await runCreate({
				...baseFields(),
				hazardousEventId: randomUUID(),
			});

			expect(result).toMatchObject({
				ok: false,
				errors: { fields: { hazardousEventId: ["hazardous_event.not_found"] } },
			});
		});
	});

	describe("disasterEventUpdate (models/event.ts)", () => {
		it("returns no_permission_update for another tenant's event and leaves it unchanged", async () => {
			const otherTenantId = await newOtherTenant();
			const foreignId = await insertDisasterEvent(otherTenantId, {
				nameNational: "Foreign",
			});

			const result = await runUpdate(foreignId, {
				countryAccountsId: testIds.countryAccountId,
				nameNational: "Hijacked",
			});

			expect(result).toEqual({
				ok: false,
				errors: { fields: {}, form: ["disaster_event.no_permission_update"] },
			});
			expect((await readDisasterEvent(foreignId)).nameNational).toBe("Foreign");
		});

		it("returns common.user_no_instance_assigned when countryAccountsId is missing", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);

			const result = await runUpdate(id, { nameNational: "x" });

			expect(result).toEqual({
				ok: false,
				errors: { fields: {}, form: ["common.user_no_instance_assigned"] },
			});
		});

		it("refuses another tenant's hazardousEventId with disaster_event.invalid_hazardous_event_reference", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const otherTenantId = await newOtherTenant();
			const { hazardousEventId } =
				await createTestHazardousEvent(otherTenantId);

			const result = await runUpdate(id, {
				countryAccountsId: testIds.countryAccountId,
				hazardousEventId,
			});

			expect(result).toEqual({
				ok: false,
				errors: {
					fields: {},
					form: ["disaster_event.invalid_hazardous_event_reference"],
				},
			});
		});

		it("calls logAudit without awaiting it, with oldValues only { id }", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			vi.mocked(logAudit).mockReturnValueOnce(new Promise(() => {}));

			const result = await runUpdate(id, {
				countryAccountsId: testIds.countryAccountId,
				nameNational: "Renamed",
				updatedByUserId: testIds.userId,
			});

			expect(result).toEqual({ ok: true });
			expect(logAudit).toHaveBeenCalledTimes(1);
			const [entry] = vi.mocked(logAudit).mock.calls[0];
			expect(entry).toMatchObject({
				tableName: "disaster_event",
				recordId: id,
				action: "Update disaster event",
				oldValues: { id },
				userId: testIds.userId,
			});
			expect(entry.newValues).toMatchObject({ id, nameNational: "Renamed" });
		});

		it("does not call logAudit when updatedByUserId is absent", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);

			await runUpdate(id, {
				countryAccountsId: testIds.countryAccountId,
				nameNational: "Renamed",
			});

			expect(logAudit).not.toHaveBeenCalled();
		});

		it("rewrites the geometry: an update without spatialFootprint deletes existing geom rows", async () => {
			const created = await runCreate({
				...baseFields(),
				spatialFootprint: POINT_FOOTPRINT,
			});
			if (!created.ok) throw new Error("expected ok:true");
			expect(await geomCount(created.id)).toBe(1);

			await runUpdate(created.id, {
				countryAccountsId: testIds.countryAccountId,
				nameNational: "No footprint sent",
			});

			expect(await geomCount(created.id)).toBe(0);
		});
	});

	describe("edit.$id.tsx action (web form) audit", () => {
		it("create passes createdByUserId, so logAudit records 'Create disaster event'", async () => {
			const response = await callEditAction("new", {
				approvalStatus: "draft",
				nameNational: "Form created",
			});

			expect(response).toBeInstanceOf(Response);
			expect((response as Response).status).toBe(302);
			const id = (response as Response).headers
				.get("Location")!
				.split("/")
				.pop()!;
			expect((await readDisasterEvent(id)).createdByUserId).toBe(
				testIds.userId,
			);
			expect(logAudit).toHaveBeenCalledWith(
				expect.objectContaining({
					action: "Create disaster event",
					recordId: id,
					userId: testIds.userId,
				}),
			);
		});

		it("update passes updatedByUserId, so logAudit records 'Update disaster event' with oldValues { id }", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);

			const response = await callEditAction(id, {
				approvalStatus: "draft",
				nameNational: "Form updated",
			});

			expect((response as Response).status).toBe(302);
			expect(logAudit).toHaveBeenCalledWith(
				expect.objectContaining({
					action: "Update disaster event",
					recordId: id,
					oldValues: { id },
					userId: testIds.userId,
				}),
			);
		});
	});

	describe("JSON API audit", () => {
		it("api/disaster-event/update saves the change and writes no audit row", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const secret = await createApiKey(
				testIds.countryAccountId,
				testIds.userId,
			);

			const response = await apiUpdateAction(
				apiArgs("update", secret, [{ id, nameNational: "API updated" }]),
			);

			expect(await response.json()).toEqual({ ok: true, res: [{ ok: true }] });
			expect((await readDisasterEvent(id)).nameNational).toBe("API updated");
			expect(logAudit).not.toHaveBeenCalled();
		});

		it("api/disaster-event/add creates without createdByUserId, so no audit row either", async () => {
			const secret = await createApiKey(
				testIds.countryAccountId,
				testIds.userId,
			);

			const response = (await apiAddAction(
				apiArgs("add", secret, [
					{
						nameNational: "API created",
						startDate: "2023-01-01",
						endDate: "2023-01-02",
						approvalStatus: "draft",
					},
				]),
			)) as Response;

			const body = (await response.json()) as {
				ok: boolean;
				res: { id: string }[];
			};
			expect(body.ok).toBe(true);
			const row = await readDisasterEvent(body.res[0].id);
			expect(row.countryAccountsId).toBe(testIds.countryAccountId);
			expect(row.createdByUserId).toBeNull();
			expect(logAudit).not.toHaveBeenCalled();
		});
	});
});
