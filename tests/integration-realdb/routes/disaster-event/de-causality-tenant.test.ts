import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import {
	createTestIds,
	setupSessionMocks,
	createTestUser,
	cleanupTestUser,
	mockSessionValues,
	createOtherTenant,
	cleanupOtherTenant,
} from "../../test-helpers";
import {
	buildFormArgs,
	deleteDisasterEventsByCountryAccounts,
	insertDisasterEvent,
} from "./characterization-helpers";
import { dr } from "~/db.server";
import { eventCausalityTable } from "~/drizzle/schema/eventCausalityTable";
import { action as editAction } from "~/routes/$lang+/disaster-event+/edit.$id";

// G6 / DEF-046: DE↔DE causal-link ids are not tenant-checked (the HE ids are, see edit.$id.test.ts).

const testIds = createTestIds();
testIds.userEmail = testIds.userEmail.replace("@", "-de-causality@");

setupSessionMocks();

function save(id: string, form: Record<string, string>) {
	return editAction(
		buildFormArgs(`/en/disaster-event/edit/${id}`, { id }, form),
	);
}

async function deLinkExists(triggering: string, triggered: string) {
	const rows = await dr
		.select({ id: eventCausalityTable.id })
		.from(eventCausalityTable)
		.where(
			and(
				eq(eventCausalityTable.triggeringDisasterEventId, triggering),
				eq(eventCausalityTable.triggeredDisasterEventId, triggered),
			),
		);
	return rows.length === 1;
}

describe("DE↔DE causal links accept another tenant's disaster event (insecure, current behaviour; G6/DEF-046)", () => {
	let otherTenantId: string;
	let ownId: string;
	let foreignId: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		await mockSessionValues(testIds);
		await createTestUser(testIds);
		otherTenantId = await createOtherTenant();
		ownId = await insertDisasterEvent(testIds.countryAccountId);
		foreignId = await insertDisasterEvent(otherTenantId);
	});

	afterEach(async () => {
		await deleteDisasterEventsByCountryAccounts([
			testIds.countryAccountId,
			otherTenantId,
		]);
		await cleanupOtherTenant();
		await cleanupTestUser(testIds);
	});

	it("stores a foreign triggering disaster event (insecure, current behaviour; G6, fixed by 4a-2/5c, closes at 7a)", async () => {
		const response = await save(ownId, {
			approvalStatus: "draft",
			linkedTriggeringDisasterEventIds: JSON.stringify([foreignId]),
		});

		expect((response as Response).status).toBe(302);
		expect(await deLinkExists(foreignId, ownId)).toBe(true);
	});

	it("stores a foreign triggered disaster event (insecure, current behaviour; G6, fixed by 4a-2/5c, closes at 7a)", async () => {
		const response = await save(ownId, {
			approvalStatus: "draft",
			linkedTriggeredDisasterEventIds: JSON.stringify([foreignId]),
		});

		expect((response as Response).status).toBe(302);
		expect(await deLinkExists(ownId, foreignId)).toBe(true);
	});

	it("create stores a foreign triggering disaster event (insecure, current behaviour; G6, fixed by 4a-2/5c, closes at 7a)", async () => {
		const response = await save("new", {
			approvalStatus: "draft",
			linkedTriggeringDisasterEventIds: JSON.stringify([foreignId]),
		});

		expect((response as Response).status).toBe(302);
		const newId = (response as Response).headers
			.get("Location")!
			.split("/")
			.pop()!;
		expect(await deLinkExists(foreignId, newId)).toBe(true);
	});

	it("the cycle check walks only this tenant's events, so a two-event cycle through a foreign event is accepted (insecure, current behaviour; G6, fixed by 4a-2/5c, closes at 7a)", async () => {
		await save(ownId, {
			approvalStatus: "draft",
			linkedTriggeredDisasterEventIds: JSON.stringify([foreignId]),
		});

		const response = await save(ownId, {
			approvalStatus: "draft",
			linkedTriggeredDisasterEventIds: JSON.stringify([foreignId]),
			linkedTriggeringDisasterEventIds: JSON.stringify([foreignId]),
		});

		expect((response as Response).status).toBe(302);
		expect(await deLinkExists(ownId, foreignId)).toBe(true);
		expect(await deLinkExists(foreignId, ownId)).toBe(true);
	});

	it("control: the same two-event cycle between own events is refused", async () => {
		const otherOwnId = await insertDisasterEvent(testIds.countryAccountId);
		await save(ownId, {
			approvalStatus: "draft",
			linkedTriggeredDisasterEventIds: JSON.stringify([otherOwnId]),
		});

		const response = await save(ownId, {
			approvalStatus: "draft",
			linkedTriggeredDisasterEventIds: JSON.stringify([otherOwnId]),
			linkedTriggeringDisasterEventIds: JSON.stringify([otherOwnId]),
		});

		expect(response).toMatchObject({ ok: false });
		expect(await deLinkExists(otherOwnId, ownId)).toBe(false);
	});
});
