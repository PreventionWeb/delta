import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import {
	buildFormArgs,
	buildRouteArgs,
	createTenantWithUser,
	deleteRealAuthFixtures,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
	readDisasterRecord,
	uploadTenantRoot,
} from "../disaster-event/characterization-helpers";
import { ContentRepeaterUploadFile } from "~/components/ContentRepeater/UploadFile";
import {
	action as editAction,
	loader as editLoader,
} from "~/routes/$lang+/disaster-record+/edit.$id";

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
const testIds = newRealAuthIds("dr-edit-action");
const tenantRoot = uploadTenantRoot(testIds.countryAccountId);

// The two form fields the DR fieldsDef marks required.
const REQUIRED = {
	primaryDataSource: "Survey",
	originatorRecorderInst: "Agency",
};

function save(id: string, form: Record<string, string>) {
	return editAction(
		buildFormArgs(
			`/en/disaster-record/edit/${id}`,
			{ id },
			{ ...REQUIRED, ...form },
		),
	);
}

describe("DR edit.$id.tsx action", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await mockRealAuthSession({
			userId: testIds.userId,
			role: "admin",
			countryAccountsId: testIds.countryAccountId,
		});
	});

	afterEach(async () => {
		fs.rmSync(tenantRoot, { recursive: true, force: true });
		await deleteRealAuthFixtures([testIds], testIds.userId);
	});

	it.each(["waiting-for-validation", "validated", "published"] as const)(
		"saves changes to a %s record although the loader refuses it (insecure, current behaviour; G15, fixed by 3c/7c)",
		async (approvalStatus) => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null, {
				approvalStatus,
				locationDesc: "Locked original",
			});
			await expect(
				editLoader(buildRouteArgs(`/en/disaster-record/edit/${id}`, { id })),
			).rejects.toMatchObject({ status: 403 });

			const response = await save(id, {
				approvalStatus,
				locationDesc: "Changed while locked",
			});

			expect((response as Response).status).toBe(302);
			const row = await readDisasterRecord(id);
			expect(row.locationDesc).toBe("Changed while locked");
			expect(row.approvalStatus).toBe(approvalStatus);
		},
	);

	describe("postProcess (JSONB attachments, after commit)", () => {
		it("moves a temp upload into disaster-record/<id>/ and writes the JSONB attachments", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);
			const tempDir = path.join(tenantRoot, "temp");
			fs.mkdirSync(tempDir, { recursive: true });
			fs.writeFileSync(path.join(tempDir, "1700000000_scan.pdf"), "x");

			const response = await save(id, {
				approvalStatus: "draft",
				attachments: JSON.stringify([
					{
						file: {
							name: "1700000000_scan.pdf",
							content_type: "application/pdf",
						},
					},
				]),
			});

			expect((response as Response).status).toBe(302);
			expect(
				fs.existsSync(path.join(tenantRoot, "disaster-record", id, "scan.pdf")),
			).toBe(true);
			expect((await readDisasterRecord(id)).attachments).toEqual([
				{
					file: {
						name: `/uploads/tenant-${testIds.countryAccountId}/disaster-record/${id}/scan.pdf`,
						content_type: "application/pdf",
						tenantPath: path.join(
							"uploads",
							`tenant-${testIds.countryAccountId}`,
						),
					},
				},
			]);
		});

		it("a save without the attachments field overwrites the JSONB attachments with [] (current behaviour)", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null, {
				attachments: [{ file: { name: "/uploads/old.pdf" } }],
			});

			await save(id, { approvalStatus: "draft", locationDesc: "edited" });

			expect((await readDisasterRecord(id)).attachments).toEqual([]);
		});

		it("runs after commit: when it throws, the record change is already saved", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);
			const spy = vi
				.spyOn(ContentRepeaterUploadFile, "save")
				.mockImplementationOnce(() => {
					throw new Error("move failed");
				});

			try {
				await expect(
					save(id, { approvalStatus: "draft", locationDesc: "committed" }),
				).rejects.toThrow("move failed");
			} finally {
				spy.mockRestore();
			}

			expect((await readDisasterRecord(id)).locationDesc).toBe("committed");
		});
	});
});
