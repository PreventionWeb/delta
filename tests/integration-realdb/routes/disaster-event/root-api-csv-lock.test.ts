import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { ActionFunctionArgs, RouterContextProvider } from "react-router";
import {
	buildApiArgs,
	createApiKey,
	createTenantWithUser,
	deleteApiKeysForUser,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
	readDisasterEvent,
	readDisasterRecord,
} from "./characterization-helpers";
import { action as deCsvImport } from "~/routes/$lang+/disaster-event+/csv-import";
import { action as drCsvImport } from "~/routes/$lang+/disaster-record+/csv-import";
import { action as deApiUpdate } from "~/routes/$lang+/api+/disaster-event+/update";
import { action as deApiUpsert } from "~/routes/$lang+/api+/disaster-event+/upsert";
import { action as drApiUpdate } from "~/routes/$lang+/api+/disaster-record+/update";
import { action as drApiUpsert } from "~/routes/$lang+/api+/disaster-record+/upsert";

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

// G15 on the root DE/DR JSON API and CSV update paths: no lock check at all.

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("root-api-csv-lock");
const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";
const DATES = { startDate: "2023-01-01", endDate: "2023-01-02" };
const LOCKED = ["waiting-for-validation", "validated", "published"] as const;

type CsvResult = { res: { ok: boolean } };

function csvArgs(
	entity: "disaster-event" | "disaster-record",
	csv: string[],
): ActionFunctionArgs {
	const path = `/en/${entity}/csv-import`;
	const url = `${BASE_URL}${path}`;
	const formData = new FormData();
	formData.append(
		"file",
		new File([csv.join("\n")], "import.csv", { type: "text/csv" }),
	);
	formData.append("import_type", "update");
	return {
		request: new Request(url, { method: "POST", body: formData }),
		url: new URL(url),
		pattern: path,
		params: { lang: "en" },
		context: new RouterContextProvider(),
	};
}

describe("root DE/DR API and CSV writes on locked rows (G15)", () => {
	let secret: string;

	async function post(
		action: (args: ActionFunctionArgs) => unknown,
		path: string,
		json: unknown,
	): Promise<{ ok: boolean; res: Record<string, unknown>[] }> {
		const response = (await action(
			buildApiArgs(path, {}, secret, { method: "POST", json }),
		)) as Response;
		return response.json();
	}

	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await mockRealAuthSession({
			userId: testIds.userId,
			role: "admin",
			countryAccountsId: testIds.countryAccountId,
		});
		secret = await createApiKey(testIds.countryAccountId, testIds.userId);
	});

	afterEach(async () => {
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds], testIds.userId);
	});

	describe("DE", () => {
		it.each(LOCKED)(
			"API update changes a %s event (insecure, current behaviour; G15, fixed by 3c, closes at 7d)",
			async (approvalStatus) => {
				const id = await insertDisasterEvent(testIds.countryAccountId, {
					approvalStatus,
				});

				const body = await post(deApiUpdate, "/en/api/disaster-event/update", [
					{ id, nameNational: "Changed while locked" },
				]);

				expect(body.ok).toBe(true);
				const row = await readDisasterEvent(id);
				expect(row.nameNational).toBe("Changed while locked");
				expect(row.approvalStatus).toBe(approvalStatus);
			},
		);

		it.each(LOCKED)(
			"API upsert updates a %s event (insecure, current behaviour; G15, fixed by 3c, closes at 7d)",
			async (approvalStatus) => {
				const importId = `lock-de-${randomUUID()}`;
				const id = await insertDisasterEvent(testIds.countryAccountId, {
					approvalStatus,
					apiImportId: importId,
				});

				const body = await post(deApiUpsert, "/en/api/disaster-event/upsert", [
					{
						apiImportId: importId,
						nameNational: "Changed while locked",
						...DATES,
						approvalStatus,
					},
				]);

				expect(body.res[0]).toMatchObject({ ok: true, status: "update", id });
				expect((await readDisasterEvent(id)).nameNational).toBe(
					"Changed while locked",
				);
			},
		);

		it.each(LOCKED)(
			"CSV update changes a %s event (insecure, current behaviour; G15, fixed by 3c, closes at 7e)",
			async (approvalStatus) => {
				const id = await insertDisasterEvent(testIds.countryAccountId, {
					approvalStatus,
				});

				const result = (await deCsvImport(
					csvArgs("disaster-event", [
						"id,nameNational",
						`${id},Changed while locked`,
					]),
				)) as CsvResult;

				expect(result.res.ok).toBe(true);
				const row = await readDisasterEvent(id);
				expect(row.nameNational).toBe("Changed while locked");
				expect(row.approvalStatus).toBe(approvalStatus);
			},
		);
	});

	describe("DR", () => {
		it.each(LOCKED)(
			"API update changes a %s record (insecure, current behaviour; G15, fixed by 3c, closes at 7d)",
			async (approvalStatus) => {
				const id = await insertDisasterRecord(testIds.countryAccountId, null, {
					approvalStatus,
				});

				const body = await post(drApiUpdate, "/en/api/disaster-record/update", [
					{ id, primaryDataSource: "Changed while locked" },
				]);

				expect(body.ok).toBe(true);
				const row = await readDisasterRecord(id);
				expect(row.primaryDataSource).toBe("Changed while locked");
				expect(row.approvalStatus).toBe(approvalStatus);
			},
		);

		it.each(LOCKED)(
			"API upsert updates a %s record (insecure, current behaviour; G15, fixed by 3c, closes at 7d)",
			async (approvalStatus) => {
				const importId = `lock-dr-${randomUUID()}`;
				const id = await insertDisasterRecord(testIds.countryAccountId, null, {
					approvalStatus,
					apiImportId: importId,
				});

				const body = await post(drApiUpsert, "/en/api/disaster-record/upsert", [
					{
						apiImportId: importId,
						primaryDataSource: "Changed while locked",
						originatorRecorderInst: "Agency",
						approvalStatus,
					},
				]);

				expect(body.res[0]).toMatchObject({ ok: true, status: "update", id });
				expect((await readDisasterRecord(id)).primaryDataSource).toBe(
					"Changed while locked",
				);
			},
		);

		it.each(LOCKED)(
			"CSV update changes a %s record (insecure, current behaviour; G15, fixed by 3c, closes at 7e)",
			async (approvalStatus) => {
				const id = await insertDisasterRecord(testIds.countryAccountId, null, {
					approvalStatus,
				});

				const result = (await drCsvImport(
					csvArgs("disaster-record", [
						"id,primaryDataSource",
						`${id},Changed while locked`,
					]),
				)) as CsvResult;

				expect(result.res.ok).toBe(true);
				const row = await readDisasterRecord(id);
				expect(row.primaryDataSource).toBe("Changed while locked");
				expect(row.approvalStatus).toBe(approvalStatus);
			},
		);
	});
});
