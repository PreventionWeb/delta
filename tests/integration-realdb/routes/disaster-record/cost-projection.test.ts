import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import {
	buildApiArgs,
	createApiKey,
	createTenant,
	createTenantWithUser,
	deleteApiKeysForUser,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	insertDisasterRecord,
	newRealAuthIds,
	readDisasterRecord,
} from "../disaster-event/characterization-helpers";
import { dr, Tx } from "~/db.server";
import { createTestBackendContext } from "~/backend.server/context";
import { calculateTotals } from "~/backend.server/models/analytics/disaster-events-cost-calculator";
import {
	deleteAllDataByDisasterRecordId,
	disasterRecordsCreate,
	disasterRecordsUpdate,
	DisasterRecordsFields,
} from "~/backend.server/models/disaster_record";
import {
	disruptionCreate,
	disruptionUpdate,
	disruptionUpdateByIdAndCountryAccountsId,
} from "~/backend.server/models/disruption";
import {
	lossesCreate,
	lossesDeleteById,
	lossesUpdateByIdAndCountryAccountsId,
} from "~/backend.server/models/losses";
import { assetTable } from "~/drizzle/schema/assetTable";
import { damagesTable } from "~/drizzle/schema/damagesTable";
import { disasterEventTable } from "~/drizzle/schema/disasterEventTable";
import { disruptionTable } from "~/drizzle/schema/disruptionTable";
import { action as apiAddAction } from "~/routes/$lang+/api+/disaster-record+/add";
import { action as apiUpdateAction } from "~/routes/$lang+/api+/disaster-record+/update";
import { action as apiDeleteAction } from "~/routes/$lang+/api+/disaster-record+/delete.$id";

// 0e pins the rest of the *_calc projection; 0-early's cost-totals.test.ts has the child triggers.

// Model and API-key paths only, so no session or auth mocks.
const testIds = newRealAuthIds("cost-projection");
const otherTenant = { countryAccountId: randomUUID(), countryId: randomUUID() };
// Seeded by migration 20250813075915_populate_category_asset_and_sector_data.
const PRODUCTIVE_SECTOR_ID = "7d5c9d4f-2e3d-45a1-b8f7-9d31a5f4c82a";

const STALE = {
	repairCostsLocalCurrencyCalc: "999",
	replacementCostsLocalCurrencyCalc: "999",
	rehabilitationCostsLocalCurrencyCalc: "999",
	recoveryNeedsLocalCurrencyCalc: "999",
};
const STALE_TOTALS = {
	repair: "999",
	replacement: "999",
	rehabilitation: "999",
	recovery: "999",
};

function totals(
	repair: string,
	replacement: string,
	rehabilitation: string,
	recovery = "0",
) {
	return { repair, replacement, rehabilitation, recovery };
}

function calculated(
	repairCost: string,
	replacementCost: string,
	rehabilitationCost: string,
	recoveryCost = "0",
) {
	return { repairCost, replacementCost, rehabilitationCost, recoveryCost };
}

async function readEventTotals(disasterEventId: string) {
	const [row] = await dr
		.select({
			repair: disasterEventTable.repairCostsLocalCurrencyCalc,
			replacement: disasterEventTable.replacementCostsLocalCurrencyCalc,
			rehabilitation: disasterEventTable.rehabilitationCostsLocalCurrencyCalc,
			recovery: disasterEventTable.recoveryNeedsLocalCurrencyCalc,
		})
		.from(disasterEventTable)
		.where(eq(disasterEventTable.id, disasterEventId));
	return row;
}

async function insertAsset(countryAccountId: string): Promise<string> {
	const [row] = await dr
		.insert(assetTable)
		.values({
			sectorIds: PRODUCTIVE_SECTOR_ID,
			isBuiltIn: false,
			customName: "Cost projection asset",
			countryAccountsId: countryAccountId,
		})
		.returning({ id: assetTable.id });
	return row.id;
}

// Direct inserts: they bypass the models, so no recalculation runs.
async function insertDamage(
	recordId: string,
	assetId: string,
	values: {
		pdRepairCostTotal?: string;
		tdReplacementCostTotal?: string;
		totalRecovery?: string;
	},
) {
	await dr.insert(damagesTable).values({
		recordId,
		sectorId: PRODUCTIVE_SECTOR_ID,
		assetId,
		attachments: [],
		...values,
	});
}

async function insertDisruption(
	recordId: string,
	responseCost: string,
): Promise<string> {
	const [row] = await dr
		.insert(disruptionTable)
		.values({
			recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
			responseCost,
			attachments: [],
		})
		.returning({ id: disruptionTable.id });
	return row.id;
}

function inTx<T>(fn: (tx: Tx) => Promise<T>) {
	return dr.transaction(fn);
}

function modelUpdate(id: string, fields: Partial<DisasterRecordsFields>) {
	return inTx((tx) =>
		disasterRecordsUpdate(
			createTestBackendContext(),
			tx,
			id,
			fields,
			testIds.countryAccountId,
		),
	);
}

describe("DE cost projection (*_calc), remaining triggers (0e)", () => {
	let secret: string;
	let assetId: string;

	async function apiPost(
		action: typeof apiAddAction,
		route: string,
		json: unknown,
	) {
		const response = (await action(
			buildApiArgs(`/en/api/disaster-record/${route}`, {}, secret, {
				method: "POST",
				json,
			}),
		)) as Response;
		return response.json();
	}

	beforeEach(async () => {
		await createTenantWithUser(testIds, "admin");
		secret = await createApiKey(testIds.countryAccountId, testIds.userId);
		assetId = await insertAsset(testIds.countryAccountId);
	});

	afterEach(async () => {
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	describe("DR create", () => {
		let eventId: string;

		beforeEach(async () => {
			eventId = await insertDisasterEvent(testIds.countryAccountId, STALE);
			const existing = await insertDisasterRecord(
				testIds.countryAccountId,
				eventId,
			);
			await insertDamage(existing, assetId, {
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
			});
		});

		it("disasterRecordsCreate linked to an event does not recalculate: the totals stay 999 while the calculator gives 100/200/0/0", async () => {
			const result = await inTx((tx) =>
				// The model only reads the fields it is given.
				disasterRecordsCreate(createTestBackendContext(), tx, {
					countryAccountsId: testIds.countryAccountId,
					disasterEventId: eventId,
					startDate: "2023-01-01",
					endDate: "2023-01-02",
					approvalStatus: "draft",
				} as DisasterRecordsFields),
			);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual(STALE_TOTALS);
			expect(await calculateTotals(dr, eventId)).toEqual(
				calculated("100", "200", "0"),
			);
		});

		it("API add linked to an event does not recalculate either", async () => {
			const result = await apiPost(apiAddAction, "add", [
				{
					disasterEventId: eventId,
					primaryDataSource: "Survey",
					originatorRecorderInst: "Agency",
					startDate: "2023-01-01",
					endDate: "2023-01-02",
				},
			]);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual(STALE_TOTALS);
		});
	});

	describe("DR update without a re-link", () => {
		let eventId: string;
		let recordId: string;

		beforeEach(async () => {
			eventId = await insertDisasterEvent(testIds.countryAccountId);
			recordId = await insertDisasterRecord(testIds.countryAccountId, eventId);
			await insertDamage(recordId, assetId, {
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
			});
			await insertDisruption(recordId, "25");
		});

		it("a field-only disasterRecordsUpdate recalculates the event: null -> 100/200/25/0", async () => {
			expect(await readEventTotals(eventId)).toEqual({
				repair: null,
				replacement: null,
				rehabilitation: null,
				recovery: null,
			});

			expect(await modelUpdate(recordId, { locationDesc: "Edited" })).toEqual({
				ok: true,
			});

			expect(await readEventTotals(eventId)).toEqual(
				totals("100", "200", "25"),
			);
		});

		it("a field-only API update recalculates the event too", async () => {
			const result = await apiPost(apiUpdateAction, "update", [
				{ id: recordId, locationDesc: "Edited by API" },
			]);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual(
				totals("100", "200", "25"),
			);
		});
	});

	describe("unlink and re-link (DEF-072)", () => {
		let oldEvent: string;
		let recordId: string;

		beforeEach(async () => {
			oldEvent = await insertDisasterEvent(testIds.countryAccountId, {
				repairCostsLocalCurrencyCalc: "100",
				replacementCostsLocalCurrencyCalc: "200",
				rehabilitationCostsLocalCurrencyCalc: "25",
				recoveryNeedsLocalCurrencyCalc: "0",
			});
			recordId = await insertDisasterRecord(testIds.countryAccountId, oldEvent);
			await insertDamage(recordId, assetId, {
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
			});
			await insertDisruption(recordId, "25");
		});

		it("unlinking with an empty event id leaves the old event's totals at 100/200/25/0 while the calculator gives 0 (current behaviour; DEF-072)", async () => {
			expect(await modelUpdate(recordId, { disasterEventId: "" })).toEqual({
				ok: true,
			});

			expect((await readDisasterRecord(recordId)).disasterEventId).toBeNull();
			expect(await readEventTotals(oldEvent)).toEqual(
				totals("100", "200", "25"),
			);
			expect(await calculateTotals(dr, oldEvent)).toEqual(
				calculated("0", "0", "0"),
			);
		});

		it("the API cannot unlink: null and an empty event id fail the uuid check and nothing changes", async () => {
			for (const disasterEventId of [null, ""]) {
				const result = await apiPost(apiUpdateAction, "update", [
					{ id: recordId, disasterEventId },
				]);

				expect(result).toMatchObject({
					ok: false,
					res: [
						{
							errors: {
								fields: { disasterEventId: [{ code: "invalid_type" }] },
							},
						},
					],
				});
			}
			expect((await readDisasterRecord(recordId)).disasterEventId).toBe(
				oldEvent,
			);
			expect(await readEventTotals(oldEvent)).toEqual(
				totals("100", "200", "25"),
			);
		});

		it("an API re-link recalculates the new event (999 -> 100/200/25/0) and leaves the old one stale (current behaviour; DEF-072)", async () => {
			const newEvent = await insertDisasterEvent(
				testIds.countryAccountId,
				STALE,
			);

			const result = await apiPost(apiUpdateAction, "update", [
				{ id: recordId, disasterEventId: newEvent },
			]);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(newEvent)).toEqual(
				totals("100", "200", "25"),
			);
			expect(await readEventTotals(oldEvent)).toEqual(
				totals("100", "200", "25"),
			);
			expect(await calculateTotals(dr, oldEvent)).toEqual(
				calculated("0", "0", "0"),
			);
		});
	});

	describe("DR delete (DEF-070)", () => {
		let eventId: string;
		let deletedRecord: string;

		beforeEach(async () => {
			eventId = await insertDisasterEvent(testIds.countryAccountId, {
				repairCostsLocalCurrencyCalc: "130",
				replacementCostsLocalCurrencyCalc: "240",
				rehabilitationCostsLocalCurrencyCalc: "25",
				recoveryNeedsLocalCurrencyCalc: "0",
			});
			deletedRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				eventId,
			);
			await insertDamage(deletedRecord, assetId, {
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
			});
			await insertDisruption(deletedRecord, "25");
			const kept = await insertDisasterRecord(
				testIds.countryAccountId,
				eventId,
			);
			await insertDamage(kept, assetId, {
				pdRepairCostTotal: "30",
				tdReplacementCostTotal: "40",
			});
		});

		it("the API delete leaves the event's totals at 130/240/25/0 while the calculator gives 30/40/0/0 (current behaviour; DEF-070)", async () => {
			const response = (await apiDeleteAction(
				buildApiArgs(
					`/en/api/disaster-record/delete/${deletedRecord}`,
					{ id: deletedRecord },
					secret,
					{ method: "DELETE" },
				),
			)) as Response;

			expect(response.status).toBe(200);
			expect(await readDisasterRecord(deletedRecord)).toBeUndefined();
			expect(await readEventTotals(eventId)).toEqual(
				totals("130", "240", "25"),
			);
			expect(await calculateTotals(dr, eventId)).toEqual(
				calculated("30", "40", "0"),
			);
		});

		it("deleteAllDataByDisasterRecordId (the web delete's model) leaves them stale too (current behaviour; DEF-070)", async () => {
			const result = await deleteAllDataByDisasterRecordId(
				createTestBackendContext(),
				deletedRecord,
				testIds.countryAccountId,
			);

			expect(result).toEqual({ ok: true });
			expect(await readEventTotals(eventId)).toEqual(
				totals("130", "240", "25"),
			);
		});
	});

	describe("disruption update", () => {
		let eventId: string;
		let recordId: string;
		let disruptionId: string;

		beforeEach(async () => {
			eventId = await insertDisasterEvent(testIds.countryAccountId, STALE);
			recordId = await insertDisasterRecord(testIds.countryAccountId, eventId);
			disruptionId = await insertDisruption(recordId, "25");
		});

		it("disruptionUpdateByIdAndCountryAccountsId (API path) recalculates: rehabilitation 40", async () => {
			const result = await inTx((tx) =>
				disruptionUpdateByIdAndCountryAccountsId(
					createTestBackendContext(),
					tx,
					disruptionId,
					testIds.countryAccountId,
					{ responseCost: "40" },
				),
			);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual(totals("0", "0", "40"));
		});

		it("disruptionUpdate (web form path) recalculates: rehabilitation 60", async () => {
			const result = await inTx((tx) =>
				disruptionUpdate(createTestBackendContext(), tx, disruptionId, {
					responseCost: "60",
				}),
			);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual(totals("0", "0", "60"));
		});

		it("moving a disruption to a record of another event recalculates both events", async () => {
			const otherEvent = await insertDisasterEvent(
				testIds.countryAccountId,
				STALE,
			);
			const otherRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				otherEvent,
			);

			const result = await inTx((tx) =>
				disruptionUpdateByIdAndCountryAccountsId(
					createTestBackendContext(),
					tx,
					disruptionId,
					testIds.countryAccountId,
					{ recordId: otherRecord },
				),
			);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual(totals("0", "0", "0"));
			expect(await readEventTotals(otherEvent)).toEqual(totals("0", "0", "25"));
		});
	});

	describe("what the calculator counts", () => {
		let eventId: string;

		beforeEach(async () => {
			eventId = await insertDisasterEvent(testIds.countryAccountId, STALE);
		});

		async function createDisruption(recordId: string, responseCost: string) {
			const result = await inTx((tx) =>
				disruptionCreate(
					createTestBackendContext(),
					tx,
					{
						recordId,
						sectorId: PRODUCTIVE_SECTOR_ID,
						responseCost,
						attachments: [],
					},
					testIds.countryAccountId,
				),
			);
			if (!result.ok) throw new Error("disruptionCreate fixture failed");
		}

		it("sums across records and counts a draft record (current behaviour; DEF-073): 130/240/25/0", async () => {
			const published = await insertDisasterRecord(
				testIds.countryAccountId,
				eventId,
				{ approvalStatus: "published" },
			);
			await insertDamage(published, assetId, {
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
			});
			const draft = await insertDisasterRecord(
				testIds.countryAccountId,
				eventId,
				{ approvalStatus: "draft" },
			);
			await insertDamage(draft, assetId, {
				pdRepairCostTotal: "30",
				tdReplacementCostTotal: "40",
			});

			await createDisruption(draft, "25");

			expect(await readEventTotals(eventId)).toEqual(
				totals("130", "240", "25"),
			);
		});

		it("counts a record of another tenant that points at the event: there is no tenant filter (current behaviour; the models refuse such a link)", async () => {
			await createTenant(otherTenant);
			const foreignAsset = await insertAsset(otherTenant.countryAccountId);
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				eventId,
			);
			await insertDamage(foreignRecord, foreignAsset, {
				pdRepairCostTotal: "70",
			});
			const ownRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				eventId,
			);

			await createDisruption(ownRecord, "5");

			expect(await readEventTotals(eventId)).toEqual(totals("70", "0", "5"));
		});

		it("a damage's totalRecovery counts only through a sector relation: without one, recovery is 0", async () => {
			const recordId = await insertDisasterRecord(
				testIds.countryAccountId,
				eventId,
			);
			await insertDamage(recordId, assetId, { totalRecovery: "50" });

			await createDisruption(recordId, "1");

			expect(await readEventTotals(eventId)).toEqual(
				totals("0", "0", "1", "0"),
			);
		});

		it("losses create, update and delete never recalculate, and the calculator ignores loss amounts", async () => {
			const recordId = await insertDisasterRecord(
				testIds.countryAccountId,
				eventId,
			);
			await insertDamage(recordId, assetId, { pdRepairCostTotal: "100" });
			const ctx = createTestBackendContext();
			const damagesOnly = calculated("100", "0", "0");

			const created = await inTx((tx) =>
				lossesCreate(
					ctx,
					tx,
					{
						recordId,
						sectorId: PRODUCTIVE_SECTOR_ID,
						sectorIsAgriculture: false,
						publicCostTotal: "500",
						privateCostTotal: "600",
						attachments: [],
					},
					testIds.countryAccountId,
				),
			);
			if (!created.ok) throw new Error("lossesCreate fixture failed");
			expect(await readEventTotals(eventId)).toEqual(STALE_TOTALS);
			expect(await calculateTotals(dr, eventId)).toEqual(damagesOnly);

			const updated = await inTx((tx) =>
				lossesUpdateByIdAndCountryAccountsId(
					ctx,
					tx,
					created.id,
					testIds.countryAccountId,
					{ publicCostTotal: "700" },
				),
			);
			expect(updated.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual(STALE_TOTALS);

			expect(
				await lossesDeleteById(created.id, testIds.countryAccountId),
			).toEqual({ ok: true });
			expect(await readEventTotals(eventId)).toEqual(STALE_TOTALS);
			expect(await calculateTotals(dr, eventId)).toEqual(damagesOnly);
		});
	});
});
