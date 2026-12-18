import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import { ActionFunctionArgs, RouterContextProvider } from "react-router";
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
import { affectedTable } from "~/drizzle/schema/affectedTable";
import { deathsTable } from "~/drizzle/schema/deathsTable";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { displacedTable } from "~/drizzle/schema/displacedTable";
import { humanCategoryPresenceTable } from "~/drizzle/schema/humanCategoryPresenceTable";
import { humanDsgTable } from "~/drizzle/schema/humanDsgTable";
import { injuredTable } from "~/drizzle/schema/injuredTable";
import { missingTable } from "~/drizzle/schema/missingTable";
import { ETError } from "~/frontend/editabletable/validate";
import {
	categoryPresenceDeleteAll,
	clearData,
} from "~/backend.server/models/human_effects";
import { loader as webLoad } from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/human-effects+/load";
import { action as webSave } from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/human-effects+/save";
import { action as webClear } from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/human-effects+/clear";
import { action as webDeleteAll } from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/human-effects+/delete-all-data";
import { action as webIndexAction } from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/human-effects+/_index";
import { loader as webCsvExport } from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/human-effects+/csv-export";
import {
	action as webCsvImport,
	loader as webCsvImportLoader,
} from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/human-effects+/csv-import";
import { loader as apiList } from "~/routes/$lang+/api+/human-effects+/list";
import { action as apiSave } from "~/routes/$lang+/api+/human-effects+/save";
import { action as apiClear } from "~/routes/$lang+/api+/human-effects+/clear";
import { action as apiCategoryPresenceSave } from "~/routes/$lang+/api+/human-effects+/category-presence-save";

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
// Pass-through so DEF-078 tests can fail one table's clear or the presence delete.
vi.mock("~/backend.server/models/human_effects", async (importOriginal) => {
	const original =
		await importOriginal<
			typeof import("~/backend.server/models/human_effects")
		>();
	return {
		...original,
		clearData: vi.fn(original.clearData),
		categoryPresenceDeleteAll: vi.fn(original.categoryPresenceDeleteAll),
	};
});

// No ../../test-helpers import: it registers pass-through auth mocks file-wide.
const testIds = newRealAuthIds("he-char");
const otherTenant = {
	countryAccountId: randomUUID(),
	countryId: randomUUID(),
};
const LOCKED = ["waiting-for-validation", "validated", "published"] as const;
const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";
const DEATHS_COLUMNS = [
	"sex",
	"age",
	"disability",
	"globalPovertyLine",
	"nationalPovertyLine",
	"deaths",
];

type MetricTable = "deaths" | "injured" | "missing";

async function seedRow(
	recordId: string,
	table: MetricTable,
	value: number,
): Promise<string> {
	const [dsg] = await dr
		.insert(humanDsgTable)
		.values({ recordId })
		.returning({ id: humanDsgTable.id });
	if (table === "deaths") {
		const [row] = await dr
			.insert(deathsTable)
			.values({ dsgId: dsg.id, deaths: value })
			.returning({ id: deathsTable.id });
		return row.id;
	}
	if (table === "injured") {
		const [row] = await dr
			.insert(injuredTable)
			.values({ dsgId: dsg.id, injured: value })
			.returning({ id: injuredTable.id });
		return row.id;
	}
	const [row] = await dr
		.insert(missingTable)
		.values({ dsgId: dsg.id, missing: value })
		.returning({ id: missingTable.id });
	return row.id;
}

async function seedAll(recordId: string) {
	await seedRow(recordId, "deaths", 3);
	await seedRow(recordId, "injured", 4);
	await seedRow(recordId, "missing", 5);
	await dr
		.insert(humanCategoryPresenceTable)
		.values({ recordId, deaths: true, injured: true, missing: true });
}

async function counts(recordId: string) {
	const dsgIds = dr
		.select({ id: humanDsgTable.id })
		.from(humanDsgTable)
		.where(eq(humanDsgTable.recordId, recordId));
	return {
		deaths: await dr.$count(deathsTable, inArray(deathsTable.dsgId, dsgIds)),
		injured: await dr.$count(injuredTable, inArray(injuredTable.dsgId, dsgIds)),
		missing: await dr.$count(missingTable, inArray(missingTable.dsgId, dsgIds)),
		presence: await dr.$count(
			humanCategoryPresenceTable,
			eq(humanCategoryPresenceTable.recordId, recordId),
		),
	};
}

async function readPresence(recordId: string) {
	const [row] = await dr
		.select()
		.from(humanCategoryPresenceTable)
		.where(eq(humanCategoryPresenceTable.recordId, recordId));
	return row;
}

async function deathsValues(recordId: string) {
	const rows = await dr
		.select({ deaths: deathsTable.deaths })
		.from(deathsTable)
		.innerJoin(humanDsgTable, eq(humanDsgTable.id, deathsTable.dsgId))
		.where(eq(humanDsgTable.recordId, recordId));
	return rows.map((row) => row.deaths);
}

// None of the human-effects tables cascade from disaster_records.
async function deleteHumanEffectsFixtures() {
	const records = dr
		.select({ id: disasterRecordsTable.id })
		.from(disasterRecordsTable)
		.where(
			inArray(disasterRecordsTable.countryAccountsId, [
				testIds.countryAccountId,
				otherTenant.countryAccountId,
			]),
		);
	const dsgIds = dr
		.select({ id: humanDsgTable.id })
		.from(humanDsgTable)
		.where(inArray(humanDsgTable.recordId, records));
	await dr.delete(deathsTable).where(inArray(deathsTable.dsgId, dsgIds));
	await dr.delete(injuredTable).where(inArray(injuredTable.dsgId, dsgIds));
	await dr.delete(missingTable).where(inArray(missingTable.dsgId, dsgIds));
	await dr.delete(affectedTable).where(inArray(affectedTable.dsgId, dsgIds));
	await dr.delete(displacedTable).where(inArray(displacedTable.dsgId, dsgIds));
	await dr
		.delete(humanDsgTable)
		.where(inArray(humanDsgTable.recordId, records));
}

function webPath(recordId: string, rest: string) {
	return `/en/disaster-record/edit-sub/${recordId}/human-effects${rest}`;
}

function jsonArgs(path: string, params: Record<string, string>, json: unknown) {
	const url = `${BASE_URL}${path}`;
	const args: ActionFunctionArgs = {
		request: new Request(url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(json),
		}),
		url: new URL(url),
		pattern: path,
		params: { lang: "en", ...params },
		context: new RouterContextProvider(),
	};
	return args;
}

function totalRow(total: number) {
	return [null, null, null, null, null, total];
}

async function saveWeb(recordId: string, body: unknown) {
	const response = (await webSave(
		jsonArgs(webPath(recordId, "/save"), { disRecId: recordId }, body),
	)) as Response;
	return { status: response.status, body: await response.json() };
}

function postWeb(
	action: typeof webClear,
	recordId: string,
	rest: string,
): Promise<Response> {
	return action(
		buildRouteArgs(webPath(recordId, rest), { disRecId: recordId }, "POST"),
	) as Promise<Response>;
}

async function asRole(role: string) {
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

describe("DR human effects (0d)", () => {
	let recordId: string;
	let foreignRecord: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "data-collector");
		await createTenant(otherTenant);
		await asRole("data-collector");
		recordId = await insertDisasterRecord(testIds.countryAccountId, null);
		foreignRecord = await insertDisasterRecord(
			otherTenant.countryAccountId,
			null,
		);
	});

	afterEach(async () => {
		await deleteApiKeysForUser(testIds.userId);
		await deleteHumanEffectsFixtures();
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	describe("save (save.ts)", () => {
		it("the load response's defs are the default Deaths columns", async () => {
			const response = (await webLoad(
				buildRouteArgs(webPath(recordId, "/load?tbl=Deaths"), {
					disRecId: recordId,
				}),
			)) as Response;
			const body = (await response.json()) as { defs: { jsName: string }[] };

			expect(body.defs.map((def) => def.jsName)).toEqual(DEATHS_COLUMNS);
		});

		it("a total-row save writes the row and the presence total; the presence flag is always true (the post-save loop reads array rows by field name)", async () => {
			await dr
				.insert(humanCategoryPresenceTable)
				.values({ recordId, deaths: false });

			const result = await saveWeb(recordId, {
				table: "Deaths",
				columns: DEATHS_COLUMNS,
				data: { newRows: { _t1: totalRow(7) } },
			});

			expect(result).toEqual({ status: 200, body: { ok: true } });
			expect(await deathsValues(recordId)).toEqual([7]);
			expect(await readPresence(recordId)).toMatchObject({
				deaths: true,
				deathsTotal: 7,
			});
		});

		it("refuses another tenant's record with 404 (the record-tenant check exists today)", async () => {
			await seedRow(foreignRecord, "deaths", 2);

			await expect(
				saveWeb(foreignRecord, {
					table: "Deaths",
					columns: DEATHS_COLUMNS,
					data: { newRows: { _t1: totalRow(9) } },
				}),
			).rejects.toMatchObject({ status: 404 });
			expect(await deathsValues(foreignRecord)).toEqual([2]);
		});

		it("updates and deletes this record's own row by id", async () => {
			const rowId = await seedRow(recordId, "deaths", 3);

			const updated = await saveWeb(recordId, {
				table: "Deaths",
				columns: DEATHS_COLUMNS,
				data: { updates: { [rowId]: { 5: 5 } } },
			});
			expect(updated.body).toEqual({ ok: true });
			expect(await deathsValues(recordId)).toEqual([5]);

			const deleted = await saveWeb(recordId, {
				table: "Deaths",
				columns: DEATHS_COLUMNS,
				data: { deletes: [rowId] },
			});
			expect(deleted.body).toEqual({ ok: true });
			expect(await deathsValues(recordId)).toEqual([]);
		});

		it("an update or delete naming another tenant's row returns {ok:false} with status 200 and leaves that row alone", async () => {
			const foreignRow = await seedRow(foreignRecord, "deaths", 2);

			const updated = await saveWeb(recordId, {
				table: "Deaths",
				columns: DEATHS_COLUMNS,
				data: { updates: { [foreignRow]: { 5: 99 } } },
			});
			const deleted = await saveWeb(recordId, {
				table: "Deaths",
				columns: DEATHS_COLUMNS,
				data: { deletes: [foreignRow] },
			});

			expect(updated.status).toBe(200);
			expect(updated.body).toMatchObject({
				ok: false,
				error: {
					code: "other",
					message: expect.stringMatching(/record not found for id/i),
				},
			});
			expect(deleted.status).toBe(200);
			expect(deleted.body).toMatchObject({
				ok: false,
				error: {
					code: "other",
					message: expect.stringMatching(/record not found for id/i),
				},
			});
			expect(await deathsValues(foreignRecord)).toEqual([2]);
		});

		it.each(LOCKED)(
			"saves to a %s record (insecure, current behaviour; G15, fixed by 6f-1)",
			async (approvalStatus) => {
				const lockedRecord = await insertDisasterRecord(
					testIds.countryAccountId,
					null,
					{ approvalStatus },
				);

				const result = await saveWeb(lockedRecord, {
					table: "Deaths",
					columns: DEATHS_COLUMNS,
					data: { newRows: { _t1: totalRow(4) } },
				});

				expect(result.body).toEqual({ ok: true });
				expect(await deathsValues(lockedRecord)).toEqual([4]);
			},
		);
	});

	describe("clear and delete-all (clear.ts, delete-all-data.ts)", () => {
		it("clear and delete-all empty a published record (insecure, current behaviour; G15, fixed by 6f-1)", async () => {
			const lockedRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
				{ approvalStatus: "published" },
			);
			await seedAll(lockedRecord);

			const cleared = await postWeb(
				webClear,
				lockedRecord,
				"/clear?table=Deaths",
			);
			expect(await cleared.json()).toEqual({ ok: true });
			expect((await counts(lockedRecord)).deaths).toBe(0);

			const deletedAll = await postWeb(
				webDeleteAll,
				lockedRecord,
				"/delete-all-data",
			);
			expect(await deletedAll.json()).toEqual({ ok: true });
			expect(await counts(lockedRecord)).toEqual({
				deaths: 0,
				injured: 0,
				missing: 0,
				presence: 0,
			});
		});

		it("delete-all ignores a table's {ok:false}: reports ok, keeps that table, clears the rest (current behaviour; DEF-078, fixed by 6f-1)", async () => {
			const real = await vi.importActual<
				typeof import("~/backend.server/models/human_effects")
			>("~/backend.server/models/human_effects");
			await seedAll(recordId);
			vi.mocked(clearData)
				.mockImplementationOnce(real.clearData)
				.mockImplementationOnce(async () => ({
					ok: false,
					error: new ETError("other", "forced failure"),
				}));

			const response = await postWeb(
				webDeleteAll,
				recordId,
				"/delete-all-data",
			);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ ok: true });
			expect(vi.mocked(clearData).mock.calls.map((call) => call[1])).toEqual([
				"Deaths",
				"Injured",
				"Missing",
				"Affected",
				"Displaced",
			]);
			expect(await counts(recordId)).toEqual({
				deaths: 0,
				injured: 1,
				missing: 0,
				presence: 0,
			});
		});

		it("delete-all is not atomic: a throw in the second table leaves the first cleared and the rest untouched (current behaviour; DEF-078, fixed by 6f-1)", async () => {
			const real = await vi.importActual<
				typeof import("~/backend.server/models/human_effects")
			>("~/backend.server/models/human_effects");
			await seedAll(recordId);
			vi.mocked(clearData)
				.mockImplementationOnce(real.clearData)
				.mockImplementationOnce(async () => {
					throw new Error("forced throw");
				});

			await expect(
				postWeb(webDeleteAll, recordId, "/delete-all-data"),
			).rejects.toThrow("forced throw");
			expect(await counts(recordId)).toEqual({
				deaths: 0,
				injured: 1,
				missing: 1,
				presence: 1,
			});
		});

		it("delete-all removes category presence outside any transaction: a failure there keeps the presence row after every table is cleared (current behaviour; DEF-078, fixed by 6f-1)", async () => {
			await seedAll(recordId);
			vi.mocked(categoryPresenceDeleteAll).mockRejectedValueOnce(
				new Error("presence failure"),
			);

			await expect(
				postWeb(webDeleteAll, recordId, "/delete-all-data"),
			).rejects.toThrow("presence failure");
			expect(await counts(recordId)).toEqual({
				deaths: 0,
				injured: 0,
				missing: 0,
				presence: 1,
			});
		});
	});

	describe("category presence (_index.tsx action)", () => {
		it("refuses another tenant's record with 404", async () => {
			await expect(
				webIndexAction(
					buildFormArgs(
						webPath(foreignRecord, ""),
						{ disRecId: foreignRecord },
						{ tblId: "Deaths", deaths: "1" },
					),
				),
			).rejects.toMatchObject({ status: 404 });
			expect(await readPresence(foreignRecord)).toBeUndefined();
		});

		it("writes the flags of a published record (insecure, current behaviour; G15, fixed by 6f-1)", async () => {
			const lockedRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
				{ approvalStatus: "published" },
			);

			await webIndexAction(
				buildFormArgs(
					webPath(lockedRecord, ""),
					{ disRecId: lockedRecord },
					{ tblId: "Deaths", deaths: "1" },
				),
			);

			expect(await readPresence(lockedRecord)).toMatchObject({ deaths: true });
		});
	});

	describe("CSV (csv-export.ts, csv-import.tsx)", () => {
		function csvImport(target: string, csv: string) {
			const form = new FormData();
			form.append("tableId", "Deaths");
			form.append("file", new File([csv], "deaths.csv", { type: "text/csv" }));
			const path = webPath(target, "/csv-import");
			const url = `${BASE_URL}${path}`;
			const args: ActionFunctionArgs = {
				request: new Request(url, { method: "POST", body: form }),
				url: new URL(url),
				pattern: path,
				params: { lang: "en", disRecId: target },
				context: new RouterContextProvider(),
			};
			return webCsvImport(args);
		}
		const CSV = `${DEATHS_COLUMNS.join(",")}\n,,,,,6\n`;

		it("export refuses another tenant's record with 404", async () => {
			await expect(
				webCsvExport(
					buildRouteArgs(webPath(foreignRecord, "/csv-export?table=Deaths"), {
						disRecId: foreignRecord,
					}),
				),
			).rejects.toMatchObject({ status: 404 });
		});

		it("import loader refuses another tenant's record with 404", async () => {
			await expect(
				webCsvImportLoader(
					buildRouteArgs(webPath(foreignRecord, "/csv-import?table=Deaths"), {
						disRecId: foreignRecord,
					}),
				),
			).rejects.toMatchObject({ status: 404 });
		});

		it("import refuses another tenant's record with 404", async () => {
			await expect(csvImport(foreignRecord, CSV)).rejects.toMatchObject({
				status: 404,
			});
			expect(await deathsValues(foreignRecord)).toEqual([]);
		});

		it("import replaces the rows of a published record (insecure, current behaviour; G15, fixed by 6f-1)", async () => {
			const lockedRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
				{ approvalStatus: "published" },
			);
			await seedRow(lockedRecord, "deaths", 2);

			await expect(csvImport(lockedRecord, CSV)).resolves.toEqual({
				ok: true,
				imported: 1,
			});
			expect(await deathsValues(lockedRecord)).toEqual([6]);
		});
	});

	describe("JSON API (api+/human-effects+)", () => {
		let secret: string;

		beforeEach(async () => {
			secret = await createApiKey(testIds.countryAccountId, testIds.userId);
		});

		function api(
			path: string,
			method: "GET" | "POST",
			json?: unknown,
		): ActionFunctionArgs {
			return buildApiArgs(`/en/api/human-effects/${path}`, {}, secret, {
				method,
				json,
			});
		}

		it("list, save, clear and category-presence-save refuse another tenant's record with 404", async () => {
			await seedRow(foreignRecord, "deaths", 2);

			await expect(
				apiList(api(`list?recordId=${foreignRecord}&table=Deaths`, "GET")),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				apiSave(
					api(`save?recordId=${foreignRecord}`, "POST", {
						table: "Deaths",
						columns: DEATHS_COLUMNS,
						data: { newRows: { _t1: totalRow(9) } },
					}),
				),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				apiClear(api(`clear?recordId=${foreignRecord}&table=Deaths`, "POST")),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				apiCategoryPresenceSave(
					api(`category-presence-save?recordId=${foreignRecord}`, "POST", {
						table: "Deaths",
						data: { deaths: true },
					}),
				),
			).rejects.toMatchObject({ status: 404 });
			expect(await deathsValues(foreignRecord)).toEqual([2]);
			expect(await readPresence(foreignRecord)).toBeUndefined();
		});

		it("save, category-presence-save and clear write to a published record (insecure, current behaviour; G15, fixed by 6f-1)", async () => {
			const lockedRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
				{ approvalStatus: "published" },
			);

			const saved = (await apiSave(
				api(`save?recordId=${lockedRecord}`, "POST", {
					table: "Deaths",
					columns: DEATHS_COLUMNS,
					data: { newRows: { _t1: totalRow(8) } },
				}),
			)) as Response;
			expect(await saved.json()).toEqual({ ok: true });
			expect(await deathsValues(lockedRecord)).toEqual([8]);

			const presence = await apiCategoryPresenceSave(
				api(`category-presence-save?recordId=${lockedRecord}`, "POST", {
					table: "Deaths",
					data: { deaths: false },
				}),
			);
			expect(presence).toEqual({ ok: true });
			expect(await readPresence(lockedRecord)).toMatchObject({ deaths: false });

			const cleared = (await apiClear(
				api(`clear?recordId=${lockedRecord}&table=Deaths`, "POST"),
			)) as Response;
			expect(await cleared.json()).toEqual({ ok: true });
			expect(await deathsValues(lockedRecord)).toEqual([]);
		});
	});
});
