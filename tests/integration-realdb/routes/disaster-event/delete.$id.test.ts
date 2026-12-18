import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { eq, or, sql } from "drizzle-orm";
import { createTestHazardousEvent } from "./test-helpers";
import {
	buildRouteArgs,
	createTenant,
	createTenantWithUser,
	deleteDisasterEventsByCountryAccounts,
	deleteLookupRows,
	deleteRealAuthFixtures,
	eventRowExists,
	insertDisasterEvent,
	insertDisasterRecord,
	insertDivision,
	insertLookupRows,
	mockRealAuthSession,
	newRealAuthIds,
	readDisasterEvent,
} from "./characterization-helpers";
import { dr } from "~/db.server";
import { disasterEventAssessmentAttachmentTable } from "~/drizzle/schema/disasterEventAssessmentAttachmentTable";
import { disasterEventAssessmentSectorTable } from "~/drizzle/schema/disasterEventAssessmentSectorTable";
import { disasterEventAssessmentTable } from "~/drizzle/schema/disasterEventAssessmentTable";
import { disasterEventAttachmentTable } from "~/drizzle/schema/disasterEventAttachmentTable";
import { disasterEventDeclarationAttachmentTable } from "~/drizzle/schema/disasterEventDeclarationAttachmentTable";
import { disasterEventDeclarationTable } from "~/drizzle/schema/disasterEventDeclarationTable";
import { disasterEventDivisionTable } from "~/drizzle/schema/disasterEventDivisionTable";
import { disasterEventResponseAttachmentTable } from "~/drizzle/schema/disasterEventResponseAttachmentTable";
import { disasterEventResponseTable } from "~/drizzle/schema/disasterEventResponseTable";
import { disasterEventGeomTable } from "~/drizzle/schema/disasterEventGeomTable";
import { disasterEventLinkTable } from "~/drizzle/schema/disasterEventLink";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { entityValidationAssignmentTable } from "~/drizzle/schema/entityValidationAssignmentTable";
import { entityValidationRejectionTable } from "~/drizzle/schema/entityValidationRejectionTable";
import { eventCausalityTable } from "~/drizzle/schema/eventCausalityTable";
import {
	action as deleteAction,
	loader as deleteLoader,
} from "~/routes/$lang+/disaster-event+/delete.$id";

// Seeded by migration 20250813075915_populate_category_asset_and_sector_data.
const PRODUCTIVE_SECTOR_ID = "7d5c9d4f-2e3d-45a1-b8f7-9d31a5f4c82a";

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

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("de-delete");

const uploadTenantDir = path.resolve(
	process.cwd(),
	"uploads",
	`tenant-${testIds.countryAccountId}`,
);

function callAction(id: string) {
	return deleteAction(
		buildRouteArgs(`/en/disaster-event/delete/${id}`, { id }, "POST"),
	);
}

function callLoader(id: string) {
	return deleteLoader(
		buildRouteArgs(`/en/disaster-event/delete/${id}`, { id }),
	);
}

async function asSession(role: string | null) {
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
	return promise.then(
		() => {
			throw new Error("expected a rejection");
		},
		(error: unknown) => error,
	);
}

function pgCode(error: unknown): string | undefined {
	const cause =
		error instanceof Error && "cause" in error ? error.cause : undefined;
	if (cause && typeof cause === "object" && "code" in cause) {
		return String(cause.code);
	}
	return undefined;
}

async function linkedRecordEventId(recordId: string) {
	const [row] = await dr
		.select({ disasterEventId: disasterRecordsTable.disasterEventId })
		.from(disasterRecordsTable)
		.where(eq(disasterRecordsTable.id, recordId));
	return row.disasterEventId;
}

async function insertValidationRows(entityId: string) {
	await dr.insert(entityValidationAssignmentTable).values({
		entityId,
		entityType: "disaster_event",
		assignedToUserId: testIds.userId,
		assignedByUserId: testIds.userId,
	});
	await dr.insert(entityValidationRejectionTable).values({
		entityId,
		entityType: "disaster_event",
		rejectedByUserId: testIds.userId,
		rejectionMessage: "needs work",
	});
}

async function countValidationRows(entityId: string) {
	const assignments = await dr
		.select({ id: entityValidationAssignmentTable.id })
		.from(entityValidationAssignmentTable)
		.where(eq(entityValidationAssignmentTable.entityId, entityId));
	const rejections = await dr
		.select({ id: entityValidationRejectionTable.id })
		.from(entityValidationRejectionTable)
		.where(eq(entityValidationRejectionTable.entityId, entityId));
	return { assignments: assignments.length, rejections: rejections.length };
}

function writeAttachmentFile(disasterEventId: string): string {
	const dir = path.join(uploadTenantDir, "disaster-event", disasterEventId);
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, "evidence.txt"), "characterization");
	return dir;
}

describe("disaster-event delete.$id.tsx", () => {
	const other = { countryAccountId: randomUUID(), countryId: randomUUID() };
	let otherTenantId: string | null;
	const orphanEventIds: string[] = [];

	async function createOtherTenant() {
		await createTenant(other);
		return other.countryAccountId;
	}

	beforeEach(async () => {
		vi.clearAllMocks();
		otherTenantId = null;
		await createTenantWithUser(testIds, "admin");
		await asSession("admin");
	});

	afterEach(async () => {
		fs.rmSync(uploadTenantDir, { recursive: true, force: true });
		await deleteRealAuthFixtures(
			otherTenantId ? [testIds, other] : [testIds],
			testIds.userId,
			orphanEventIds.splice(0),
		);
	});

	describe("access", () => {
		it("redirects to /en/user/login when there is no session user", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await mockRealAuthSession({
				userId: null,
				role: null,
				countryAccountsId: testIds.countryAccountId,
			});

			const thrown = await captureRejection(callAction(id));

			expect(thrown).toBeInstanceOf(Response);
			expect((thrown as Response).status).toBe(302);
			expect((thrown as Response).headers.get("Location")).toMatch(
				/^\/en\/user\/login/,
			);
			expect(await readDisasterEvent(id)).toBeDefined();
		});

		it("redirects to /en/user/select-instance when the session has no tenant", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await mockRealAuthSession({
				userId: testIds.userId,
				role: "admin",
				countryAccountsId: null,
			});

			const thrown = await captureRejection(callAction(id));

			expect(thrown).toBeInstanceOf(Response);
			expect((thrown as Response).status).toBe(302);
			expect((thrown as Response).headers.get("Location")).toBe(
				"/en/user/select-instance",
			);
		});

		it("returns 403 for a data-viewer (no DeleteDisasterEvent permission) and keeps the row", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await asSession("data-viewer");

			await expect(callAction(id)).rejects.toMatchObject({ status: 403 });
			expect(await readDisasterEvent(id)).toBeDefined();
		});

		it("lets a data-collector delete (holds DeleteDisasterEvent)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await asSession("data-collector");

			const response = await callAction(id);

			expect(response).toBeInstanceOf(Response);
			expect((response as Response).status).toBe(302);
			expect(await readDisasterEvent(id)).toBeUndefined();
			orphanEventIds.push(id);
		});

		it("throws 401 Unauthorized for another tenant's disaster event and keeps the row", async () => {
			otherTenantId = await createOtherTenant();
			const foreignId = await insertDisasterEvent(otherTenantId);

			await expect(callAction(foreignId)).rejects.toMatchObject({
				status: 401,
			});
			expect(await readDisasterEvent(foreignId)).toBeDefined();
		});

		it("rejects with a plain Error, not a 404 Response, for an unknown id (current behaviour)", async () => {
			const thrown = await captureRejection(callAction(randomUUID()));

			expect(thrown).not.toBeInstanceOf(Response);
			expect(thrown).toBeInstanceOf(Error);
			expect((thrown as Error).message).toBe("Id is invalid");
		});

		it("loader returns the display name for an own-tenant event", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				nameNational: "Loader name",
			});

			const data = await callLoader(id);

			expect(data).toEqual({ item: { id, name: "Loader name" } });
		});

		it("loader throws 401 for another tenant's disaster event", async () => {
			otherTenantId = await createOtherTenant();
			const foreignId = await insertDisasterEvent(otherTenantId);

			await expect(callLoader(foreignId)).rejects.toMatchObject({
				status: 401,
			});
		});
	});

	describe("effects", () => {
		it("removes validation rows, unlinks this tenant's records, deletes the DE and redirects to /en/disaster-event", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await insertValidationRows(id);
			const recordId = await insertDisasterRecord(testIds.countryAccountId, id);

			const response = await callAction(id);
			orphanEventIds.push(id);

			expect(response).toBeInstanceOf(Response);
			expect((response as Response).status).toBe(302);
			expect((response as Response).headers.get("Location")).toBe(
				"/en/disaster-event",
			);
			expect(await readDisasterEvent(id)).toBeUndefined();
			expect(await countValidationRows(id)).toEqual({
				assignments: 0,
				rejections: 0,
			});
			expect(await linkedRecordEventId(recordId)).toBeNull();
		});

		it("leaves the event supertype row behind (DEF-075, current behaviour)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);

			await callAction(id);
			orphanEventIds.push(id);

			expect(await readDisasterEvent(id)).toBeUndefined();
			expect(await eventRowExists(id)).toBe(true);
		});

		it.each(["waiting-for-validation", "validated", "published"] as const)(
			"deletes a %s disaster event with no approval-status guard (DEF-077, current behaviour)",
			async (approvalStatus) => {
				const id = await insertDisasterEvent(testIds.countryAccountId, {
					approvalStatus,
				});

				const response = await callAction(id);
				orphanEventIds.push(id);

				expect((response as Response).status).toBe(302);
				expect(await readDisasterEvent(id)).toBeUndefined();
			},
		);

		it("cascades child rows: link, attachment, geometry and event_causality (DE→DE and HE→DE)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const otherDeId = await insertDisasterEvent(testIds.countryAccountId);
			const { hazardousEventId } = await createTestHazardousEvent(
				testIds.countryAccountId,
			);
			await dr
				.insert(disasterEventLinkTable)
				.values({ disasterEventId: id, url: "https://example.org" });
			await dr.insert(disasterEventAttachmentTable).values({
				disasterEventId: id,
				fileKey: "k",
				fileName: "f.txt",
			});
			await dr.insert(disasterEventGeomTable).values({
				disasterEventId: id,
				geom: sql`ST_GeomFromText('POINT(0 0)', 4326)`,
			});
			await dr.insert(eventCausalityTable).values([
				{
					triggeringEntityType: "DE",
					triggeringDisasterEventId: id,
					triggeredEntityType: "DE",
					triggeredDisasterEventId: otherDeId,
				},
				{
					triggeringEntityType: "HE",
					triggeringHazardousEventId: hazardousEventId,
					triggeredEntityType: "DE",
					triggeredDisasterEventId: id,
				},
			]);

			await callAction(id);
			orphanEventIds.push(id);

			const links = await dr
				.select()
				.from(disasterEventLinkTable)
				.where(eq(disasterEventLinkTable.disasterEventId, id));
			const attachments = await dr
				.select()
				.from(disasterEventAttachmentTable)
				.where(eq(disasterEventAttachmentTable.disasterEventId, id));
			const geoms = await dr
				.select({ id: disasterEventGeomTable.id })
				.from(disasterEventGeomTable)
				.where(eq(disasterEventGeomTable.disasterEventId, id));
			const causality = await dr
				.select()
				.from(eventCausalityTable)
				.where(
					or(
						eq(eventCausalityTable.triggeringDisasterEventId, id),
						eq(eventCausalityTable.triggeredDisasterEventId, id),
					),
				);
			expect(links).toHaveLength(0);
			expect(attachments).toHaveLength(0);
			expect(geoms).toHaveLength(0);
			expect(causality).toHaveLength(0);
			expect(await readDisasterEvent(otherDeId)).toBeDefined();
		});

		it("cascades sub-entities: declaration, response, assessment (+ sector) with their attachments, and division rows", async () => {
			const lookups = await insertLookupRows();
			try {
				const id = await insertDisasterEvent(testIds.countryAccountId);
				const divisionId = await insertDivision(
					testIds.countryAccountId,
					"Cascade division",
				);
				const file = {
					title: "t",
					fileKey: "k",
					fileName: "f.pdf",
					fileType: "",
					fileSize: 0,
				};
				const [declaration] = await dr
					.insert(disasterEventDeclarationTable)
					.values({ disasterEventId: id, type: "national" })
					.returning({ id: disasterEventDeclarationTable.id });
				await dr
					.insert(disasterEventDeclarationAttachmentTable)
					.values({ disasterEventDeclarationId: declaration.id, ...file });
				const [response] = await dr
					.insert(disasterEventResponseTable)
					.values({
						disasterEventId: id,
						responseTypeId: lookups.responseTypeId,
					})
					.returning({ id: disasterEventResponseTable.id });
				await dr
					.insert(disasterEventResponseAttachmentTable)
					.values({ disasterEventResponseId: response.id, ...file });
				const [assessment] = await dr
					.insert(disasterEventAssessmentTable)
					.values({
						disasterEventId: id,
						assessmentTypeId: lookups.assessmentTypeId,
					})
					.returning({ id: disasterEventAssessmentTable.id });
				await dr.insert(disasterEventAssessmentSectorTable).values({
					disasterEventAssessmentId: assessment.id,
					sectorId: PRODUCTIVE_SECTOR_ID,
				});
				await dr
					.insert(disasterEventAssessmentAttachmentTable)
					.values({ disasterEventAssessmentId: assessment.id, ...file });
				await dr
					.insert(disasterEventDivisionTable)
					.values({ disasterEventId: id, divisionId });

				await callAction(id);
				orphanEventIds.push(id);

				const counts = {
					declarations: await dr.$count(
						disasterEventDeclarationTable,
						eq(disasterEventDeclarationTable.disasterEventId, id),
					),
					declarationAttachments: await dr.$count(
						disasterEventDeclarationAttachmentTable,
						eq(
							disasterEventDeclarationAttachmentTable.disasterEventDeclarationId,
							declaration.id,
						),
					),
					responses: await dr.$count(
						disasterEventResponseTable,
						eq(disasterEventResponseTable.disasterEventId, id),
					),
					responseAttachments: await dr.$count(
						disasterEventResponseAttachmentTable,
						eq(
							disasterEventResponseAttachmentTable.disasterEventResponseId,
							response.id,
						),
					),
					assessments: await dr.$count(
						disasterEventAssessmentTable,
						eq(disasterEventAssessmentTable.disasterEventId, id),
					),
					assessmentSectors: await dr.$count(
						disasterEventAssessmentSectorTable,
						eq(
							disasterEventAssessmentSectorTable.disasterEventAssessmentId,
							assessment.id,
						),
					),
					assessmentAttachments: await dr.$count(
						disasterEventAssessmentAttachmentTable,
						eq(
							disasterEventAssessmentAttachmentTable.disasterEventAssessmentId,
							assessment.id,
						),
					),
					divisions: await dr.$count(
						disasterEventDivisionTable,
						eq(disasterEventDivisionTable.disasterEventId, id),
					),
				};
				expect(counts).toEqual({
					declarations: 0,
					declarationAttachments: 0,
					responses: 0,
					responseAttachments: 0,
					assessments: 0,
					assessmentSectors: 0,
					assessmentAttachments: 0,
					divisions: 0,
				});
			} finally {
				await deleteDisasterEventsByCountryAccounts([testIds.countryAccountId]);
				await deleteLookupRows(lookups);
			}
		});

		it("removes the tenant attachment directory after the delete", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const dir = writeAttachmentFile(id);

			await callAction(id);
			orphanEventIds.push(id);

			expect(fs.existsSync(dir)).toBe(false);
		});

		it("fails with a raw FK error (23503, not a Response) when another event names it as legacy parent; nothing is removed (DEF-076, current behaviour)", async () => {
			const parentId = await insertDisasterEvent(testIds.countryAccountId);
			await insertDisasterEvent(testIds.countryAccountId, {
				disasterEventId: parentId,
			});
			await insertValidationRows(parentId);
			const recordId = await insertDisasterRecord(
				testIds.countryAccountId,
				parentId,
			);
			const dir = writeAttachmentFile(parentId);

			const thrown = await captureRejection(callAction(parentId));

			expect(thrown).not.toBeInstanceOf(Response);
			expect(pgCode(thrown)).toBe("23503");
			expect(await readDisasterEvent(parentId)).toBeDefined();
			expect(await countValidationRows(parentId)).toEqual({
				assignments: 1,
				rejections: 1,
			});
			expect(await linkedRecordEventId(recordId)).toBe(parentId);
			expect(fs.existsSync(dir)).toBe(true);
		});

		it("fails with a raw FK error when another tenant's record is linked: only this tenant's records are unlinked", async () => {
			otherTenantId = await createOtherTenant();
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const foreignRecordId = await insertDisasterRecord(otherTenantId, id);

			const thrown = await captureRejection(callAction(id));

			expect(thrown).not.toBeInstanceOf(Response);
			expect(pgCode(thrown)).toBe("23503");
			expect(await readDisasterEvent(id)).toBeDefined();
			expect(await linkedRecordEventId(foreignRecordId)).toBe(id);
		});
	});
});
