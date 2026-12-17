import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
} from "../../test-helpers";
import {
	PRODUCTIVE_SECTOR_ID,
	buildPostArgs,
	createAsset,
	createDisasterEvent,
	createDisasterRecord,
	deleteDisasterEvents,
	deleteSectorRelationsByCountryAccount,
	insertDamage,
	insertSectorRelation,
	readEventTotals,
} from "./sector-relations/test-helpers";
import { dr } from "~/db.server";
import { createTestBackendContext } from "~/backend.server/context";
import { calculateTotals } from "~/backend.server/models/analytics/disaster-events-cost-calculator";
import {
	disRecSectorsCreate,
	disRecSectorsUpdateByIdAndCountryAccountsId,
} from "~/backend.server/models/disaster_record__sectors";
import {
	damagesCreate,
	damagesDeleteById,
	damagesUpdateByIdAndCountryAccountsId,
} from "~/backend.server/models/damages";
import {
	disruptionCreate,
	disruptionDeleteById,
} from "~/backend.server/models/disruption";
import { action as sectorFormAction } from "~/routes/$lang+/disaster-record+/edit-sec.$disRecId+/_index";

// Pins disaster event *_calc totals; the sector-relation delete trigger is in sector-relations/delete.test.ts.

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-cost-totals@");

setupSessionMocks();

const NOT_YET_CALCULATED = {
	repair: null,
	replacement: null,
	rehabilitation: null,
	recovery: null,
};

function postSectorForm(recordId: string, fields: Record<string, string>) {
	return sectorFormAction(
		buildPostArgs(
			`/en/disaster-record/edit-sec/${recordId}`,
			{ disRecId: recordId },
			new URLSearchParams(fields),
		),
	);
}

describe("disaster event cost totals (*_calc) recalculation triggers", () => {
	let eventId: string;
	let recordId: string;
	let assetId: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		await mockSessionValues(testIds);
		await createTestUser(testIds);
		eventId = await createDisasterEvent(testIds.countryAccountId);
		recordId = await createDisasterRecord(testIds.countryAccountId, {
			disasterEventId: eventId,
		});
		assetId = await createAsset(testIds.countryAccountId, PRODUCTIVE_SECTOR_ID);
	});

	afterEach(async () => {
		await deleteSectorRelationsByCountryAccount(testIds.countryAccountId);
		await cleanupTestUser(testIds);
		await deleteDisasterEvents([eventId]);
	});

	describe("sector relation, web form (edit-sec.$disRecId+/_index.tsx, upsertRecord)", () => {
		it("recalculates totals after create, with recovery falling back to the sector's damages totalRecovery", async () => {
			await insertDamage({
				recordId,
				sectorId: PRODUCTIVE_SECTOR_ID,
				assetId,
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
				totalRecovery: "50",
			});
			expect(await readEventTotals(eventId)).toEqual(NOT_YET_CALCULATED);

			const response = await postSectorForm(recordId, {
				sectorId: PRODUCTIVE_SECTOR_ID,
				with_damage: "on",
			});

			expect(response).toBeInstanceOf(Response);
			expect((response as Response).status).toBe(302);
			expect(await readEventTotals(eventId)).toEqual({
				repair: "100",
				replacement: "200",
				rehabilitation: "0",
				recovery: "50",
			});
		});

		it("recalculates totals after update, with the relation's damage_recovery_cost overriding the damages fallback", async () => {
			const relationId = await insertSectorRelation({
				disasterRecordId: recordId,
				sectorId: PRODUCTIVE_SECTOR_ID,
			});
			await insertDamage({
				recordId,
				sectorId: PRODUCTIVE_SECTOR_ID,
				assetId,
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
				totalRecovery: "50",
			});

			const response = await postSectorForm(recordId, {
				id: relationId,
				sectorId: PRODUCTIVE_SECTOR_ID,
				with_damage: "on",
				damage_recovery_cost: "300",
				damage_recovery_cost_currency: "USD",
			});

			expect(response).toBeInstanceOf(Response);
			expect((response as Response).status).toBe(302);
			expect(await readEventTotals(eventId)).toEqual({
				repair: "100",
				replacement: "200",
				rehabilitation: "0",
				recovery: "300",
			});
		});
	});

	describe("sector relation, model (API add/update/upsert path)", () => {
		it("recalculates totals after disRecSectorsCreate", async () => {
			await insertDamage({
				recordId,
				sectorId: PRODUCTIVE_SECTOR_ID,
				assetId,
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
				totalRecovery: "50",
			});
			const ctx = createTestBackendContext();

			const result = await dr.transaction((tx) =>
				disRecSectorsCreate(
					ctx,
					tx,
					{
						apiImportId: null,
						sectorId: PRODUCTIVE_SECTOR_ID,
						disasterRecordId: recordId,
						withDamage: true,
						damageCost: null,
						damageCostCurrency: null,
						damageRecoveryCost: null,
						damageRecoveryCostCurrency: null,
						withDisruption: false,
						withLosses: false,
						lossesCost: null,
						lossesCostCurrency: null,
					},
					testIds.countryAccountId,
				),
			);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual({
				repair: "100",
				replacement: "200",
				rehabilitation: "0",
				recovery: "50",
			});
		});

		it("recalculates totals after disRecSectorsUpdateByIdAndCountryAccountsId", async () => {
			const relationId = await insertSectorRelation({
				disasterRecordId: recordId,
				sectorId: PRODUCTIVE_SECTOR_ID,
			});
			await insertDamage({
				recordId,
				sectorId: PRODUCTIVE_SECTOR_ID,
				assetId,
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
				totalRecovery: "50",
			});
			const ctx = createTestBackendContext();

			const result = await dr.transaction((tx) =>
				disRecSectorsUpdateByIdAndCountryAccountsId(
					ctx,
					tx,
					relationId,
					testIds.countryAccountId,
					{
						withDamage: true,
						damageRecoveryCost: "300",
						damageRecoveryCostCurrency: "USD",
					},
				),
			);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual({
				repair: "100",
				replacement: "200",
				rehabilitation: "0",
				recovery: "300",
			});
		});
	});

	describe("damages and disruption, model", () => {
		it("recalculates totals after damagesCreate", async () => {
			await insertSectorRelation({
				disasterRecordId: recordId,
				sectorId: PRODUCTIVE_SECTOR_ID,
			});
			const ctx = createTestBackendContext();

			const result = await dr.transaction((tx) =>
				damagesCreate(
					ctx,
					tx,
					{
						recordId,
						sectorId: PRODUCTIVE_SECTOR_ID,
						assetId,
						pdRepairCostTotal: "100",
						tdReplacementCostTotal: "200",
						totalRecovery: "50",
						attachments: [],
					},
					testIds.countryAccountId,
				),
			);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual({
				repair: "100",
				replacement: "200",
				rehabilitation: "0",
				recovery: "50",
			});
		});

		it("recalculates totals after damagesUpdateByIdAndCountryAccountsId", async () => {
			await insertSectorRelation({
				disasterRecordId: recordId,
				sectorId: PRODUCTIVE_SECTOR_ID,
			});
			const damageId = await insertDamage({
				recordId,
				sectorId: PRODUCTIVE_SECTOR_ID,
				assetId,
				pdRepairCostTotal: "100",
				tdReplacementCostTotal: "200",
				totalRecovery: "50",
			});
			const ctx = createTestBackendContext();

			const result = await dr.transaction((tx) =>
				damagesUpdateByIdAndCountryAccountsId(
					ctx,
					tx,
					damageId,
					testIds.countryAccountId,
					{ pdRepairCostTotal: "150", totalRecovery: "80" },
				),
			);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual({
				repair: "150",
				replacement: "200",
				rehabilitation: "0",
				recovery: "80",
			});
		});

		it("recalculates the rehabilitation total from disruption responseCost after disruptionCreate", async () => {
			const ctx = createTestBackendContext();

			const result = await dr.transaction((tx) =>
				disruptionCreate(
					ctx,
					tx,
					{
						recordId,
						sectorId: PRODUCTIVE_SECTOR_ID,
						responseCost: "25",
						attachments: [],
					},
					testIds.countryAccountId,
				),
			);

			expect(result.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual({
				repair: "0",
				replacement: "0",
				rehabilitation: "25",
				recovery: "0",
			});
		});

		it("leaves totals stale after damagesDeleteById (current behaviour, DEF-071)", async () => {
			const ctx = createTestBackendContext();
			const created = await dr.transaction(async (tx) => {
				const first = await damagesCreate(
					ctx,
					tx,
					{
						recordId,
						sectorId: PRODUCTIVE_SECTOR_ID,
						assetId,
						pdRepairCostTotal: "100",
						tdReplacementCostTotal: "200",
						attachments: [],
					},
					testIds.countryAccountId,
				);
				const second = await damagesCreate(
					ctx,
					tx,
					{
						recordId,
						sectorId: PRODUCTIVE_SECTOR_ID,
						assetId,
						pdRepairCostTotal: "30",
						tdReplacementCostTotal: "40",
						attachments: [],
					},
					testIds.countryAccountId,
				);
				return { first, second };
			});
			if (!created.first.ok || !created.second.ok) {
				throw new Error("damagesCreate fixture failed");
			}
			const stale = {
				repair: "130",
				replacement: "240",
				rehabilitation: "0",
				recovery: "0",
			};
			expect(await readEventTotals(eventId)).toEqual(stale);

			const deleted = await damagesDeleteById(
				created.first.id,
				testIds.countryAccountId,
			);

			expect(deleted.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual(stale);
			expect(await calculateTotals(dr, eventId)).toEqual({
				repairCost: "30",
				replacementCost: "40",
				rehabilitationCost: "0",
				recoveryCost: "0",
			});
		});

		it("leaves totals stale after disruptionDeleteById (current behaviour, DEF-071)", async () => {
			const ctx = createTestBackendContext();
			const created = await dr.transaction((tx) =>
				disruptionCreate(
					ctx,
					tx,
					{
						recordId,
						sectorId: PRODUCTIVE_SECTOR_ID,
						responseCost: "25",
						attachments: [],
					},
					testIds.countryAccountId,
				),
			);
			if (!created.ok) {
				throw new Error("disruptionCreate fixture failed");
			}
			const stale = {
				repair: "0",
				replacement: "0",
				rehabilitation: "25",
				recovery: "0",
			};
			expect(await readEventTotals(eventId)).toEqual(stale);

			const deleted = await disruptionDeleteById(
				created.id,
				testIds.countryAccountId,
			);

			expect(deleted.ok).toBe(true);
			expect(await readEventTotals(eventId)).toEqual(stale);
			expect(await calculateTotals(dr, eventId)).toEqual({
				repairCost: "0",
				replacementCost: "0",
				rehabilitationCost: "0",
				recoveryCost: "0",
			});
		});
	});
});
