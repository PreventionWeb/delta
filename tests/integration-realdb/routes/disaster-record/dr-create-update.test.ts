import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import {
	createTenant,
	deleteHipTriplet,
	deleteRealAuthFixtures,
	HipTriplet,
	insertDisasterEvent,
	insertDisasterRecord,
	insertHipTriplet,
	readDisasterRecord,
} from "../disaster-event/characterization-helpers";
import { dr } from "~/db.server";
import { createTestBackendContext } from "~/backend.server/context";
import {
	disasterRecordsCreate,
	disasterRecordsUpdate,
	DisasterRecordsFields,
} from "~/backend.server/models/disaster_record";
import { disasterEventTable } from "~/drizzle/schema/disasterEventTable";

// 0c pins: DR create/update in models/disaster_record.ts (current behaviour).

const tenant = { countryAccountId: randomUUID(), countryId: randomUUID() };
const other = { countryAccountId: randomUUID(), countryId: randomUUID() };

function create(fields: Partial<DisasterRecordsFields>) {
	return dr.transaction((tx) =>
		disasterRecordsCreate(
			createTestBackendContext(),
			tx,
			// The model only reads the fields it is given.
			fields as DisasterRecordsFields,
		),
	);
}

function update(id: string, fields: Partial<DisasterRecordsFields>) {
	return dr.transaction((tx) =>
		disasterRecordsUpdate(
			createTestBackendContext(),
			tx,
			id,
			fields,
			tenant.countryAccountId,
		),
	);
}

function base(): Partial<DisasterRecordsFields> {
	return {
		countryAccountsId: tenant.countryAccountId,
		startDate: "2023-01-01",
		endDate: "2023-01-02",
		approvalStatus: "draft",
	};
}

async function readRepairTotal(disasterEventId: string) {
	const [row] = await dr
		.select({ repair: disasterEventTable.repairCostsLocalCurrencyCalc })
		.from(disasterEventTable)
		.where(eq(disasterEventTable.id, disasterEventId));
	return row.repair;
}

describe("DR model create/update", () => {
	let hip: HipTriplet;
	let otherCreated: boolean;

	beforeEach(async () => {
		otherCreated = false;
		await createTenant(tenant);
		hip = await insertHipTriplet();
	});

	afterEach(async () => {
		await deleteRealAuthFixtures(
			otherCreated ? [tenant, other] : [tenant],
			null,
		);
		await deleteHipTriplet(hip);
	});

	async function foreignEvent() {
		await createTenant(other);
		otherCreated = true;
		return insertDisasterEvent(other.countryAccountId);
	}

	describe("disasterRecordsCreate", () => {
		it("requires both date keys when one date is set", async () => {
			const fields = base();
			delete fields.endDate;

			const result = await create(fields);

			expect(result).toEqual({
				ok: false,
				errors: {
					fields: {
						endDate: ["Field is required. Otherwise set the value to null."],
					},
				},
			});
		});

		it("rejects a startDate after the endDate", async () => {
			const result = await create({
				...base(),
				startDate: "2023-02-01",
				endDate: "2023-01-01",
			});

			expect(result).toMatchObject({
				ok: false,
				errors: { fields: { startDate: ["Field start must be before end."] } },
			});
		});

		it("requires all three HIP keys when any HIP field is set", async () => {
			const result = await create({ ...base(), hipTypeId: hip.typeId });

			expect(result).toMatchObject({ ok: false });
			if (result.ok) return;
			expect(Object.keys(result.errors.fields ?? {}).sort()).toEqual([
				"hipClusterId",
				"hipHazardId",
			]);
		});

		it("rejects an unknown hipHazardId", async () => {
			const result = await create({
				...base(),
				hipTypeId: hip.typeId,
				hipClusterId: hip.clusterId,
				hipHazardId: "de-char-unknown-hazard",
			});

			expect(result).toMatchObject({
				ok: false,
				errors: {
					fields: { hipHazardId: ["Invalid value de-char-unknown-hazard."] },
				},
			});
		});

		it("rejects a cluster and type that do not match the hazard's (HIP lookup)", async () => {
			const result = await create({
				...base(),
				hipTypeId: "de-char-wrong-type",
				hipClusterId: "de-char-wrong-cluster",
				hipHazardId: hip.hazardId,
			});

			expect(result).toMatchObject({
				ok: false,
				errors: {
					fields: {
						hipClusterId: ["Invalid value de-char-wrong-cluster."],
						hipTypeId: ["Invalid value de-char-wrong-type."],
					},
				},
			});
		});

		it("accepts a matching HIP triplet", async () => {
			const result = await create({
				...base(),
				hipTypeId: hip.typeId,
				hipClusterId: hip.clusterId,
				hipHazardId: hip.hazardId,
			});

			if (!result.ok) throw new Error("expected ok:true");
			expect((await readDisasterRecord(result.id)).hipHazardId).toBe(
				hip.hazardId,
			);
		});

		it("requires countryAccountsId", async () => {
			const fields = base();
			delete fields.countryAccountsId;

			expect(await create(fields)).toEqual({
				ok: false,
				errors: { fields: {}, form: ["Missing country account id"] },
			});
		});

		it("refuses another tenant's disasterEventId", async () => {
			const foreignId = await foreignEvent();

			expect(await create({ ...base(), disasterEventId: foreignId })).toEqual({
				ok: false,
				errors: {
					fields: {},
					form: [
						"Cannot create disaster record with disaster event from other country instances of DELTA",
					],
				},
			});
		});

		it("links an own disasterEventId", async () => {
			const eventId = await insertDisasterEvent(tenant.countryAccountId);

			const result = await create({ ...base(), disasterEventId: eventId });

			if (!result.ok) throw new Error("expected ok:true");
			expect((await readDisasterRecord(result.id)).disasterEventId).toBe(
				eventId,
			);
		});
	});

	describe("disasterRecordsUpdate", () => {
		it("returns not found for another tenant's record and leaves it unchanged", async () => {
			await createTenant(other);
			otherCreated = true;
			const foreignRecord = await insertDisasterRecord(
				other.countryAccountId,
				null,
				{ locationDesc: "foreign" },
			);

			expect(await update(foreignRecord, { locationDesc: "hijacked" })).toEqual(
				{
					ok: false,
					errors: {
						fields: {},
						form: [
							"Record not found or you don't have permission to update it",
						],
					},
				},
			);
			expect((await readDisasterRecord(foreignRecord)).locationDesc).toBe(
				"foreign",
			);
		});

		it("refuses another tenant's disasterEventId", async () => {
			const recordId = await insertDisasterRecord(
				tenant.countryAccountId,
				null,
			);
			const foreignId = await foreignEvent();

			expect(await update(recordId, { disasterEventId: foreignId })).toEqual({
				ok: false,
				errors: {
					fields: {},
					form: [
						"Cannot update disaster record with disaster event from other country instances of DELTA",
					],
				},
			});
			expect((await readDisasterRecord(recordId)).disasterEventId).toBeNull();
		});

		it("an empty-string disasterEventId unlinks the record", async () => {
			const eventId = await insertDisasterEvent(tenant.countryAccountId);
			const recordId = await insertDisasterRecord(
				tenant.countryAccountId,
				eventId,
			);

			expect(await update(recordId, { disasterEventId: "" })).toEqual({
				ok: true,
			});
			expect((await readDisasterRecord(recordId)).disasterEventId).toBeNull();
		});

		it("moving to another event recalculates only the new event's totals; the old one stays stale (DEF-072, current behaviour)", async () => {
			const oldEvent = await insertDisasterEvent(tenant.countryAccountId, {
				repairCostsLocalCurrencyCalc: "999",
			});
			const newEvent = await insertDisasterEvent(tenant.countryAccountId, {
				repairCostsLocalCurrencyCalc: "999",
			});
			const recordId = await insertDisasterRecord(
				tenant.countryAccountId,
				oldEvent,
			);

			await update(recordId, { disasterEventId: newEvent });

			expect(await readRepairTotal(oldEvent)).toBe("999");
			expect(await readRepairTotal(newEvent)).toBe("0");
		});
	});
});
