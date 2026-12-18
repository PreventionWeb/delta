import {
	describe,
	it,
	expect,
	beforeAll,
	beforeEach,
	afterEach,
	vi,
	type MockInstance,
} from "vitest";
import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import {
	buildApiArgs,
	buildFormArgs,
	buildRouteArgs,
	createApiKey,
	createTenant,
	createTenantWithUser,
	deleteApiKeysForUser,
	deleteRealAuthFixtures,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
} from "../disaster-event/characterization-helpers";
import { dr } from "~/db.server";
import { categoriesTable } from "~/drizzle/schema/categoriesTable";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { nonecoLossesTable } from "~/drizzle/schema/nonecoLossesTable";
import { nonecoLossesDeleteById } from "~/backend.server/models/noneco_losses";
import {
	action as webAction,
	loader as webLoader,
} from "~/routes/$lang+/disaster-record+/non-economic-losses.$id+/_index";
import { loader as webDeleteLoader } from "~/routes/$lang+/disaster-record+/non-economic-losses.$id+/delete";
import { action as apiAddAction } from "~/routes/$lang+/api+/nonecolosses+/add";
import { action as apiUpdateAction } from "~/routes/$lang+/api+/nonecolosses+/update";
import { action as apiUpsertAction } from "~/routes/$lang+/api+/nonecolosses+/upsert";
import { loader as apiListLoader } from "~/routes/$lang+/api+/nonecolosses+/list";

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
// Pass-through so one test can fail the delete the GET loader swallows.
vi.mock("~/backend.server/models/noneco_losses", async (importOriginal) => {
	const original =
		await importOriginal<
			typeof import("~/backend.server/models/noneco_losses")
		>();
	return {
		...original,
		nonecoLossesDeleteById: vi.fn(original.nonecoLossesDeleteById),
	};
});

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("noneco");
const otherTenant = {
	countryAccountId: randomUUID(),
	countryId: randomUUID(),
};
const LOCKED = ["waiting-for-validation", "validated", "published"] as const;

// Seeded by migration 20250813075915; the DB has a NOT NULL name_old the schema lacks.
let seededCategories: string[] = [];

async function loadSeededCategories() {
	const rows = await dr
		.select({ id: categoriesTable.id })
		.from(categoriesTable)
		.orderBy(categoriesTable.id)
		.limit(2);
	if (rows.length < 2) throw new Error("expected seeded categories");
	seededCategories = rows.map((row) => row.id);
}

async function insertNoneco(
	recordId: string,
	categoryId: string,
	values: { description?: string; apiImportId?: string } = {},
): Promise<string> {
	const [row] = await dr
		.insert(nonecoLossesTable)
		.values({
			disasterRecordId: recordId,
			categoryId,
			description: values.description ?? "Original",
			apiImportId: values.apiImportId,
		})
		.returning({ id: nonecoLossesTable.id });
	return row.id;
}

async function readNoneco(id: string) {
	const [row] = await dr
		.select()
		.from(nonecoLossesTable)
		.where(eq(nonecoLossesTable.id, id));
	return row;
}

async function nonecoRowsFor(recordId: string) {
	return dr
		.select()
		.from(nonecoLossesTable)
		.where(eq(nonecoLossesTable.disasterRecordId, recordId));
}

async function asRole(role: string) {
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

function pagePath(recordId: string, rowId?: string) {
	const query = rowId === undefined ? "" : `?id=${rowId}`;
	return `/en/disaster-record/non-economic-losses/${recordId}${query}`;
}

function load(recordId: string, rowId?: string) {
	return webLoader(buildRouteArgs(pagePath(recordId, rowId), { id: recordId }));
}

function save(recordId: string, form: Record<string, string>) {
	return webAction(buildFormArgs(pagePath(recordId), { id: recordId }, form));
}

function getDelete(recordId: string, rowId: string) {
	return webDeleteLoader(
		buildRouteArgs(
			`/en/disaster-record/non-economic-losses/${recordId}/delete?id=${rowId}`,
			{ id: recordId },
		),
	);
}

type ApiResult = { ok: boolean; res: { id?: string | null }[] };

async function apiPost(
	action: typeof apiAddAction,
	route: string,
	secret: string,
	json: unknown,
): Promise<ApiResult> {
	const response = (await action(
		buildApiArgs(`/en/api/nonecolosses/${route}`, {}, secret, {
			method: "POST",
			json,
		}),
	)) as Response;
	return response.json();
}

// noneco_losses has no cascade to disaster_records and the shared cleanup skips it.
async function deleteNonecoFixtures() {
	const records = dr
		.select({ id: disasterRecordsTable.id })
		.from(disasterRecordsTable)
		.where(
			inArray(disasterRecordsTable.countryAccountsId, [
				testIds.countryAccountId,
				otherTenant.countryAccountId,
			]),
		);
	await dr
		.delete(nonecoLossesTable)
		.where(inArray(nonecoLossesTable.disasterRecordId, records));
}

describe("DR non-economic losses (0d)", () => {
	let recordId: string;
	let categoryId: string;
	let secondCategoryId: string;

	beforeAll(loadSeededCategories);

	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "data-collector");
		await createTenant(otherTenant);
		await asRole("data-collector");
		recordId = await insertDisasterRecord(testIds.countryAccountId, null);
		[categoryId, secondCategoryId] = seededCategories;
	});

	afterEach(async () => {
		await deleteApiKeysForUser(testIds.userId);
		await deleteNonecoFixtures();
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	describe("web form (_index.tsx)", () => {
		it("creates a row and redirects to the record's edit page", async () => {
			const response = (await save(recordId, {
				categoryId,
				description: "Lost heritage site",
			})) as Response;

			expect(response.status).toBe(302);
			expect(response.headers.get("Location")).toBe(
				`/en/disaster-record/edit/${recordId}`,
			);
			const rows = await nonecoRowsFor(recordId);
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({
				categoryId,
				description: "Lost heritage site",
			});
		});

		it("writes nothing and returns showForm when the description or the category is empty", async () => {
			await expect(
				save(recordId, { categoryId, description: "" }),
			).resolves.toEqual({ ok: "action", showForm: true });
			await expect(
				save(recordId, { categoryId: "", description: "Text" }),
			).resolves.toEqual({ ok: "action", showForm: false });
			expect(await nonecoRowsFor(recordId)).toHaveLength(0);
		});

		it("edits a row of this record by id", async () => {
			const rowId = await insertNoneco(recordId, categoryId);

			const response = (await save(recordId, {
				id: rowId,
				categoryId: secondCategoryId,
				description: "Edited",
			})) as Response;

			expect(response.status).toBe(302);
			expect(await readNoneco(rowId)).toMatchObject({
				categoryId: secondCategoryId,
				description: "Edited",
			});
		});

		it("a second row with the same category on the same record fails on the unique constraint", async () => {
			await insertNoneco(recordId, categoryId);

			await expect(
				save(recordId, { categoryId, description: "Duplicate" }),
			).rejects.toThrow();
			expect(await nonecoRowsFor(recordId)).toHaveLength(1);
		});

		it("refuses with 404 an edit whose row id belongs to another record of this tenant or to another tenant", async () => {
			const siblingRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);
			const siblingRow = await insertNoneco(siblingRecord, categoryId);
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);
			const foreignRow = await insertNoneco(foreignRecord, categoryId);

			for (const rowId of [siblingRow, foreignRow]) {
				await expect(
					save(recordId, { id: rowId, categoryId, description: "Hijack" }),
				).rejects.toMatchObject({ status: 404 });
				expect(await readNoneco(rowId)).toMatchObject({
					description: "Original",
				});
			}
		});

		it("loader, action and GET delete refuse another tenant's record with 404", async () => {
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);
			const foreignRow = await insertNoneco(foreignRecord, categoryId);

			await expect(load(foreignRecord)).rejects.toMatchObject({ status: 404 });
			await expect(
				save(foreignRecord, { categoryId, description: "Foreign" }),
			).rejects.toMatchObject({ status: 404 });
			await expect(getDelete(foreignRecord, foreignRow)).rejects.toMatchObject({
				status: 404,
			});
			expect(await readNoneco(foreignRow)).toBeDefined();
		});

		it.each(LOCKED)(
			"loader, action and GET delete refuse a %s record with 403 (the approval lock is enforced here)",
			async (approvalStatus) => {
				const lockedRecord = await insertDisasterRecord(
					testIds.countryAccountId,
					null,
					{ approvalStatus },
				);
				const rowId = await insertNoneco(lockedRecord, categoryId);

				await expect(load(lockedRecord, rowId)).rejects.toMatchObject({
					status: 403,
				});
				await expect(
					save(lockedRecord, { id: rowId, categoryId, description: "Locked" }),
				).rejects.toMatchObject({ status: 403 });
				await expect(getDelete(lockedRecord, rowId)).rejects.toMatchObject({
					status: 403,
				});
				expect(await readNoneco(rowId)).toMatchObject({
					description: "Original",
				});
			},
		);

		it("a data-viewer gets 403 (EditData)", async () => {
			await asRole("data-viewer");

			await expect(
				save(recordId, { categoryId, description: "Viewer" }),
			).rejects.toMatchObject({ status: 403 });
			expect(await nonecoRowsFor(recordId)).toHaveLength(0);
		});

		it("loader: a row of another record of this tenant is 404; an unknown or another tenant's row id throws 'Id is invalid' (500, not 404)", async () => {
			const siblingRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);
			const siblingRow = await insertNoneco(siblingRecord, categoryId);
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);
			const foreignRow = await insertNoneco(foreignRecord, categoryId);

			await expect(load(recordId, siblingRow)).rejects.toMatchObject({
				status: 404,
			});
			await expect(load(recordId, randomUUID())).rejects.toThrow(
				"Id is invalid",
			);
			await expect(load(recordId, foreignRow)).rejects.toThrow("Id is invalid");
		});
	});

	describe("GET delete (delete.ts; G14)", () => {
		let consoleError: MockInstance | undefined;

		afterEach(() => {
			consoleError?.mockRestore();
			consoleError = undefined;
		});

		it("a plain GET deletes the row and redirects (insecure, current behaviour; G14, fixed by 6e)", async () => {
			const rowId = await insertNoneco(recordId, categoryId);

			const response = (await getDelete(recordId, rowId)) as Response;

			expect(response.status).toBe(302);
			expect(response.headers.get("Location")).toBe(
				`/en/disaster-record/edit/${recordId}`,
			);
			expect(await readNoneco(rowId)).toBeUndefined();
		});

		it("swallows a failed delete and still redirects; the row stays (insecure, current behaviour; G14, fixed by 6e)", async () => {
			const rowId = await insertNoneco(recordId, categoryId);
			vi.mocked(nonecoLossesDeleteById).mockRejectedValueOnce(
				new Error("delete failed"),
			);
			consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

			const response = (await getDelete(recordId, rowId)) as Response;

			expect(response.status).toBe(302);
			expect(consoleError).toHaveBeenCalled();
			expect(await readNoneco(rowId)).toBeDefined();
		});

		it("an unknown id or another tenant's row id throws 'Id is invalid' (500); the 404 branch for a missing row is unreachable", async () => {
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);
			const foreignRow = await insertNoneco(foreignRecord, categoryId);

			await expect(getDelete(recordId, randomUUID())).rejects.toThrow(
				"Id is invalid",
			);
			await expect(getDelete(recordId, foreignRow)).rejects.toThrow(
				"Id is invalid",
			);
			expect(await readNoneco(foreignRow)).toBeDefined();
		});

		it("a malformed id rejects with a database error, not 404", async () => {
			await expect(getDelete(recordId, "not-a-uuid")).rejects.toThrow();
			await expect(
				getDelete(recordId, "not-a-uuid"),
			).rejects.not.toBeInstanceOf(Response);
		});

		it("returns 404 and keeps the row when it belongs to another record of this tenant", async () => {
			const siblingRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);
			const siblingRow = await insertNoneco(siblingRecord, categoryId);

			const response = (await getDelete(recordId, siblingRow)) as Response;

			expect(response.status).toBe(404);
			expect(await readNoneco(siblingRow)).toBeDefined();
		});
	});

	describe("JSON API (api+/nonecolosses+)", () => {
		let secret: string;

		beforeEach(async () => {
			secret = await createApiKey(testIds.countryAccountId, testIds.userId);
		});

		it("add creates a row on this tenant's record and refuses another tenant's record", async () => {
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);

			const ok = await apiPost(apiAddAction, "add", secret, [
				{ disasterRecordId: recordId, categoryId, description: "API add" },
			]);
			const refused = await apiPost(apiAddAction, "add", secret, [
				{ disasterRecordId: foreignRecord, categoryId, description: "Foreign" },
			]);

			expect(ok.ok).toBe(true);
			expect(await nonecoRowsFor(recordId)).toHaveLength(1);
			expect(refused.ok).toBe(false);
			expect(await nonecoRowsFor(foreignRecord)).toHaveLength(0);
		});

		it.each(LOCKED)(
			"add, update and upsert write to a %s record (insecure, current behaviour; G15, fixed by 6e)",
			async (approvalStatus) => {
				const lockedRecord = await insertDisasterRecord(
					testIds.countryAccountId,
					null,
					{ approvalStatus },
				);
				const rowId = await insertNoneco(lockedRecord, categoryId, {
					apiImportId: `noneco-char-${randomUUID()}`,
				});
				const row = await readNoneco(rowId);

				const added = await apiPost(apiAddAction, "add", secret, [
					{
						disasterRecordId: lockedRecord,
						categoryId: secondCategoryId,
						description: "Locked add",
					},
				]);
				const updated = await apiPost(apiUpdateAction, "update", secret, [
					{ id: rowId, description: "Locked update" },
				]);
				expect(await readNoneco(rowId)).toMatchObject({
					description: "Locked update",
				});
				const upserted = await apiPost(apiUpsertAction, "upsert", secret, [
					{
						apiImportId: row.apiImportId,
						disasterRecordId: lockedRecord,
						categoryId,
						description: "Locked upsert",
					},
				]);

				expect([added.ok, updated.ok, upserted.ok]).toEqual([true, true, true]);
				expect(await nonecoRowsFor(lockedRecord)).toHaveLength(2);
				expect(await readNoneco(rowId)).toMatchObject({
					description: "Locked upsert",
				});
			},
		);

		it("update refuses another tenant's row and a move to another tenant's record", async () => {
			const rowId = await insertNoneco(recordId, categoryId);
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);
			const foreignRow = await insertNoneco(foreignRecord, categoryId);

			const foreign = await apiPost(apiUpdateAction, "update", secret, [
				{ id: foreignRow, description: "Hijack" },
			]);
			const moved = await apiPost(apiUpdateAction, "update", secret, [
				{ id: rowId, disasterRecordId: foreignRecord },
			]);

			expect(foreign.ok).toBe(false);
			expect(moved.ok).toBe(false);
			expect(await readNoneco(foreignRow)).toMatchObject({
				description: "Original",
				disasterRecordId: foreignRecord,
			});
			expect(await readNoneco(rowId)).toMatchObject({
				disasterRecordId: recordId,
			});
		});

		it("upsert matches the import id within the key's tenant only: another tenant's row with the same import id is left alone", async () => {
			const importId = `noneco-char-${randomUUID()}`;
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);
			const foreignRow = await insertNoneco(foreignRecord, categoryId, {
				apiImportId: importId,
			});

			const first = await apiPost(apiUpsertAction, "upsert", secret, [
				{
					apiImportId: importId,
					disasterRecordId: recordId,
					categoryId,
					description: "Own create",
				},
			]);
			const second = await apiPost(apiUpsertAction, "upsert", secret, [
				{
					apiImportId: importId,
					disasterRecordId: recordId,
					categoryId,
					description: "Own update",
				},
			]);

			expect(first.res[0]).toMatchObject({ ok: true, status: "create" });
			expect(second.res[0]).toMatchObject({ ok: true, status: "update" });
			const own = await nonecoRowsFor(recordId);
			expect(own).toHaveLength(1);
			expect(own[0]).toMatchObject({
				apiImportId: importId,
				description: "Own update",
			});
			expect(await readNoneco(foreignRow)).toMatchObject({
				description: "Original",
			});
		});

		it("list returns only rows whose record belongs to the key's tenant", async () => {
			const ownRow = await insertNoneco(recordId, categoryId);
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);
			const foreignRow = await insertNoneco(foreignRecord, categoryId);

			const response = (await apiListLoader(
				buildApiArgs("/en/api/nonecolosses/list", {}, secret, {
					method: "GET",
				}),
			)) as Response;
			const body = (await response.json()) as {
				data: {
					items: { id: string }[];
					pagination: { totalItems: number | string };
				};
			};

			const ids = body.data.items.map((item) => item.id);
			expect(ids).toContain(ownRow);
			expect(ids).not.toContain(foreignRow);
			expect(Number(body.data.pagination.totalItems)).toBe(1);
		});
	});
});
