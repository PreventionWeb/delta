import { randomUUID } from "crypto";
import { eq, inArray, or } from "drizzle-orm";
import { vi } from "vitest";
import { LoaderFunctionArgs, RouterContextProvider } from "react-router";
import { dr } from "~/db.server";
import { apiKeyTable } from "~/drizzle/schema/apiKeyTable";
import { disasterEventTable } from "~/drizzle/schema/disasterEventTable";
import { disasterRecordsTable } from "~/drizzle/schema/disasterRecordsTable";
import { entityValidationAssignmentTable } from "~/drizzle/schema/entityValidationAssignmentTable";
import { entityValidationRejectionTable } from "~/drizzle/schema/entityValidationRejectionTable";
import { eventTable } from "~/drizzle/schema/eventTable";
import { countriesTable } from "~/drizzle/schema/countriesTable";
import { countryAccountsTable } from "~/drizzle/schema/countryAccountsTable";
import { hazardousEventTable } from "~/drizzle/schema/hazardousEventTable";
import { instanceSystemSettingsTable } from "~/drizzle/schema/instanceSystemSettingsTable";
import { organizationTable } from "~/drizzle/schema/organizationTable";
import { userCountryAccountsTable } from "~/drizzle/schema/userCountryAccountsTable";
import { userTable } from "~/drizzle/schema";
import type { UserSession } from "~/utils/session";

type DisasterEventInsert = typeof disasterEventTable.$inferInsert;

export type DisasterEventValues = Partial<
	Omit<DisasterEventInsert, "id" | "countryAccountsId">
>;

// Defaults to draft: the shared fixtures default to published.
export async function insertDisasterEvent(
	countryAccountId: string,
	values: DisasterEventValues = {},
): Promise<string> {
	const id = randomUUID();
	await dr.insert(eventTable).values({
		id,
		name: "Characterization DE",
		description: "Characterization DE",
	});
	await dr.insert(disasterEventTable).values({
		nameNational: "Characterization DE",
		startDate: "2023-01-01",
		endDate: "2023-01-02",
		approvalStatus: "draft",
		...values,
		id,
		countryAccountsId: countryAccountId,
	});
	return id;
}

export async function readDisasterEvent(id: string) {
	const [row] = await dr
		.select()
		.from(disasterEventTable)
		.where(eq(disasterEventTable.id, id));
	return row;
}

export async function eventRowExists(id: string): Promise<boolean> {
	const rows = await dr
		.select({ id: eventTable.id })
		.from(eventTable)
		.where(eq(eventTable.id, id));
	return rows.length === 1;
}

// Nulls the legacy parent and DR links first: neither FK to disaster_event cascades.
export async function deleteDisasterEventsByCountryAccounts(
	countryAccountIds: string[],
	extraEventIds: string[] = [],
) {
	const rows =
		countryAccountIds.length === 0
			? []
			: await dr
					.select({ id: disasterEventTable.id })
					.from(disasterEventTable)
					.where(
						inArray(disasterEventTable.countryAccountsId, countryAccountIds),
					);
	const ids = rows.map((row) => row.id);
	if (ids.length > 0) {
		await dr
			.update(disasterEventTable)
			.set({ disasterEventId: null })
			.where(
				or(
					inArray(disasterEventTable.id, ids),
					inArray(disasterEventTable.disasterEventId, ids),
				),
			);
		await dr
			.update(disasterRecordsTable)
			.set({ disasterEventId: null })
			.where(inArray(disasterRecordsTable.disasterEventId, ids));
		await dr
			.delete(disasterEventTable)
			.where(inArray(disasterEventTable.id, ids));
	}
	const eventIds = [...ids, ...extraEventIds];
	if (eventIds.length > 0) {
		await dr.delete(eventTable).where(inArray(eventTable.id, eventIds));
	}
}

// Both tables reference user without cascade; cleanupTestUser would silently keep the user.
export async function deleteValidationRowsForUser(userId: string) {
	await dr
		.delete(entityValidationAssignmentTable)
		.where(
			or(
				eq(entityValidationAssignmentTable.assignedToUserId, userId),
				eq(entityValidationAssignmentTable.assignedByUserId, userId),
			),
		);
	await dr
		.delete(entityValidationRejectionTable)
		.where(eq(entityValidationRejectionTable.rejectedByUserId, userId));
}

export async function createApiKey(
	countryAccountId: string,
	userId: string,
): Promise<string> {
	const secret = `realdb-de-${randomUUID()}`;
	await dr.insert(apiKeyTable).values({
		name: "DE characterization test key",
		secret,
		managedByUserId: userId,
		countryAccountsId: countryAccountId,
	});
	return secret;
}

export async function deleteApiKeysForUser(userId: string) {
	await dr.delete(apiKeyTable).where(eq(apiKeyTable.managedByUserId, userId));
}

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

export function buildRouteArgs(
	pathWithQuery: string,
	params: Record<string, string>,
	method: "GET" | "POST" = "GET",
): LoaderFunctionArgs {
	const url = `${BASE_URL}${pathWithQuery}`;
	return {
		request: new Request(url, { method }),
		url: new URL(url),
		pattern: pathWithQuery.split("?")[0],
		params: { lang: "en", ...params },
		context: new RouterContextProvider(),
	};
}

export async function insertDisasterRecord(
	countryAccountId: string,
	disasterEventId: string | null,
): Promise<string> {
	const [row] = await dr
		.insert(disasterRecordsTable)
		.values({
			countryAccountsId: countryAccountId,
			disasterEventId,
			approvalStatus: "draft",
			startDate: "2023-01-01",
			endDate: "2023-01-02",
		})
		.returning({ id: disasterRecordsTable.id });
	return row.id;
}

// Mock-free tenant fixtures: importing ../../test-helpers registers its auth mocks file-wide.
export type RealAuthIds = {
	userId: string;
	userEmail: string;
	countryAccountId: string;
	countryId: string;
};

export function newRealAuthIds(tag: string): RealAuthIds {
	return {
		userId: randomUUID(),
		userEmail: `test_${Date.now()}-${tag}@example.com`,
		countryAccountId: randomUUID(),
		countryId: randomUUID(),
	};
}

export async function createTenant(
	ids: { countryAccountId: string; countryId: string },
	settings: { approvedRecordsArePublic: boolean } | null = {
		approvedRecordsArePublic: true,
	},
) {
	await dr.insert(countriesTable).values({
		id: ids.countryId,
		name: `DE char country ${ids.countryId.slice(0, 8)}`,
	});
	await dr.insert(countryAccountsTable).values({
		id: ids.countryAccountId,
		shortDescription: "DE char",
		countryId: ids.countryId,
		status: 1,
		type: "Training",
	});
	if (settings) {
		await dr.insert(instanceSystemSettingsTable).values({
			countryAccountsId: ids.countryAccountId,
			approvedRecordsArePublic: settings.approvedRecordsArePublic,
		});
	}
}

export async function createTenantWithUser(
	ids: RealAuthIds,
	role: string,
	settings: { approvedRecordsArePublic: boolean } = {
		approvedRecordsArePublic: true,
	},
) {
	await createTenant(ids, settings);
	await dr.insert(userTable).values({
		id: ids.userId,
		email: ids.userEmail,
		emailVerified: true,
	});
	await dr.insert(userCountryAccountsTable).values({
		userId: ids.userId,
		countryAccountsId: ids.countryAccountId,
		role,
	});
}

// Removes DRs, DEs (plus extra orphan event rows), HEs, organizations, then the tenants and user.
export async function deleteRealAuthFixtures(
	tenants: { countryAccountId: string; countryId: string }[],
	userId: string | null,
	extraEventIds: string[] = [],
) {
	const tenantIds = tenants.map((tenant) => tenant.countryAccountId);
	if (userId) {
		await deleteValidationRowsForUser(userId);
	}
	await deleteDisasterEventsByCountryAccounts(tenantIds, extraEventIds);
	if (tenantIds.length > 0) {
		await dr
			.delete(disasterRecordsTable)
			.where(inArray(disasterRecordsTable.countryAccountsId, tenantIds));
		const hazardousEvents = await dr
			.select({ id: hazardousEventTable.id })
			.from(hazardousEventTable)
			.where(inArray(hazardousEventTable.countryAccountsId, tenantIds));
		const heIds = hazardousEvents.map((row) => row.id);
		if (heIds.length > 0) {
			await dr
				.delete(hazardousEventTable)
				.where(inArray(hazardousEventTable.id, heIds));
			await dr.delete(eventTable).where(inArray(eventTable.id, heIds));
		}
		await dr
			.delete(organizationTable)
			.where(inArray(organizationTable.countryAccountsId, tenantIds));
		await dr
			.delete(userCountryAccountsTable)
			.where(inArray(userCountryAccountsTable.countryAccountsId, tenantIds));
		await dr
			.delete(instanceSystemSettingsTable)
			.where(inArray(instanceSystemSettingsTable.countryAccountsId, tenantIds));
		await dr
			.delete(countryAccountsTable)
			.where(inArray(countryAccountsTable.id, tenantIds));
		await dr.delete(countriesTable).where(
			inArray(
				countriesTable.id,
				tenants.map((tenant) => tenant.countryId),
			),
		);
	}
	if (userId) {
		await dr.delete(userTable).where(eq(userTable.id, userId));
	}
}

// Only for files that vi.mock "~/utils/session" with these functions as vi.fn().
export async function mockRealAuthSession(session: {
	userId: string | null;
	role: string | null;
	countryAccountsId: string | null;
}) {
	const sessionModule = await import("~/utils/session");
	vi.mocked(sessionModule.getCountryAccountsIdFromSession).mockResolvedValue(
		session.countryAccountsId ?? undefined,
	);
	vi.mocked(sessionModule.getUserIdFromSession).mockResolvedValue(
		session.userId ?? undefined,
	);
	vi.mocked(sessionModule.getUserRoleFromSession).mockResolvedValue(
		session.role ?? undefined,
	);
	vi.mocked(sessionModule.getUserFromSession).mockResolvedValue(
		session.userId
			? // Partial session: the auth wrappers read only these fields.
				({
					user: { id: session.userId, emailVerified: true, totpEnabled: false },
					sessionId: "test-session-id",
					session: { totpAuthed: true },
				} as unknown as UserSession)
			: undefined,
	);
	vi.mocked(sessionModule.getSuperAdminSession).mockResolvedValue(undefined);
}
