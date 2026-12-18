import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import {
	buildFormArgs,
	buildRouteArgs,
	createTenant,
	createTenantWithUser,
	deleteRealAuthFixtures,
	insertDisasterRecord,
	mockRealAuthSession,
	newRealAuthIds,
} from "../disaster-event/characterization-helpers";
import { dr } from "~/db.server";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { humanDsgConfigTable } from "~/drizzle/schema/humanDsgConfigTable";
import { humanDsgTable } from "~/drizzle/schema/humanDsgTable";
import type { HumanEffectsCustomConfig } from "~/frontend/human_effects/defs";
import {
	action as builtinAction,
	loader as builtinLoader,
} from "~/routes/$lang+/settings+/human-effects-dsg+/_index";
import {
	action as customAction,
	loader as customLoader,
} from "~/routes/$lang+/settings+/human-effects-dsg+/custom";
import { loader as humanEffectsLoad } from "~/routes/$lang+/disaster-record+/edit-sub.$disRecId+/human-effects+/load";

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
const testIds = newRealAuthIds("he-config");
const otherTenant = {
	countryAccountId: randomUUID(),
	countryId: randomUUID(),
};
const BUILTIN_PATH = "/en/settings/human-effects-dsg";
const CUSTOM_PATH = "/en/settings/human-effects-dsg/custom";
const BUILTIN_COLUMNS = [
	"sex",
	"age",
	"disability",
	"global_poverty_line",
	"national_poverty_line",
];

function customConfig(dbName: string): HumanEffectsCustomConfig {
	return {
		version: 1,
		config: [
			{
				uiName: dbName,
				uiColWidth: "medium",
				dbName,
				enum: [
					{ key: "north", label: "North" },
					{ key: "south", label: "South" },
				],
			},
		],
	};
}

// The form posts the editor's shape: every def and enum entry carries an id.
function customForm(config: HumanEffectsCustomConfig) {
	return JSON.stringify({
		version: config.version,
		config: config.config.map((def) => ({
			...def,
			id: randomUUID(),
			enum: def.enum.map((entry) => ({ ...entry, id: randomUUID() })),
		})),
	});
}

async function readConfig(countryAccountId: string) {
	return dr
		.select()
		.from(humanDsgConfigTable)
		.where(eq(humanDsgConfigTable.countryAccountsId, countryAccountId));
}

async function insertConfig(
	countryAccountId: string,
	values: Omit<typeof humanDsgConfigTable.$inferInsert, "countryAccountsId">,
) {
	await dr
		.insert(humanDsgConfigTable)
		.values({ ...values, countryAccountsId: countryAccountId });
}

// Checked boxes post "on"; the hidden ones are left out.
function builtinForm(hidden: string[]) {
	const form: Record<string, string> = {};
	for (const column of BUILTIN_COLUMNS) {
		if (!hidden.includes(column)) form[column] = "on";
	}
	return form;
}

function saveBuiltin(hidden: string[]) {
	return builtinAction(buildFormArgs(BUILTIN_PATH, {}, builtinForm(hidden)));
}

function saveCustom(config: HumanEffectsCustomConfig | null) {
	return customAction(
		buildFormArgs(
			CUSTOM_PATH,
			{},
			{
				config: config ? customForm(config) : "",
			},
		),
	);
}

async function asRole(role: string) {
	await mockRealAuthSession({
		userId: testIds.userId,
		role,
		countryAccountsId: testIds.countryAccountId,
	});
}

// human_dsg has no cascade from disaster_records; the config rows cascade with the tenant.
async function deleteConfigFixtures() {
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
		.delete(humanDsgTable)
		.where(inArray(humanDsgTable.recordId, records));
}

describe("Human-effects config, per tenant (0d)", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await createTenantWithUser(testIds, "admin");
		await createTenant(otherTenant);
		await asRole("admin");
	});

	afterEach(async () => {
		await deleteConfigFixtures();
		await deleteRealAuthFixtures([testIds, otherTenant], testIds.userId);
	});

	describe("built-in columns (_index.tsx)", () => {
		it("the loader reads this tenant's hidden columns only", async () => {
			await insertConfig(testIds.countryAccountId, {
				hidden: { cols: ["sex"] },
			});
			await insertConfig(otherTenant.countryAccountId, {
				hidden: { cols: ["age", "disability"] },
			});

			const data = await builtinLoader(buildRouteArgs(BUILTIN_PATH, {}));

			expect(Array.from(data.config)).toEqual(["sex"]);
		});

		it("the action inserts, then updates, this tenant's row and never touches another tenant's", async () => {
			await insertConfig(otherTenant.countryAccountId, {
				hidden: { cols: ["age"] },
			});

			await expect(saveBuiltin(["disability"])).resolves.toEqual({ ok: true });
			await expect(saveBuiltin(["sex", "age"])).resolves.toEqual({ ok: true });

			const own = await readConfig(testIds.countryAccountId);
			expect(own).toHaveLength(1);
			expect(own[0].hidden).toEqual({ cols: ["sex", "age"] });
			const other = await readConfig(otherTenant.countryAccountId);
			expect(other).toHaveLength(1);
			expect(other[0].hidden).toEqual({ cols: ["age"] });
		});

		it("the in-use check counts this tenant's data only", async () => {
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);
			await dr
				.insert(humanDsgTable)
				.values({ recordId: foreignRecord, sex: "m" });

			await expect(saveBuiltin(["sex"])).resolves.toEqual({ ok: true });

			const ownRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);
			await dr
				.insert(humanDsgTable)
				.values({ recordId: ownRecord, age: "65+" });

			await expect(saveBuiltin(["age"])).resolves.toEqual({
				ok: false,
				error: "column_has_data",
			});
			expect((await readConfig(testIds.countryAccountId))[0].hidden).toEqual({
				cols: ["sex"],
			});
			const data = await builtinLoader(buildRouteArgs(BUILTIN_PATH, {}));
			expect(data.usedColumns).toEqual(["age"]);
		});

		it("a data-collector gets 403 on the loader and the action (EditHumanEffectsCustomDsg)", async () => {
			await asRole("data-collector");

			await expect(
				builtinLoader(buildRouteArgs(BUILTIN_PATH, {})),
			).rejects.toMatchObject({ status: 403 });
			await expect(saveBuiltin(["sex"])).rejects.toMatchObject({ status: 403 });
			expect(await readConfig(testIds.countryAccountId)).toHaveLength(0);
		});
	});

	describe("custom columns (custom.tsx)", () => {
		it("the loader reads this tenant's custom config only", async () => {
			await insertConfig(testIds.countryAccountId, {
				custom: customConfig("own_region"),
			});
			await insertConfig(otherTenant.countryAccountId, {
				custom: customConfig("other_region"),
			});

			const data = await customLoader(buildRouteArgs(CUSTOM_PATH, {}));

			expect(data.config?.config.map((def) => def.dbName)).toEqual([
				"own_region",
			]);
		});

		it("the action writes this tenant's row and leaves another tenant's unchanged", async () => {
			await insertConfig(otherTenant.countryAccountId, {
				custom: customConfig("other_region"),
			});

			await expect(saveCustom(customConfig("own_region"))).resolves.toEqual({
				ok: true,
			});

			expect((await readConfig(testIds.countryAccountId))[0].custom).toEqual(
				customConfig("own_region"),
			);
			expect(
				(await readConfig(otherTenant.countryAccountId))[0].custom,
			).toEqual(customConfig("other_region"));
		});

		it("removing a column is checked against this tenant's data only", async () => {
			await insertConfig(testIds.countryAccountId, {
				custom: customConfig("region"),
			});
			const foreignRecord = await insertDisasterRecord(
				otherTenant.countryAccountId,
				null,
			);
			await dr
				.insert(humanDsgTable)
				.values({ recordId: foreignRecord, custom: { region: "north" } });

			await expect(saveCustom(null)).resolves.toEqual({ ok: true });
			expect((await readConfig(testIds.countryAccountId))[0].custom).toBeNull();

			await expect(saveCustom(customConfig("region"))).resolves.toEqual({
				ok: true,
			});
			const ownRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);
			await dr
				.insert(humanDsgTable)
				.values({ recordId: ownRecord, custom: { region: "south" } });

			await expect(saveCustom(null)).resolves.toEqual({
				ok: false,
				error: "cannot_delete_column_with_data",
			});
		});

		it("the human-effects table defs include this tenant's custom column and hidden columns, not another tenant's", async () => {
			await insertConfig(testIds.countryAccountId, {
				hidden: { cols: ["sex"] },
				custom: customConfig("own_region"),
			});
			await insertConfig(otherTenant.countryAccountId, {
				hidden: { cols: ["age"] },
				custom: customConfig("other_region"),
			});
			const ownRecord = await insertDisasterRecord(
				testIds.countryAccountId,
				null,
			);

			const response = (await humanEffectsLoad(
				buildRouteArgs(
					`/en/disaster-record/edit-sub/${ownRecord}/human-effects/load`,
					{ disRecId: ownRecord },
				),
			)) as Response;
			const body = (await response.json()) as { defs: { dbName: string }[] };

			expect(body.defs.map((def) => def.dbName)).toEqual([
				"age",
				"disability",
				"global_poverty_line",
				"national_poverty_line",
				"own_region",
				"deaths",
			]);
		});
	});
});
