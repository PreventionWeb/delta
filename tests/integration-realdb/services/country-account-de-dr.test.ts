import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { eq, sql } from "drizzle-orm";
import {
	createTenant,
	deleteLookupRows,
	deleteRealAuthFixtures,
	eventRowExists,
	insertDisasterEvent,
	insertDisasterRecord,
	insertLookupRows,
	LookupIds,
} from "../routes/disaster-event/characterization-helpers";
import { dr } from "~/db.server";
import { CountryAccountService } from "~/services/countryAccountService";
import { countriesTable, COUNTRY_TYPE } from "~/drizzle/schema/countriesTable";
import { countryAccountsTable } from "~/drizzle/schema/countryAccountsTable";
import { disasterEventGeomTable } from "~/drizzle/schema/disasterEventGeomTable";
import { disasterEventResponseTable } from "~/drizzle/schema/disasterEventResponseTable";
import { disasterEventTable } from "~/drizzle/schema/disasterEventTable";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { disruptionTable } from "~/drizzle/schema/disruptionTable";

// 0f pins the DE/DR effects of CountryAccountService.clone and deleteInstance.
const source = { countryAccountId: randomUUID(), countryId: randomUUID() };
const other = { countryAccountId: randomUUID(), countryId: randomUUID() };
// Seeded by migration 20250813075915_populate_category_asset_and_sector_data.
const PRODUCTIVE_SECTOR_ID = "7d5c9d4f-2e3d-45a1-b8f7-9d31a5f4c82a";

type Seeded = { eventId: string; recordId: string };

async function seedTenantData(
	countryAccountId: string,
	lookups: LookupIds,
): Promise<Seeded> {
	const eventId = await insertDisasterEvent(countryAccountId, {
		nameNational: `DE of ${countryAccountId.slice(0, 8)}`,
	});
	await dr.insert(disasterEventResponseTable).values({
		disasterEventId: eventId,
		responseTypeId: lookups.responseTypeId,
		description: "Response",
	});
	await dr.insert(disasterEventGeomTable).values({
		disasterEventId: eventId,
		geom: sql`ST_SetSRID(ST_MakePoint(1, 2), 4326)`,
	});
	const recordId = await insertDisasterRecord(countryAccountId, eventId, {
		primaryDataSource: "Seeded",
	});
	await dr.insert(disruptionTable).values({
		recordId,
		sectorId: PRODUCTIVE_SECTOR_ID,
		responseCost: "25",
		attachments: [],
	});
	return { eventId, recordId };
}

async function eventsOf(countryAccountId: string) {
	return dr
		.select()
		.from(disasterEventTable)
		.where(eq(disasterEventTable.countryAccountsId, countryAccountId));
}

async function recordsOf(countryAccountId: string) {
	return dr
		.select()
		.from(disasterRecordsTable)
		.where(eq(disasterRecordsTable.countryAccountsId, countryAccountId));
}

async function counts(seeded: Seeded) {
	return {
		events: await dr.$count(
			disasterEventTable,
			eq(disasterEventTable.id, seeded.eventId),
		),
		responses: await dr.$count(
			disasterEventResponseTable,
			eq(disasterEventResponseTable.disasterEventId, seeded.eventId),
		),
		geoms: await dr.$count(
			disasterEventGeomTable,
			eq(disasterEventGeomTable.disasterEventId, seeded.eventId),
		),
		records: await dr.$count(
			disasterRecordsTable,
			eq(disasterRecordsTable.id, seeded.recordId),
		),
		disruptions: await dr.$count(
			disruptionTable,
			eq(disruptionTable.recordId, seeded.recordId),
		),
	};
}

const FULL = { events: 1, responses: 1, geoms: 1, records: 1, disruptions: 1 };

describe("CountryAccountService DE/DR effects (0f)", () => {
	let lookups: LookupIds;
	let sourceData: Seeded;
	let otherData: Seeded;
	let cloneId: string | null;
	let leftoverEventIds: string[];

	beforeEach(async () => {
		cloneId = null;
		leftoverEventIds = [];
		await createTenant(source);
		await createTenant(other);
		await dr
			.update(countriesTable)
			.set({ type: COUNTRY_TYPE.FICTIONAL })
			.where(eq(countriesTable.id, source.countryId));
		lookups = await insertLookupRows();
		sourceData = await seedTenantData(source.countryAccountId, lookups);
		otherData = await seedTenantData(other.countryAccountId, lookups);
	});

	afterEach(async () => {
		if (cloneId) {
			const cloned = await eventsOf(cloneId);
			leftoverEventIds.push(...cloned.map((row) => row.id));
			await dr
				.update(disasterRecordsTable)
				.set({ disasterEventId: null })
				.where(eq(disasterRecordsTable.countryAccountsId, cloneId));
			await CountryAccountService.deleteInstance(cloneId);
		}
		await deleteRealAuthFixtures([source, other], null, leftoverEventIds);
		await deleteLookupRows(lookups);
	});

	describe("clone", () => {
		it("copies the events and records to a new tenant with new ids, keeping the record-to-event link", async () => {
			const result = await CountryAccountService.clone(
				source.countryAccountId,
				"Clone",
			);
			cloneId = result.newCountryAccount.id;

			const [clonedEvent] = await eventsOf(cloneId);
			const [clonedRecord] = await recordsOf(cloneId);
			expect(clonedEvent.id).not.toBe(sourceData.eventId);
			expect(clonedEvent.nameNational).toBe(
				`DE of ${source.countryAccountId.slice(0, 8)}`,
			);
			expect(await eventRowExists(clonedEvent.id)).toBe(true);
			expect(clonedRecord.id).not.toBe(sourceData.recordId);
			expect(clonedRecord.disasterEventId).toBe(clonedEvent.id);
			expect(
				await dr.$count(
					disruptionTable,
					eq(disruptionTable.recordId, clonedRecord.id),
				),
			).toBe(1);
		});

		it("does not copy the event's responses or geometry (current behaviour)", async () => {
			const result = await CountryAccountService.clone(
				source.countryAccountId,
				"Clone",
			);
			cloneId = result.newCountryAccount.id;

			const [clonedEvent] = await eventsOf(cloneId);
			expect(
				await dr.$count(
					disasterEventResponseTable,
					eq(disasterEventResponseTable.disasterEventId, clonedEvent.id),
				),
			).toBe(0);
			expect(
				await dr.$count(
					disasterEventGeomTable,
					eq(disasterEventGeomTable.disasterEventId, clonedEvent.id),
				),
			).toBe(0);
		});

		it("leaves the source and other tenants unchanged", async () => {
			const result = await CountryAccountService.clone(
				source.countryAccountId,
				"Clone",
			);
			cloneId = result.newCountryAccount.id;

			expect(await counts(sourceData)).toEqual(FULL);
			expect(await counts(otherData)).toEqual(FULL);
			expect(await eventsOf(other.countryAccountId)).toHaveLength(1);
		});

		it("refuses a real (non-fictional) country account", async () => {
			await expect(
				CountryAccountService.clone(other.countryAccountId, "Clone"),
			).rejects.toMatchObject({
				errors: ["Only fictional country accounts can be cloned"],
			});
			expect(await eventsOf(other.countryAccountId)).toHaveLength(1);
		});
	});

	describe("deleteInstance", () => {
		it("removes the tenant's events, responses, geometry, records and disruptions but keeps the shared event rows (current behaviour)", async () => {
			await CountryAccountService.deleteInstance(source.countryAccountId);
			leftoverEventIds.push(sourceData.eventId);

			expect(await counts(sourceData)).toEqual({
				events: 0,
				responses: 0,
				geoms: 0,
				records: 0,
				disruptions: 0,
			});
			expect(await eventRowExists(sourceData.eventId)).toBe(true);
			expect(
				await dr.$count(
					countryAccountsTable,
					eq(countryAccountsTable.id, source.countryAccountId),
				),
			).toBe(0);
			expect(await counts(otherData)).toEqual(FULL);
		});

		it("fails and rolls back when another tenant's record links to one of its events", async () => {
			await dr
				.update(disasterRecordsTable)
				.set({ disasterEventId: sourceData.eventId })
				.where(eq(disasterRecordsTable.id, otherData.recordId));

			await expect(
				CountryAccountService.deleteInstance(source.countryAccountId),
			).rejects.toMatchObject({
				cause: expect.objectContaining({ code: "23503" }),
			});

			expect(await counts(sourceData)).toEqual(FULL);
			await dr
				.update(disasterRecordsTable)
				.set({ disasterEventId: otherData.eventId })
				.where(eq(disasterRecordsTable.id, otherData.recordId));
		});
	});
});
