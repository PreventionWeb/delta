import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
	buildApiArgs,
	buildRouteArgs,
	createApiKey,
	createTenantWithUser,
	deleteApiKeysForUser,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
	readDisasterRecord,
} from "../disaster-event/characterization-helpers";
import { dr } from "~/db.server";
import { entityValidationAssignmentDeleteByEntityId } from "~/backend.server/models/entity_validation_assignment";
import { assetTable } from "~/drizzle/schema/assetTable";
import { damagesTable } from "~/drizzle/schema/damagesTable";
import { disruptionTable } from "~/drizzle/schema/disruptionTable";
import { humanCategoryPresenceTable } from "~/drizzle/schema/humanCategoryPresenceTable";
import { lossesTable } from "~/drizzle/schema/lossesTable";
import { sectorDisasterRecordsRelationTable } from "~/drizzle/schema/sectorDisasterRecordsRelationTable";
import { action as webDeleteAction } from "~/routes/$lang+/disaster-record+/delete.$id";
import { action as apiDeleteAction } from "~/routes/$lang+/api+/disaster-record+/delete.$id";

// Auth wrappers stay real; only the session readers are stubbed.
vi.mock("~/utils/session", async (importOriginal) => {
	const original = await importOriginal<typeof import("~/utils/session")>();
	return {
		...original,
		getCountryAccountsIdFromSession: vi.fn(),
		getUserFromSession: vi.fn(),
		getUserRoleFromSession: vi.fn(),
		getUserIdFromSession: vi.fn(),
		getSuperAdminSession: vi.fn(),
	};
});
vi.mock("~/backend.server/models/auditLogs", () => ({
	logAudit: vi.fn().mockResolvedValue({ record: {} }),
}));
// Pass-through so one test can fail the last in-transaction step.
vi.mock(
	"~/backend.server/models/entity_validation_assignment",
	async (importOriginal) => {
		const original =
			await importOriginal<
				typeof import("~/backend.server/models/entity_validation_assignment")
			>();
		return {
			...original,
			entityValidationAssignmentDeleteByEntityId: vi.fn(
				original.entityValidationAssignmentDeleteByEntityId,
			),
		};
	},
);

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("dr-delete");
// Seeded by migration 20250813075915_populate_category_asset_and_sector_data.
const PRODUCTIVE_SECTOR_ID = "7d5c9d4f-2e3d-45a1-b8f7-9d31a5f4c82a";

function webDelete(id: string) {
	return webDeleteAction(
		buildRouteArgs(`/en/disaster-record/delete/${id}`, { id }, "POST"),
	);
}

async function apiDelete(id: string, secret: string) {
	const response = (await apiDeleteAction(
		buildApiArgs(`/en/api/disaster-record/delete/${id}`, { id }, secret, {
			method: "DELETE",
		}),
	)) as Response;
	return { status: response.status, body: await response.json() };
}

async function asRole(role: string) {
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

async function seedChildren(recordId: string) {
	const [asset] = await dr
		.insert(assetTable)
		.values({
			sectorIds: PRODUCTIVE_SECTOR_ID,
			isBuiltIn: false,
			customName: "DR delete asset",
			countryAccountsId: testIds.countryAccountId,
		})
		.returning({ id: assetTable.id });
	await dr.insert(damagesTable).values({
		recordId,
		sectorId: PRODUCTIVE_SECTOR_ID,
		assetId: asset.id,
		attachments: [],
	});
	await dr.insert(lossesTable).values({
		recordId,
		sectorId: PRODUCTIVE_SECTOR_ID,
		sectorIsAgriculture: false,
		attachments: [],
	});
	await dr.insert(disruptionTable).values({
		recordId,
		sectorId: PRODUCTIVE_SECTOR_ID,
		attachments: [],
	});
	await dr.insert(sectorDisasterRecordsRelationTable).values({
		disasterRecordId: recordId,
		sectorId: PRODUCTIVE_SECTOR_ID,
		withDamage: true,
	});
	await dr
		.insert(humanCategoryPresenceTable)
		.values({ recordId, deaths: true });
}

async function childCounts(recordId: string) {
	return {
		damages: await dr.$count(damagesTable, eq(damagesTable.recordId, recordId)),
		losses: await dr.$count(lossesTable, eq(lossesTable.recordId, recordId)),
		disruptions: await dr.$count(
			disruptionTable,
			eq(disruptionTable.recordId, recordId),
		),
		sectorRelations: await dr.$count(
			sectorDisasterRecordsRelationTable,
			eq(sectorDisasterRecordsRelationTable.disasterRecordId, recordId),
		),
		humanCategoryPresence: await dr.$count(
			humanCategoryPresenceTable,
			eq(humanCategoryPresenceTable.recordId, recordId),
		),
	};
}

describe("DR delete (web delete.$id.tsx and api delete.$id.ts)", () => {
	let secret: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await asRole("admin");
		secret = await createApiKey(testIds.countryAccountId, testIds.userId);
	});

	afterEach(async () => {
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds], testIds.userId);
	});

	it("web: a data-viewer (no EditData) gets 403 and the record stays", async () => {
		await asRole("data-viewer");
		const id = await insertDisasterRecord(testIds.countryAccountId, null);

		await expect(webDelete(id)).rejects.toMatchObject({ status: 403 });
		expect(await readDisasterRecord(id)).toBeDefined();
	});

	it.each(["validated", "published"] as const)(
		"web: a data-collector deletes a %s record: EditData is the only rule (insecure, current behaviour; G24, fixed by 4e/7c)",
		async (approvalStatus) => {
			await asRole("data-collector");
			const id = await insertDisasterRecord(testIds.countryAccountId, null, {
				approvalStatus,
			});

			const response = await webDelete(id);

			expect((response as Response).status).toBe(302);
			expect((response as Response).headers.get("Location")).toBe(
				"/en/disaster-record",
			);
			expect(await readDisasterRecord(id)).toBeUndefined();
		},
	);

	it("api: any key of the tenant deletes a published record, no role or status rule (insecure, current behaviour; G24, fixed by 4e/7d)", async () => {
		const id = await insertDisasterRecord(testIds.countryAccountId, null, {
			approvalStatus: "published",
		});

		expect(await apiDelete(id, secret)).toEqual({
			status: 200,
			body: { ok: true },
		});
		expect(await readDisasterRecord(id)).toBeUndefined();
	});

	it("the last approved record of an approved event is refused (web returns { error }, api 409) and nothing is removed", async () => {
		const eventId = await insertDisasterEvent(testIds.countryAccountId, {
			approvalStatus: "validated",
		});
		const id = await insertDisasterRecord(testIds.countryAccountId, eventId, {
			approvalStatus: "published",
		});
		await seedChildren(id);
		const message =
			"This is the only published or validated disaster record linked to a validated or published disaster event. It cannot be deleted.";

		expect(await webDelete(id)).toEqual({ error: message });
		expect(await apiDelete(id, secret)).toEqual({
			status: 409,
			body: { ok: false, error: message },
		});
		expect(await readDisasterRecord(id)).toBeDefined();
		expect(await childCounts(id)).toEqual({
			damages: 1,
			losses: 1,
			disruptions: 1,
			sectorRelations: 1,
			humanCategoryPresence: 1,
		});
	});

	it("deletes the record and its damages, losses, disruptions, sector relations and human-effect rows", async () => {
		const id = await insertDisasterRecord(testIds.countryAccountId, null);
		await seedChildren(id);

		expect((await apiDelete(id, secret)).status).toBe(200);

		expect(await readDisasterRecord(id)).toBeUndefined();
		expect(await childCounts(id)).toEqual({
			damages: 0,
			losses: 0,
			disruptions: 0,
			sectorRelations: 0,
			humanCategoryPresence: 0,
		});
	});

	it("a failure after the human-effects step rolls back the other children but not the human-effect rows (DEF-069, current behaviour)", async () => {
		const id = await insertDisasterRecord(testIds.countryAccountId, null);
		await seedChildren(id);
		vi.mocked(entityValidationAssignmentDeleteByEntityId).mockRejectedValueOnce(
			new Error("injected failure"),
		);

		expect(await apiDelete(id, secret)).toEqual({
			status: 500,
			body: { ok: false, error: "injected failure" },
		});

		expect(await readDisasterRecord(id)).toBeDefined();
		expect(await childCounts(id)).toEqual({
			damages: 1,
			losses: 1,
			disruptions: 1,
			sectorRelations: 1,
			humanCategoryPresence: 0,
		});
	});
});
