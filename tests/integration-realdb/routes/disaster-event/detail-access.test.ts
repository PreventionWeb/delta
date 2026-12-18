import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { createTestHazardousEvent } from "./test-helpers";
import {
	buildRouteArgs,
	createTenant,
	createTenantWithUser,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	mockRealAuthSession,
	newRealAuthIds,
} from "./characterization-helpers";
import { dr } from "~/db.server";
import { disasterEventAttachmentTable } from "~/drizzle/schema/disasterEventAttachmentTable";
import { disasterEventLinkTable } from "~/drizzle/schema/disasterEventLink";
import { hazardousEventTable } from "~/drizzle/schema/hazardousEventTable";
import { eq } from "drizzle-orm";
import { loader as viewLoader } from "~/routes/$lang+/disaster-event+/$id";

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
const testIds = newRealAuthIds("de-detail");
const other = { countryAccountId: randomUUID(), countryId: randomUUID() };

function callLoader(id: string) {
	return viewLoader(buildRouteArgs(`/en/disaster-event/${id}`, { id }));
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
	return promise.then(
		() => {
			throw new Error("expected a rejection");
		},
		(error: unknown) => error,
	);
}

async function asPublicVisitor(countryAccountsId: string | null) {
	await mockRealAuthSession({ userId: null, role: null, countryAccountsId });
}

async function asUser(role: string, countryAccountsId: string | null) {
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId,
	});
}

describe("disaster-event $id.tsx loader (real auth wrappers)", () => {
	let otherCreated: boolean;

	beforeEach(async () => {
		vi.clearAllMocks();
		otherCreated = false;
		await createTenantWithUser(testIds, "data-viewer");
	});

	afterEach(async () => {
		await deleteRealAuthFixtures(
			otherCreated ? [testIds, other] : [testIds],
			testIds.userId,
		);
	});

	describe("public visitor (no session user)", () => {
		it("gets a published record when the tenant makes approved records public", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
			});
			await asPublicVisitor(testIds.countryAccountId);

			const data = await callLoader(id);

			expect(data.isPublic).toBe(true);
			expect(data.item.id).toBe(id);
		});

		it.each(["draft", "waiting-for-validation", "validated"] as const)(
			"gets 404 'item is private' for a %s record",
			async (approvalStatus) => {
				const id = await insertDisasterEvent(testIds.countryAccountId, {
					approvalStatus,
				});
				await asPublicVisitor(testIds.countryAccountId);

				const thrown = await captureRejection(callLoader(id));

				expect(thrown).toBeInstanceOf(Response);
				expect((thrown as Response).status).toBe(404);
				expect(await (thrown as Response).text()).toBe(
					"Permission denied, item is private",
				);
			},
		);

		it("without a session tenant cookie is redirected to /en/user/select-instance, not 401 (current behaviour)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
			});
			await asPublicVisitor(null);

			const thrown = await captureRejection(callLoader(id));

			expect(thrown).toBeInstanceOf(Response);
			expect((thrown as Response).status).toBe(302);
			expect((thrown as Response).headers.get("Location")).toBe(
				"/en/user/select-instance",
			);
		});

		it("is redirected to /en/user/login when the tenant does not make approved records public", async () => {
			await deleteRealAuthFixtures([testIds], testIds.userId);
			await createTenantWithUser(testIds, "data-viewer", {
				approvedRecordsArePublic: false,
			});
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
			});
			await asPublicVisitor(testIds.countryAccountId);

			const thrown = await captureRejection(callLoader(id));

			expect(thrown).toBeInstanceOf(Response);
			expect((thrown as Response).status).toBe(302);
			expect((thrown as Response).headers.get("Location")).toMatch(
				/^\/en\/user\/login/,
			);
		});

		it("gets 401 for another tenant's published record", async () => {
			await createTenant(other);
			otherCreated = true;
			const foreignId = await insertDisasterEvent(other.countryAccountId, {
				approvalStatus: "published",
			});
			await asPublicVisitor(testIds.countryAccountId);

			await expect(callLoader(foreignId)).rejects.toMatchObject({
				status: 401,
			});
		});

		it("does not see a linked hazardous event that is not published", async () => {
			const { hazardousEventId } = await createTestHazardousEvent(
				testIds.countryAccountId,
			);
			await dr
				.update(hazardousEventTable)
				.set({ approvalStatus: "draft" })
				.where(eq(hazardousEventTable.id, hazardousEventId));
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
				hazardousEventId,
			});
			await asPublicVisitor(testIds.countryAccountId);

			const data = await callLoader(id);

			expect(data.item.hazardousEventId).toBe(hazardousEventId);
			expect(data.item.hazardousEvent).toBeUndefined();
		});
	});

	describe("logged-in user", () => {
		it("sees a draft record of their tenant (no status filter on detail)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await asUser("data-viewer", testIds.countryAccountId);

			const data = await callLoader(id);

			expect(data.isPublic).toBe(false);
			expect(data.item.approvalStatus).toBe("draft");
		});

		it("without a session tenant is redirected to /en/user/select-instance (the 401 pin in $id.test.ts relies on the stubbed wrapper)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await asUser("data-viewer", null);

			const thrown = await captureRejection(callLoader(id));

			expect((thrown as Response).status).toBe(302);
			expect((thrown as Response).headers.get("Location")).toBe(
				"/en/user/select-instance",
			);
		});

		it("gets 403 when the session has no role in the tenant", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
			});
			await mockRealAuthSession({
				userId: testIds.userId,
				role: null,
				countryAccountsId: testIds.countryAccountId,
			});

			await expect(callLoader(id)).rejects.toMatchObject({ status: 403 });
		});

		it("gets 401 for another tenant's draft record", async () => {
			await createTenant(other);
			otherCreated = true;
			const foreignId = await insertDisasterEvent(other.countryAccountId);
			await asUser("admin", testIds.countryAccountId);

			await expect(callLoader(foreignId)).rejects.toMatchObject({
				status: 401,
			});
		});

		it("reads child rows by disaster event id (links, attachments)", async () => {
			const id = await insertDisasterEvent(testIds.countryAccountId);
			await dr
				.insert(disasterEventLinkTable)
				.values({ disasterEventId: id, url: "https://example.org/de" });
			await dr.insert(disasterEventAttachmentTable).values({
				disasterEventId: id,
				fileKey: "key",
				fileName: "report.pdf",
			});
			await asUser("data-viewer", testIds.countryAccountId);

			const data = await callLoader(id);

			expect(data.item.links.map((link) => link.url)).toEqual([
				"https://example.org/de",
			]);
			expect(data.item.attachments.map((file) => file.fileName)).toEqual([
				"report.pdf",
			]);
		});
	});
});
