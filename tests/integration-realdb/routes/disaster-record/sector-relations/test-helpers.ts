import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import { ActionFunctionArgs, RouterContextProvider } from "react-router";
import { dr } from "~/db.server";
import { assetTable } from "~/drizzle/schema/assetTable";
import { damagesTable } from "~/drizzle/schema/damagesTable";
import { disasterEventTable } from "~/drizzle/schema/disasterEventTable";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { disruptionTable } from "~/drizzle/schema/disruptionTable";
import { eventTable } from "~/drizzle/schema/eventTable";
import { sectorDisasterRecordsRelationTable } from "~/drizzle/schema/sectorDisasterRecordsRelationTable";
import { TEST_BASE_URL } from "../../../test-helpers";

// Seeded by migration 20250813075915_populate_category_asset_and_sector_data.
export const PRODUCTIVE_SECTOR_ID = "7d5c9d4f-2e3d-45a1-b8f7-9d31a5f4c82a";
export const AGRICULTURE_SECTOR_ID = "8cf24ec3-3567-4c40-a5fd-bff9e9a27d87";

type ApprovalStatus = NonNullable<
	(typeof disasterRecordsTable.$inferInsert)["approvalStatus"]
>;

export type EventTotals = {
	repair: string | null;
	replacement: string | null;
	rehabilitation: string | null;
	recovery: string | null;
};

export async function createDisasterEvent(
	countryAccountId: string,
): Promise<string> {
	const id = randomUUID();
	await dr.insert(eventTable).values({
		id,
		name: "Cost totals test event",
		description: "Cost totals test event",
	});
	await dr.insert(disasterEventTable).values({
		id,
		countryAccountsId: countryAccountId,
		nameNational: "Cost totals test event",
		startDate: "2023-01-01",
		endDate: "2023-01-02",
		approvalStatus: "draft",
	});
	return id;
}

export async function createDisasterRecord(
	countryAccountId: string,
	options: {
		disasterEventId?: string | null;
		approvalStatus?: ApprovalStatus;
	} = {},
): Promise<string> {
	const [row] = await dr
		.insert(disasterRecordsTable)
		.values({
			countryAccountsId: countryAccountId,
			disasterEventId: options.disasterEventId ?? null,
			approvalStatus: options.approvalStatus ?? "draft",
			startDate: "2023-01-01",
			endDate: "2023-01-02",
		})
		.returning({ id: disasterRecordsTable.id });
	return row.id;
}

export async function createAsset(
	countryAccountId: string,
	sectorId: string,
): Promise<string> {
	const [row] = await dr
		.insert(assetTable)
		.values({
			sectorIds: sectorId,
			isBuiltIn: false,
			customName: "Sector relation test asset",
			countryAccountsId: countryAccountId,
		})
		.returning({ id: assetTable.id });
	return row.id;
}

export async function insertSectorRelation(values: {
	disasterRecordId: string;
	sectorId: string;
	damageRecoveryCost?: string | null;
}): Promise<string> {
	const [row] = await dr
		.insert(sectorDisasterRecordsRelationTable)
		.values({
			disasterRecordId: values.disasterRecordId,
			sectorId: values.sectorId,
			withDamage: true,
			damageRecoveryCost: values.damageRecoveryCost ?? null,
		})
		.returning({ id: sectorDisasterRecordsRelationTable.id });
	return row.id;
}

// Direct insert: bypasses the model, so no totals recalculation runs.
export async function insertDamage(values: {
	recordId: string;
	sectorId: string;
	assetId: string;
	pdRepairCostTotal?: string;
	tdReplacementCostTotal?: string;
	totalRecovery?: string;
}): Promise<string> {
	const [row] = await dr
		.insert(damagesTable)
		.values({ ...values, attachments: [] })
		.returning({ id: damagesTable.id });
	return row.id;
}

// Direct insert: bypasses the model, so no totals recalculation runs.
export async function insertDisruption(values: {
	recordId: string;
	sectorId: string;
	responseCost?: string;
}): Promise<string> {
	const [row] = await dr
		.insert(disruptionTable)
		.values({ ...values, attachments: [] })
		.returning({ id: disruptionTable.id });
	return row.id;
}

export async function readEventTotals(
	disasterEventId: string,
): Promise<EventTotals> {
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

export async function sectorRelationExists(id: string): Promise<boolean> {
	const rows = await dr
		.select({ id: sectorDisasterRecordsRelationTable.id })
		.from(sectorDisasterRecordsRelationTable)
		.where(eq(sectorDisasterRecordsRelationTable.id, id));
	return rows.length === 1;
}

// Must run before cleanupTestUser: the relation FK to disaster_records has no cascade.
export async function deleteSectorRelationsByCountryAccount(
	countryAccountId: string,
) {
	const records = dr
		.select({ id: disasterRecordsTable.id })
		.from(disasterRecordsTable)
		.where(eq(disasterRecordsTable.countryAccountsId, countryAccountId));
	await dr
		.delete(sectorDisasterRecordsRelationTable)
		.where(
			inArray(sectorDisasterRecordsRelationTable.disasterRecordId, records),
		);
}

// Must run after the records are gone: disaster_records.disaster_event_id has no cascade.
export async function deleteDisasterEvents(ids: string[]) {
	if (ids.length === 0) return;
	await dr
		.delete(disasterEventTable)
		.where(inArray(disasterEventTable.id, ids));
	await dr.delete(eventTable).where(inArray(eventTable.id, ids));
}

export function buildPostArgs(
	path: string,
	params: Record<string, string>,
	body?: URLSearchParams,
): ActionFunctionArgs {
	const url = `${TEST_BASE_URL}${path}`;
	return {
		request: new Request(url, {
			method: "POST",
			body,
			headers: body
				? { "Content-Type": "application/x-www-form-urlencoded" }
				: undefined,
		}),
		url: new URL(url),
		pattern: path,
		params: { lang: "en", ...params },
		context: new RouterContextProvider(),
	};
}
