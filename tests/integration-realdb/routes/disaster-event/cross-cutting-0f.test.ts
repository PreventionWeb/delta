import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import {
	buildRouteArgs,
	createTenant,
	createTenantWithUser,
	deleteRealAuthFixtures,
	insertDisasterEvent,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
	readDisasterEvent,
	uploadTenantRoot,
} from "./characterization-helpers";
import { createTestHazardousEvent } from "./test-helpers";
import { dr } from "~/db.server";
import { disasterEventAttachmentTable } from "~/drizzle/schema/disasterEventAttachmentTable";
import { humanCategoryPresenceTable } from "~/drizzle/schema/humanCategoryPresenceTable";
import { DrizzleHazardousEventRepository } from "~/domains/hazardous-events/infrastructure/DrizzleHazardousEventRepository.server";
import { loader as analyticsLoader } from "~/routes/$lang+/analytics+/disaster-events";
import { loader as deFileViewer } from "~/routes/$lang+/disaster-event+/file-viewer";
import { loader as drFileViewer } from "~/routes/$lang+/disaster-record+/file-viewer";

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
const testIds = newRealAuthIds("cross-0f");
const otherTenant = { countryAccountId: randomUUID(), countryId: randomUUID() };

async function asAdmin() {
	await mockRealAuthSession({
		userId: testIds.userId,
		role: "admin",
		countryAccountsId: testIds.countryAccountId,
	});
}

async function asPublic() {
	await mockRealAuthSession({
		userId: null,
		role: null,
		countryAccountsId: testIds.countryAccountId,
	});
}

function writeUpload(countryAccountId: string, relative: string) {
	const file = path.join(uploadTenantRoot(countryAccountId), relative);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, "%PDF-1.4 characterization");
}

describe("0f cross-cutting: analytics, file viewers, HE reference count", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await createTenant(otherTenant);
		const session = await import("~/utils/session");
		vi.mocked(session.getCountrySettingsFromSession).mockResolvedValue({
			currencyCode: "USD",
			countryAccountsId: testIds.countryAccountId,
		});
		await asAdmin();
	});

	afterEach(async () => {
		// Console spies only: the session mocks are vi.fn and re-stubbed in beforeEach.
		vi.restoreAllMocks();
		fs.rmSync(uploadTenantRoot(testIds.countryAccountId), {
			recursive: true,
			force: true,
		});
		fs.rmSync(uploadTenantRoot(otherTenant.countryAccountId), {
			recursive: true,
			force: true,
		});
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	describe("analytics/disaster-events loader", () => {
		function analytics(disasterEventId: string) {
			return analyticsLoader(
				buildRouteArgs(
					`/en/analytics/disaster-events?disasterEventId=${disasterEventId}`,
					{},
				),
			);
		}

		it("an authenticated user asking for another tenant's event gets 403", async () => {
			const foreign = await insertDisasterEvent(otherTenant.countryAccountId, {
				approvalStatus: "published",
			});
			vi.spyOn(console, "log").mockImplementation(() => {});

			await expect(analytics(foreign)).rejects.toMatchObject({ status: 403 });
		});

		it("an unknown event id returns (not throws) a 404", async () => {
			vi.spyOn(console, "error").mockImplementation(() => {});

			const response = (await analytics(randomUUID())) as Response;

			expect(response.status).toBe(404);
		});

		it("a public viewer of a published event sees counts and deaths from validated and published records, never drafts", async () => {
			await asPublic();
			const eventId = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus: "published",
			});
			for (const [approvalStatus, deathsTotal] of [
				["published", 5],
				["validated", 3],
				["draft", 100],
			] as const) {
				const recordId = await insertDisasterRecord(
					testIds.countryAccountId,
					eventId,
					{ approvalStatus },
				);
				await dr
					.insert(humanCategoryPresenceTable)
					.values({ recordId, deaths: true, deathsTotal });
			}

			// Narrow view of the loader's large return value.
			const data = (await analytics(eventId)) as unknown as {
				countRelatedDisasterRecords: number | string;
				totalAffectedPeople2: {
					noDisaggregations: { tables: { deaths: number } };
				};
			};

			expect(Number(data.countRelatedDisasterRecords)).toBe(2);
			expect(data.totalAffectedPeople2.noDisaggregations.tables.deaths).toBe(8);
		});
	});

	describe("file viewers (§10.8; logging fixed 182494ff)", () => {
		function deFile(name: string) {
			return deFileViewer(
				buildRouteArgs(
					`/en/disaster-event/file-viewer?name=${encodeURIComponent(name)}`,
					{},
				),
			) as Promise<Response>;
		}

		function drFile(name: string, loc: string) {
			return drFileViewer(
				buildRouteArgs(
					`/en/disaster-record/file-viewer?loc=${loc}&name=${encodeURIComponent(name)}`,
					{},
				),
			) as Promise<Response>;
		}

		it("DE: serves the session tenant's file and logs nothing", async () => {
			writeUpload(testIds.countryAccountId, "disaster-event/own.pdf");
			const spies = (["log", "info", "debug", "warn", "error"] as const).map(
				(method) => vi.spyOn(console, method),
			);

			const response = await deFile("own.pdf");

			expect(response.status).toBe(200);
			expect(response.headers.get("Content-Type")).toBe("application/pdf");
			for (const spy of spies) {
				expect(spy).not.toHaveBeenCalled();
			}
		});

		it("DE: another tenant's file is 404 by name and 400 by a traversal path", async () => {
			writeUpload(otherTenant.countryAccountId, "disaster-event/foreign.pdf");

			expect((await deFile("foreign.pdf")).status).toBe(404);
			expect(
				(
					await deFile(
						`../tenant-${otherTenant.countryAccountId}/disaster-event/foreign.pdf`,
					)
				).status,
			).toBe(400);
		});

		it("DE: an anonymous viewer of a public tenant gets a draft event's attachment, with no check of the owning event's status (insecure, current behaviour; fixed by 7f)", async () => {
			const draft = await insertDisasterEvent(testIds.countryAccountId);
			const fileKey = `/uploads/tenant-${testIds.countryAccountId}/disaster-event/${draft}/draft-event.pdf`;
			writeUpload(
				testIds.countryAccountId,
				`disaster-event/${draft}/draft-event.pdf`,
			);
			await dr.insert(disasterEventAttachmentTable).values({
				disasterEventId: draft,
				fileKey,
				fileName: "draft-event.pdf",
				fileType: "application/pdf",
				fileSize: 26,
			});
			await asPublic();

			expect((await readDisasterEvent(draft)).approvalStatus).toBe("draft");
			expect((await deFile(fileKey)).status).toBe(200);
		});

		it("DR: an unknown loc is 400; loc=record serves the tenant's file; another tenant's file is 404", async () => {
			writeUpload(testIds.countryAccountId, "disaster-record/own.pdf");
			writeUpload(otherTenant.countryAccountId, "disaster-record/foreign.pdf");

			expect((await drFile("own.pdf", "other")).status).toBe(400);
			expect((await drFile("own.pdf", "record")).status).toBe(200);
			expect((await drFile("foreign.pdf", "record")).status).toBe(404);
		});
	});

	it("HE countReferencingDisasterEvents counts referencing events of every tenant and returns a number on node-postgres", async () => {
		const { hazardousEventId } = await createTestHazardousEvent(
			testIds.countryAccountId,
		);
		await insertDisasterEvent(testIds.countryAccountId, { hazardousEventId });
		await insertDisasterEvent(otherTenant.countryAccountId, {
			hazardousEventId,
		});
		const repo = new DrizzleHazardousEventRepository(dr);

		await expect(
			repo.countReferencingDisasterEvents(
				hazardousEventId,
				testIds.countryAccountId,
			),
		).resolves.toBe(2);
	});
});
