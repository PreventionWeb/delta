import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { count } from "drizzle-orm";
import {
	buildFormArgs,
	buildRouteArgs,
	createTenant,
	createTenantWithUser,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	insertDisasterRecord,
	insertDivision,
	mockRealAuthSession,
	newRealAuthIds,
	readDisasterRecord,
} from "./characterization-helpers";
import { dr } from "~/db.server";
import { disasterEventDivisionTable } from "~/drizzle/schema/disasterEventDivisionTable";
import { disasterRecordsDivisionTable } from "~/drizzle/schema/disasterRecordsDivisionTable";
import { divisionTable } from "~/drizzle/schema/divisionTable";
import { eventCausalityTable } from "~/drizzle/schema/eventCausalityTable";
import { eventTable } from "~/drizzle/schema/eventTable";
import { hazardousEventTable } from "~/drizzle/schema/hazardousEventTable";
import * as recordsModal from "~/routes/$lang+/disaster-event+/edit.$id.linked-disaster-records-modal";
import * as triggeringDeModal from "~/routes/$lang+/disaster-event+/edit.$id.linked-triggering-disaster-events-modal";
import * as triggeredDeModal from "~/routes/$lang+/disaster-event+/edit.$id.linked-triggered-disaster-events-modal";
import * as triggeringHeModal from "~/routes/$lang+/disaster-event+/edit.$id.linked-triggering-hazardous-events-modal";
import * as triggeredHeModal from "~/routes/$lang+/disaster-event+/edit.$id.linked-triggered-hazardous-events-modal";
import * as affectedAreasModal from "~/routes/$lang+/disaster-event+/edit.$id.affected-areas-modal";
import * as spatialFootprintModal from "~/routes/$lang+/disaster-event+/edit.$id.spatial-footprint-modal";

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
const testIds = newRealAuthIds("picker-modals");
const otherTenant = { countryAccountId: randomUUID(), countryId: randomUUID() };

async function asRole(role: string | null) {
	await mockRealAuthSession({
		userId: role ? testIds.userId : null,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

function modalPath(slug: string, id: string) {
	return `/en/disaster-event/edit/${id}/${slug}`;
}

function loaderArgs(slug: string, id: string) {
	return buildRouteArgs(modalPath(slug, id), { id });
}

function actionArgs(slug: string, id: string, form: Record<string, string>) {
	return buildFormArgs(modalPath(slug, id), { id }, form);
}

async function insertHazardousEvent(
	countryAccountId: string,
	description: string,
): Promise<string> {
	const id = randomUUID();
	await dr.insert(eventTable).values({ id, name: description });
	await dr
		.insert(hazardousEventTable)
		.values({ id, countryAccountsId: countryAccountId, description });
	return id;
}

async function linkDeToDe(triggering: string, triggered: string) {
	await dr.insert(eventCausalityTable).values({
		triggeringEntityType: "DE",
		triggeringDisasterEventId: triggering,
		triggeredEntityType: "DE",
		triggeredDisasterEventId: triggered,
	});
}

async function causalityRowCount(): Promise<number> {
	const [row] = await dr.select({ n: count() }).from(eventCausalityTable);
	return row.n;
}

function ids(options: { id: string }[]): string[] {
	return options.map((option) => option.id).sort();
}

type TreeNode = { id: string; children?: TreeNode[] };

function treeIds(nodes: TreeNode[]): string[] {
	return nodes.flatMap((node) => [node.id, ...treeIds(node.children ?? [])]);
}

type ModalRoute = {
	loader: (args: ReturnType<typeof buildRouteArgs>) => Promise<unknown>;
};

const loaderRoutes: [string, ModalRoute][] = [
	["linked-disaster-records-modal", recordsModal],
	["linked-triggering-disaster-events-modal", triggeringDeModal],
	["linked-triggered-disaster-events-modal", triggeredDeModal],
	["linked-triggering-hazardous-events-modal", triggeringHeModal],
	["linked-triggered-hazardous-events-modal", triggeredHeModal],
	["affected-areas-modal", affectedAreasModal],
	["spatial-footprint-modal", spatialFootprintModal],
];

const actionRoutes: [
	string,
	{ action: (args: ReturnType<typeof buildFormArgs>) => Promise<unknown> },
][] = [
	["linked-disaster-records-modal", recordsModal],
	["linked-triggering-disaster-events-modal", triggeringDeModal],
	["linked-triggered-disaster-events-modal", triggeredDeModal],
	["linked-triggering-hazardous-events-modal", triggeringHeModal],
	["linked-triggered-hazardous-events-modal", triggeredHeModal],
];

describe("DE edit picker modals", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await createTenant(otherTenant);
		const session = await import("~/utils/session");
		vi.mocked(session.getCountrySettingsFromSession).mockResolvedValue({
			dtsInstanceCtryIso3: "NPL",
			countryAccountsId: testIds.countryAccountId,
		});
		await asRole("admin");
	});

	afterEach(async () => {
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	describe("permissions (all seven modals)", () => {
		it.each(loaderRoutes)(
			"%s loader: a data-viewer (no EditData) gets 403",
			async (slug, route) => {
				const de = await insertDisasterEvent(testIds.countryAccountId);
				await asRole("data-viewer");

				await expect(route.loader(loaderArgs(slug, de))).rejects.toMatchObject({
					status: 403,
				});
			},
		);

		it.each(loaderRoutes)(
			"%s loader: an anonymous caller is redirected to login",
			async (slug, route) => {
				const de = await insertDisasterEvent(testIds.countryAccountId);
				await asRole(null);

				const thrown = await route
					.loader(loaderArgs(slug, de))
					.catch((error: unknown) => error);

				expect(thrown).toBeInstanceOf(Response);
				expect((thrown as Response).status).toBe(302);
				expect((thrown as Response).headers.get("Location")).toContain(
					"/en/user/login",
				);
			},
		);

		it.each(actionRoutes)(
			"%s action: a data-viewer gets 403 and an anonymous caller is redirected to login",
			async (slug, route) => {
				const de = await insertDisasterEvent(testIds.countryAccountId);
				await asRole("data-viewer");
				await expect(
					route.action(actionArgs(slug, de, { keyword: "x" })),
				).rejects.toMatchObject({ status: 403 });

				await asRole(null);
				const thrown = await route
					.action(actionArgs(slug, de, { keyword: "x" }))
					.catch((error: unknown) => error);
				expect((thrown as Response).status).toBe(302);
				expect((thrown as Response).headers.get("Location")).toContain(
					"/en/user/login",
				);
			},
		);

		it("affected-areas and spatial-footprint export no action", () => {
			expect("action" in affectedAreasModal).toBe(false);
			expect("action" in spatialFootprintModal).toBe(false);
		});
	});

	describe("linked-disaster-records-modal", () => {
		const slug = "linked-disaster-records-modal";

		it("loader offers the tenant's unlinked records and this event's records, never another tenant's", async () => {
			const own = await insertDisasterEvent(testIds.countryAccountId);
			const otherOwn = await insertDisasterEvent(testIds.countryAccountId);
			const unlinked = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);
			const linkedHere = await insertDisasterRecord(
				testIds.countryAccountId,
				own,
			);
			await insertDisasterRecord(testIds.countryAccountId, otherOwn);
			await insertDisasterRecord(otherTenant.countryAccountId, null);

			const result = await recordsModal.loader(loaderArgs(slug, own));

			expect(ids(result.disasterRecordOptions)).toEqual(
				[unlinked, linkedHere].sort(),
			);
		});

		it("loader does not read the parent event: another tenant's, an unknown or a published (locked) event id all get the session tenant's list (current behaviour)", async () => {
			const unlinked = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);
			const foreignDe = await insertDisasterEvent(otherTenant.countryAccountId);
			await insertDisasterRecord(otherTenant.countryAccountId, foreignDe);
			const published = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
			});
			const linkedToPublished = await insertDisasterRecord(
				testIds.countryAccountId,
				published,
			);

			for (const id of [foreignDe, randomUUID(), "new"]) {
				const result = await recordsModal.loader(loaderArgs(slug, id));
				expect(ids(result.disasterRecordOptions)).toEqual([unlinked]);
			}
			const locked = await recordsModal.loader(loaderArgs(slug, published));
			expect(ids(locked.disasterRecordOptions)).toEqual(
				[unlinked, linkedToPublished].sort(),
			);
		});

		it("action searches within the tenant only, by text or id, and persists nothing", async () => {
			const tag = `dr-pick-${randomUUID().slice(0, 8)}`;
			const own = await insertDisasterEvent(testIds.countryAccountId);
			const match = await insertDisasterRecord(testIds.countryAccountId, null, {
				locationDesc: tag,
			});
			await insertDisasterRecord(testIds.countryAccountId, null);
			const foreign = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
				{ locationDesc: tag },
			);

			const byText = await recordsModal.action(
				actionArgs(slug, own, { keyword: tag }),
			);
			const byForeignId = await recordsModal.action(
				actionArgs(slug, own, { keyword: foreign }),
			);

			expect(byText.keyword).toBe(tag);
			expect(ids(byText.disasterRecordOptions)).toEqual([match]);
			expect(byForeignId.disasterRecordOptions).toEqual([]);
			expect((await readDisasterRecord(match)).disasterEventId).toBeNull();
		});

		it("loader shows another tenant's division name on an own record linked to it (insecure, current behaviour; G25 read side, fixed by 4d)", async () => {
			const own = await insertDisasterEvent(testIds.countryAccountId);
			const record = await insertDisasterRecord(testIds.countryAccountId, null);
			const foreignName = `Foreign div ${randomUUID().slice(0, 8)}`;
			const foreignDivision = await insertDivision(
				otherTenant.countryAccountId,
				foreignName,
			);
			await dr
				.insert(disasterRecordsDivisionTable)
				.values({ disasterRecordId: record, divisionId: foreignDivision });

			const result = await recordsModal.loader(loaderArgs(slug, own));

			expect(result.disasterRecordOptions[0].divisionNamesLabel).toBe(
				foreignName,
			);
		});
	});

	describe("linked-triggering-disaster-events-modal", () => {
		const slug = "linked-triggering-disaster-events-modal";

		it("loader offers the tenant's other events, never the current one or another tenant's, and blocks own descendants", async () => {
			const a = await insertDisasterEvent(testIds.countryAccountId);
			const b = await insertDisasterEvent(testIds.countryAccountId);
			const c = await insertDisasterEvent(testIds.countryAccountId);
			await insertDisasterEvent(otherTenant.countryAccountId);
			await linkDeToDe(a, b);
			await linkDeToDe(b, c);

			const result = await triggeringDeModal.loader(loaderArgs(slug, a));

			expect(ids(result.disasterEventOptions)).toEqual([b, c].sort());
			expect([...result.descendantDisasterEventIds].sort()).toEqual(
				[b, c].sort(),
			);
		});

		it("descendant walk stops at another tenant's event, so a cycle through it is not blocked (insecure, current behaviour; G6: the links are inserted directly, so 4a-2 must change the cycle walk or retire this pin)", async () => {
			const a = await insertDisasterEvent(testIds.countryAccountId);
			const foreign = await insertDisasterEvent(otherTenant.countryAccountId);
			const x = await insertDisasterEvent(testIds.countryAccountId);
			await linkDeToDe(a, foreign);
			await linkDeToDe(foreign, x);

			const result = await triggeringDeModal.loader(loaderArgs(slug, a));

			expect(result.descendantDisasterEventIds).toEqual([]);
			expect(ids(result.disasterEventOptions)).toEqual([x]);
		});

		it("loader does not read the parent event: another tenant's or a published event id gets the session tenant's list (current behaviour)", async () => {
			const own = await insertDisasterEvent(testIds.countryAccountId);
			const published = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
			});
			const foreign = await insertDisasterEvent(otherTenant.countryAccountId);

			const viaForeign = await triggeringDeModal.loader(
				loaderArgs(slug, foreign),
			);
			const viaLocked = await triggeringDeModal.loader(
				loaderArgs(slug, published),
			);

			expect(ids(viaForeign.disasterEventOptions)).toEqual(
				[own, published].sort(),
			);
			expect(ids(viaLocked.disasterEventOptions)).toEqual([own]);
		});

		it("action searches within the tenant only, by name or id, and persists no causality", async () => {
			const tag = `de-pick-${randomUUID().slice(0, 8)}`;
			const a = await insertDisasterEvent(testIds.countryAccountId);
			const match = await insertDisasterEvent(testIds.countryAccountId, {
				nameNational: tag,
			});
			await insertDisasterEvent(testIds.countryAccountId);
			const foreign = await insertDisasterEvent(otherTenant.countryAccountId, {
				nameNational: tag,
			});
			const before = await causalityRowCount();

			const byName = await triggeringDeModal.action(
				actionArgs(slug, a, { keyword: tag }),
			);
			const byForeignId = await triggeringDeModal.action(
				actionArgs(slug, a, { keyword: foreign }),
			);

			expect(byName.keyword).toBe(tag);
			expect(ids(byName.disasterEventOptions)).toEqual([match]);
			expect(byName.descendantDisasterEventIds).toEqual([]);
			expect(byForeignId.disasterEventOptions).toEqual([]);
			expect(await causalityRowCount()).toBe(before);
		});

		it("loader hides another tenant's division names on own events", async () => {
			const a = await insertDisasterEvent(testIds.countryAccountId);
			const b = await insertDisasterEvent(testIds.countryAccountId);
			const foreignDivision = await insertDivision(
				otherTenant.countryAccountId,
				"Foreign div",
			);
			await dr
				.insert(disasterEventDivisionTable)
				.values({ disasterEventId: b, divisionId: foreignDivision });

			const result = await triggeringDeModal.loader(loaderArgs(slug, a));

			expect(result.disasterEventOptions[0].divisionNamesLabel).toBe("");
		});
	});

	describe("linked-triggered-disaster-events-modal", () => {
		const slug = "linked-triggered-disaster-events-modal";

		it("loader offers the tenant's other events, never another tenant's, and blocks own ancestors", async () => {
			const a = await insertDisasterEvent(testIds.countryAccountId);
			const b = await insertDisasterEvent(testIds.countryAccountId);
			const c = await insertDisasterEvent(testIds.countryAccountId);
			await insertDisasterEvent(otherTenant.countryAccountId);
			await linkDeToDe(c, b);
			await linkDeToDe(b, a);

			const result = await triggeredDeModal.loader(loaderArgs(slug, a));

			expect(ids(result.disasterEventOptions)).toEqual([b, c].sort());
			expect([...result.ancestorDisasterEventIds].sort()).toEqual(
				[b, c].sort(),
			);
		});

		it("ancestor walk stops at another tenant's event, so a cycle through it is not blocked (insecure, current behaviour; G6: the links are inserted directly, so 4a-2 must change the cycle walk or retire this pin)", async () => {
			const a = await insertDisasterEvent(testIds.countryAccountId);
			const foreign = await insertDisasterEvent(otherTenant.countryAccountId);
			const x = await insertDisasterEvent(testIds.countryAccountId);
			await linkDeToDe(x, foreign);
			await linkDeToDe(foreign, a);

			const result = await triggeredDeModal.loader(loaderArgs(slug, a));

			expect(result.ancestorDisasterEventIds).toEqual([]);
			expect(ids(result.disasterEventOptions)).toEqual([x]);
		});

		it("loader does not read the parent event: another tenant's event id gets the session tenant's list (current behaviour)", async () => {
			const own = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
			});
			const foreign = await insertDisasterEvent(otherTenant.countryAccountId);

			const result = await triggeredDeModal.loader(loaderArgs(slug, foreign));

			expect(ids(result.disasterEventOptions)).toEqual([own]);
			expect(result.ancestorDisasterEventIds).toEqual([]);
		});

		it("action searches within the tenant only and persists no causality", async () => {
			const tag = `de-pick-${randomUUID().slice(0, 8)}`;
			const a = await insertDisasterEvent(testIds.countryAccountId);
			const match = await insertDisasterEvent(testIds.countryAccountId, {
				nameNational: tag,
			});
			await insertDisasterEvent(otherTenant.countryAccountId, {
				nameNational: tag,
			});
			const before = await causalityRowCount();

			const result = await triggeredDeModal.action(
				actionArgs(slug, a, { keyword: tag }),
			);

			expect(result.keyword).toBe(tag);
			expect(ids(result.disasterEventOptions)).toEqual([match]);
			expect(result.ancestorDisasterEventIds).toEqual([]);
			expect(await causalityRowCount()).toBe(before);
		});
	});

	describe.each([
		["linked-triggering-hazardous-events-modal", triggeringHeModal],
		["linked-triggered-hazardous-events-modal", triggeredHeModal],
	] as const)("%s", (slug, route) => {
		it("loader offers the tenant's hazardous events only and ignores the event id in the URL (another tenant's or unknown)", async () => {
			const he = await insertHazardousEvent(testIds.countryAccountId, "own");
			await insertHazardousEvent(otherTenant.countryAccountId, "foreign");
			const foreignDe = await insertDisasterEvent(otherTenant.countryAccountId);

			for (const id of [foreignDe, randomUUID()]) {
				const result = await route.loader(loaderArgs(slug, id));
				expect(ids(result.hazardousEventOptions)).toEqual([he]);
			}
		});

		it("action searches within the tenant only, by description or id, and persists no causality", async () => {
			const tag = `he-pick-${randomUUID().slice(0, 8)}`;
			const de = await insertDisasterEvent(testIds.countryAccountId);
			const match = await insertHazardousEvent(testIds.countryAccountId, tag);
			await insertHazardousEvent(testIds.countryAccountId, "other");
			const foreign = await insertHazardousEvent(
				otherTenant.countryAccountId,
				tag,
			);
			const before = await causalityRowCount();

			const byText = await route.action(actionArgs(slug, de, { keyword: tag }));
			const byForeignId = await route.action(
				actionArgs(slug, de, { keyword: foreign }),
			);

			expect(byText.keyword).toBe(tag);
			expect(ids(byText.hazardousEventOptions)).toEqual([match]);
			expect(byForeignId.hazardousEventOptions).toEqual([]);
			expect(await causalityRowCount()).toBe(before);
		});

		it("action excludes client-supplied blockedHazardousIds and treats malformed JSON as none", async () => {
			const de = await insertDisasterEvent(testIds.countryAccountId);
			const blocked = await insertHazardousEvent(
				testIds.countryAccountId,
				"blocked",
			);
			const kept = await insertHazardousEvent(testIds.countryAccountId, "kept");

			const filtered = await route.action(
				actionArgs(slug, de, {
					blockedHazardousIds: JSON.stringify([blocked]),
				}),
			);
			const malformed = await route.action(
				actionArgs(slug, de, { blockedHazardousIds: "not-json" }),
			);

			expect(ids(filtered.hazardousEventOptions)).toEqual([kept]);
			expect(ids(malformed.hazardousEventOptions)).toEqual(
				[blocked, kept].sort(),
			);
		});
	});

	describe("affected-areas-modal", () => {
		it("loader returns the session tenant's division tree only and ignores the event id in the URL", async () => {
			const parent = await insertDivision(testIds.countryAccountId, "Parent");
			const [child] = await dr
				.insert(divisionTable)
				.values({
					countryAccountsId: testIds.countryAccountId,
					parentId: parent,
					name: { en: "Child" },
					nationalId: `de-char-${randomUUID()}`,
					level: 2,
				})
				.returning({ id: divisionTable.id });
			await insertDivision(otherTenant.countryAccountId, "Foreign");
			const foreignDe = await insertDisasterEvent(otherTenant.countryAccountId);

			const result = await affectedAreasModal.loader(
				loaderArgs("affected-areas-modal", foreignDe),
			);
			const tree = result.treeData as TreeNode[];

			expect(tree.map((node) => node.id)).toEqual([parent]);
			expect(treeIds(tree).sort()).toEqual([parent, child.id].sort());
		});
	});

	describe("spatial-footprint-modal", () => {
		it("loader returns the settings ISO3 and the tenant's top-level divisions with geometry only", async () => {
			const top = await insertDivision(testIds.countryAccountId, "Top");
			await dr.insert(divisionTable).values([
				{
					countryAccountsId: testIds.countryAccountId,
					parentId: top,
					name: { en: "Child" },
					nationalId: `de-char-${randomUUID()}`,
					level: 2,
					geojson: { type: "Point", coordinates: [1, 2] },
				},
				{
					countryAccountsId: testIds.countryAccountId,
					name: { en: "No geometry" },
					nationalId: `de-char-${randomUUID()}`,
					level: 1,
				},
			]);
			await insertDivision(otherTenant.countryAccountId, "Foreign");
			const foreignDe = await insertDisasterEvent(otherTenant.countryAccountId);

			const result = await spatialFootprintModal.loader(
				loaderArgs("spatial-footprint-modal", foreignDe),
			);

			expect(result.ctryIso3).toBe("NPL");
			expect(ids(result.divisions)).toEqual([top]);
		});

		it("loader returns an empty ISO3 when the session has no settings", async () => {
			const session = await import("~/utils/session");
			vi.mocked(session.getCountrySettingsFromSession).mockResolvedValue(
				undefined,
			);
			const de = await insertDisasterEvent(testIds.countryAccountId);

			const result = await spatialFootprintModal.loader(
				loaderArgs("spatial-footprint-modal", de),
			);

			expect(result.ctryIso3).toBe("");
		});
	});
});
