import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import {
	buildRouteArgs,
	createTenant,
	createTenantWithUser,
	deleteRealAuthFixtures,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
} from "../disaster-event/characterization-helpers";
import { dr } from "~/db.server";
import { disruptionTable } from "~/drizzle/schema/disruptionTable";
import { loader as detailLoader } from "~/routes/$lang+/disaster-record+/$id";
import { loader as listLoader } from "~/routes/$lang+/disaster-record+/_index";
import { loader as humanEffectsLoad } from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/human-effects+/load";
import { loader as nonecoLoader } from "~/routes/$lang+/disaster-record+/non-economic-losses.$id+/_index";

// Auth wrappers stay real; only the session readers are stubbed.
vi.mock("~/utils/session", async (importOriginal) => {
	const original = await importOriginal<typeof import("~/utils/session")>();
	return {
		...original,
		getCountryAccountsIdFromSession: vi.fn(),
		getCountrySettingsFromSession: vi.fn(),
		getUserFromSession: vi.fn(),
		getUserRoleFromSession: vi.fn(),
		getUserIdFromSession: vi.fn(),
		getSuperAdminSession: vi.fn(),
	};
});

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("dr-public");
const other = { countryAccountId: randomUUID(), countryId: randomUUID() };
// Seeded by migration 20250813075915_populate_category_asset_and_sector_data.
const PRODUCTIVE_SECTOR_ID = "7d5c9d4f-2e3d-45a1-b8f7-9d31a5f4c82a";
const NOT_PUBLISHED = [
	"validated",
	"waiting-for-validation",
	"needs-revision",
	"draft",
] as const;

async function asAnonymous() {
	await mockRealAuthSession({
		userId: null,
		role: null,
		countryAccountsId: testIds.countryAccountId,
	});
	const session = await import("~/utils/session");
	vi.mocked(session.getCountrySettingsFromSession).mockResolvedValue({
		websiteName: "DR public test",
		currencyCode: "USD",
		countryAccountsId: testIds.countryAccountId,
	});
}

function detail(id: string) {
	return detailLoader(buildRouteArgs(`/en/disaster-record/${id}`, { id }));
}

async function listIds(): Promise<{ isPublic: boolean; ids: string[] }> {
	// Narrow view of the list loader's return value.
	const data = (await listLoader(
		buildRouteArgs("/en/disaster-record", {}),
	)) as unknown as { isPublic: boolean; data: { items: { id: string }[] } };
	return {
		isPublic: data.isPublic,
		ids: data.data.items.map((item) => item.id),
	};
}

async function rejection(promise: Promise<unknown>): Promise<Response> {
	try {
		await promise;
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
	throw new Error("expected a thrown Response");
}

async function setPublic(approvedRecordsArePublic: boolean) {
	await deleteRealAuthFixtures([testIds], testIds.userId);
	await createTenantWithUser(testIds, "data-viewer", {
		approvedRecordsArePublic,
	});
}

describe("DR visibility for an anonymous visitor (§10.7, 0g)", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "data-viewer");
		await asAnonymous();
	});

	afterEach(async () => {
		await deleteRealAuthFixtures([testIds, other], testIds.userId);
	});

	describe("detail ($id.tsx), approvedRecordsArePublic true", () => {
		it("shows a published record, with its children", async () => {
			const id = await insertDisasterRecord(testIds.countryAccountId, null, {
				approvalStatus: "published",
			});
			await dr.insert(disruptionTable).values({
				recordId: id,
				sectorId: PRODUCTIVE_SECTOR_ID,
				attachments: [],
			});

			// Narrow view of the detail loader's return value.
			const data = (await detail(id)) as unknown as {
				isPublic: boolean;
				item: { id: string; disasterRecord: { kind: string }[] };
			};

			expect(data.isPublic).toBe(true);
			expect(data.item.id).toBe(id);
			expect(data.item.disasterRecord.map((row) => row.kind)).toContain(
				"disruption",
			);
		});

		it.each(NOT_PUBLISHED)(
			"refuses a %s record with 404 'item is private' (children are read only after this gate)",
			async (approvalStatus) => {
				const id = await insertDisasterRecord(testIds.countryAccountId, null, {
					approvalStatus,
				});

				const thrown = await rejection(detail(id));

				expect(thrown.status).toBe(404);
				expect(await thrown.text()).toBe("Permission denied, item is private");
			},
		);

		it("refuses another tenant's published record with 404 'Item not found'", async () => {
			await createTenant(other);
			const id = await insertDisasterRecord(other.countryAccountId, null, {
				approvalStatus: "published",
			});

			const thrown = await rejection(detail(id));

			expect(thrown.status).toBe(404);
			expect(await thrown.text()).toBe("Item not found");
		});
	});

	it("detail redirects to /en/user/login when the tenant does not make approved records public", async () => {
		await setPublic(false);
		await asAnonymous();
		const id = await insertDisasterRecord(testIds.countryAccountId, null, {
			approvalStatus: "published",
		});

		const thrown = await rejection(detail(id));

		expect(thrown.status).toBe(302);
		expect(thrown.headers.get("Location")).toMatch(/^\/en\/user\/login/);
	});

	describe("list (_index.tsx)", () => {
		it("lists only published records of the session tenant", async () => {
			const published = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
				{ approvalStatus: "published" },
			);
			for (const approvalStatus of NOT_PUBLISHED) {
				await insertDisasterRecord(testIds.countryAccountId, null, {
					approvalStatus,
				});
			}
			await createTenant(other);
			await insertDisasterRecord(other.countryAccountId, null, {
				approvalStatus: "published",
			});

			expect(await listIds()).toEqual({ isPublic: true, ids: [published] });
		});

		it("redirects to /en/user/login when the tenant does not make approved records public", async () => {
			await setPublic(false);
			await asAnonymous();

			const thrown = await rejection(listIds());

			expect(thrown.status).toBe(302);
			expect(thrown.headers.get("Location")).toMatch(/^\/en\/user\/login/);
		});
	});

	it("child readers (human-effects load, non-economic losses page) redirect an anonymous visitor to login, even for a published record", async () => {
		const id = await insertDisasterRecord(testIds.countryAccountId, null, {
			approvalStatus: "published",
		});

		const load = await rejection(
			humanEffectsLoad(
				buildRouteArgs(
					`/en/disaster-record/edit-sub/${id}/human-effects/load`,
					{
						disRecId: id,
					},
				),
			),
		);
		const noneco = await rejection(
			nonecoLoader(
				buildRouteArgs(`/en/disaster-record/non-economic-losses/${id}`, {
					id,
				}),
			),
		);

		for (const thrown of [load, noneco]) {
			expect(thrown.status).toBe(302);
			expect(thrown.headers.get("Location")).toMatch(/^\/en\/user\/login/);
		}
	});
});
