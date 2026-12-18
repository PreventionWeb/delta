import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
	buildApiArgs,
	createApiKey,
	createTenantWithUser,
	deleteApiKeysForUser,
	deleteRealAuthFixtures,
	insertDisasterRecord,
	newRealAuthIds,
} from "../disaster-event/characterization-helpers";
import { loader } from "~/routes/$lang+/api+/spatial-footprint-geojson";

// Still called by SpatialFootprintsMapViewer's lazy loader; the column it reads was dropped.
const testIds = newRealAuthIds("sf-geojson");

describe("api/spatial-footprint-geojson (0f)", () => {
	let secret: string;

	beforeEach(async () => {
		await createTenantWithUser(testIds, "admin");
		secret = await createApiKey(testIds.countryAccountId, testIds.userId);
	});

	afterEach(async () => {
		await deleteApiKeysForUser(testIds.userId);
		await deleteRealAuthFixtures([testIds], testIds.userId);
	});

	function request(query: string) {
		return loader(
			buildApiArgs(`/en/api/spatial-footprint-geojson${query}`, {}, secret, {
				method: "GET",
			}),
		);
	}

	it("returns 400 when division_id or record_id is missing", async () => {
		const response = (await request("?division_id=1")) as Response;

		expect(response.status).toBe(400);
	});

	it("a complete request fails in the database: disaster_records.spatial_footprint was dropped (migration 20260730071321)", async () => {
		const recordId = await insertDisasterRecord(testIds.countryAccountId, null);

		await expect(
			request(`?division_id=1&record_id=${recordId}`),
		).rejects.toMatchObject({
			cause: expect.objectContaining({
				message: expect.stringContaining(
					'column "spatial_footprint" does not exist',
				),
			}),
		});
	});
});
