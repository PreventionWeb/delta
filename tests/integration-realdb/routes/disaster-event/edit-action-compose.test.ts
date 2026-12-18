import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { and, eq, or } from "drizzle-orm";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
	createOtherTenant,
	cleanupOtherTenant,
} from "../../test-helpers";
import { createTestHazardousEvent } from "./test-helpers";
import {
	buildFormArgs,
	deleteDisasterEventsByCountryAccounts,
	deleteDivisionsByCountryAccounts,
	deleteLookupRows,
	insertDisasterEvent,
	insertDisasterRecord,
	insertDivision,
	insertLookupRows,
	LookupIds,
	readDisasterEvent,
} from "./characterization-helpers";
import {
	PRODUCTIVE_SECTOR_ID,
	readEventTotals,
} from "../disaster-record/sector-relations/test-helpers";
import { dr } from "~/db.server";
import { DisasterEventAssessmentRepository } from "~/db/queries/disasterEventAssessmentRepository";
import { DisasterEventAttachmentRepository } from "~/db/queries/disasterEventAttachmentRepository";
import { DisasterEventDeclarationRepository } from "~/db/queries/disasterEventDeclarationRepository";
import { DisasterEventGeomRepository } from "~/db/queries/disasterEventGeomRepository";
import { DisasterEventLinkRepository } from "~/db/queries/disasterEventLinkRepository";
import { DisasterEventResponseRepository } from "~/db/queries/disasterEventResponseRepository";
import { DisasterRecordsRepository } from "~/db/queries/disasterRecordsRepository";
import { EventCausalityRepository } from "~/db/queries/eventCausalityRepository";
import { disasterEventAssessmentSectorTable } from "~/drizzle/schema/disasterEventAssessmentSectorTable";
import { disasterEventAssessmentTable } from "~/drizzle/schema/disasterEventAssessmentTable";
import { disasterEventAttachmentTable } from "~/drizzle/schema/disasterEventAttachmentTable";
import { disasterEventDeclarationTable } from "~/drizzle/schema/disasterEventDeclarationTable";
import { disasterEventDivisionTable } from "~/drizzle/schema/disasterEventDivisionTable";
import { disasterEventLinkTable } from "~/drizzle/schema/disasterEventLink";
import { disasterEventResponseTable } from "~/drizzle/schema/disasterEventResponseTable";
import { disasterEventTable } from "~/drizzle/schema/disasterEventTable";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { eventCausalityTable } from "~/drizzle/schema/eventCausalityTable";
import { action as editAction } from "~/routes/$lang+/disaster-event+/edit.$id";
import { handleApprovalWorkflowService } from "~/backend.server/services/approvalWorkflowService";

// Pass-through spy so the approval step's position can be read.
vi.mock(
	"~/backend.server/services/approvalWorkflowService",
	async (importOriginal) => {
		const original =
			await importOriginal<
				typeof import("~/backend.server/services/approvalWorkflowService")
			>();
		return {
			...original,
			handleApprovalWorkflowService: vi.fn(
				original.handleApprovalWorkflowService,
			),
		};
	},
);

// 0b pins for the DE edit action's compose steps (current behaviour).

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-de-compose@");

setupSessionMocks();

function save(id: string, form: Record<string, string>) {
	return editAction(
		buildFormArgs(`/en/disaster-event/edit/${id}`, { id }, form),
	);
}

function subEntityForm(lookups: LookupIds): Record<string, string> {
	return {
		disasterEventDeclarations: JSON.stringify([
			{
				type: "national",
				effects: "declared",
				declarationStatusId: lookups.declarationStatusId,
			},
		]),
		disasterEventResponses: JSON.stringify([
			{ type: lookups.responseType, description: "relief" },
		]),
		disasterEventAssessments: JSON.stringify([
			{
				assessmentTypeId: lookups.assessmentTypeId,
				description: "rapid",
				sectorIds: [PRODUCTIVE_SECTOR_ID],
			},
		]),
		disasterEventLinks: JSON.stringify([
			{ url: "https://example.org/report", title: "Report" },
		]),
	};
}

async function subEntityRows(disasterEventId: string) {
	const declarations = await dr
		.select({
			id: disasterEventDeclarationTable.id,
			effects: disasterEventDeclarationTable.effects,
		})
		.from(disasterEventDeclarationTable)
		.where(eq(disasterEventDeclarationTable.disasterEventId, disasterEventId));
	const responses = await dr
		.select({
			id: disasterEventResponseTable.id,
			description: disasterEventResponseTable.description,
		})
		.from(disasterEventResponseTable)
		.where(eq(disasterEventResponseTable.disasterEventId, disasterEventId));
	const assessments = await dr
		.select({
			id: disasterEventAssessmentTable.id,
			description: disasterEventAssessmentTable.description,
		})
		.from(disasterEventAssessmentTable)
		.where(eq(disasterEventAssessmentTable.disasterEventId, disasterEventId));
	const sectors =
		assessments.length === 0
			? []
			: await dr
					.select({
						id: disasterEventAssessmentSectorTable.id,
						sectorId: disasterEventAssessmentSectorTable.sectorId,
					})
					.from(disasterEventAssessmentSectorTable)
					.where(
						eq(
							disasterEventAssessmentSectorTable.disasterEventAssessmentId,
							assessments[0].id,
						),
					);
	const links = await dr
		.select({
			id: disasterEventLinkTable.id,
			url: disasterEventLinkTable.url,
		})
		.from(disasterEventLinkTable)
		.where(eq(disasterEventLinkTable.disasterEventId, disasterEventId));
	return { declarations, responses, assessments, sectors, links };
}

async function causalityRowsFor(disasterEventId: string) {
	return dr
		.select()
		.from(eventCausalityTable)
		.where(
			or(
				eq(eventCausalityTable.triggeringDisasterEventId, disasterEventId),
				eq(eventCausalityTable.triggeredDisasterEventId, disasterEventId),
			),
		);
}

async function recordEventId(recordId: string) {
	const [row] = await dr
		.select({ disasterEventId: disasterRecordsTable.disasterEventId })
		.from(disasterRecordsTable)
		.where(eq(disasterRecordsTable.id, recordId));
	return row.disasterEventId;
}

async function divisionIdsFor(disasterEventId: string) {
	const rows = await dr
		.select({ divisionId: disasterEventDivisionTable.divisionId })
		.from(disasterEventDivisionTable)
		.where(eq(disasterEventDivisionTable.disasterEventId, disasterEventId));
	return rows.map((row) => row.divisionId);
}

async function setTotals(disasterEventId: string, value: string) {
	await dr
		.update(disasterEventTable)
		.set({
			repairCostsLocalCurrencyCalc: value,
			replacementCostsLocalCurrencyCalc: value,
			rehabilitationCostsLocalCurrencyCalc: value,
			recoveryNeedsLocalCurrencyCalc: value,
		})
		.where(eq(disasterEventTable.id, disasterEventId));
}

describe("DE edit action compose steps", () => {
	let lookups: LookupIds;
	const otherTenantIds: string[] = [];

	async function newOtherTenant() {
		const id = await createOtherTenant();
		otherTenantIds.push(id);
		return id;
	}

	beforeEach(async () => {
		vi.clearAllMocks();
		await mockSessionValues(testIds);
		await createTestUser(testIds);
		lookups = await insertLookupRows();
	});

	afterEach(async () => {
		const tenants = [testIds.countryAccountId, ...otherTenantIds.splice(0)];
		await deleteDisasterEventsByCountryAccounts(tenants);
		await deleteDivisionsByCountryAccounts(tenants);
		await deleteLookupRows(lookups);
		await cleanupOtherTenant();
		await cleanupTestUser(testIds);
	});

	describe("save order", () => {
		// The HE tenant guard runs first: pinned by the DEF-004 "without committing" tests in edit.$id.test.ts.
		it.each(["update", "create"] as const)(
			"%s runs DE save → declarations → responses → assessments → attachments → links → HE causality → DE↔DE causality → DR links → approval workflow",
			async (branch) => {
				const id =
					branch === "update"
						? await insertDisasterEvent(testIds.countryAccountId)
						: "new";
				const { hazardousEventId } = await createTestHazardousEvent(
					testIds.countryAccountId,
				);
				const spies = {
					deUpdate: vi.spyOn(
						DisasterEventGeomRepository,
						"deleteByDisasterEventId",
					),
					declarations: vi.spyOn(
						DisasterEventDeclarationRepository,
						"deleteByDisasterEventId",
					),
					responses: vi.spyOn(
						DisasterEventResponseRepository,
						"deleteByDisasterEventId",
					),
					assessments: vi.spyOn(
						DisasterEventAssessmentRepository,
						"deleteByDisasterEventId",
					),
					attachments: vi.spyOn(
						DisasterEventAttachmentRepository,
						"deleteByDisasterEventIdExceptAttachmentIds",
					),
					links: vi.spyOn(
						DisasterEventLinkRepository,
						"deleteByDisasterEventId",
					),
					heCausality: vi.spyOn(EventCausalityRepository, "createMany"),
					deCausality: vi.spyOn(
						EventCausalityRepository,
						"listCurrentDisasterEventLinks",
					),
					drLinks: vi.spyOn(
						DisasterRecordsRepository,
						"getIdsByDisasterEventIdAndCountryAccountsId",
					),
				};
				const steps = {
					...spies,
					approval: vi.mocked(handleApprovalWorkflowService),
				};

				try {
					const response = await save(id, {
						approvalStatus: "draft",
						existingAttachmentIds: "[]",
						disasterEventLinks: "[]",
						linkedTriggeringHazardousEventIds: JSON.stringify([
							hazardousEventId,
						]),
					});
					expect((response as Response).status).toBe(302);

					const order = Object.entries(steps)
						.map(([step, spy]) => {
							expect(spy, step).toHaveBeenCalledTimes(1);
							return { step, at: spy.mock.invocationCallOrder[0] };
						})
						.sort((a, b) => a.at - b.at)
						.map((entry) => entry.step);
					expect(order).toEqual(Object.keys(steps));
				} finally {
					Object.values(spies).forEach((spy) => spy.mockRestore());
				}
			},
		);
	});

	describe("delete-all-and-recreate", () => {
		it("replaces declarations, responses, assessments (+ sectors) and links on every save: same content, new ids", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const form = { approvalStatus: "draft", ...subEntityForm(lookups) };

			await save(id, form);
			const first = await subEntityRows(id);
			await save(id, form);
			const second = await subEntityRows(id);

			for (const key of [
				"declarations",
				"responses",
				"assessments",
				"sectors",
				"links",
			] as const) {
				expect(first[key], key).toHaveLength(1);
				expect(second[key], key).toHaveLength(1);
				expect(second[key][0].id, key).not.toBe(first[key][0].id);
			}
			expect(second.declarations[0].effects).toBe("declared");
			expect(second.responses[0].description).toBe("relief");
			expect(second.assessments[0].description).toBe("rapid");
			expect(second.sectors[0].sectorId).toBe(PRODUCTIVE_SECTOR_ID);
			expect(second.links[0].url).toBe("https://example.org/report");
		});

		it("a save without the declarations, responses and assessments fields deletes those rows", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await save(id, { approvalStatus: "draft", ...subEntityForm(lookups) });

			await save(id, { approvalStatus: "draft" });

			const rows = await subEntityRows(id);
			expect(rows.declarations).toHaveLength(0);
			expect(rows.responses).toHaveLength(0);
			expect(rows.assessments).toHaveLength(0);
		});

		it("a save without the disasterEventLinks and existingAttachmentIds fields keeps links and attachments", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await save(id, { approvalStatus: "draft", ...subEntityForm(lookups) });
			await dr.insert(disasterEventAttachmentTable).values({
				disasterEventId: id,
				fileKey: "k",
				fileName: "kept.pdf",
			});

			await save(id, { approvalStatus: "draft" });

			const attachments = await dr
				.select()
				.from(disasterEventAttachmentTable)
				.where(eq(disasterEventAttachmentTable.disasterEventId, id));
			expect((await subEntityRows(id)).links).toHaveLength(1);
			expect(attachments).toHaveLength(1);
		});

		it("a save without linkedDisasterRecordIds and the causality id fields unlinks the records and deletes the causality rows", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const otherDe = await insertDisasterEvent(testIds.countryAccountId);
			const { hazardousEventId } = await createTestHazardousEvent(
				testIds.countryAccountId,
			);
			const recordId = await insertDisasterRecord(testIds.countryAccountId, id);
			await dr.insert(eventCausalityTable).values([
				{
					triggeringEntityType: "DE",
					triggeringDisasterEventId: otherDe,
					triggeredEntityType: "DE",
					triggeredDisasterEventId: id,
				},
				{
					triggeringEntityType: "HE",
					triggeringHazardousEventId: hazardousEventId,
					triggeredEntityType: "DE",
					triggeredDisasterEventId: id,
				},
			]);

			const response = await save(id, { approvalStatus: "draft" });

			expect((response as Response).status).toBe(302);
			expect(await recordEventId(recordId)).toBeNull();
			expect(await causalityRowsFor(id)).toHaveLength(0);
		});
	});

	describe("footprint division rows", () => {
		it("writes disaster_event_division rows for the tenant's selected divisions and replaces them on the next save", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const first = await insertDivision(testIds.countryAccountId, "North");
			const second = await insertDivision(testIds.countryAccountId, "South");

			await save(id, {
				approvalStatus: "draft",
				selectedDivisionItems: JSON.stringify([{ key: first, label: "North" }]),
			});
			expect(await divisionIdsFor(id)).toEqual([first]);

			await save(id, {
				approvalStatus: "draft",
				selectedDivisionItems: JSON.stringify([
					{ key: second, label: "South" },
				]),
			});
			expect(await divisionIdsFor(id)).toEqual([second]);

			await save(id, { approvalStatus: "draft" });
			expect(await divisionIdsFor(id)).toEqual([]);
		});

		it("ignores another tenant's division id", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const otherTenantId = await newOtherTenant();
			const foreignDivision = await insertDivision(otherTenantId, "Foreign");

			const response = await save(id, {
				approvalStatus: "draft",
				selectedDivisionItems: JSON.stringify([
					{ key: foreignDivision, label: "Foreign" },
				]),
			});

			expect((response as Response).status).toBe(302);
			expect(await divisionIdsFor(id)).toEqual([]);
		});
	});

	describe("DE↔DE cycle (DEF-047)", () => {
		it("returns ok:false after the earlier steps ran, and formSave commits them; DR links and the approval workflow do not run (current behaviour)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "needs-revision",
				nameNational: "Before cycle",
			});
			const downstream = await insertDisasterEvent(testIds.countryAccountId);
			await dr.insert(eventCausalityTable).values({
				triggeringEntityType: "DE",
				triggeringDisasterEventId: id,
				triggeredEntityType: "DE",
				triggeredDisasterEventId: downstream,
			});
			const { hazardousEventId } = await createTestHazardousEvent(
				testIds.countryAccountId,
			);
			const recordId = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);

			const response = await save(id, {
				approvalStatus: "needs-revision",
				nameNational: "Committed despite cycle",
				...subEntityForm(lookups),
				linkedTriggeringHazardousEventIds: JSON.stringify([hazardousEventId]),
				linkedTriggeringDisasterEventIds: JSON.stringify([downstream]),
				linkedDisasterRecordIds: JSON.stringify([recordId]),
				tempAction: "submit-draft",
			});

			if (response instanceof Response) {
				throw new Error("expected a form response, got a redirect");
			}
			expect(response.ok).toBe(false);
			if (response.ok) return;
			expect(response.errors.form?.[0]).toMatch(
				/^disaster_event\.cycle_triggering_not_allowed/,
			);
			expect(response.errors.form?.[0]).toContain(downstream.slice(0, 8));

			const row = await readDisasterEvent(id);
			expect(row.nameNational).toBe("Committed despite cycle");
			const rows = await subEntityRows(id);
			expect(rows.declarations).toHaveLength(1);
			expect(rows.responses).toHaveLength(1);
			expect(rows.assessments).toHaveLength(1);
			expect(rows.links).toHaveLength(1);
			const heRows = await dr
				.select()
				.from(eventCausalityTable)
				.where(
					and(
						eq(
							eventCausalityTable.triggeringHazardousEventId,
							hazardousEventId,
						),
						eq(eventCausalityTable.triggeredDisasterEventId, id),
					),
				);
			expect(heRows).toHaveLength(1);
			// Not reached: the DE↔DE rows, DR links and approval workflow.
			const deRows = (await causalityRowsFor(id)).filter(
				(causality) => causality.triggeringEntityType === "DE",
			);
			expect(
				deRows.map((causality) => causality.triggeredDisasterEventId),
			).toEqual([downstream]);
			expect(await recordEventId(recordId)).toBeNull();
			expect(row.approvalStatus).toBe("needs-revision");
		});

		it("control: the same submit-draft on a save without a cycle moves needs-revision to draft", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "needs-revision",
			});

			const response = await save(id, {
				approvalStatus: "needs-revision",
				tempAction: "submit-draft",
			});

			expect((response as Response).status).toBe(302);
			expect((await readDisasterEvent(id)).approvalStatus).toBe("draft");
		});
	});

	describe("DR linking", () => {
		it("moves an own record to this event and recalculates only this event's totals; the old event's totals stay stale", async () => {
			const oldEvent = await insertDisasterEvent(testIds.countryAccountId);
			const newEvent = await insertDisasterEvent(testIds.countryAccountId);
			const recordId = await insertDisasterRecord(
				testIds.countryAccountId,
				oldEvent,
			);
			await setTotals(oldEvent, "999");
			await setTotals(newEvent, "999");

			const response = await save(newEvent, {
				approvalStatus: "draft",
				linkedDisasterRecordIds: JSON.stringify([recordId]),
			});

			expect((response as Response).status).toBe(302);
			expect(await recordEventId(recordId)).toBe(newEvent);
			expect(await readEventTotals(oldEvent)).toEqual({
				repair: "999",
				replacement: "999",
				rehabilitation: "999",
				recovery: "999",
			});
			expect(await readEventTotals(newEvent)).toEqual({
				repair: "0",
				replacement: "0",
				rehabilitation: "0",
				recovery: "0",
			});
		});

		it("unlinking a record (omitted from linkedDisasterRecordIds) leaves this event's totals stale (current behaviour)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const recordId = await insertDisasterRecord(testIds.countryAccountId, id);
			await setTotals(id, "999");

			const response = await save(id, { approvalStatus: "draft" });

			expect((response as Response).status).toBe(302);
			expect(await recordEventId(recordId)).toBeNull();
			expect((await readEventTotals(id)).repair).toBe("999");
		});

		it("another tenant's record fails disasterRecordsUpdate's tenant check; the action throws and formSave rolls the whole save back", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				nameNational: "Before",
			});
			const otherTenantId = await newOtherTenant();
			const foreignRecord = await insertDisasterRecord(otherTenantId, null);

			const response = await save(id, {
				approvalStatus: "draft",
				nameNational: "Rolled back",
				linkedDisasterRecordIds: JSON.stringify([foreignRecord]),
			});

			if (response instanceof Response) {
				throw new Error("expected a form response, got a redirect");
			}
			expect(response).toMatchObject({
				ok: false,
				errors: {
					form: [
						`Failed to link disaster record ${foreignRecord} to disaster event ${id}`,
					],
				},
			});
			expect((await readDisasterEvent(id)).nameNational).toBe("Before");
			expect(await recordEventId(foreignRecord)).toBeNull();
		});
	});
});
