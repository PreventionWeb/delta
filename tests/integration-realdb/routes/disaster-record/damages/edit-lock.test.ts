import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { RouterContextProvider } from "react-router";
import { and, eq } from "drizzle-orm";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
	TEST_BASE_URL,
} from "../../../test-helpers";
import { createTestDamage } from "./test-helpers";
import { dr } from "~/db.server";
import { damagesTable } from "~/drizzle/schema/damagesTable";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { action as editAction } from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/damages+/edit.$id";

// G15 pins: the approval lock is not enforced on damages saves today.

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-dmg-lock@");

setupSessionMocks();

type EditActionArgs = Parameters<typeof editAction>[0];

function buildActionArgs(params: {
	recordId: string;
	id: string;
	formData: Record<string, string>;
}): EditActionArgs {
	const form = new URLSearchParams({
		...params.formData,
		_action: params.id === "new" ? "create" : "update",
	});
	const url = `${TEST_BASE_URL}/en/disaster-record/edit-sub/${params.recordId}/damages/edit/${params.id}`;
	return {
		request: new Request(url, {
			method: "POST",
			body: form,
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
		}),
		url: new URL(url),
		pattern: "/:lang/disaster-record/edit-sub/:disRecId/damages/edit/:id",
		params: { lang: "en", disRecId: params.recordId, id: params.id },
		context: new RouterContextProvider(),
	};
}

async function setApprovalStatus(
	recordId: string,
	approvalStatus: "published" | "validated" | "waiting-for-validation",
) {
	await dr
		.update(disasterRecordsTable)
		.set({ approvalStatus })
		.where(eq(disasterRecordsTable.id, recordId));
}

async function readApprovalStatus(recordId: string) {
	const [row] = await dr
		.select({ approvalStatus: disasterRecordsTable.approvalStatus })
		.from(disasterRecordsTable)
		.where(eq(disasterRecordsTable.id, recordId));
	return row.approvalStatus;
}

describe("damages edit action on an approval-locked record (G15)", () => {
	let fixture: Awaited<ReturnType<typeof createTestDamage>>;

	beforeEach(async () => {
		vi.clearAllMocks();
		await mockSessionValues(testIds);
		await createTestUser(testIds);
		fixture = await createTestDamage(testIds.countryAccountId);
	});

	afterEach(async () => {
		await cleanupTestUser(testIds);
	});

	describe.each(["published", "validated", "waiting-for-validation"] as const)(
		"record status %s",
		(status) => {
			it(`creates damages on a ${status} record (insecure, current behaviour; G15, fixed by 6b-2)`, async () => {
				await setApprovalStatus(fixture.disasterRecordId, status);

				const response = await editAction(
					buildActionArgs({
						recordId: fixture.disasterRecordId,
						id: "new",
						formData: {
							recordId: fixture.disasterRecordId,
							sectorId: fixture.sectorId,
							assetId: fixture.assetId,
							pdDisruptionDescription: `Created on ${status} record`,
						},
					}),
				);

				expect(response).toBeInstanceOf(Response);
				expect((response as Response).status).toBe(302);
				const created = await dr
					.select({ id: damagesTable.id })
					.from(damagesTable)
					.where(
						and(
							eq(damagesTable.recordId, fixture.disasterRecordId),
							eq(
								damagesTable.pdDisruptionDescription,
								`Created on ${status} record`,
							),
						),
					);
				expect(created).toHaveLength(1);
				expect(await readApprovalStatus(fixture.disasterRecordId)).toBe(status);
			});

			it(`updates damages on a ${status} record (insecure, current behaviour; G15, fixed by 6b-2)`, async () => {
				await setApprovalStatus(fixture.disasterRecordId, status);

				const response = await editAction(
					buildActionArgs({
						recordId: fixture.disasterRecordId,
						id: fixture.damageId,
						formData: {
							recordId: fixture.disasterRecordId,
							sectorId: fixture.sectorId,
							assetId: fixture.assetId,
							pdDisruptionDescription: `Updated on ${status} record`,
						},
					}),
				);

				expect(response).toBeInstanceOf(Response);
				expect((response as Response).status).toBe(302);
				const [row] = await dr
					.select({ value: damagesTable.pdDisruptionDescription })
					.from(damagesTable)
					.where(eq(damagesTable.id, fixture.damageId));
				expect(row.value).toBe(`Updated on ${status} record`);
				expect(await readApprovalStatus(fixture.disasterRecordId)).toBe(status);
			});
		},
	);
});
