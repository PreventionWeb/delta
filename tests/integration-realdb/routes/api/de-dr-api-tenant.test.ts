import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { eq, sql } from "drizzle-orm";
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
	readDisasterEvent,
	readDisasterRecord,
} from "../disaster-event/characterization-helpers";
import { dr } from "~/db.server";
import { auditLogsTable } from "~/drizzle/schema/auditLogsTable";
import { disasterEventGeomTable } from "~/drizzle/schema/disasterEventGeomTable";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { action as drAdd } from "~/routes/$lang+/api+/disaster-record+/add";
import { action as drUpdate } from "~/routes/$lang+/api+/disaster-record+/update";
import { action as drUpsert } from "~/routes/$lang+/api+/disaster-record+/upsert";
import { action as drDelete } from "~/routes/$lang+/api+/disaster-record+/delete.$id";
import { loader as drList } from "~/routes/$lang+/api+/disaster-record+/list";
import { action as deUpdate } from "~/routes/$lang+/api+/disaster-event+/update";
import { action as deUpsert } from "~/routes/$lang+/api+/disaster-event+/upsert";
import { loader as deList } from "~/routes/$lang+/api+/disaster-event+/list";

// Real X-Auth keys and real logAudit: no mocks in this file.
const testIds = newRealAuthIds("de-dr-api");
const otherTenant = { countryAccountId: randomUUID(), countryId: randomUUID() };

type ListBody = {
	data: {
		items: { id: string }[];
		pagination: { totalItems: number | string };
	};
};

async function geomCount(disasterEventId: string) {
	return dr.$count(
		disasterEventGeomTable,
		eq(disasterEventGeomTable.disasterEventId, disasterEventId),
	);
}

async function insertGeom(disasterEventId: string) {
	await dr.insert(disasterEventGeomTable).values({
		disasterEventId,
		geom: sql`ST_SetSRID(ST_MakePoint(1, 2), 4326)`,
	});
}

describe("DE / DR JSON API, tenant behaviour (0f)", () => {
	let secret: string;

	async function post(
		action: typeof drAdd,
		path: string,
		json: unknown,
	): Promise<{ ok: boolean; res: Record<string, unknown>[] }> {
		const response = (await action(
			buildApiArgs(path, {}, secret, { method: "POST", json }),
		)) as Response;
		return response.json();
	}

	async function list(loader: typeof drList, path: string) {
		const response = (await loader(
			buildApiArgs(path, {}, secret, { method: "GET" }),
		)) as Response;
		return (await response.json()) as ListBody;
	}

	beforeEach(async () => {
		await createTenantWithUser(testIds, "admin");
		await createTenant(otherTenant);
		secret = await createApiKey(testIds.countryAccountId, testIds.userId);
	});

	afterEach(async () => {
		await dr
			.delete(auditLogsTable)
			.where(eq(auditLogsTable.userId, testIds.userId));
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	describe("DR", () => {
		it("add takes the tenant from the key, not the body, and refuses another tenant's event", async () => {
			const foreignEvent = await insertDisasterEvent(
				otherTenant.countryAccountId,
			);

			const created = await post(drAdd, "/en/api/disaster-record/add", [
				{
					primaryDataSource: "API",
					originatorRecorderInst: "Agency",
					countryAccountsId: otherTenant.countryAccountId,
				},
			]);
			const refused = await post(drAdd, "/en/api/disaster-record/add", [
				{
					primaryDataSource: "API",
					originatorRecorderInst: "Agency",
					disasterEventId: foreignEvent,
				},
			]);

			expect(created.ok).toBe(true);
			const id = created.res[0].id as string;
			expect((await readDisasterRecord(id)).countryAccountsId).toBe(
				testIds.countryAccountId,
			);
			expect(refused.ok).toBe(false);
			expect(
				await dr.$count(
					disasterRecordsTable,
					eq(disasterRecordsTable.disasterEventId, foreignEvent),
				),
			).toBe(0);
		});

		it("update refuses another tenant's record and leaves it unchanged", async () => {
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
				{ primaryDataSource: "Foreign" },
			);

			const result = await post(drUpdate, "/en/api/disaster-record/update", [
				{ id: foreignRecord, primaryDataSource: "Hijacked" },
			]);

			expect(result.ok).toBe(false);
			expect((await readDisasterRecord(foreignRecord)).primaryDataSource).toBe(
				"Foreign",
			);
		});

		it("upsert matches the import id within the key's tenant only", async () => {
			const importId = `api-dr-${randomUUID()}`;
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
				{ apiImportId: importId, primaryDataSource: "Foreign" },
			);
			const item = (primaryDataSource: string) => ({
				apiImportId: importId,
				primaryDataSource,
				originatorRecorderInst: "Agency",
			});

			const first = await post(drUpsert, "/en/api/disaster-record/upsert", [
				item("Own created"),
			]);
			const second = await post(drUpsert, "/en/api/disaster-record/upsert", [
				item("Own updated"),
			]);

			expect(first.res[0]).toMatchObject({ ok: true, status: "create" });
			expect(second.res[0]).toMatchObject({
				ok: true,
				status: "update",
				id: first.res[0].id,
			});
			expect(
				(await readDisasterRecord(first.res[0].id as string)).primaryDataSource,
			).toBe("Own updated");
			expect((await readDisasterRecord(foreignRecord)).primaryDataSource).toBe(
				"Foreign",
			);
		});

		it("delete of another tenant's record is 404 and the record stays", async () => {
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);

			await expect(
				drDelete(
					buildApiArgs(
						`/en/api/disaster-record/delete/${foreignRecord}`,
						{ id: foreignRecord },
						secret,
						{ method: "DELETE" },
					),
				),
			).rejects.toMatchObject({ status: 404 });
			expect(await readDisasterRecord(foreignRecord)).toBeDefined();
		});

		it("list returns only the key's tenant's records", async () => {
			const own = await insertDisasterRecord(testIds.countryAccountId, null);
			const foreign = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);

			const body = await list(drList, "/en/api/disaster-record/list");

			const ids = body.data.items.map((item) => item.id);
			expect(ids).toEqual([own]);
			expect(ids).not.toContain(foreign);
			expect(Number(body.data.pagination.totalItems)).toBe(1);
		});
	});

	describe("DE (carried from 0a)", () => {
		it("list returns only the key's tenant's events", async () => {
			const own = await insertDisasterEvent(testIds.countryAccountId);
			const foreign = await insertDisasterEvent(otherTenant.countryAccountId);

			const body = await list(deList, "/en/api/disaster-event/list");

			const ids = body.data.items.map((item) => item.id);
			expect(ids).toEqual([own]);
			expect(ids).not.toContain(foreign);
		});

		it("API update without a footprint deletes the event's geometry (current behaviour)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await insertGeom(id);

			const result = await post(deUpdate, "/en/api/disaster-event/update", [
				{ id, nameNational: "No footprint" },
			]);

			expect(result.ok).toBe(true);
			expect(await geomCount(id)).toBe(0);
		});

		it("the upsert's update branch (disasterEventUpdate) deletes the geometry and writes no audit row", async () => {
			const importId = `api-de-${randomUUID()}`;
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				apiImportId: importId,
			});
			await insertGeom(id);

			const result = await post(deUpsert, "/en/api/disaster-event/upsert", [
				{
					apiImportId: importId,
					nameNational: "Upserted",
					startDate: "2023-01-01",
					endDate: "2023-01-02",
					approvalStatus: "draft",
				},
			]);

			expect(result.res[0]).toMatchObject({ ok: true, status: "update", id });
			expect((await readDisasterEvent(id)).nameNational).toBe("Upserted");
			expect(await geomCount(id)).toBe(0);
			// logAudit is fire-and-forget: give a stray write time to land.
			await new Promise((resolve) => setTimeout(resolve, 200));
			expect(
				await dr.$count(auditLogsTable, eq(auditLogsTable.recordId, id)),
			).toBe(0);
		});
	});
});
