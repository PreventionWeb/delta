import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
	TEST_BASE_URL,
} from "../../../test-helpers";
import {
	createTestAsset,
	createOtherTenant,
	cleanupTestAssets,
	createTestDamageRecord,
} from "./test-helpers";
import { action as deleteAction } from "~/routes/$lang+/settings+/assets+/delete.$id";
import { eq } from "drizzle-orm";
import { dr } from "~/db.server";
import { assetTable } from "~/drizzle/schema/assetTable";

async function assetExists(id: string) {
	const rows = await dr
		.select({ id: assetTable.id })
		.from(assetTable)
		.where(eq(assetTable.id, id));
	return rows.length > 0;
}

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-delete@");

setupSessionMocks();

async function callAction(params: { id: string }) {
	const form = new URLSearchParams({ _action: "delete" });
	const request = new Request(
		`${TEST_BASE_URL}/en/settings/assets/delete/${params.id}`,
		{
			method: "POST",
			body: form,
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
			},
		},
	);
	return await deleteAction({
		request,
		params: { lang: "en", ...params },
		context: {},
	} as any);
}

describe("delete.$id.tsx action", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await mockSessionValues(testIds);
		await createTestUser(testIds);
	});

	afterEach(async () => {
		await cleanupTestAssets();
		await cleanupTestUser(testIds);
	});

	it("redirects without deleting anything for a non-existent asset (current behaviour)", async () => {
		const response = await callAction({ id: randomUUID() });

		expect((response as Response).status).toBe(302);
		expect((response as Response).headers.get("Location")).toBe(
			"/en/settings/assets",
		);
	});

	it("should delete asset with matching tenant", async () => {
		const asset = await createTestAsset(testIds.countryAccountId, {
			isBuiltIn: false,
		});

		const response = await callAction({ id: asset.id });

		expect(response).toBeInstanceOf(Response);
		expect((response as Response).status).toBe(302);
		const location = (response as Response).headers.get("Location");
		expect(location).toBe("/en/settings/assets");
		expect(await assetExists(asset.id)).toBe(false);
	});

	it("does not delete an asset from another tenant, but redirects as if it had (current behaviour)", async () => {
		const otherTenantId = await createOtherTenant();
		const asset = await createTestAsset(otherTenantId, { isBuiltIn: false });

		const response = await callAction({ id: asset.id });

		expect((response as Response).status).toBe(302);
		expect(await assetExists(asset.id)).toBe(true);
	});

	it("does not delete a built-in asset, but redirects as if it had (current behaviour)", async () => {
		const asset = await createTestAsset(testIds.countryAccountId, {
			isBuiltIn: true,
		});

		const response = await callAction({ id: asset.id });

		expect((response as Response).status).toBe(302);
		expect(await assetExists(asset.id)).toBe(true);
	});

	it("should return error when deleting asset in use", async () => {
		const asset = await createTestAsset(testIds.countryAccountId, {
			isBuiltIn: false,
		});
		await createTestDamageRecord(testIds.countryAccountId, asset.id);

		const response = await callAction({ id: asset.id });
		expect(response).toMatchObject({
			ok: false,
			error: "Cannot delete this asset — it is used in damage records",
		});
	});
});
