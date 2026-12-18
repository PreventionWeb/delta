import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { ActionFunctionArgs } from "react-router";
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
import { DisasterEventAssessmentAttachmentRepository } from "~/db/queries/disasterEventAssessmentAttachmentRepository";
import { DisasterEventDeclarationAttachmentRepository } from "~/db/queries/disasterEventDeclarationAttachmentRepository";
import { DisasterEventResponseAttachmentRepository } from "~/db/queries/disasterEventResponseAttachmentRepository";
import { disasterEventAssessmentAttachmentTable } from "~/drizzle/schema/disasterEventAssessmentAttachmentTable";
import { disasterEventAssessmentSectorTable } from "~/drizzle/schema/disasterEventAssessmentSectorTable";
import { disasterEventAssessmentTable } from "~/drizzle/schema/disasterEventAssessmentTable";
import { disasterEventDeclarationAttachmentTable } from "~/drizzle/schema/disasterEventDeclarationAttachmentTable";
import { disasterEventDeclarationTable } from "~/drizzle/schema/disasterEventDeclarationTable";
import { disasterEventResponseAttachmentTable } from "~/drizzle/schema/disasterEventResponseAttachmentTable";
import { disasterEventResponseTable } from "~/drizzle/schema/disasterEventResponseTable";
import { loader as responsesList } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/responses+/_index";
import {
	action as responseAction,
	loader as responseLoader,
} from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/responses+/$id";
import {
	action as responseAttachmentsAction,
	loader as responseAttachmentsList,
} from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/responses+/$id+/attachments+/_index";
import { action as responseAttachmentAction } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/responses+/$id+/attachments+/$attachmentId";
import { loader as assessmentsList } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/assessments+/_index";
import {
	action as assessmentAction,
	loader as assessmentLoader,
} from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/assessments+/$id";
import {
	action as assessmentAttachmentsAction,
	loader as assessmentAttachmentsList,
} from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/assessments+/$id+/attachments+/_index";
import { action as assessmentAttachmentAction } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/assessments+/$id+/attachments+/$attachmentId";
import {
	action as sectorsAction,
	loader as sectorsList,
} from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/assessments+/$id+/sectors+/_index";
import { action as sectorAction } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/assessments+/$id+/sectors+/$sectorId";
import { loader as declarationsList } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/declarations+/_index";
import {
	action as declarationAction,
	loader as declarationLoader,
} from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/declarations+/$id";
import {
	action as declarationAttachmentsAction,
	loader as declarationAttachmentsList,
} from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/declarations+/$id+/attachments+/_index";
import { action as declarationAttachmentAction } from "~/routes/$lang+/api+/disaster-event+/$disasterEventId+/declarations+/$id+/attachments+/$attachmentId";

// By-id, nested-attachment and sector routes of the DE sub-resource APIs (current behaviour).

const testIds = newRealAuthIds("de-sub-api-id");
const other = { countryAccountId: randomUUID(), countryId: randomUUID() };
const tenantRoot = uploadTenantRoot(testIds.countryAccountId);
// Seeded by migration 20250813075915_populate_category_asset_and_sector_data.
const PRODUCTIVE_SECTOR_ID = "7d5c9d4f-2e3d-45a1-b8f7-9d31a5f4c82a";
const AGRICULTURE_SECTOR_ID = "8cf24ec3-3567-4c40-a5fd-bff9e9a27d87";

type Route = (args: ActionFunctionArgs) => Promise<unknown>;
type Method = "GET" | "POST" | "PUT" | "DELETE";

type Kind = {
	name: "responses" | "assessments" | "declarations";
	list: Route;
	itemLoader: Route;
	itemAction: Route;
	attachmentsList: Route;
	attachmentsAction: Route;
	attachmentAction: Route;
	attachmentRepo: { deleteById: (id: string) => Promise<unknown> };
	insert: (disasterEventId: string, lookups: LookupIds) => Promise<string>;
	exists: (id: string) => Promise<boolean>;
	readText: (id: string) => Promise<string | null>;
	putBody: (text: string) => Record<string, string>;
	insertAttachment: (parentId: string, fileKey: string) => Promise<string>;
	attachmentExists: (id: string) => Promise<boolean>;
};

const FILE = { title: "t", fileName: "f.pdf", fileType: "", fileSize: 0 };

const kinds: Kind[] = [
	{
		name: "responses",
		list: responsesList,
		itemLoader: responseLoader,
		itemAction: responseAction,
		attachmentsList: responseAttachmentsList,
		attachmentsAction: responseAttachmentsAction,
		attachmentAction: responseAttachmentAction,
		attachmentRepo: DisasterEventResponseAttachmentRepository,
		insert: async (disasterEventId, lookups) => {
			const [row] = await dr
				.insert(disasterEventResponseTable)
				.values({
					disasterEventId,
					responseTypeId: lookups.responseTypeId,
					description: "original",
				})
				.returning({ id: disasterEventResponseTable.id });
			return row.id;
		},
		exists: async (id) =>
			(await dr.$count(
				disasterEventResponseTable,
				eq(disasterEventResponseTable.id, id),
			)) === 1,
		readText: async (id) => {
			const [row] = await dr
				.select({ text: disasterEventResponseTable.description })
				.from(disasterEventResponseTable)
				.where(eq(disasterEventResponseTable.id, id));
			return row.text;
		},
		putBody: (text) => ({ description: text }),
		insertAttachment: async (parentId, fileKey) => {
			const [row] = await dr
				.insert(disasterEventResponseAttachmentTable)
				.values({ disasterEventResponseId: parentId, fileKey, ...FILE })
				.returning({ id: disasterEventResponseAttachmentTable.id });
			return row.id;
		},
		attachmentExists: async (id) =>
			(await dr.$count(
				disasterEventResponseAttachmentTable,
				eq(disasterEventResponseAttachmentTable.id, id),
			)) === 1,
	},
	{
		name: "assessments",
		list: assessmentsList,
		itemLoader: assessmentLoader,
		itemAction: assessmentAction,
		attachmentsList: assessmentAttachmentsList,
		attachmentsAction: assessmentAttachmentsAction,
		attachmentAction: assessmentAttachmentAction,
		attachmentRepo: DisasterEventAssessmentAttachmentRepository,
		insert: async (disasterEventId, lookups) => {
			const [row] = await dr
				.insert(disasterEventAssessmentTable)
				.values({
					disasterEventId,
					assessmentTypeId: lookups.assessmentTypeId,
					description: "original",
				})
				.returning({ id: disasterEventAssessmentTable.id });
			return row.id;
		},
		exists: async (id) =>
			(await dr.$count(
				disasterEventAssessmentTable,
				eq(disasterEventAssessmentTable.id, id),
			)) === 1,
		readText: async (id) => {
			const [row] = await dr
				.select({ text: disasterEventAssessmentTable.description })
				.from(disasterEventAssessmentTable)
				.where(eq(disasterEventAssessmentTable.id, id));
			return row.text;
		},
		putBody: (text) => ({ description: text }),
		insertAttachment: async (parentId, fileKey) => {
			const [row] = await dr
				.insert(disasterEventAssessmentAttachmentTable)
				.values({ disasterEventAssessmentId: parentId, fileKey, ...FILE })
				.returning({ id: disasterEventAssessmentAttachmentTable.id });
			return row.id;
		},
		attachmentExists: async (id) =>
			(await dr.$count(
				disasterEventAssessmentAttachmentTable,
				eq(disasterEventAssessmentAttachmentTable.id, id),
			)) === 1,
	},
	{
		name: "declarations",
		list: declarationsList,
		itemLoader: declarationLoader,
		itemAction: declarationAction,
		attachmentsList: declarationAttachmentsList,
		attachmentsAction: declarationAttachmentsAction,
		attachmentAction: declarationAttachmentAction,
		attachmentRepo: DisasterEventDeclarationAttachmentRepository,
		insert: async (disasterEventId) => {
			const [row] = await dr
				.insert(disasterEventDeclarationTable)
				.values({ disasterEventId, type: "national", effects: "original" })
				.returning({ id: disasterEventDeclarationTable.id });
			return row.id;
		},
		exists: async (id) =>
			(await dr.$count(
				disasterEventDeclarationTable,
				eq(disasterEventDeclarationTable.id, id),
			)) === 1,
		readText: async (id) => {
			const [row] = await dr
				.select({ text: disasterEventDeclarationTable.effects })
				.from(disasterEventDeclarationTable)
				.where(eq(disasterEventDeclarationTable.id, id));
			return row.text;
		},
		putBody: (text) => ({ effects: text }),
		insertAttachment: async (parentId, fileKey) => {
			const [row] = await dr
				.insert(disasterEventDeclarationAttachmentTable)
				.values({ disasterEventDeclarationId: parentId, fileKey, ...FILE })
				.returning({ id: disasterEventDeclarationAttachmentTable.id });
			return row.id;
		},
		attachmentExists: async (id) =>
			(await dr.$count(
				disasterEventDeclarationAttachmentTable,
				eq(disasterEventDeclarationAttachmentTable.id, id),
			)) === 1,
	},
];

describe("DE sub-resource APIs by id", () => {
	let secret: string;
	let lookups: LookupIds;
	let ownId: string;
	let otherOwnId: string;
	let foreignId: string;

	function call(
		route: Route,
		disasterEventId: string,
		subPath: string,
		params: Record<string, string>,
		init: { method: Method; json?: unknown },
	) {
		return route(
			buildApiArgs(
				`/en/api/disaster-event/${disasterEventId}/${subPath}`,
				{ disasterEventId, ...params },
				secret,
				init,
			),
		);
	}

	// A real file under the key's tenant, so delete ordering is observable.
	function storeFile(name: string) {
		const dir = path.join(tenantRoot, "disaster-event", ownId, "sub");
		fs.mkdirSync(dir, { recursive: true });
		const file = path.join(dir, name);
		fs.writeFileSync(file, "x");
		return {
			file,
			fileKey: `/uploads/tenant-${testIds.countryAccountId}/disaster-event/${ownId}/sub/${name}`,
		};
	}

	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await createTenant(other);
		secret = await createApiKey(testIds.countryAccountId, testIds.userId);
		lookups = await insertLookupRows();
		ownId = await insertDisasterEvent(testIds.countryAccountId);
		otherOwnId = await insertDisasterEvent(testIds.countryAccountId);
		foreignId = await insertDisasterEvent(other.countryAccountId);
	});

	afterEach(async () => {
		fs.rmSync(tenantRoot, { recursive: true, force: true });
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds, other], testIds.userId);
		await deleteLookupRows(lookups);
	});

	describe.each(kinds)("$name", (kind) => {
		it("GET list for another tenant's event returns 200 with [] (rows filtered, not 404)", async () => {
			await kind.insert(foreignId, lookups);

			const response = (await call(
				kind.list,
				foreignId,
				kind.name,
				{},
				{
					method: "GET",
				},
			)) as Response;

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual([]);
		});

		it("GET, PUT and DELETE another tenant's row return 404 and change nothing", async () => {
			const id = await kind.insert(foreignId, lookups);
			const at = `${kind.name}/${id}`;

			await expect(
				call(kind.itemLoader, foreignId, at, { id }, { method: "GET" }),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				call(
					kind.itemAction,
					foreignId,
					at,
					{ id },
					{
						method: "PUT",
						json: kind.putBody("hijacked"),
					},
				),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				call(kind.itemAction, foreignId, at, { id }, { method: "DELETE" }),
			).rejects.toMatchObject({ status: 404 });

			expect(await kind.readText(id)).toBe("original");
		});

		it("PUT an own row under another own event's id returns 404", async () => {
			const id = await kind.insert(ownId, lookups);

			await expect(
				call(
					kind.itemAction,
					otherOwnId,
					`${kind.name}/${id}`,
					{ id },
					{
						method: "PUT",
						json: kind.putBody("moved"),
					},
				),
			).rejects.toMatchObject({ status: 404 });
			expect(await kind.readText(id)).toBe("original");
		});

		it("PUT an own row updates it (200)", async () => {
			const id = await kind.insert(ownId, lookups);

			const response = (await call(
				kind.itemAction,
				ownId,
				`${kind.name}/${id}`,
				{ id },
				{ method: "PUT", json: kind.putBody("updated") },
			)) as Response;

			expect(response.status).toBe(200);
			expect(await kind.readText(id)).toBe("updated");
		});

		it("DELETE an own row returns 204; its attachment rows cascade but the attachment file stays on disk (current behaviour)", async () => {
			const id = await kind.insert(ownId, lookups);
			const stored = storeFile(`${kind.name}-parent.pdf`);
			const attachmentId = await kind.insertAttachment(id, stored.fileKey);

			const response = (await call(
				kind.itemAction,
				ownId,
				`${kind.name}/${id}`,
				{ id },
				{ method: "DELETE" },
			)) as Response;

			expect(response.status).toBe(204);
			expect(await kind.exists(id)).toBe(false);
			expect(await kind.attachmentExists(attachmentId)).toBe(false);
			expect(fs.existsSync(stored.file)).toBe(true);
		});

		describe("nested attachments", () => {
			it("GET list and POST on another tenant's parent return 404 and write nothing", async () => {
				const id = await kind.insert(foreignId, lookups);
				const at = `${kind.name}/${id}/attachments`;

				await expect(
					call(kind.attachmentsList, foreignId, at, { id }, { method: "GET" }),
				).rejects.toMatchObject({ status: 404 });
				await expect(
					call(
						kind.attachmentsAction,
						foreignId,
						at,
						{ id },
						{
							method: "POST",
							json: {
								title: "t",
								fileName: "x.pdf",
								fileKey: `/uploads/tenant-${testIds.countryAccountId}/disaster-event/${foreignId}/x.pdf`,
							},
						},
					),
				).rejects.toMatchObject({ status: 404 });
				const list = (await call(
					kind.list,
					foreignId,
					kind.name,
					{},
					{
						method: "GET",
					},
				)) as Response;
				expect(await list.json()).toEqual([]);
			});

			it("DELETE removes the file and the row (204)", async () => {
				const id = await kind.insert(ownId, lookups);
				const stored = storeFile(`${kind.name}-a.pdf`);
				const attachmentId = await kind.insertAttachment(id, stored.fileKey);

				const response = (await call(
					kind.attachmentAction,
					ownId,
					`${kind.name}/${id}/attachments/${attachmentId}`,
					{ id, attachmentId },
					{ method: "DELETE" },
				)) as Response;

				expect(response.status).toBe(204);
				expect(fs.existsSync(stored.file)).toBe(false);
				expect(await kind.attachmentExists(attachmentId)).toBe(false);
			});

			it("DELETE removes the file before the row with no transaction: a failing row delete leaves the row pointing at a missing file (current behaviour)", async () => {
				const id = await kind.insert(ownId, lookups);
				const stored = storeFile(`${kind.name}-b.pdf`);
				const attachmentId = await kind.insertAttachment(id, stored.fileKey);
				const spy = vi
					.spyOn(kind.attachmentRepo, "deleteById")
					.mockRejectedValueOnce(new Error("row delete failed"));

				try {
					await expect(
						call(
							kind.attachmentAction,
							ownId,
							`${kind.name}/${id}/attachments/${attachmentId}`,
							{ id, attachmentId },
							{ method: "DELETE" },
						),
					).rejects.toThrow("row delete failed");
				} finally {
					spy.mockRestore();
				}

				expect(fs.existsSync(stored.file)).toBe(false);
				expect(await kind.attachmentExists(attachmentId)).toBe(true);
			});
		});
	});

	describe("assessment sectors", () => {
		async function sectorIdsOf(assessmentId: string) {
			const rows = await dr
				.select({ sectorId: disasterEventAssessmentSectorTable.sectorId })
				.from(disasterEventAssessmentSectorTable)
				.where(
					eq(
						disasterEventAssessmentSectorTable.disasterEventAssessmentId,
						assessmentId,
					),
				);
			return rows.map((row) => row.sectorId).sort();
		}

		async function assessmentWithSector(disasterEventId: string) {
			const id = await kinds[1].insert(disasterEventId, lookups);
			await dr.insert(disasterEventAssessmentSectorTable).values({
				disasterEventAssessmentId: id,
				sectorId: PRODUCTIVE_SECTOR_ID,
			});
			return id;
		}

		function sectors(
			disasterEventId: string,
			id: string,
			init: { method: Method; json?: unknown },
		) {
			return call(
				sectorsAction,
				disasterEventId,
				`assessments/${id}/sectors`,
				{ id },
				init,
			);
		}

		it("GET, POST and PUT on another tenant's assessment return 404 and change nothing", async () => {
			const id = await assessmentWithSector(foreignId);

			await expect(
				call(
					sectorsList,
					foreignId,
					`assessments/${id}/sectors`,
					{ id },
					{
						method: "GET",
					},
				),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				sectors(foreignId, id, {
					method: "POST",
					json: { sectorId: AGRICULTURE_SECTOR_ID },
				}),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				sectors(foreignId, id, { method: "PUT", json: [] }),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				call(
					sectorAction,
					foreignId,
					`assessments/${id}/sectors/${PRODUCTIVE_SECTOR_ID}`,
					{ id, sectorId: PRODUCTIVE_SECTOR_ID },
					{ method: "DELETE" },
				),
			).rejects.toMatchObject({ status: 404 });

			expect(await sectorIdsOf(id)).toEqual([PRODUCTIVE_SECTOR_ID]);
		});

		it("POST adds sectors (201); PUT replaces the whole set", async () => {
			const id = await assessmentWithSector(ownId);

			const added = (await sectors(ownId, id, {
				method: "POST",
				json: { sectorId: AGRICULTURE_SECTOR_ID },
			})) as Response;
			expect(added.status).toBe(201);
			expect(await sectorIdsOf(id)).toEqual(
				[PRODUCTIVE_SECTOR_ID, AGRICULTURE_SECTOR_ID].sort(),
			);

			const replaced = (await sectors(ownId, id, {
				method: "PUT",
				json: [AGRICULTURE_SECTOR_ID],
			})) as Response;
			expect(replaced.status).toBe(200);
			expect(await sectorIdsOf(id)).toEqual([AGRICULTURE_SECTOR_ID]);
		});

		it("PUT with an unknown sector id deletes the existing set, then fails on the FK with no transaction: the old sectors are lost (current behaviour)", async () => {
			const id = await assessmentWithSector(ownId);

			await expect(
				sectors(ownId, id, { method: "PUT", json: [randomUUID()] }),
			).rejects.not.toBeInstanceOf(Response);

			expect(await sectorIdsOf(id)).toEqual([]);
		});

		it("DELETE by sector id removes one sector (204); an absent sector returns 404", async () => {
			const id = await assessmentWithSector(ownId);
			const remove = (sectorId: string) =>
				call(
					sectorAction,
					ownId,
					`assessments/${id}/sectors/${sectorId}`,
					{ id, sectorId },
					{ method: "DELETE" },
				);

			const response = (await remove(PRODUCTIVE_SECTOR_ID)) as Response;
			expect(response.status).toBe(204);
			expect(await sectorIdsOf(id)).toEqual([]);
			await expect(remove(AGRICULTURE_SECTOR_ID)).rejects.toMatchObject({
				status: 404,
			});
		});
	});
});
