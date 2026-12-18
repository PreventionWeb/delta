import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { eq, sql } from "drizzle-orm";
import { ActionFunctionArgs, RouterContextProvider } from "react-router";
import {
	buildRouteArgs,
	createTenant,
	createTenantWithUser,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
	readDisasterEvent,
	readDisasterRecord,
} from "./characterization-helpers";
import { dr } from "~/db.server";
import { disasterEventGeomTable } from "~/drizzle/schema/disasterEventGeomTable";
import { disasterEventTable } from "~/drizzle/schema/disasterEventTable";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { action as deCsvImport } from "~/routes/$lang+/disaster-event+/csv-import";
import { action as drCsvImport } from "~/routes/$lang+/disaster-record+/csv-import";
import { loader as deCsvExport } from "~/routes/$lang+/disaster-event+/csv-export";
import { loader as drCsvExport } from "~/routes/$lang+/disaster-record+/csv-export";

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

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("csv-tenant");
const otherTenant = { countryAccountId: randomUUID(), countryId: randomUUID() };
const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

type CsvResult = {
	imported?: number;
	res: { ok: boolean; res?: string[][]; rowError?: { message: string } };
};

function csvArgs(
	entity: "disaster-event" | "disaster-record",
	importType: "create" | "update" | "upsert",
	lines: string[],
): ActionFunctionArgs {
	const path = `/en/${entity}/csv-import`;
	const url = `${BASE_URL}${path}`;
	const formData = new FormData();
	formData.append(
		"file",
		new File([lines.join("\n")], "import.csv", { type: "text/csv" }),
	);
	formData.append("import_type", importType);
	return {
		request: new Request(url, { method: "POST", body: formData }),
		url: new URL(url),
		pattern: path,
		params: { lang: "en" },
		context: new RouterContextProvider(),
	};
}

async function importDe(
	importType: "create" | "update" | "upsert",
	lines: string[],
) {
	return (await deCsvImport(
		csvArgs("disaster-event", importType, lines),
	)) as CsvResult;
}

async function importDr(
	importType: "create" | "update" | "upsert",
	lines: string[],
) {
	return (await drCsvImport(
		csvArgs("disaster-record", importType, lines),
	)) as CsvResult;
}

async function deIdsByImportId(importId: string) {
	return dr
		.select({
			id: disasterEventTable.id,
			countryAccountsId: disasterEventTable.countryAccountsId,
			nameNational: disasterEventTable.nameNational,
		})
		.from(disasterEventTable)
		.where(eq(disasterEventTable.apiImportId, importId));
}

async function drIdsByImportId(importId: string) {
	return dr
		.select({
			id: disasterRecordsTable.id,
			countryAccountsId: disasterRecordsTable.countryAccountsId,
			primaryDataSource: disasterRecordsTable.primaryDataSource,
		})
		.from(disasterRecordsTable)
		.where(eq(disasterRecordsTable.apiImportId, importId));
}

async function geomCount(disasterEventId: string) {
	return dr.$count(
		disasterEventGeomTable,
		eq(disasterEventGeomTable.disasterEventId, disasterEventId),
	);
}

describe("DE / DR CSV import and export, tenant behaviour (0f)", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await createTenant(otherTenant);
		await mockRealAuthSession({
			userId: testIds.userId,
			role: "admin",
			countryAccountsId: testIds.countryAccountId,
		});
	});

	afterEach(async () => {
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	describe("upsert matches import ids within the session tenant only (§10.6, fixed 2c1e359a)", () => {
		it("DE: another tenant's event with the same import id is left alone; the session tenant gets its own row, then updates it", async () => {
			const importId = `csv-de-${randomUUID()}`;
			const foreign = await insertDisasterEvent(otherTenant.countryAccountId, {
				apiImportId: importId,
				nameNational: "Foreign original",
			});
			const header =
				"apiImportId,nameNational,startDate,endDate,approvalStatus";

			const first = await importDe("upsert", [
				header,
				`${importId},Own created,2023-01-01,2023-01-02,draft`,
			]);
			const second = await importDe("upsert", [
				header,
				`${importId},Own updated,2023-01-01,2023-01-02,draft`,
			]);

			expect([first.res.ok, second.res.ok]).toEqual([true, true]);
			const rows = await deIdsByImportId(importId);
			expect(rows).toHaveLength(2);
			expect(rows.find((row) => row.id === foreign)).toMatchObject({
				countryAccountsId: otherTenant.countryAccountId,
				nameNational: "Foreign original",
			});
			expect(rows.find((row) => row.id !== foreign)).toMatchObject({
				countryAccountsId: testIds.countryAccountId,
				nameNational: "Own updated",
			});
		});

		it("DR: another tenant's record with the same import id is left alone; the session tenant gets its own row, then updates it", async () => {
			const importId = `csv-dr-${randomUUID()}`;
			const foreign = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
				{ apiImportId: importId, primaryDataSource: "Foreign original" },
			);
			const header = "apiImportId,primaryDataSource,originatorRecorderInst";

			const first = await importDr("upsert", [
				header,
				`${importId},Own created,Agency`,
			]);
			const second = await importDr("upsert", [
				header,
				`${importId},Own updated,Agency`,
			]);

			expect([first.res.ok, second.res.ok]).toEqual([true, true]);
			const rows = await drIdsByImportId(importId);
			expect(rows).toHaveLength(2);
			expect(rows.find((row) => row.id === foreign)).toMatchObject({
				countryAccountsId: otherTenant.countryAccountId,
				primaryDataSource: "Foreign original",
			});
			expect(rows.find((row) => row.id !== foreign)).toMatchObject({
				countryAccountsId: testIds.countryAccountId,
				primaryDataSource: "Own updated",
			});
		});
	});

	describe("the tenant comes from the session, not the file (G21, fixed 2c1e359a)", () => {
		it("DE create with a countryAccountsId column naming another tenant creates in the session tenant", async () => {
			const result = await importDe("create", [
				"nameNational,startDate,endDate,approvalStatus,countryAccountsId",
				`G21 DE,2023-01-01,2023-01-02,draft,${otherTenant.countryAccountId}`,
			]);

			expect(result.res.ok).toBe(true);
			const id = result.res.res![1][0];
			expect((await readDisasterEvent(id)).countryAccountsId).toBe(
				testIds.countryAccountId,
			);
		});

		it("DR create with a countryAccountsId column naming another tenant creates in the session tenant", async () => {
			const result = await importDr("create", [
				"primaryDataSource,originatorRecorderInst,countryAccountsId",
				`G21 DR,Agency,${otherTenant.countryAccountId}`,
			]);

			expect(result.res.ok).toBe(true);
			const id = result.res.res![1][0];
			expect((await readDisasterRecord(id)).countryAccountsId).toBe(
				testIds.countryAccountId,
			);
		});

		it("DE and DR update with a countryAccountsId column keep the row in the session tenant", async () => {
			const eventId = await insertDisasterEvent(testIds.countryAccountId);
			const recordId = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);

			const de = await importDe("update", [
				"id,nameNational,countryAccountsId",
				`${eventId},Moved?,${otherTenant.countryAccountId}`,
			]);
			const drResult = await importDr("update", [
				"id,primaryDataSource,countryAccountsId",
				`${recordId},Moved?,${otherTenant.countryAccountId}`,
			]);

			expect([de.res.ok, drResult.res.ok]).toEqual([true, true]);
			expect(await readDisasterEvent(eventId)).toMatchObject({
				countryAccountsId: testIds.countryAccountId,
				nameNational: "Moved?",
			});
			expect(await readDisasterRecord(recordId)).toMatchObject({
				countryAccountsId: testIds.countryAccountId,
				primaryDataSource: "Moved?",
			});
		});

		it("DE and DR update naming another tenant's id fail the row and leave it unchanged", async () => {
			const foreignEvent = await insertDisasterEvent(
				otherTenant.countryAccountId,
				{ nameNational: "Foreign" },
			);
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
				{ primaryDataSource: "Foreign" },
			);

			const de = await importDe("update", [
				"id,nameNational",
				`${foreignEvent},Hijacked`,
			]);
			const drResult = await importDr("update", [
				"id,primaryDataSource",
				`${foreignRecord},Hijacked`,
			]);

			expect([de.res.ok, drResult.res.ok]).toEqual([false, false]);
			expect((await readDisasterEvent(foreignEvent)).nameNational).toBe(
				"Foreign",
			);
			expect((await readDisasterRecord(foreignRecord)).primaryDataSource).toBe(
				"Foreign",
			);
		});
	});

	it("DE CSV update without a footprint deletes the event's geometry, like the model update (current behaviour; carried from 0a)", async () => {
		const eventId = await insertDisasterEvent(testIds.countryAccountId);
		await dr.insert(disasterEventGeomTable).values({
			disasterEventId: eventId,
			geom: sql`ST_SetSRID(ST_MakePoint(1, 2), 4326)`,
		});
		expect(await geomCount(eventId)).toBe(1);

		const result = await importDe("update", [
			"id,nameNational",
			`${eventId},No footprint`,
		]);

		expect(result.res.ok).toBe(true);
		expect(await geomCount(eventId)).toBe(0);
	});

	it("DE and DR CSV export list only the session tenant's rows", async () => {
		const ownEvent = await insertDisasterEvent(testIds.countryAccountId);
		const foreignEvent = await insertDisasterEvent(
			otherTenant.countryAccountId,
		);
		const ownRecord = await insertDisasterRecord(
			testIds.countryAccountId,
			null,
		);
		const foreignRecord = await insertDisasterRecord(
			otherTenant.countryAccountId,
			null,
		);

		const deCsv = await (
			(await deCsvExport(
				buildRouteArgs("/en/disaster-event/csv-export", {}),
			)) as Response
		).text();
		const drCsv = await (
			(await drCsvExport(
				buildRouteArgs("/en/disaster-record/csv-export", {}),
			)) as Response
		).text();

		expect(deCsv).toContain(ownEvent);
		expect(deCsv).not.toContain(foreignEvent);
		expect(drCsv).toContain(ownRecord);
		expect(drCsv).not.toContain(foreignRecord);
	});
});
