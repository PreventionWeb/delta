import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { ActionFunctionArgs, RouterContextProvider } from "react-router";
import {
	buildApiArgs,
	buildFormArgs,
	createApiKey,
	createTenant,
	createTenantWithUser,
	deleteApiKeysForUser,
	deleteRealAuthFixtures,
	insertDisasterRecord,
	insertDivision,
	mockRealAuthSession,
	newRealAuthIds,
	uploadTenantRoot,
} from "../disaster-event/characterization-helpers";
import { dr } from "~/db.server";
import { disasterRecordsDivisionTable } from "~/drizzle/schema/disasterRecordsDivisionTable";
import { action as editAction } from "~/routes/$lang+/disaster-record+/edit.$id";
import { action as csvImportAction } from "~/routes/$lang+/disaster-record+/csv-import";
import { action as apiAddAction } from "~/routes/$lang+/api+/disaster-record+/add";
import { action as apiUpdateAction } from "~/routes/$lang+/api+/disaster-record+/update";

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

// G25: the DR save checks a footprint division id exists, not its tenant.

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("dr-division-tenant");
const otherTenant = { countryAccountId: randomUUID(), countryId: randomUUID() };
const REQUIRED = {
	primaryDataSource: "Survey",
	originatorRecorderInst: "Agency",
};

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

function csvArgs(csv: string): ActionFunctionArgs {
	const url = `${BASE_URL}/en/disaster-record/csv-import`;
	const formData = new FormData();
	formData.append("file", new File([csv], "dr.csv", { type: "text/csv" }));
	formData.append("import_type", "create");
	return {
		request: new Request(url, { method: "POST", body: formData }),
		url: new URL(url),
		pattern: "/en/disaster-record/csv-import",
		params: { lang: "en" },
		context: new RouterContextProvider(),
	};
}

function footprint(divisionId: string) {
	return [
		{
			id: randomUUID(),
			title: "Division",
			map_option: "Geographic level",
			geojson: {
				type: "Feature",
				properties: { division_id: divisionId },
				geometry: { type: "Point", coordinates: [10, 20] },
			},
		},
	];
}

async function linkedDivisions(recordId: string): Promise<string[]> {
	const rows = await dr
		.select({ divisionId: disasterRecordsDivisionTable.divisionId })
		.from(disasterRecordsDivisionTable)
		.where(eq(disasterRecordsDivisionTable.disasterRecordId, recordId));
	return rows.map((row) => row.divisionId);
}

describe("DR save: footprint division tenant (G25)", () => {
	let ownDivision: string;
	let foreignDivision: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await createTenant(otherTenant);
		await mockRealAuthSession({
			userId: testIds.userId,
			role: "admin",
			countryAccountsId: testIds.countryAccountId,
		});
		ownDivision = await insertDivision(testIds.countryAccountId, "Own");
		foreignDivision = await insertDivision(
			otherTenant.countryAccountId,
			"Foreign",
		);
	});

	afterEach(async () => {
		// The DR edit action's postProcess creates disaster-record/<id>/ on every save.
		fs.rmSync(uploadTenantRoot(testIds.countryAccountId), {
			recursive: true,
			force: true,
		});
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	describe("web edit action", () => {
		async function save(id: string, divisionId: string) {
			const response = await editAction(
				buildFormArgs(
					`/en/disaster-record/edit/${id}`,
					{ id },
					{
						...REQUIRED,
						approvalStatus: "draft",
						spatialFootprint: JSON.stringify(footprint(divisionId)),
					},
				),
			);
			expect((response as Response).status).toBe(302);
		}

		it("stores an own-tenant division link", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);

			await save(id, ownDivision);

			expect(await linkedDivisions(id)).toEqual([ownDivision]);
		});

		it("stores another tenant's division link (insecure, current behaviour; G25, fixed by 4d)", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);

			await save(id, foreignDivision);

			expect(await linkedDivisions(id)).toEqual([foreignDivision]);
		});

		it("drops an unknown division id: the save succeeds and no link is written", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);

			await save(id, randomUUID());

			expect(await linkedDivisions(id)).toEqual([]);
		});
	});

	describe("JSON API", () => {
		let secret: string;

		beforeEach(async () => {
			secret = await createApiKey(testIds.countryAccountId, testIds.userId);
		});

		async function post(
			action: typeof apiAddAction,
			path: string,
			json: unknown,
		): Promise<{ ok: boolean; res: Record<string, unknown>[] }> {
			const response = (await action(
				buildApiArgs(path, {}, secret, { method: "POST", json }),
			)) as Response;
			return response.json();
		}

		it("add stores an own-tenant division link", async () => {
			const body = await post(apiAddAction, "/en/api/disaster-record/add", [
				{ ...REQUIRED, spatialFootprint: footprint(ownDivision) },
			]);

			expect(body.ok).toBe(true);
			expect(await linkedDivisions(body.res[0].id as string)).toEqual([
				ownDivision,
			]);
		});

		it("add stores another tenant's division link (insecure, current behaviour; G25, fixed by 4d)", async () => {
			const body = await post(apiAddAction, "/en/api/disaster-record/add", [
				{ ...REQUIRED, spatialFootprint: footprint(foreignDivision) },
			]);

			expect(body.ok).toBe(true);
			expect(await linkedDivisions(body.res[0].id as string)).toEqual([
				foreignDivision,
			]);
		});

		it("update stores another tenant's division link (insecure, current behaviour; G25, fixed by 4d)", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);

			const body = await post(
				apiUpdateAction,
				"/en/api/disaster-record/update",
				[{ id, spatialFootprint: footprint(foreignDivision) }],
			);

			expect(body.ok).toBe(true);
			expect(await linkedDivisions(id)).toEqual([foreignDivision]);
		});
	});

	it("CSV create stores another tenant's division link (insecure, current behaviour; G25, fixed by 4d)", async () => {
		const cell = `"${JSON.stringify(footprint(foreignDivision)).replace(/"/g, '""')}"`;
		const csv = [
			"primaryDataSource,originatorRecorderInst,spatialFootprint",
			`Survey,Agency,${cell}`,
		].join("\n");

		const result = (await csvImportAction(csvArgs(csv))) as {
			res: { ok: boolean; res?: string[][] };
		};

		expect(result.res.ok).toBe(true);
		expect(await linkedDivisions(result.res.res![1][0])).toEqual([
			foreignDivision,
		]);
	});
});
