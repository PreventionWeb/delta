import { describe, expect, it } from "vitest";
import { HazardousEvent } from "../domain/HazardousEvent";
import {
	buildHazardousEventAuditSnapshot,
	diffAuditSnapshots,
	toSpatialObservationAuditSummary,
} from "./auditSnapshot";

const EVENT_ID = "00000000-0000-4000-8000-000000000001";
const TENANT_ID = "00000000-0000-4000-8000-000000000002";
const HAZARD_ID = "00000000-0000-4000-8000-000000000003";
const CAUSE_ID = "00000000-0000-4000-8000-000000000004";
const OBS_ID = "00000000-0000-4000-8000-000000000005";
const DIV_ID_1 = "00000000-0000-4000-8000-000000000006";
const DIV_ID_2 = "00000000-0000-4000-8000-000000000007";

function makeEvent(
	overrides: Partial<Parameters<typeof HazardousEvent.create>[0]> = {},
) {
	return HazardousEvent.create(
		{
			id: EVENT_ID,
			tenantId: TENANT_ID,
			specificHazardId: HAZARD_ID,
			startDate: "2026-01-10",
			endDate: "2026-01-15",
			nationalSpecification: "Flash Flood",
			description: "Initial description",
			chainsExplanation: "",
			magnitude: "Category 2",
			recordOriginator: "National Agency",
			dataSource: "Bulletin",
			hazardousEventStatus: "ongoing",
			specificHazardLocalName: null,
			specificHazardNationalName: null,
			apiImportId: null,
			createdByUserId: "user-1",
			updatedByUserId: null,
			submittedByUserId: null,
			submittedAt: null,
			createdAt: new Date("2026-01-10T00:00:00.000Z"),
			updatedAt: null,
			hazardDriverIds: [],
			attachments: [],
			fieldValues: [],
			customFieldValues: [],
			...overrides,
		},
		new Set(),
		new Set(),
	);
}

describe("auditSnapshot", () => {
	describe("toSpatialObservationAuditSummary", () => {
		it("returns null when observation is null", () => {
			expect(toSpatialObservationAuditSummary(null)).toBeNull();
		});

		it("maps observation to compact { id, divisionIds, geometryCount }", () => {
			expect(
				toSpatialObservationAuditSummary({
					id: OBS_ID,
					divisionIds: [DIV_ID_1, DIV_ID_2],
					geometries: [{ type: "Point" }, { type: "Polygon" }],
				}),
			).toEqual({
				id: OBS_ID,
				divisionIds: [DIV_ID_1, DIV_ID_2],
				geometryCount: 2,
			});
		});
	});

	describe("buildHazardousEventAuditSnapshot", () => {
		it("omits unused legacy arrays and includes child-table fields", () => {
			const snapshot = buildHazardousEventAuditSnapshot(makeEvent(), {
				causeId: CAUSE_ID,
				causalityExplanation: "Triggered by heavy rain",
				spatialObservation: {
					id: OBS_ID,
					divisionIds: [DIV_ID_1],
					geometryCount: 1,
				},
				workflowStatus: "DRAFT",
			});

			expect(snapshot).not.toHaveProperty("hazardDriverIds");
			expect(snapshot).not.toHaveProperty("fieldValues");
			expect(snapshot).not.toHaveProperty("customFieldValues");
			expect(snapshot.causeId).toBe(CAUSE_ID);
			expect(snapshot.causalityExplanation).toBe("Triggered by heavy rain");
			expect(snapshot.spatialObservation).toEqual({
				id: OBS_ID,
				divisionIds: [DIV_ID_1],
				geometryCount: 1,
			});
			expect(snapshot.workflowStatus).toBe("DRAFT");
			expect(snapshot.attachments).toEqual([]);
		});
	});

	describe("diffAuditSnapshots", () => {
		it("returns only keys whose values changed", () => {
			const before = buildHazardousEventAuditSnapshot(makeEvent(), {
				causeId: null,
				causalityExplanation: null,
				spatialObservation: null,
				workflowStatus: "DRAFT",
			});
			const after = buildHazardousEventAuditSnapshot(
				makeEvent({
					description: "Updated description",
					magnitude: "Category 3",
					updatedByUserId: "user-2",
					updatedAt: new Date("2026-01-12T00:00:00.000Z"),
				}),
				{
					causeId: null,
					causalityExplanation: null,
					spatialObservation: null,
					workflowStatus: "DRAFT",
				},
			);

			const { oldValues, newValues } = diffAuditSnapshots(before, after);

			expect(Object.keys(oldValues).sort()).toEqual([
				"description",
				"magnitude",
				"updatedAt",
				"updatedByUserId",
			]);
			expect(Object.keys(newValues).sort()).toEqual([
				"description",
				"magnitude",
				"updatedAt",
				"updatedByUserId",
			]);
			expect(oldValues.description).toBe("Initial description");
			expect(newValues.description).toBe("Updated description");
			expect(oldValues).not.toHaveProperty("startDate");
			expect(newValues).not.toHaveProperty("startDate");
		});

		it("captures spatialObservation and causeId changes even when core fields are unchanged", () => {
			const event = makeEvent();
			const before = buildHazardousEventAuditSnapshot(event, {
				causeId: null,
				causalityExplanation: null,
				spatialObservation: null,
				workflowStatus: "DRAFT",
			});
			const after = buildHazardousEventAuditSnapshot(event, {
				causeId: CAUSE_ID,
				causalityExplanation: "Linked",
				spatialObservation: {
					id: OBS_ID,
					divisionIds: [DIV_ID_1],
					geometryCount: 2,
				},
				workflowStatus: "DRAFT",
			});

			const { oldValues, newValues } = diffAuditSnapshots(before, after);

			expect(oldValues).toEqual({
				causeId: null,
				causalityExplanation: null,
				spatialObservation: null,
			});
			expect(newValues).toEqual({
				causeId: CAUSE_ID,
				causalityExplanation: "Linked",
				spatialObservation: {
					id: OBS_ID,
					divisionIds: [DIV_ID_1],
					geometryCount: 2,
				},
			});
		});
	});
});
