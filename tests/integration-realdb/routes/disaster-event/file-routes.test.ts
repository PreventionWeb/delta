import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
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
} from "./characterization-helpers";
import { dr } from "~/db.server";
import { instanceSystemSettingsTable } from "~/drizzle/schema/instanceSystemSettingsTable";
import { loader as tempViewer } from "~/routes/$lang+/disaster-event+/file-temp-viewer";
import {
	action as preUploadAction,
	loader as preUploadRouteLoader,
} from "~/routes/$lang+/disaster-event+/file-pre-upload";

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
const testIds = newRealAuthIds("de-file-routes");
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

function writeTemp(countryAccountId: string, name: string, body = "%PDF-1.4") {
	fs.mkdirSync(tempDir(countryAccountId), { recursive: true });
	fs.writeFileSync(path.join(tempDir(countryAccountId), name), body);
}

function view(query: string) {
	return tempViewer(
		buildRouteArgs(`/en/disaster-event/file-temp-viewer?${query}`, {}),
	) as Promise<Response>;
}

function uploadArgs(fields: Record<string, string | File>): ActionFunctionArgs {
	const url = `${BASE_URL}/en/disaster-event/file-pre-upload`;
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) {
		body.append(key, value);
	}
	return {
		request: new Request(url, { method: "POST", body }),
		url: new URL(url),
		pattern: "/en/disaster-event/file-pre-upload",
		params: { lang: "en" },
		context: new RouterContextProvider(),
	};
}

function pdf(name = "report.pdf") {
	return {
		filename: name,
		file: new File(["%PDF-1.4 upload"], name, { type: "application/pdf" }),
	};
}

type UploadBody = {
	name: string;
	view: string;
	content_type: string;
	tenantPath: string;
};

describe("DE file routes", () => {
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

	describe("file-temp-viewer loader", () => {
		it("serves the session tenant's temp file inline, or as an attachment with download=true", async () => {
			writeTemp(testIds.countryAccountId, "own.pdf");

			const inline = await view("name=own.pdf");
			const download = await view("name=own.pdf&download=true");

			expect(inline.status).toBe(200);
			expect(inline.headers.get("Content-Type")).toBe("application/pdf");
			expect(inline.headers.get("Content-Disposition")).toBe(
				'inline; filename="own.pdf"',
			);
			expect(inline.headers.get("Cache-Control")).toBe("private, no-store");
			expect(download.headers.get("Content-Disposition")).toBe(
				'attachment; filename="own.pdf"',
			);
		});

		it("accepts the name with the session tenant's upload prefix", async () => {
			writeTemp(testIds.countryAccountId, "own.pdf");

			const response = await view(
				`name=${encodeURIComponent(`uploads/tenant-${testIds.countryAccountId}/temp/own.pdf`)}`,
			);

			expect(response.status).toBe(200);
		});

		it("another tenant's temp file is 404 by name, by its tenant prefix and with a forged tenantPath, and 400 by a traversal path", async () => {
			writeTemp(otherTenant.countryAccountId, "foreign.pdf");
			const foreignPath = `uploads/tenant-${otherTenant.countryAccountId}`;

			expect((await view("name=foreign.pdf")).status).toBe(404);
			expect(
				(
					await view(
						`name=${encodeURIComponent(`${foreignPath}/temp/foreign.pdf`)}`,
					)
				).status,
			).toBe(404);
			expect(
				(
					await view(
						`name=foreign.pdf&tenantPath=${encodeURIComponent(foreignPath)}`,
					)
				).status,
			).toBe(404);
			expect(
				(
					await view(
						`name=${encodeURIComponent(`../tenant-${otherTenant.countryAccountId}/temp/foreign.pdf`)}`,
					)
				).status,
			).toBe(400);
		});

		it("a missing name is 400", async () => {
			expect((await view("download=true")).status).toBe(400);
		});

		it("a data-viewer (ViewData) is served the file", async () => {
			writeTemp(testIds.countryAccountId, "own.pdf");
			await asRole("data-viewer");

			expect((await view("name=own.pdf")).status).toBe(200);
		});

		it("an anonymous caller of a public tenant is redirected to login", async () => {
			writeTemp(testIds.countryAccountId, "own.pdf");
			await asRole(null);

			const thrown = await view("name=own.pdf").catch(
				(error: unknown) => error,
			);

			expect(thrown).toBeInstanceOf(Response);
			expect((thrown as Response).status).toBe(302);
			expect((thrown as Response).headers.get("Location")).toContain(
				"/en/user/login",
			);
		});
	});

	describe("file-pre-upload", () => {
		it("action stores the file in the session tenant's temp folder and returns a viewer link the temp viewer serves", async () => {
			const response = await preUploadAction(uploadArgs(pdf()));
			const body = (await response.json()) as UploadBody;
			const stored = fs.readdirSync(tempDir(testIds.countryAccountId));
			const tenantPath = path.join(
				"uploads",
				`tenant-${testIds.countryAccountId}`,
			);

			expect(response.status).toBe(200);
			expect(stored).toHaveLength(1);
			expect(stored[0]).toMatch(/^[0-9a-f-]{36}__report\.pdf$/);
			expect(body.name).toBe(
				`uploads/tenant-${testIds.countryAccountId}/temp/${stored[0]}`,
			);
			expect(body.tenantPath).toBe(tenantPath);
			expect(body.content_type).toBe("application/pdf");
			expect(body.view).toBe(
				`/en/disaster-event/file-temp-viewer/?name=${encodeURIComponent(stored[0])}&tenantPath=${encodeURIComponent(tenantPath)}`,
			);
			const served = await view(`name=${encodeURIComponent(stored[0])}`);
			expect(served.status).toBe(200);
			expect(await served.text()).toBe("%PDF-1.4 upload");
		});

		it("action takes the tenant from the session only: forged tenant fields are ignored", async () => {
			const response = await preUploadAction(
				uploadArgs({
					...pdf(),
					tenantPath: `uploads/tenant-${otherTenant.countryAccountId}`,
					countryAccountsId: otherTenant.countryAccountId,
				}),
			);

			expect(response.status).toBe(200);
			expect(fs.readdirSync(tempDir(testIds.countryAccountId))).toHaveLength(1);
			expect(
				fs.existsSync(uploadTenantRoot(otherTenant.countryAccountId)),
			).toBe(false);
		});

		it("temp_filename_prev deletes the session tenant's temp file named by a viewer link's ?name=, whoever uploaded it, and a bare name deletes nothing (insecure, current behaviour: temp files have no per-user owner; fixed by 7f)", async () => {
			writeTemp(testIds.countryAccountId, "bare.pdf");
			writeTemp(testIds.countryAccountId, "someone-else.pdf");

			await preUploadAction(
				uploadArgs({ ...pdf(), temp_filename_prev: "bare.pdf" }),
			);
			await preUploadAction(
				uploadArgs({
					...pdf(),
					temp_filename_prev:
						"/en/disaster-event/file-temp-viewer/?name=someone-else.pdf",
				}),
			);

			const left = fs.readdirSync(tempDir(testIds.countryAccountId));
			expect(left).toContain("bare.pdf");
			expect(left).not.toContain("someone-else.pdf");
			expect(left).toHaveLength(3);
		});

		it("temp_filename_prev cannot reach another tenant's temp file", async () => {
			writeTemp(otherTenant.countryAccountId, "foreign.pdf");
			const foreignFile = path.join(
				tempDir(otherTenant.countryAccountId),
				"foreign.pdf",
			);

			const responses = [
				await preUploadAction(
					uploadArgs({ ...pdf(), temp_filename_prev: "foreign.pdf" }),
				),
				await preUploadAction(
					uploadArgs({ ...pdf(), temp_filename_prev: "/x?name=foreign.pdf" }),
				),
				await preUploadAction(
					uploadArgs({
						...pdf(),
						temp_filename_prev: `uploads/tenant-${otherTenant.countryAccountId}/temp/foreign.pdf`,
					}),
				),
				await preUploadAction(
					uploadArgs({
						...pdf(),
						temp_filename_prev: `/x?name=${encodeURIComponent(`../../tenant-${otherTenant.countryAccountId}/temp/foreign.pdf`)}`,
					}),
				),
			];

			expect(responses.map((response) => response.status)).toEqual([
				200, 200, 200, 200,
			]);
			expect(fs.existsSync(foreignFile)).toBe(true);
		});

		it("action rejects a disallowed extension and a missing file with 400 and writes nothing", async () => {
			const badType = await preUploadAction(uploadArgs(pdf("evil.exe")));
			const missing = await preUploadAction(
				uploadArgs({ filename: "report.pdf" }),
			);

			expect(badType.status).toBe(400);
			expect(await badType.json()).toEqual({ error: "Invalid file type." });
			expect(missing.status).toBe(400);
			expect(fs.existsSync(tempDir(testIds.countryAccountId))).toBe(false);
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

		it("loader answers 405 to a user and to an anonymous caller of a public tenant; a private tenant redirects the anonymous caller to login", async () => {
			const args = () =>
				buildRouteArgs("/en/disaster-event/file-pre-upload", {});

			expect((await preUploadLoader(args())).status).toBe(405);
			await asRole(null);
			expect((await preUploadLoader(args())).status).toBe(405);

			await dr
				.update(instanceSystemSettingsTable)
				.set({ approvedRecordsArePublic: false })
				.where(
					eq(
						instanceSystemSettingsTable.countryAccountsId,
						testIds.countryAccountId,
					),
				);
			const thrown = await preUploadLoader(args()).catch(
				(error: unknown) => error,
			);
			expect((thrown as Response).status).toBe(302);
			expect((thrown as Response).headers.get("Location")).toContain(
				"/en/user/login",
			);
		});
	});
});
