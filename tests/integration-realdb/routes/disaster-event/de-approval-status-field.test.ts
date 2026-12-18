import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { ActionFunctionArgs, RouterContextProvider } from "react-router";
import {
	buildApiArgs,
	buildFormArgs,
	createApiKey,
	createTenantWithUser,
	deleteApiKeysForUser,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	mockRealAuthSession,
	newRealAuthIds,
	readDisasterEvent,
} from "./characterization-helpers";
import { action as editAction } from "~/routes/$lang+/disaster-event+/edit.$id";
import { action as csvImportAction } from "~/routes/$lang+/disaster-event+/csv-import";
import { action as apiAddAction } from "~/routes/$lang+/api+/disaster-event+/add";
import { action as apiUpdateAction } from "~/routes/$lang+/api+/disaster-event+/update";
import { action as apiUpsertAction } from "~/routes/$lang+/api+/disaster-event+/upsert";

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

// G23 on DE: approvalStatus is a plain field on every DE write path.

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("de-status-field");
const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";
const DATES = { startDate: "2023-01-01", endDate: "2023-01-02" };

async function asRole(role: string) {
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

function formSave(id: string, approvalStatus: string) {
	return editAction(
		buildFormArgs(
			`/en/disaster-event/edit/${id}`,
			{ id },
			{ approvalStatus, nameNational: "G23 DE" },
		),
	);
}

function createdId(response: unknown): string {
	if (!(response instanceof Response)) {
		throw new Error("expected a redirect Response");
	}
	return response.headers.get("Location")!.split("/").pop()!;
}

type CsvResult = { res: { ok: boolean; res?: string[][] } };

function csvArgs(importType: "create" | "update", csv: string[]) {
	const url = `${BASE_URL}/en/disaster-event/csv-import`;
	const formData = new FormData();
	formData.append(
		"file",
		new File([csv.join("\n")], "de.csv", { type: "text/csv" }),
	);
	formData.append("import_type", importType);
	const args: ActionFunctionArgs = {
		request: new Request(url, { method: "POST", body: formData }),
		url: new URL(url),
		pattern: "/en/disaster-event/csv-import",
		params: { lang: "en" },
		context: new RouterContextProvider(),
	};
	return args;
}

describe("DE approvalStatus as a plain field (G23)", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await asRole("admin");
	});

	afterEach(async () => {
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds], testIds.userId);
	});

	describe("web form", () => {
		it("a data-collector can create an event as validated (insecure, current behaviour; G23, fixed by 4a-1/7a)", async () => {
			await asRole("data-collector");

			const response = await formSave("new", "validated");

			expect((response as Response).status).toBe(302);
			expect(
				(await readDisasterEvent(createdId(response))).approvalStatus,
			).toBe("validated");
		});

		it("a data-collector can move a draft event to validated (insecure, current behaviour; G23, fixed by 4a-1/7a)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await asRole("data-collector");

			const response = await formSave(id, "validated");

			expect((response as Response).status).toBe(302);
			expect((await readDisasterEvent(id)).approvalStatus).toBe("validated");
		});

		it("a data-collector setting published is refused by a thrown Error before the save, not a form error", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await asRole("data-collector");

			await expect(formSave("new", "published")).rejects.toThrow(
				"tried to set not allowed status: published role: data-collector",
			);
			await expect(formSave(id, "published")).rejects.toThrow(
				"tried to set not allowed status: published role: data-collector",
			);
			expect((await readDisasterEvent(id)).approvalStatus).toBe("draft");
		});

		it.each(["data-validator", "admin"])(
			"a %s can create an event as published and move a draft to published directly (insecure, current behaviour; G23, fixed by 4a-1/7a)",
			async (role) => {
				const id = await insertDisasterEvent(testIds.countryAccountId);
				await asRole(role);

				const created = await formSave("new", "published");
				await formSave(id, "published");

				expect(
					(await readDisasterEvent(createdId(created))).approvalStatus,
				).toBe("published");
				expect((await readDisasterEvent(id)).approvalStatus).toBe("published");
			},
		);
	});

	describe("JSON API (no role exists for an API key)", () => {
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

		it("add stores published (insecure, current behaviour; G23, fixed by 4a-1/7d)", async () => {
			const body = await post(apiAddAction, "/en/api/disaster-event/add", [
				{ nameNational: "G23 API", ...DATES, approvalStatus: "published" },
			]);

			expect(body.ok).toBe(true);
			expect(
				(await readDisasterEvent(body.res[0].id as string)).approvalStatus,
			).toBe("published");
		});

		it("update moves a draft event to published (insecure, current behaviour; G23, fixed by 4a-1/7d)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);

			const body = await post(
				apiUpdateAction,
				"/en/api/disaster-event/update",
				[{ id, approvalStatus: "published" }],
			);

			expect(body.ok).toBe(true);
			expect((await readDisasterEvent(id)).approvalStatus).toBe("published");
		});

		it("upsert creates as published and moves a draft to published (insecure, current behaviour; G23, fixed by 4a-1/7d)", async () => {
			const importId = `g23-de-${randomUUID()}`;
			const existingImportId = `g23-de-${randomUUID()}`;
			const existing = await insertDisasterEvent(testIds.countryAccountId, {
				apiImportId: existingImportId,
			});

			const body = await post(
				apiUpsertAction,
				"/en/api/disaster-event/upsert",
				[
					{
						apiImportId: importId,
						nameNational: "G23 upsert",
						...DATES,
						approvalStatus: "published",
					},
					{
						apiImportId: existingImportId,
						nameNational: "G23 upsert",
						...DATES,
						approvalStatus: "published",
					},
				],
			);

			expect(body.ok).toBe(true);
			expect(body.res[0]).toMatchObject({ status: "create" });
			expect(body.res[1]).toMatchObject({ status: "update", id: existing });
			expect(
				(await readDisasterEvent(body.res[0].id as string)).approvalStatus,
			).toBe("published");
			expect((await readDisasterEvent(existing)).approvalStatus).toBe(
				"published",
			);
		});
	});

	describe("CSV import", () => {
		it("a data-collector can create published events (insecure, current behaviour; G23, fixed by 4a-1/7e)", async () => {
			await asRole("data-collector");

			const result = (await csvImportAction(
				csvArgs("create", [
					"nameNational,startDate,endDate,approvalStatus",
					"G23 CSV,2023-01-01,2023-01-02,published",
				]),
			)) as CsvResult;

			expect(result.res.ok).toBe(true);
			expect(
				(await readDisasterEvent(result.res.res![1][0])).approvalStatus,
			).toBe("published");
		});

		it("a data-collector can move a draft event to published (insecure, current behaviour; G23, fixed by 4a-1/7e)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await asRole("data-collector");

			const result = (await csvImportAction(
				csvArgs("update", ["id,approvalStatus", `${id},published`]),
			)) as CsvResult;

			expect(result.res.ok).toBe(true);
			expect((await readDisasterEvent(id)).approvalStatus).toBe("published");
		});
	});
});
