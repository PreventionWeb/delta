import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
} from "../../../test-helpers";
import {
	AGRICULTURE_SECTOR_ID,
	PRODUCTIVE_SECTOR_ID,
	buildPostArgs,
	createAsset,
	createDisasterEvent,
	createDisasterRecord,
	deleteDisasterEvents,
	deleteSectorRelationsByCountryAccount,
	insertDamage,
	insertDisruption,
	insertSectorRelation,
	readEventTotals,
	sectorRelationExists,
} from "./test-helpers";
import { dr } from "~/db.server";
import { damagesTable } from "~/drizzle/schema/damagesTable";
import { eventTable } from "~/drizzle/schema/eventTable";
import { updateTotalsUsingDisasterRecordId } from "~/backend.server/models/analytics/disaster-events-cost-calculator";
import { action as sectorDeleteAction } from "~/routes/$lang+/disaster-record+/edit-sec.$disRecId+/delete";

// 405, foreign-tenant 404 and row scoping: see tests/integration/routes/tenant-and-projection-boundaries.test.ts.

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-sec-del@");

setupSessionMocks();

function callDelete(recordId: string, relationId: string) {
	return sectorDeleteAction(
		buildPostArgs(
			`/en/disaster-record/edit-sec/${recordId}/delete?id=${relationId}`,
			{ disRecId: recordId },
		),
	);
}

async function damageExists(id: string): Promise<boolean> {
	const rows = await dr
		.select({ id: damagesTable.id })
		.from(damagesTable)
		.where(eq(damagesTable.id, id));
	return rows.length === 1;
}

describe("sector-relation delete action (edit-sec.$disRecId+/delete.ts)", () => {
	let eventId: string;
	let assetId: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		await mockSessionValues(testIds);
		await createTestUser(testIds);
		eventId = await createDisasterEvent(testIds.countryAccountId);
		assetId = await createAsset(testIds.countryAccountId, PRODUCTIVE_SECTOR_ID);
	});

	afterEach(async () => {
		await deleteSectorRelationsByCountryAccount(testIds.countryAccountId);
		await cleanupTestUser(testIds);
		await deleteDisasterEvents([eventId]);
		expect(
			await dr
				.select({ id: eventTable.id })
				.from(eventTable)
				.where(eq(eventTable.id, eventId)),
		).toHaveLength(0);
	});

	it("throws 403 for a POST on a published record and deletes nothing", async () => {
		const recordId = await createDisasterRecord(testIds.countryAccountId, {
			disasterEventId: eventId,
			approvalStatus: "published",
		});
		const relationId = await insertSectorRelation({
			disasterRecordId: recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
		});
		const damageId = await insertDamage({
			recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
			assetId,
			pdRepairCostTotal: "100",
		});
		await updateTotalsUsingDisasterRecordId(dr, recordId);
		const before = await readEventTotals(eventId);

		await expect(callDelete(recordId, relationId)).rejects.toMatchObject({
			status: 403,
		});

		expect(await sectorRelationExists(relationId)).toBe(true);
		expect(await damageExists(damageId)).toBe(true);
		expect(await readEventTotals(eventId)).toEqual(before);
	});

	it("returns 404 when the relation id belongs to another record of the same tenant and deletes nothing from either record", async () => {
		const recordA = await createDisasterRecord(testIds.countryAccountId, {
			disasterEventId: eventId,
		});
		const recordB = await createDisasterRecord(testIds.countryAccountId, {
			disasterEventId: eventId,
		});
		const relationA = await insertSectorRelation({
			disasterRecordId: recordA,
			sectorId: PRODUCTIVE_SECTOR_ID,
		});
		const relationB = await insertSectorRelation({
			disasterRecordId: recordB,
			sectorId: PRODUCTIVE_SECTOR_ID,
		});
		const damageA = await insertDamage({
			recordId: recordA,
			sectorId: PRODUCTIVE_SECTOR_ID,
			assetId,
			pdRepairCostTotal: "100",
		});
		const damageB = await insertDamage({
			recordId: recordB,
			sectorId: PRODUCTIVE_SECTOR_ID,
			assetId,
			pdRepairCostTotal: "30",
		});
		await updateTotalsUsingDisasterRecordId(dr, recordA);
		const before = await readEventTotals(eventId);

		const response = await callDelete(recordA, relationB);

		expect(response).toBeInstanceOf(Response);
		expect((response as Response).status).toBe(404);
		expect(await sectorRelationExists(relationA)).toBe(true);
		expect(await sectorRelationExists(relationB)).toBe(true);
		expect(await damageExists(damageA)).toBe(true);
		expect(await damageExists(damageB)).toBe(true);
		expect(await readEventTotals(eventId)).toEqual(before);
	});

	it("recalculates the linked disaster event's *_calc totals after a successful delete", async () => {
		const recordId = await createDisasterRecord(testIds.countryAccountId, {
			disasterEventId: eventId,
		});
		const productiveRelation = await insertSectorRelation({
			disasterRecordId: recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
		});
		await insertSectorRelation({
			disasterRecordId: recordId,
			sectorId: AGRICULTURE_SECTOR_ID,
		});
		await insertDamage({
			recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
			assetId,
			pdRepairCostTotal: "100",
			tdReplacementCostTotal: "200",
			totalRecovery: "50",
		});
		await insertDamage({
			recordId,
			sectorId: AGRICULTURE_SECTOR_ID,
			assetId,
			pdRepairCostTotal: "30",
			tdReplacementCostTotal: "40",
			totalRecovery: "7",
		});
		await insertDisruption({
			recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
			responseCost: "25",
		});
		await insertDisruption({
			recordId,
			sectorId: AGRICULTURE_SECTOR_ID,
			responseCost: "5",
		});
		await updateTotalsUsingDisasterRecordId(dr, recordId);
		expect(await readEventTotals(eventId)).toEqual({
			repair: "130",
			replacement: "240",
			rehabilitation: "30",
			recovery: "57",
		});

		const response = await callDelete(recordId, productiveRelation);

		expect(response).toBeInstanceOf(Response);
		expect((response as Response).status).toBe(302);
		expect(await sectorRelationExists(productiveRelation)).toBe(false);
		expect(await readEventTotals(eventId)).toEqual({
			repair: "30",
			replacement: "40",
			rehabilitation: "5",
			recovery: "7",
		});
	});
});
