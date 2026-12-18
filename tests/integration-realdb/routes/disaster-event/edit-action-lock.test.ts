import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { RouterContextProvider } from "react-router";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
	TEST_BASE_URL,
} from "../../test-helpers";
import {
	deleteDisasterEventsByCountryAccounts,
	insertDisasterEvent,
	readDisasterEvent,
} from "./characterization-helpers";
import {
	loader as editLoader,
	action as editAction,
} from "~/routes/$lang+/disaster-event+/edit.$id";

// G15: the edit loader refuses locked records (pinned in edit.$id.test.ts); the action does not.

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-de-edit-lock@");

setupSessionMocks();

function routeArgs(id: string, init?: RequestInit) {
	const url = `${TEST_BASE_URL}/en/disaster-event/edit/${id}`;
	return {
		request: new Request(url, init),
		params: { lang: "en", id },
		context: new RouterContextProvider(),
		url: new URL(url),
		pattern: "/:lang/disaster-event/edit/:id",
	};
}

function callAction(id: string, formData: Record<string, string>) {
	return editAction(
		routeArgs(id, {
			method: "POST",
			body: new URLSearchParams(formData),
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
		}),
	);
}

const LOCKED_STATUSES = [
	"waiting-for-validation",
	"validated",
	"published",
] as const;

describe("edit.$id.tsx action on a locked disaster event", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await mockSessionValues(testIds);
		await createTestUser(testIds);
	});

	afterEach(async () => {
		await deleteDisasterEventsByCountryAccounts([testIds.countryAccountId]);
		await cleanupTestUser(testIds);
	});

	it.each(LOCKED_STATUSES)(
		"saves changes to a %s record although the loader refuses it (insecure, current behaviour; G15, fixed by 3c/7a)",
		async (approvalStatus) => {
			const id = await insertDisasterEvent(testIds.countryAccountId, {
				approvalStatus,
				nameNational: "Locked original",
			});
			await expect(editLoader(routeArgs(id))).rejects.toMatchObject({
				status: 403,
			});

			const response = await callAction(id, {
				approvalStatus,
				nameNational: "Changed while locked",
			});

			expect(response).toBeInstanceOf(Response);
			expect((response as Response).status).toBe(302);
			const row = await readDisasterEvent(id);
			expect(row.nameNational).toBe("Changed while locked");
			expect(row.approvalStatus).toBe(approvalStatus);
		},
	);

	it("a save posting approvalStatus=draft moves a published record back to draft (insecure, current behaviour; G15, fixed by 3c/7a)", async () => {
		const id = await insertDisasterEvent(testIds.countryAccountId, {
			approvalStatus: "published",
		});

		const response = await callAction(id, { approvalStatus: "draft" });

		expect((response as Response).status).toBe(302);
		expect((await readDisasterEvent(id)).approvalStatus).toBe("draft");
	});
});
