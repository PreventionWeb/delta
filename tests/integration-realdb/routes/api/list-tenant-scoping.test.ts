import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import { LoaderFunctionArgs, RouterContextProvider } from "react-router";
import {
	createTestIds,
	createTestUser,
	cleanupTestUser,
	createOtherTenant,
	cleanupOtherTenant,
	TEST_BASE_URL,
} from "../../test-helpers";
import {
	PRODUCTIVE_SECTOR_ID,
	createAsset,
	createDisasterRecord,
	deleteSectorRelationsByCountryAccount,
	insertDamage,
	insertDisruption,
	insertSectorRelation,
} from "../disaster-record/sector-relations/test-helpers";
import { dr } from "~/db.server";
import { apiKeyTable } from "~/drizzle/schema/apiKeyTable";
import { lossesTable } from "~/drizzle/schema/lossesTable";
import { loader as damageListLoader } from "~/routes/$lang+/api+/damage+/list";
import { loader as lossesListLoader } from "~/routes/$lang+/api+/losses+/list";
import { loader as disruptionListLoader } from "~/routes/$lang+/api+/disruption+/list";
import { loader as sectorRelationListLoader } from "~/routes/$lang+/api+/sector-disaster-record-relation+/list";

// Pins: each API list route returns only rows whose disaster record belongs to the key's tenant.

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-api-list@");

type TenantRows = {
	damage: string;
	losses: string;
	disruption: string;
	"sector-disaster-record-relation": string;
};

type RouteName = keyof TenantRows;

type ListBody = {
	data: {
		items: { id: string }[];
		pagination: { totalItems: number | string };
	};
};

const ROUTES: {
	name: RouteName;
	loader: (args: LoaderFunctionArgs) => Promise<unknown>;
}[] = [
	{ name: "damage", loader: damageListLoader },
	{ name: "losses", loader: lossesListLoader },
	{ name: "disruption", loader: disruptionListLoader },
	{
		name: "sector-disaster-record-relation",
		loader: sectorRelationListLoader,
	},
];

async function seedTenantRows(countryAccountId: string): Promise<TenantRows> {
	const recordId = await createDisasterRecord(countryAccountId);
	const assetId = await createAsset(countryAccountId, PRODUCTIVE_SECTOR_ID);
	const [loss] = await dr
		.insert(lossesTable)
		.values({
			recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
			sectorIsAgriculture: false,
			attachments: [],
		})
		.returning({ id: lossesTable.id });
	return {
		damage: await insertDamage({
			recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
			assetId,
		}),
		losses: loss.id,
		disruption: await insertDisruption({
			recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
		}),
		"sector-disaster-record-relation": await insertSectorRelation({
			disasterRecordId: recordId,
			sectorId: PRODUCTIVE_SECTOR_ID,
		}),
	};
}

async function createApiKey(countryAccountId: string): Promise<string> {
	const secret = `realdb-list-${randomUUID()}`;
	await dr.insert(apiKeyTable).values({
		name: "API list scoping test key",
		secret,
		managedByUserId: testIds.userId,
		countryAccountsId: countryAccountId,
	});
	return secret;
}

function buildGetArgs(
	routeName: RouteName,
	secret: string,
): LoaderFunctionArgs {
	const url = `${TEST_BASE_URL}/en/api/${routeName}/list?page=1&pageSize=1000`;
	return {
		request: new Request(url, { headers: { "X-Auth": secret } }),
		url: new URL(url),
		pattern: `/:lang/api/${routeName}/list`,
		params: { lang: "en" },
		context: new RouterContextProvider(),
	};
}

async function callList(
	route: (typeof ROUTES)[number],
	secret: string,
): Promise<ListBody> {
	const res = await route.loader(buildGetArgs(route.name, secret));
	expect(res).toBeInstanceOf(Response);
	const response = res as Response;
	expect(response.status).toBe(200);
	return (await response.json()) as ListBody;
}

describe("API list routes are scoped to the API key's tenant", () => {
	let otherTenantId: string;
	let ownRows: TenantRows;
	let otherRows: TenantRows;
	let ownSecret: string;
	let otherSecret: string;

	beforeEach(async () => {
		await createTestUser(testIds);
		otherTenantId = await createOtherTenant();
		ownRows = await seedTenantRows(testIds.countryAccountId);
		otherRows = await seedTenantRows(otherTenantId);
		ownSecret = await createApiKey(testIds.countryAccountId);
		otherSecret = await createApiKey(otherTenantId);
	});

	afterEach(async () => {
		await dr
			.delete(apiKeyTable)
			.where(eq(apiKeyTable.managedByUserId, testIds.userId));
		await deleteSectorRelationsByCountryAccount(testIds.countryAccountId);
		await deleteSectorRelationsByCountryAccount(otherTenantId);
		await cleanupOtherTenant();
		await cleanupTestUser(testIds);
		expect(
			await dr
				.select({ id: apiKeyTable.id })
				.from(apiKeyTable)
				.where(
					inArray(apiKeyTable.countryAccountsId, [
						testIds.countryAccountId,
						otherTenantId,
					]),
				),
		).toHaveLength(0);
	});

	describe.each(ROUTES)("$name/list", (route) => {
		it("returns the key tenant's row and never another tenant's row", async () => {
			const body = await callList(route, ownSecret);
			const ids = body.data.items.map((item) => item.id);

			expect(ids).toEqual([ownRows[route.name]]);
			expect(ids).not.toContain(otherRows[route.name]);
			expect(Number(body.data.pagination.totalItems)).toBe(1);
		});

		it("returns only the other tenant's row for the other tenant's key", async () => {
			const body = await callList(route, otherSecret);
			const ids = body.data.items.map((item) => item.id);

			expect(ids).toEqual([otherRows[route.name]]);
			expect(Number(body.data.pagination.totalItems)).toBe(1);
		});
	});
});
