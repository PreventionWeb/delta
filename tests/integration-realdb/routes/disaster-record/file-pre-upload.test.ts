import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { RouterContextProvider } from "react-router";
import {
	buildRouteArgs,
	createTenant,
	createTenantWithUser,
	deleteRealAuthFixtures,
	mockRealAuthSession,
	newRealAuthIds,
	uploadTenantRoot,
} from "../disaster-event/characterization-helpers";
import { loader as drTempViewer } from "~/routes/$lang+/disaster-record+/file-temp-viewer";
import { loader as deTempViewer } from "~/routes/$lang+/disaster-event+/file-temp-viewer";
import {
	action as preUploadAction,
	loader as preUploadRouteLoader,
} from "~/routes/$lang+/disaster-record+/file-pre-upload";

// Auth wrappers stay real; only the session readers are stubbed.
vi.mock("~/utils/session", async (importOriginal) => {
	const original = await importOriginal<typeof import("~/utils/session")>();
	return {
		...original,
		getCountryAccountsIdFromSession: vi.fn(),
		getCountrySettingsFromSession: vi.fn(),
		getUserFromSession: vi.fn(),
		getUserRoleFromSession: vi.fn(),
		getUserIdFromSession: vi.fn(),
		getSuperAdminSession: vi.fn(),
	};
});

// The wrapper keeps the zero-argument handler's type; the real call passes route args.
const preUploadLoader = preUploadRouteLoader as unknown as (
	args: LoaderFunctionArgs,
) => Promise<Response>;

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("dr-pre-upload");
const otherTenant = { countryAccountId: randomUUID(), countryId: randomUUID() };
const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

async function asRole(role: string | null) {
	await mockRealAuthSession({
		userId: role ? testIds.userId : null,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

function tempDir(countryAccountId: string) {
	return path.join(uploadTenantRoot(countryAccountId), "temp");
}

function uploadArgs(fields: Record<string, string | File>): ActionFunctionArgs {
	const url = `${BASE_URL}/en/disaster-record/file-pre-upload`;
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) {
		body.append(key, value);
	}
	return {
		request: new Request(url, { method: "POST", body }),
		url: new URL(url),
		pattern: "/en/disaster-record/file-pre-upload",
		params: { lang: "en" },
		context: new RouterContextProvider(),
	};
}

function pdf(extra: Record<string, string> = {}) {
	return {
		filename: "record.pdf",
		file: new File(["%PDF-1.4 record"], "record.pdf", {
			type: "application/pdf",
		}),
		...extra,
	};
}

describe("DR file-pre-upload", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await createTenant(otherTenant);
		await asRole("admin");
	});

	afterEach(async () => {
		for (const tenant of [testIds, otherTenant]) {
			fs.rmSync(uploadTenantRoot(tenant.countryAccountId), {
				recursive: true,
				force: true,
			});
		}
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	it("action stores the file in the session tenant's temp folder (shared with DE) and links the DR temp viewer", async () => {
		const response = await preUploadAction(
			uploadArgs(
				pdf({ tenantPath: `uploads/tenant-${otherTenant.countryAccountId}` }),
			),
		);
		const body = (await response.json()) as { name: string; view: string };
		const [stored] = fs.readdirSync(tempDir(testIds.countryAccountId));
		const tenantPath = path.join(
			"uploads",
			`tenant-${testIds.countryAccountId}`,
		);

		expect(response.status).toBe(200);
		expect(body.name).toBe(
			`uploads/tenant-${testIds.countryAccountId}/temp/${stored}`,
		);
		expect(body.view).toBe(
			`/en/disaster-record/file-temp-viewer/?name=${encodeURIComponent(stored)}&tenantPath=${encodeURIComponent(tenantPath)}`,
		);
		expect(fs.existsSync(uploadTenantRoot(otherTenant.countryAccountId))).toBe(
			false,
		);
		for (const viewer of [drTempViewer, deTempViewer]) {
			const served = (await viewer(
				buildRouteArgs(
					`/en/disaster-record/file-temp-viewer?name=${encodeURIComponent(stored)}`,
					{},
				),
			)) as Response;
			expect(served.status).toBe(200);
		}
	});

	it("the DR temp viewer does not serve another tenant's temp file", async () => {
		fs.mkdirSync(tempDir(otherTenant.countryAccountId), { recursive: true });
		fs.writeFileSync(
			path.join(tempDir(otherTenant.countryAccountId), "foreign.pdf"),
			"%PDF-1.4",
		);

		const response = (await drTempViewer(
			buildRouteArgs(
				`/en/disaster-record/file-temp-viewer?name=foreign.pdf&tenantPath=${encodeURIComponent(`uploads/tenant-${otherTenant.countryAccountId}`)}`,
				{},
			),
		)) as Response;

		expect(response.status).toBe(404);
	});

	it("action: a data-viewer gets 403 and an anonymous caller is redirected to login, with nothing written", async () => {
		await asRole("data-viewer");
		await expect(preUploadAction(uploadArgs(pdf()))).rejects.toMatchObject({
			status: 403,
		});

		await asRole(null);
		const thrown = await preUploadAction(uploadArgs(pdf())).catch(
			(error: unknown) => error,
		);
		expect((thrown as Response).status).toBe(302);
		expect((thrown as Response).headers.get("Location")).toContain(
			"/en/user/login",
		);
		expect(fs.existsSync(uploadTenantRoot(testIds.countryAccountId))).toBe(
			false,
		);
	});

	it("loader answers 405", async () => {
		const response = await preUploadLoader(
			buildRouteArgs("/en/disaster-record/file-pre-upload", {}),
		);

		expect(response.status).toBe(405);
	});
});
