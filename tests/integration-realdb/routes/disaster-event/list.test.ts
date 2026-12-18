import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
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
import { entityValidationAssignmentTable } from "~/drizzle/schema/entityValidationAssignmentTable";
import { hipClusterTable } from "~/drizzle/schema/hipClusterTable";
import { hipHazardTable } from "~/drizzle/schema/hipHazardTable";
import { hipTypeTable } from "~/drizzle/schema/hipTypeTable";
import { organizationTable } from "~/drizzle/schema/organizationTable";
import { loader as layoutLoader } from "~/routes/$lang+/disaster-event+/_layout";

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
const testIds = newRealAuthIds("de-list");
const other = { countryAccountId: randomUUID(), countryId: randomUUID() };
const hipSuffix = randomUUID().slice(0, 8);
const hip = {
	typeA: `de-char-type-a-${hipSuffix}`,
	typeB: `de-char-type-b-${hipSuffix}`,
	clusterA: `de-char-cluster-a-${hipSuffix}`,
	clusterB: `de-char-cluster-b-${hipSuffix}`,
	hazardA: `de-char-hazard-a-${hipSuffix}`,
	hazardB: `de-char-hazard-b-${hipSuffix}`,
};

async function callList(query = "") {
	const data = await layoutLoader(
		buildRouteArgs(`/en/disaster-event${query}`, {}),
	);
	return data;
}

async function listedIds(query = "") {
	const data = await callList(query);
	return data.items.map((item) => item.id).sort();
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
	return promise.then(
		() => {
			throw new Error("expected a rejection");
		},
		(error: unknown) => error,
	);
}

async function asRole(role: string | null) {
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

async function insertHipRows() {
	await dr.insert(hipTypeTable).values([
		{ id: hip.typeA, name: { en: "Type A" } },
		{ id: hip.typeB, name: { en: "Type B" } },
	]);
	await dr.insert(hipClusterTable).values([
		{ id: hip.clusterA, typeId: hip.typeA, name: { en: "Cluster A" } },
		{ id: hip.clusterB, typeId: hip.typeB, name: { en: "Cluster B" } },
	]);
	await dr.insert(hipHazardTable).values([
		{
			id: hip.hazardA,
			clusterId: hip.clusterA,
			name: { en: "Hazard A" },
			description: { en: "Hazard A" },
		},
		{
			id: hip.hazardB,
			clusterId: hip.clusterB,
			name: { en: "Hazard B" },
			description: { en: "Hazard B" },
		},
	]);
}

async function deleteHipRows() {
	for (const id of [hip.hazardA, hip.hazardB]) {
		await dr.delete(hipHazardTable).where(eq(hipHazardTable.id, id));
	}
	for (const id of [hip.clusterA, hip.clusterB]) {
		await dr.delete(hipClusterTable).where(eq(hipClusterTable.id, id));
	}
	for (const id of [hip.typeA, hip.typeB]) {
		await dr.delete(hipTypeTable).where(eq(hipTypeTable.id, id));
	}
}

describe("disaster-event _layout.tsx list loader (real auth wrappers)", () => {
	let otherCreated: boolean;
	let hipCreated: boolean;

	beforeEach(async () => {
		vi.clearAllMocks();
		otherCreated = false;
		hipCreated = false;
		await createTenantWithUser(testIds, "admin");
		await asRole("admin");
	});

	afterEach(async () => {
		await deleteRealAuthFixtures(
			otherCreated ? [testIds, other] : [testIds],
			testIds.userId,
		);
		if (hipCreated) await deleteHipRows();
	});

	describe("access", () => {
		it("redirects to /en/user/login without a session user", async () => {
			await mockRealAuthSession({
				userId: null,
				role: null,
				countryAccountsId: testIds.countryAccountId,
			});

			const thrown = await captureRejection(callList());

			expect((thrown as Response).status).toBe(302);
			expect((thrown as Response).headers.get("Location")).toMatch(
				/^\/en\/user\/login/,
			);
		});

		it("redirects to /en/user/select-instance without a session tenant (the handler's 401 is not reached)", async () => {
			await mockRealAuthSession({
				userId: testIds.userId,
				role: "admin",
				countryAccountsId: null,
			});

			const thrown = await captureRejection(callList());

			expect((thrown as Response).status).toBe(302);
			expect((thrown as Response).headers.get("Location")).toBe(
				"/en/user/select-instance",
			);
		});

		it("returns 403 when the session role lacks ViewDisasterEvents", async () => {
			await asRole(null);

			await expect(callList()).rejects.toMatchObject({ status: 403 });
		});

		it("lets a data-viewer list (holds ViewDisasterEvents) without edit or delete rights", async () => {
			await asRole("data-viewer");

			const data = await callList();

			expect(data.showListing).toBe(true);
			expect(data.canEditDisasterEvent).toBe(false);
			expect(data.canDeleteDisasterEvent).toBe(false);
		});

		it("returns an empty listing for a non-listing child path (edit/:id) without querying", async () => {
			await insertDisasterEvent(testIds.countryAccountId);

			const data = await layoutLoader(
				buildRouteArgs("/en/disaster-event/edit/abc", { id: "abc" }),
			);

			expect(data.showListing).toBe(false);
			expect(data.items).toEqual([]);
		});
	});

	describe("status visibility", () => {
		let byStatus: Record<string, string>;

		beforeEach(async () => {
			byStatus = {};
			for (const approvalStatus of [
				"draft",
				"waiting-for-validation",
				"needs-revision",
				"validated",
				"published",
			] as const) {
				byStatus[approvalStatus] = await insertDisasterEvent(
					testIds.countryAccountId,
					{ approvalStatus },
				);
			}
		});

		it("shows a data-viewer (no EditDisasterEvent) only validated and published records", async () => {
			await asRole("data-viewer");

			expect(await listedIds()).toEqual(
				[byStatus.validated, byStatus.published].sort(),
			);
		});

		it("drops a recordStatus=draft filter for a data-viewer and echoes it back as ''", async () => {
			await asRole("data-viewer");

			const data = await callList("?recordStatus=draft");

			expect(data.filters.recordStatus).toBe("");
			expect(data.items.map((item) => item.id).sort()).toEqual(
				[byStatus.validated, byStatus.published].sort(),
			);
		});

		it("keeps a recordStatus=published filter for a data-viewer", async () => {
			await asRole("data-viewer");

			expect(await listedIds("?recordStatus=published")).toEqual([
				byStatus.published,
			]);
		});

		it("shows a data-collector (EditDisasterEvent) every status and honours recordStatus=draft", async () => {
			await asRole("data-collector");

			expect(await listedIds()).toEqual(Object.values(byStatus).sort());
			expect(await listedIds("?recordStatus=draft")).toEqual([byStatus.draft]);
		});
	});

	describe("tenant scoping and pagination", () => {
		it("lists and counts only the session tenant's events", async () => {
			const own = [
				await insertDisasterEvent(testIds.countryAccountId),
				await insertDisasterEvent(testIds.countryAccountId),
			];
			await createTenant(other);
			otherCreated = true;
			await insertDisasterEvent(other.countryAccountId);

			const data = await callList();

			expect(data.items.map((item) => item.id).sort()).toEqual(own.sort());
			expect(data.pagination.totalItems).toBe(2);
		});

		it("defaults to a page size of 20 and pages within the tenant", async () => {
			for (let i = 0; i < 3; i++) {
				await insertDisasterEvent(testIds.countryAccountId);
			}
			await createTenant(other);
			otherCreated = true;
			await insertDisasterEvent(other.countryAccountId);

			const firstPage = await callList();
			const secondPage = await callList("?page=2&pageSize=2");

			expect(firstPage.pagination).toEqual({
				totalItems: 3,
				itemsOnThisPage: 3,
				page: 1,
				pageSize: 20,
			});
			expect(secondPage.pagination).toEqual({
				totalItems: 3,
				itemsOnThisPage: 1,
				page: 2,
				pageSize: 2,
			});
		});
	});

	describe("filters", () => {
		it("disasterEventName matches nameNational or nameGlobalOrRegional, case-insensitive", async () => {
			const national = await insertDisasterEvent(testIds.countryAccountId, {
				nameNational: "Coastal Surge 2023",
			});
			const global = await insertDisasterEvent(testIds.countryAccountId, {
				nameNational: "Local name",
				nameGlobalOrRegional: "Regional SURGE",
			});
			await insertDisasterEvent(testIds.countryAccountId, {
				nameNational: "Drought",
			});

			expect(await listedIds("?disasterEventName=surge")).toEqual(
				[national, global].sort(),
			);
		});

		it("recordingOrganization matches the organization name within the tenant", async () => {
			const [org] = await dr
				.insert(organizationTable)
				.values({
					name: "Civil Protection Agency",
					countryAccountsId: testIds.countryAccountId,
				})
				.returning({ id: organizationTable.id });
			const withOrg = await insertDisasterEvent(testIds.countryAccountId, {
				recordingOrganizationId: org.id,
			});
			await insertDisasterEvent(testIds.countryAccountId);

			expect(await listedIds("?recordingOrganization=civil")).toEqual([
				withOrg,
			]);
		});

		it("hazardType, hazardCluster and specificHazard filter on the HIP columns", async () => {
			hipCreated = true;
			await insertHipRows();
			const a = await insertDisasterEvent(testIds.countryAccountId, {
				hipTypeId: hip.typeA,
				hipClusterId: hip.clusterA,
				hipHazardId: hip.hazardA,
			});
			const b = await insertDisasterEvent(testIds.countryAccountId, {
				hipTypeId: hip.typeB,
				hipClusterId: hip.clusterB,
				hipHazardId: hip.hazardB,
			});

			expect(await listedIds(`?hazardType=${hip.typeA}`)).toEqual([a]);
			expect(await listedIds(`?hazardCluster=${hip.clusterB}`)).toEqual([b]);
			expect(await listedIds(`?specificHazard=${hip.hazardA}`)).toEqual([a]);
		});

		it("viewMyRecords=true keeps only events whose createdByUserId is the session user", async () => {
			const mine = await insertDisasterEvent(testIds.countryAccountId, {
				createdByUserId: testIds.userId,
			});
			await insertDisasterEvent(testIds.countryAccountId);

			expect(await listedIds("?viewMyRecords=true")).toEqual([mine]);
		});

		it("pendingMyAction=true keeps only events with a validation assignment to the session user", async () => {
			const assigned = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "waiting-for-validation",
			});
			await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "waiting-for-validation",
			});
			await dr.insert(entityValidationAssignmentTable).values({
				entityId: assigned,
				entityType: "disaster_event",
				assignedToUserId: testIds.userId,
				assignedByUserId: testIds.userId,
			});

			expect(await listedIds("?pendingMyAction=true")).toEqual([assigned]);
		});
	});
});
