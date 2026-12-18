import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import {
	buildApiArgs,
	createApiKey,
	createTenant,
	createTenantWithUser,
	deleteApiKeysForUser,
	deleteLookupRows,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	insertLookupRows,
	LookupIds,
	newRealAuthIds,
	uploadTenantRoot,
} from "./characterization-helpers";
import { dr } from "~/db.server";
import { DisasterEventAttachmentRepository } from "~/db/queries/disasterEventAttachmentRepository";
import { disasterEventAssessmentTable } from "~/drizzle/schema/disasterEventAssessmentTable";
import { disasterEventAttachmentTable } from "~/drizzle/schema/disasterEventAttachmentTable";
import { disasterEventDeclarationTable } from "~/drizzle/schema/disasterEventDeclarationTable";
import { disasterEventResponseTable } from "~/drizzle/schema/disasterEventResponseTable";
import { action as responsesAction } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/responses+/_index";
import { action as assessmentsAction } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/assessments+/_index";
import { action as declarationsAction } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/declarations+/_index";
import {
	action as attachmentsAction,
	loader as attachmentsLoader,
} from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/attachments+/_index";
import { action as attachmentAction } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/attachments+/$attachmentId";

// JSON sub-resource APIs: the parent event is tenant-checked via existsByIdAndCountryAccountsId.

const testIds = newRealAuthIds("de-sub-api");
const other = { countryAccountId: randomUUID(), countryId: randomUUID() };
const tenantRoot = uploadTenantRoot(testIds.countryAccountId);

function apiArgs(
	resource: string,
	disasterEventId: string,
	secret: string,
	init: Parameters<typeof buildApiArgs>[3],
	extraParams: Record<string, string> = {},
) {
	return buildApiArgs(
		`/en/api/disaster-event/${disasterEventId}/${resource}`,
		{ disasterEventId, ...extraParams },
		secret,
		init,
	);
}

async function countRows(
	table:
		| typeof disasterEventResponseTable
		| typeof disasterEventAssessmentTable
		| typeof disasterEventDeclarationTable
		| typeof disasterEventAttachmentTable,
	disasterEventId: string,
) {
	return dr.$count(table, eq(table.disasterEventId, disasterEventId));
}

describe("DE JSON sub-resource APIs", () => {
	let secret: string;
	let lookups: LookupIds;
	let ownId: string;
	let foreignId: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await createTenant(other);
		secret = await createApiKey(testIds.countryAccountId, testIds.userId);
		lookups = await insertLookupRows();
		ownId = await insertDisasterEvent(testIds.countryAccountId);
		foreignId = await insertDisasterEvent(other.countryAccountId);
	});

	afterEach(async () => {
		fs.rmSync(tenantRoot, { recursive: true, force: true });
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds, other], testIds.userId);
		await deleteLookupRows(lookups);
	});

	describe("foreign parent event is refused with 404", () => {
		it("POST responses", async () => {
			await expect(
				responsesAction(
					apiArgs("responses", foreignId, secret, {
						method: "POST",
						json: { responseTypeId: lookups.responseTypeId, description: "x" },
					}),
				),
			).rejects.toMatchObject({ status: 404 });
			expect(await countRows(disasterEventResponseTable, foreignId)).toBe(0);
		});

		it("POST assessments", async () => {
			await expect(
				assessmentsAction(
					apiArgs("assessments", foreignId, secret, {
						method: "POST",
						json: {
							assessmentTypeId: lookups.assessmentTypeId,
							description: "x",
						},
					}),
				),
			).rejects.toMatchObject({ status: 404 });
			expect(await countRows(disasterEventAssessmentTable, foreignId)).toBe(0);
		});

		it("POST declarations", async () => {
			await expect(
				declarationsAction(
					apiArgs("declarations", foreignId, secret, {
						method: "POST",
						json: { type: "national", effects: "x" },
					}),
				),
			).rejects.toMatchObject({ status: 404 });
			expect(await countRows(disasterEventDeclarationTable, foreignId)).toBe(0);
		});

		it("POST attachments (JSON)", async () => {
			await expect(
				attachmentsAction(
					apiArgs("attachments", foreignId, secret, {
						method: "POST",
						json: {
							fileKey: `/uploads/tenant-${testIds.countryAccountId}/disaster-event/${foreignId}/x.pdf`,
							fileName: "x.pdf",
						},
					}),
				),
			).rejects.toMatchObject({ status: 404 });
			expect(await countRows(disasterEventAttachmentTable, foreignId)).toBe(0);
		});

		it("GET attachments", async () => {
			await expect(
				attachmentsLoader(
					apiArgs("attachments", foreignId, secret, { method: "GET" }),
				),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	it("POST responses on an own event creates the row (201)", async () => {
		const response = await responsesAction(
			apiArgs("responses", ownId, secret, {
				method: "POST",
				json: { responseTypeId: lookups.responseTypeId, description: "own" },
			}),
		);

		expect(response.status).toBe(201);
		expect(await countRows(disasterEventResponseTable, ownId)).toBe(1);
	});

	describe("attachment DELETE", () => {
		async function storedAttachment() {
			const dir = path.join(tenantRoot, "disaster-event", ownId);
			fs.mkdirSync(dir, { recursive: true });
			const file = path.join(dir, "stored.pdf");
			fs.writeFileSync(file, "stored");
			const [row] = await dr
				.insert(disasterEventAttachmentTable)
				.values({
					disasterEventId: ownId,
					fileKey: `/uploads/tenant-${testIds.countryAccountId}/disaster-event/${ownId}/stored.pdf`,
					fileName: "stored.pdf",
				})
				.returning({ id: disasterEventAttachmentTable.id });
			return { id: row.id, file };
		}

		function callDelete(attachmentId: string) {
			return attachmentAction(
				apiArgs(
					`attachments/${attachmentId}`,
					ownId,
					secret,
					{ method: "DELETE" },
					{ attachmentId },
				),
			);
		}

		it("deletes the file and the row (204)", async () => {
			const stored = await storedAttachment();

			const response = await callDelete(stored.id);

			expect(response.status).toBe(204);
			expect(fs.existsSync(stored.file)).toBe(false);
			expect(await countRows(disasterEventAttachmentTable, ownId)).toBe(0);
		});

		it("deletes the file before the row with no transaction: a failing row delete leaves the row pointing at a missing file (current behaviour)", async () => {
			const stored = await storedAttachment();
			const spy = vi
				.spyOn(DisasterEventAttachmentRepository, "deleteById")
				.mockRejectedValueOnce(new Error("row delete failed"));

			try {
				await expect(callDelete(stored.id)).rejects.toThrow(
					"row delete failed",
				);
			} finally {
				spy.mockRestore();
			}

			expect(fs.existsSync(stored.file)).toBe(false);
			expect(await countRows(disasterEventAttachmentTable, ownId)).toBe(1);
		});
	});
});
