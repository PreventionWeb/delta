import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import { eq } from "drizzle-orm";
import {
	buildFormArgs,
	createTenant,
	createTenantWithUser,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
	uploadTenantRoot,
	readDisasterEvent,
	readDisasterRecord,
} from "../disaster-event/characterization-helpers";
import { randomUUID } from "crypto";
import { dr } from "~/db.server";
import { entityValidationAssignmentTable } from "~/drizzle/schema/entityValidationAssignmentTable";
import { entityValidationRejectionTable } from "~/drizzle/schema/entityValidationRejectionTable";
import { userCountryAccountsTable } from "~/drizzle/schema/userCountryAccountsTable";
import { emailAssignedValidators } from "~/backend.server/services/emailValidationWorkflowService";
import { action as drEditAction } from "~/routes/$lang+/disaster-record+/edit.$id";
import { action as drDetailAction } from "~/routes/$lang+/disaster-record+/$id";
import { action as deEditAction } from "~/routes/$lang+/disaster-event+/edit.$id";
import { action as deDetailAction } from "~/routes/$lang+/disaster-event+/$id";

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
// No email is sent; the spies also let a test look at the DB mid-transaction.
vi.mock("~/backend.server/services/emailValidationWorkflowService", () => ({
	emailAssignedValidators: vi.fn().mockResolvedValue(undefined),
	emailValidationWorkflowStatusChangeNotificationService: vi
		.fn()
		.mockResolvedValue(undefined),
	emailAssigneesNotificationService: vi.fn().mockResolvedValue(undefined),
}));

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("dr-approval");
const other = { countryAccountId: randomUUID(), countryId: randomUUID() };
const REQUIRED = {
	primaryDataSource: "Survey",
	originatorRecorderInst: "Agency",
};

async function asRole(role: string) {
	await dr
		.update(userCountryAccountsTable)
		.set({ role })
		.where(eq(userCountryAccountsTable.userId, testIds.userId));
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

function saveRecord(id: string, form: Record<string, string>) {
	return drEditAction(
		buildFormArgs(
			`/en/disaster-record/edit/${id}`,
			{ id },
			{ ...REQUIRED, ...form },
		),
	);
}

async function detailAction(
	entity: "disaster-record" | "disaster-event",
	id: string,
	form: Record<string, string>,
) {
	const route = entity === "disaster-record" ? drDetailAction : deDetailAction;
	const response = (await route(
		buildFormArgs(`/en/${entity}/${id}`, { id }, { id, ...form }),
	)) as Response;
	return (await response.json()) as { ok: boolean; message: string };
}

async function assignmentCount(entityId: string) {
	return dr.$count(
		entityValidationAssignmentTable,
		eq(entityValidationAssignmentTable.entityId, entityId),
	);
}

describe("approval workflow", () => {
	let otherCreated: boolean;

	beforeEach(async () => {
		vi.clearAllMocks();
		otherCreated = false;
		await createTenantWithUser(testIds, "admin");
		await asRole("admin");
	});

	afterEach(async () => {
		// The DR edit action's postProcess creates disaster-record/<id>/ on every save.
		fs.rmSync(uploadTenantRoot(testIds.countryAccountId), {
			recursive: true,
			force: true,
		});
		await deleteRealAuthFixtures(
			otherCreated ? [testIds, other] : [testIds],
			testIds.userId,
		);
	});

	describe("DR edit action transitions (handleApprovalWorkflowService)", () => {
		it("submit-validation writes assignments on dr outside the transaction and emails validators before the commit", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);
			const seenDuringEmail: { assignments?: number; status?: string } = {};
			vi.mocked(emailAssignedValidators).mockImplementationOnce(async () => {
				seenDuringEmail.assignments = await assignmentCount(id);
				seenDuringEmail.status = (await readDisasterRecord(id)).approvalStatus;
			});

			const response = await saveRecord(id, {
				approvalStatus: "draft",
				tempAction: "submit-validation",
				tempValidatorUserIds: testIds.userId,
			});

			expect((response as Response).status).toBe(302);
			expect(emailAssignedValidators).toHaveBeenCalledTimes(1);
			// Mid-transaction: the assignment is already committed, the status change is not.
			expect(seenDuringEmail).toEqual({ assignments: 1, status: "draft" });
			const row = await readDisasterRecord(id);
			expect(row.approvalStatus).toBe("waiting-for-validation");
			expect(row.submittedByUserId).toBe(testIds.userId);
			expect(await assignmentCount(id)).toBe(1);
		});

		it("submit-validation without validator ids does nothing", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);

			await saveRecord(id, {
				approvalStatus: "draft",
				tempAction: "submit-validation",
			});

			expect((await readDisasterRecord(id)).approvalStatus).toBe("draft");
			expect(emailAssignedValidators).not.toHaveBeenCalled();
		});

		it("submit-draft moves needs-revision to draft and deletes the assignments", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null, {
				approvalStatus: "needs-revision",
			});
			await dr.insert(entityValidationAssignmentTable).values({
				entityId: id,
				entityType: "disaster_records",
				assignedToUserId: testIds.userId,
				assignedByUserId: testIds.userId,
			});

			await saveRecord(id, {
				approvalStatus: "needs-revision",
				tempAction: "submit-draft",
			});

			expect((await readDisasterRecord(id)).approvalStatus).toBe("draft");
			expect(await assignmentCount(id)).toBe(0);
		});

		it("submit-validate moves draft to validated with no linked-event rule for records", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null);

			await saveRecord(id, {
				approvalStatus: "draft",
				tempAction: "submit-validate",
			});

			const row = await readDisasterRecord(id);
			expect(row.approvalStatus).toBe("validated");
			expect(row.validatedByUserId).toBe(testIds.userId);
		});

		it.each([
			["admin", "published"],
			["data-validator", "draft"],
			["data-collector", "draft"],
		] as const)(
			"submit-publish by %s leaves the record %s (only admin publishes via the edit form)",
			async (role, expected) => {
				await asRole(role);
				const id = await insertDisasterRecord(testIds.countryAccountId, null);

				await saveRecord(id, {
					approvalStatus: "draft",
					tempAction: "submit-publish",
				});

				expect((await readDisasterRecord(id)).approvalStatus).toBe(expected);
			},
		);

		it.each([
			["data-validator", "needs-revision"],
			["data-collector", "validated"],
		] as const)(
			"submit-return by %s on a validated record leaves it %s",
			async (role, expected) => {
				await asRole(role);
				const id = await insertDisasterRecord(testIds.countryAccountId, null, {
					approvalStatus: "validated",
				});

				await saveRecord(id, {
					approvalStatus: "validated",
					tempAction: "submit-return",
				});

				expect((await readDisasterRecord(id)).approvalStatus).toBe(expected);
			},
		);
	});

	describe("DE validate/publish needs an approved same-tenant record", () => {
		function saveEvent(id: string, form: Record<string, string>) {
			return deEditAction(
				buildFormArgs(`/en/disaster-event/edit/${id}`, { id }, form),
			);
		}

		it("copy 1, DE edit action: submit-validate without an approved record throws inside the save and rolls back", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const draftRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				id,
			);

			const response = await saveEvent(id, {
				approvalStatus: "draft",
				linkedDisasterRecordIds: JSON.stringify([draftRecord]),
				tempAction: "submit-validate",
			});

			expect(response).toMatchObject({
				ok: false,
				errors: {
					form: [
						"A validated or published disaster event must have at least one associated published or validated disaster record.",
					],
				},
			});
			expect((await readDisasterEvent(id)).approvalStatus).toBe("draft");
		});

		it("copy 1, DE edit action: submit-validate with an approved record validates", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			const approved = await insertDisasterRecord(
				testIds.countryAccountId,
				id,
				{
					approvalStatus: "validated",
				},
			);

			const response = await saveEvent(id, {
				approvalStatus: "draft",
				linkedDisasterRecordIds: JSON.stringify([approved]),
				tempAction: "submit-validate",
			});

			expect((response as Response).status).toBe(302);
			expect((await readDisasterEvent(id)).approvalStatus).toBe("validated");
		});

		it("copy 2, DE detail action: validate is refused without an approved record, and another tenant's approved record does not count", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await insertDisasterRecord(testIds.countryAccountId, id);
			await createTenant(other);
			otherCreated = true;
			await insertDisasterRecord(other.countryAccountId, id, {
				approvalStatus: "published",
			});

			const result = await detailAction("disaster-event", id, {
				action: "submit-validate",
			});

			expect(result).toEqual({
				ok: false,
				message: "common_err_msg.event_requires_linked_record",
			});
			expect((await readDisasterEvent(id)).approvalStatus).toBe("draft");
		});
	});

	describe("detail-page status actions (processApprovalStatusActionService)", () => {
		it.each([
			["submit-validate", "validated"],
			["submit-publish", "published"],
		] as const)(
			"a data-collector can %s a disaster record by POST (insecure, current behaviour; G22, fixed by 4f/7g)",
			async (action, expected) => {
				await asRole("data-collector");
				const id = await insertDisasterRecord(testIds.countryAccountId, null, {
					approvalStatus: "waiting-for-validation",
				});

				const result = await detailAction("disaster-record", id, { action });

				expect(result.ok).toBe(true);
				expect((await readDisasterRecord(id)).approvalStatus).toBe(expected);
			},
		);

		it("a data-collector can publish a disaster event by POST (insecure, current behaviour; G22, fixed by 4f/7g)", async () => {
			await asRole("data-collector");
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "waiting-for-validation",
			});
			await insertDisasterRecord(testIds.countryAccountId, id, {
				approvalStatus: "validated",
			});

			const result = await detailAction("disaster-event", id, {
				action: "submit-publish",
			});

			expect(result.ok).toBe(true);
			expect((await readDisasterEvent(id)).approvalStatus).toBe("published");
		});

		it("a data-viewer gets 403 (EditData is the only gate)", async () => {
			await asRole("data-viewer");
			const id = await insertDisasterRecord(testIds.countryAccountId, null);

			await expect(
				detailAction("disaster-record", id, { action: "submit-validate" }),
			).rejects.toMatchObject({ status: 403 });
		});

		it("the last approved record of an approved event cannot be returned; a second approved record lifts the guard", async () => {
			const eventId = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
			});
			const only = await insertDisasterRecord(
				testIds.countryAccountId,
				eventId,
				{
					approvalStatus: "published",
				},
			);

			const refused = await detailAction("disaster-record", only, {
				action: "submit-return",
				"rejection-comments": "fix it",
			});
			expect(refused).toEqual({
				ok: false,
				message: "common_err_msg.record_requires_linked_event",
			});
			expect((await readDisasterRecord(only)).approvalStatus).toBe("published");

			await insertDisasterRecord(testIds.countryAccountId, eventId, {
				approvalStatus: "validated",
			});
			const allowed = await detailAction("disaster-record", only, {
				action: "submit-return",
				"rejection-comments": "fix it",
			});
			expect(allowed.ok).toBe(true);
			expect((await readDisasterRecord(only)).approvalStatus).toBe(
				"needs-revision",
			);
		});

		it("return with an empty comment changes the status first, then fails (current behaviour)", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null, {
				approvalStatus: "validated",
			});

			const result = await detailAction("disaster-record", id, {
				action: "submit-return",
				"rejection-comments": "",
			});

			expect(result).toEqual({
				ok: false,
				message: "common_err_msg.rejection_comments_required",
			});
			expect((await readDisasterRecord(id)).approvalStatus).toBe(
				"needs-revision",
			);
			expect(
				await dr.$count(
					entityValidationRejectionTable,
					eq(entityValidationRejectionTable.entityId, id),
				),
			).toBe(0);
		});
	});
});
