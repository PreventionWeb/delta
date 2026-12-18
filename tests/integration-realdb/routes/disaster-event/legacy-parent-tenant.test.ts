import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { ActionFunctionArgs, RouterContextProvider } from "react-router";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
	TEST_BASE_URL,
	createOtherTenant,
	cleanupOtherTenant,
} from "../../test-helpers";
import {
	createApiKey,
	deleteApiKeysForUser,
	deleteDisasterEventsByCountryAccounts,
	insertDisasterEvent,
	readDisasterEvent,
} from "./characterization-helpers";
import { action as editAction } from "~/routes/$lang+/disaster-event+/edit.$id";
import { action as csvImportAction } from "~/routes/$lang+/disaster-event+/csv-import";
import { action as apiAddAction } from "~/routes/$lang+/api+/disaster-event+/add";
import { action as apiUpdateAction } from "~/routes/$lang+/api+/disaster-event+/update";
import { action as apiUpsertAction } from "~/routes/$lang+/api+/disaster-event+/upsert";

// G7 pins: the legacy parent disaster_event.disaster_event_id has no tenant check on any write path.

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-de-legacy-parent@");

setupSessionMocks();

function postArgs(
	path: string,
	params: Record<string, string>,
	init: { body: BodyInit; headers?: Record<string, string> },
): ActionFunctionArgs {
	const url = `${TEST_BASE_URL}${path}`;
	return {
		request: new Request(url, { method: "POST", ...init }),
		url: new URL(url),
		pattern: path,
		params: { lang: "en", ...params },
		context: new RouterContextProvider(),
	};
}

function apiArgs(
	route: "add" | "update" | "upsert",
	secret: string,
	body: unknown,
) {
	return postArgs(
		`/en/api/disaster-event/${route}`,
		{},
		{
			body: JSON.stringify(body),
			headers: { "X-Auth": secret, "Content-Type": "application/json" },
		},
	);
}

function csvArgs(importType: "create" | "update", csv: string) {
	const formData = new FormData();
	formData.append("file", new File([csv], "de.csv", { type: "text/csv" }));
	formData.append("import_type", importType);
	return postArgs("/en/disaster-event/csv-import", {}, { body: formData });
}

function editArgs(id: string, formData: Record<string, string>) {
	return postArgs(
		`/en/disaster-event/edit/${id}`,
		{ id },
		{
			body: new URLSearchParams(formData),
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
		},
	);
}

type CsvResult = { imported?: number; res: { ok: boolean; res?: string[][] } };

describe("legacy parent disaster_event_id accepts another tenant's event (insecure, current behaviour; G7)", () => {
	let otherTenantId: string;
	let foreignParentId: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		await mockSessionValues(testIds);
		await createTestUser(testIds);
		otherTenantId = await createOtherTenant();
		foreignParentId = await insertDisasterEvent(otherTenantId, {
			nameNational: "Foreign parent",
		});
	});

	afterEach(async () => {
		await deleteApiKeysForUser(testIds.userId);
		await deleteDisasterEventsByCountryAccounts([
			testIds.countryAccountId,
			otherTenantId,
		]);
		await cleanupOtherTenant();
		await cleanupTestUser(testIds);
	});

	it("web form create stores a foreign parent (insecure, current behaviour; G7, fixed by 4a-1/7a)", async () => {
		const response = await editAction(
			editArgs("new", {
				approvalStatus: "draft",
				nameNational: "G7 form create",
				disasterEventId: foreignParentId,
			}),
		);

		expect(response).toBeInstanceOf(Response);
		expect((response as Response).status).toBe(302);
		const id = (response as Response).headers
			.get("Location")!
			.split("/")
			.pop()!;
		const row = await readDisasterEvent(id);
		expect(row.countryAccountsId).toBe(testIds.countryAccountId);
		expect(row.disasterEventId).toBe(foreignParentId);
	});

	it("web form update stores a foreign parent (insecure, current behaviour; G7, fixed by 4a-1/7a)", async () => {
		const id = await insertDisasterEvent(testIds.countryAccountId);

		const response = await editAction(
			editArgs(id, {
				approvalStatus: "draft",
				disasterEventId: foreignParentId,
			}),
		);

		expect((response as Response).status).toBe(302);
		expect((await readDisasterEvent(id)).disasterEventId).toBe(foreignParentId);
	});

	it("API add stores a foreign parent (insecure, current behaviour; G7, fixed by 4a-1/7d)", async () => {
		const secret = await createApiKey(testIds.countryAccountId, testIds.userId);

		const response = (await apiAddAction(
			apiArgs("add", secret, [
				{
					nameNational: "G7 API add",
					startDate: "2023-01-01",
					endDate: "2023-01-02",
					approvalStatus: "draft",
					disasterEventId: foreignParentId,
				},
			]),
		)) as Response;

		const body = (await response.json()) as {
			ok: boolean;
			res: { id: string }[];
		};
		expect(body.ok).toBe(true);
		expect((await readDisasterEvent(body.res[0].id)).disasterEventId).toBe(
			foreignParentId,
		);
	});

	it("API update stores a foreign parent (insecure, current behaviour; G7, fixed by 4a-1/7d)", async () => {
		const id = await insertDisasterEvent(testIds.countryAccountId);
		const secret = await createApiKey(testIds.countryAccountId, testIds.userId);

		const response = await apiUpdateAction(
			apiArgs("update", secret, [{ id, disasterEventId: foreignParentId }]),
		);

		expect(await response.json()).toEqual({ ok: true, res: [{ ok: true }] });
		expect((await readDisasterEvent(id)).disasterEventId).toBe(foreignParentId);
	});

	it("API upsert stores a foreign parent (insecure, current behaviour; G7, fixed by 4a-1/7d)", async () => {
		const secret = await createApiKey(testIds.countryAccountId, testIds.userId);

		const response = await apiUpsertAction(
			apiArgs("upsert", secret, [
				{
					apiImportId: `g7-${randomUUID()}`,
					nameNational: "G7 API upsert",
					startDate: "2023-01-01",
					endDate: "2023-01-02",
					approvalStatus: "draft",
					disasterEventId: foreignParentId,
				},
			]),
		);

		const body = (await response.json()) as {
			ok: boolean;
			res: { id: string }[];
		};
		expect(body.ok).toBe(true);
		expect((await readDisasterEvent(body.res[0].id)).disasterEventId).toBe(
			foreignParentId,
		);
	});

	it("CSV create stores a foreign parent (insecure, current behaviour; G7, fixed by 4a-1/7e)", async () => {
		const csv = [
			"nameNational,startDate,endDate,approvalStatus,disasterEventId",
			`G7 CSV create,2023-01-01,2023-01-02,draft,${foreignParentId}`,
		].join("\n");

		const result = (await csvImportAction(csvArgs("create", csv))) as CsvResult;

		expect(result.imported).toBe(1);
		expect(result.res.ok).toBe(true);
		const id = result.res.res![1][0];
		expect((await readDisasterEvent(id)).disasterEventId).toBe(foreignParentId);
	});

	it("CSV update stores a foreign parent (insecure, current behaviour; G7, fixed by 4a-1/7e)", async () => {
		const id = await insertDisasterEvent(testIds.countryAccountId);
		const csv = ["id,disasterEventId", `${id},${foreignParentId}`].join("\n");

		const result = (await csvImportAction(csvArgs("update", csv))) as CsvResult;

		expect(result.res.ok).toBe(true);
		expect((await readDisasterEvent(id)).disasterEventId).toBe(foreignParentId);
	});
});
