import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
	createOtherTenant,
	cleanupOtherTenant,
} from "../../test-helpers";
import {
	buildFormArgs,
	deleteDisasterEventsByCountryAccounts,
	insertDisasterEvent,
	insertDisasterRecord,
	uploadTenantRoot,
} from "./characterization-helpers";
import { dr } from "~/db.server";
import { disasterEventAttachmentTable } from "~/drizzle/schema/disasterEventAttachmentTable";
import { action as editAction } from "~/routes/$lang+/disaster-event+/edit.$id";

// DEF-074: the edit action moves/deletes attachment files inside the transaction callback.

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-de-attachments@");

setupSessionMocks();

const tenantRoot = uploadTenantRoot(testIds.countryAccountId);

function save(id: string, form: Record<string, string>) {
	return editAction(
		buildFormArgs(`/en/disaster-event/edit/${id}`, { id }, form),
	);
}

function writeTempUpload(name: string): string {
	const dir = path.join(tenantRoot, "temp");
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, name);
	fs.writeFileSync(file, "new");
	return file;
}

async function insertStoredAttachment(disasterEventId: string, name: string) {
	const dir = path.join(tenantRoot, "disaster-event", disasterEventId);
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, name);
	fs.writeFileSync(file, "old");
	const [row] = await dr
		.insert(disasterEventAttachmentTable)
		.values({
			disasterEventId,
			fileKey: `/uploads/tenant-${testIds.countryAccountId}/disaster-event/${disasterEventId}/${name}`,
			fileName: name,
			fileType: "application/pdf",
			fileSize: 3,
		})
		.returning({ id: disasterEventAttachmentTable.id });
	return { id: row.id, file };
}

function newUploadField(tempName: string, fileName: string) {
	return JSON.stringify([
		{
			fileName,
			fileType: "application/pdf",
			fileSize: 3,
			tempFilePath: tempName,
		},
	]);
}

async function attachmentRows(disasterEventId: string) {
	return dr
		.select({
			id: disasterEventAttachmentTable.id,
			fileKey: disasterEventAttachmentTable.fileKey,
			fileName: disasterEventAttachmentTable.fileName,
		})
		.from(disasterEventAttachmentTable)
		.where(eq(disasterEventAttachmentTable.disasterEventId, disasterEventId));
}

describe("DE edit action attachment files", () => {
	let otherTenantId: string | null;

	beforeEach(async () => {
		vi.clearAllMocks();
		otherTenantId = null;
		await mockSessionValues(testIds);
		await createTestUser(testIds);
	});

	afterEach(async () => {
		fs.rmSync(tenantRoot, { recursive: true, force: true });
		await deleteDisasterEventsByCountryAccounts(
			otherTenantId
				? [testIds.countryAccountId, otherTenantId]
				: [testIds.countryAccountId],
		);
		await cleanupOtherTenant();
		await cleanupTestUser(testIds);
	});

	it("moves a new upload from the tenant temp folder into disaster-event/<id>/ and stores its row", async () => {
		const id = await insertDisasterEvent(testIds.countryAccountId);
		const tempFile = writeTempUpload("1700000000_report.pdf");

		const response = await save(id, {
			approvalStatus: "draft",
			newAttachmentUploads: newUploadField(
				"1700000000_report.pdf",
				"report.pdf",
			),
		});

		expect((response as Response).status).toBe(302);
		expect(fs.existsSync(tempFile)).toBe(false);
		expect(
			fs.existsSync(path.join(tenantRoot, "disaster-event", id, "report.pdf")),
		).toBe(true);
		expect(await attachmentRows(id)).toEqual([
			expect.objectContaining({
				fileName: "report.pdf",
				fileKey: `/uploads/tenant-${testIds.countryAccountId}/disaster-event/${id}/report.pdf`,
			}),
		]);
	});

	it("removing an attachment (existingAttachmentIds without it) deletes its row and its file", async () => {
		const id = await insertDisasterEvent(testIds.countryAccountId);
		const stored = await insertStoredAttachment(id, "old.pdf");

		const response = await save(id, {
			approvalStatus: "draft",
			existingAttachmentIds: "[]",
		});

		expect((response as Response).status).toBe(302);
		expect(await attachmentRows(id)).toEqual([]);
		expect(fs.existsSync(stored.file)).toBe(false);
	});

	it("a later failure rolls back the rows but not the files: the removed file is gone and the moved upload is orphaned (DEF-074, current behaviour)", async () => {
		const id = await insertDisasterEvent(testIds.countryAccountId);
		const stored = await insertStoredAttachment(id, "old.pdf");
		const tempFile = writeTempUpload("1700000000_new.pdf");
		otherTenantId = await createOtherTenant();
		// A foreign record makes the DR-link step throw after the attachment step.
		const foreignRecord = await insertDisasterRecord(otherTenantId, null);

		const response = await save(id, {
			approvalStatus: "draft",
			existingAttachmentIds: "[]",
			newAttachmentUploads: newUploadField("1700000000_new.pdf", "new.pdf"),
			linkedDisasterRecordIds: JSON.stringify([foreignRecord]),
		});

		expect(response).toMatchObject({ ok: false });
		expect(await attachmentRows(id)).toEqual([
			expect.objectContaining({ id: stored.id, fileName: "old.pdf" }),
		]);
		expect(fs.existsSync(stored.file)).toBe(false);
		expect(fs.existsSync(tempFile)).toBe(false);
		expect(
			fs.existsSync(path.join(tenantRoot, "disaster-event", id, "new.pdf")),
		).toBe(true);
	});
});
