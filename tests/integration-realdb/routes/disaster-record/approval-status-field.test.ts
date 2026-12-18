import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import { ActionFunctionArgs, RouterContextProvider } from "react-router";
import {
	buildApiArgs,
	buildFormArgs,
	createApiKey,
	createTenantWithUser,
	deleteApiKeysForUser,
	deleteRealAuthFixtures,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
	uploadTenantRoot,
	readDisasterRecord,
} from "../disaster-event/characterization-helpers";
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

// G23: approvalStatus is a plain field on every DR write path.

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("dr-status-field");
const REQUIRED = {
	primaryDataSource: "Survey",
	originatorRecorderInst: "Agency",
};
const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

async function asRole(role: string) {
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

function formCreate(approvalStatus: string) {
	return editAction(
		buildFormArgs(
			"/en/disaster-record/edit/new",
			{ id: "new" },
			{ ...REQUIRED, approvalStatus },
		),
	);
}

function createdId(response: unknown): string {
	if (!(response instanceof Response)) {
		throw new Error("expected a redirect Response");
	}
	return response.headers.get("Location")!.split("/").pop()!;
}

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

describe("DR approvalStatus as a plain field (G23)", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await asRole("admin");
	});

	afterEach(async () => {
		// The DR edit action's postProcess creates disaster-record/<id>/ on every save.
		fs.rmSync(uploadTenantRoot(testIds.countryAccountId), {
			recursive: true,
			force: true,
		});
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds], testIds.userId);
	});

	describe("web form", () => {
		it("a data-collector can create a record as validated (insecure, current behaviour; G23, fixed by 4a-1/7c)", async () => {
			await asRole("data-collector");

			const response = await formCreate("validated");

			expect((response as Response).status).toBe(302);
			expect(
				(await readDisasterRecord(createdId(response))).approvalStatus,
			).toBe("validated");
		});

		it("a data-collector setting published is refused by a thrown Error before the save, not a form error", async () => {
			await asRole("data-collector");

			await expect(formCreate("published")).rejects.toThrow(
				"tried to set not allowed status: published role: data-collector",
			);
		});

		it.each(["data-validator", "admin"])(
			"a %s can create a record as published directly (insecure, current behaviour; G23, fixed by 4a-1/7c)",
			async (role) => {
				await asRole(role);

				const response = await formCreate("published");

				expect(
					(await readDisasterRecord(createdId(response))).approvalStatus,
				).toBe("published");
			},
		);
	});

	describe("JSON API (no role exists for an API key)", () => {
		it("add stores published (insecure, current behaviour; G23, fixed by 4a-1/7d)", async () => {
			const secret = await createApiKey(
				testIds.countryAccountId,
				testIds.userId,
			);

			const response = (await apiAddAction(
				buildApiArgs("/en/api/disaster-record/add", {}, secret, {
					method: "POST",
					json: [{ ...REQUIRED, approvalStatus: "published" }],
				}),
			)) as Response;

			const body = (await response.json()) as {
				ok: boolean;
				res: { id: string }[];
			};
			expect(body.ok).toBe(true);
			expect((await readDisasterRecord(body.res[0].id)).approvalStatus).toBe(
				"published",
			);
		});

		it("update moves a draft record to published (insecure, current behaviour; G23, fixed by 4a-1/7d)", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);
			const secret = await createApiKey(
				testIds.countryAccountId,
				testIds.userId,
			);

			const response = (await apiUpdateAction(
				buildApiArgs("/en/api/disaster-record/update", {}, secret, {
					method: "POST",
					json: [{ id, approvalStatus: "published" }],
				}),
			)) as Response;

			expect(await response.json()).toEqual({ ok: true, res: [{ ok: true }] });
			expect((await readDisasterRecord(id)).approvalStatus).toBe("published");
		});
	});

	it("CSV create lets a data-collector import published records (insecure, current behaviour; G23, fixed by 4a-1/7e)", async () => {
		await asRole("data-collector");
		const csv = [
			"primaryDataSource,originatorRecorderInst,approvalStatus",
			"Survey,Agency,published",
		].join("\n");

		const result = (await csvImportAction(csvArgs(csv))) as {
			imported?: number;
			res: { ok: boolean; res?: string[][] };
		};

		expect(result.res.ok).toBe(true);
		expect(
			(await readDisasterRecord(result.res.res![1][0])).approvalStatus,
		).toBe("published");
	});
});
