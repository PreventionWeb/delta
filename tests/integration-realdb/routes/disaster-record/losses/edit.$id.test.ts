import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
	TEST_BASE_URL,
	createOtherTenant,
	cleanupOtherTenant,
} from "../../../test-helpers";
import { createTestLosses } from "./test-helpers";
import { eq } from "drizzle-orm";
import { dr } from "~/db.server";
import { lossesTable } from "~/drizzle/schema/lossesTable";
import {
	loader as editLoader,
	action as editAction,
} from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/losses+/edit.$id";

// formSave (#667) turns the thrown 404 into this generic form error (DEF-047).
const UNEXPECTED_SAVE_ERROR =
	"An unexpected error occurred while saving this record.";

let testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-losses-edit@");

setupSessionMocks();

async function callLoader(params: {
	recordId: string;
	sectorId: string;
	id: string;
}) {
	const url = `${TEST_BASE_URL}/en/disaster-record/edit-sub/${params.recordId}/losses/edit/${params.id}?sectorId=${params.sectorId}`;
	const request = new Request(url);
	return await editLoader({
		request,
		params: { lang: "en", disRecId: params.recordId, id: params.id },
		context: {},
	} as any);
}

async function callAction(params: {
	recordId: string;
	id: string;
	formData: Record<string, string>;
}) {
	const form = new URLSearchParams({
		...params.formData,
		_action: params.id === "new" ? "create" : "update",
	});
	const url = `${TEST_BASE_URL}/en/disaster-record/edit-sub/${params.recordId}/losses/edit/${params.id}`;
	const request = new Request(url, {
		method: "POST",
		body: form,
		headers: {
			"Content-Type": "application/x-www-form-urlencoded",
		},
	});
	return await editAction({
		request,
		params: { lang: "en", disRecId: params.recordId, id: params.id },
		context: {},
	} as any);
}

describe("edit.$id.tsx", () => {
	describe("edit.$id.tsx loader", () => {
		let testDisasterIds: {
			disasterRecordId: string;
			sectorId: string;
		};
		let testLossesId: string;

		beforeEach(async () => {
			vi.clearAllMocks();
			await mockSessionValues(testIds);
			await createTestUser(testIds);

			const result = await createTestLosses(testIds.countryAccountId);
			testDisasterIds = {
				disasterRecordId: result.disasterRecordId,
				sectorId: result.sectorId,
			};
			testLossesId = result.lossesId;
		});

		afterEach(async () => {
			await cleanupTestUser(testIds);
		});

		it("should return losses data for existing losses record", async () => {
			const data = await callLoader({
				recordId: testDisasterIds.disasterRecordId,
				sectorId: testDisasterIds.sectorId,
				id: testLossesId,
			});

			expect(data.item).toBeDefined();
			expect(data.item!.id).toBe(testLossesId);
		});

		it("should return null item for new losses record", async () => {
			const data = await callLoader({
				recordId: testDisasterIds.disasterRecordId,
				sectorId: testDisasterIds.sectorId,
				id: "new",
			});

			expect(data.item).toBeNull();
		});

		it("should return fieldDef", async () => {
			const data = await callLoader({
				recordId: testDisasterIds.disasterRecordId,
				sectorId: testDisasterIds.sectorId,
				id: testLossesId,
			});

			expect(data.fieldDef).toBeDefined();
			expect(Array.isArray(data.fieldDef)).toBe(true);
		});

		it("should return recordId and sectorId", async () => {
			const data = await callLoader({
				recordId: testDisasterIds.disasterRecordId,
				sectorId: testDisasterIds.sectorId,
				id: testLossesId,
			});

			expect(data.recordId).toBe(testDisasterIds.disasterRecordId);
			expect(data.sectorId).toBe(testDisasterIds.sectorId);
		});

		it("should return divisionGeoJSON", async () => {
			const data = await callLoader({
				recordId: testDisasterIds.disasterRecordId,
				sectorId: testDisasterIds.sectorId,
				id: testLossesId,
			});

			expect(data.divisionGeoJSON).toBeDefined();
			expect(Array.isArray(data.divisionGeoJSON)).toBe(true);
		});

		it("should return ctryIso3", async () => {
			const data = await callLoader({
				recordId: testDisasterIds.disasterRecordId,
				sectorId: testDisasterIds.sectorId,
				id: testLossesId,
			});

			expect(data.ctryIso3).toBeDefined();
			expect(typeof data.ctryIso3).toBe("string");
		});

		it("should return 404 for non-existent losses record", async () => {
			await expect(
				callLoader({
					recordId: testDisasterIds.disasterRecordId,
					sectorId: testDisasterIds.sectorId,
					id: randomUUID(),
				}),
			).rejects.toMatchObject({ status: 404 });
		});

		it("should return 404 when sectorId is invalid (not a UUID)", async () => {
			await expect(
				callLoader({
					recordId: testDisasterIds.disasterRecordId,
					sectorId: "invalid-sector-id",
					id: "new",
				}),
			).rejects.toMatchObject({ status: 404 });
		});

		it("should return 404 when sectorId is valid UUID but does not exist", async () => {
			await expect(
				callLoader({
					recordId: testDisasterIds.disasterRecordId,
					sectorId: randomUUID(),
					id: "new",
				}),
			).rejects.toMatchObject({ status: 404 });
		});

		it("should throw 404 for losses from different tenant", async () => {
			const otherTenantId = await createOtherTenant();
			const otherResult = await createTestLosses(otherTenantId);

			await expect(
				callLoader({
					recordId: otherResult.disasterRecordId,
					sectorId: otherResult.sectorId,
					id: otherResult.lossesId,
				}),
			).rejects.toMatchObject({ status: 404 });

			await cleanupOtherTenant();
		});
	});

	describe("edit.$id.tsx action", () => {
		let testDisasterIds: {
			disasterRecordId: string;
			sectorId: string;
		};
		let testLossesId: string;

		beforeEach(async () => {
			vi.clearAllMocks();
			await mockSessionValues(testIds);
			await createTestUser(testIds);

			const result = await createTestLosses(testIds.countryAccountId);
			testDisasterIds = {
				disasterRecordId: result.disasterRecordId,
				sectorId: result.sectorId,
			};
			testLossesId = result.lossesId;
		});

		afterEach(async () => {
			await cleanupTestUser(testIds);
		});

		it("should create new losses record", async () => {
			const formData = {
				recordId: testDisasterIds.disasterRecordId,
				sectorId: testDisasterIds.sectorId,
				sectorIsAgriculture: "false",
			};

			const response = await callAction({
				recordId: testDisasterIds.disasterRecordId,
				id: "new",
				formData,
			});

			expect(response).toBeInstanceOf(Response);
			expect((response as Response).status).toBe(302);
			const location = (response as Response).headers.get("Location");
			expect(location).toContain("/disaster-record/edit-sub/");
			expect(location).toContain("/losses/");
		});

		it("should update existing losses record", async () => {
			const formData = {
				recordId: testDisasterIds.disasterRecordId,
				sectorId: testDisasterIds.sectorId,
				sectorIsAgriculture: "false",
				description: "Updated in own tenant",
			};

			const response = await callAction({
				recordId: testDisasterIds.disasterRecordId,
				id: testLossesId,
				formData,
			});

			expect(response).toBeInstanceOf(Response);
			expect((response as Response).status).toBe(302);
			const location = (response as Response).headers.get("Location");
			expect(location).toContain("/disaster-record/edit-sub/");
			expect(location).toContain("/losses/");
			// Control for the other-tenant test: this field is saved on update.
			const [row] = await dr
				.select({ value: lossesTable.description })
				.from(lossesTable)
				.where(eq(lossesTable.id, testLossesId));
			expect(row.value).toBe("Updated in own tenant");
		});

		it("returns a generic form error, not a 404, for a non-existent id on update (current behaviour, DEF-047)", async () => {
			const formData = {
				recordId: testDisasterIds.disasterRecordId,
				sectorId: testDisasterIds.sectorId,
				sectorIsAgriculture: "false",
			};

			const response = await callAction({
				recordId: testDisasterIds.disasterRecordId,
				id: randomUUID(),
				formData,
			});

			expect(response).toMatchObject({
				ok: false,
				errors: { form: [UNEXPECTED_SAVE_ERROR] },
			});
		});

		it("does not update a losses record from another tenant and returns a generic form error (current behaviour, DEF-047)", async () => {
			const otherTenantId = await createOtherTenant();
			const otherResult = await createTestLosses(otherTenantId);

			const formData = {
				recordId: otherResult.disasterRecordId,
				sectorId: otherResult.sectorId,
				sectorIsAgriculture: "false",
				description: "Changed by another tenant",
			};

			const response = await callAction({
				recordId: otherResult.disasterRecordId,
				id: otherResult.lossesId,
				formData,
			});

			expect(response).toMatchObject({
				ok: false,
				errors: { form: [UNEXPECTED_SAVE_ERROR] },
			});
			const [row] = await dr
				.select({ value: lossesTable.description })
				.from(lossesTable)
				.where(eq(lossesTable.id, otherResult.lossesId));
			expect(row.value).toBeNull();

			await cleanupOtherTenant();
		});
	});
});
