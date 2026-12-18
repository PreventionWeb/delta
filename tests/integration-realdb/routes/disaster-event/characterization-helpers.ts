import { randomUUID } from "crypto";
import path from "path";
import { eq, inArray, or } from "drizzle-orm";
import { vi } from "vitest";
import {
	ActionFunctionArgs,
	LoaderFunctionArgs,
	RouterContextProvider,
} from "react-router";
import { dr } from "~/db.server";
import { apiKeyTable } from "~/drizzle/schema/apiKeyTable";
import { assetTable } from "~/drizzle/schema/assetTable";
import { damagesTable } from "~/drizzle/schema/damagesTable";
import { disruptionTable } from "~/drizzle/schema/disruptionTable";
import { hipClusterTable } from "~/drizzle/schema/hipClusterTable";
import { hipHazardTable } from "~/drizzle/schema/hipHazardTable";
import { hipTypeTable } from "~/drizzle/schema/hipTypeTable";
import { humanCategoryPresenceTable } from "~/drizzle/schema/humanCategoryPresenceTable";
import { lossesTable } from "~/drizzle/schema/lossesTable";
import { sectorDisasterRecordsRelationTable } from "~/drizzle/schema/sectorDisasterRecordsRelationTable";
import { assessmentTypeTable } from "~/drizzle/schema/assessmentTypeTable";
import { declarationStatusTable } from "~/drizzle/schema/declarationStatusTable";
import { divisionTable } from "~/drizzle/schema/divisionTable";
import { responseTypeTable } from "~/drizzle/schema/responseTypeTable";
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

export type DisasterRecordValues = Partial<
	Omit<
		typeof disasterRecordsTable.$inferInsert,
		"id" | "countryAccountsId" | "disasterEventId"
	>
>;

export async function insertDisasterRecord(
	countryAccountId: string,
	disasterEventId: string | null,
	values: DisasterRecordValues = {},
): Promise<string> {
	const [row] = await dr
		.insert(disasterRecordsTable)
		.values({
			approvalStatus: "draft",
			startDate: "2023-01-01",
			endDate: "2023-01-02",
			...values,
			countryAccountsId: countryAccountId,
			disasterEventId,
		})
		.returning({ id: disasterRecordsTable.id });
	return row.id;
}

export async function readDisasterRecord(id: string) {
	const [row] = await dr
		.select()
		.from(disasterRecordsTable)
		.where(eq(disasterRecordsTable.id, id));
	return row;
}

// None of these FKs to disaster_records cascade; assets go last (damages reference them).
export async function deleteDisasterRecordChildren(
	countryAccountIds: string[],
) {
	if (countryAccountIds.length === 0) return;
	const records = dr
		.select({ id: disasterRecordsTable.id })
		.from(disasterRecordsTable)
		.where(inArray(disasterRecordsTable.countryAccountsId, countryAccountIds));
	await dr.delete(damagesTable).where(inArray(damagesTable.recordId, records));
	await dr.delete(lossesTable).where(inArray(lossesTable.recordId, records));
	await dr
		.delete(disruptionTable)
		.where(inArray(disruptionTable.recordId, records));
	await dr
		.delete(sectorDisasterRecordsRelationTable)
		.where(
			inArray(sectorDisasterRecordsRelationTable.disasterRecordId, records),
		);
	await dr
		.delete(humanCategoryPresenceTable)
		.where(inArray(humanCategoryPresenceTable.recordId, records));
	await dr
		.delete(assetTable)
		.where(inArray(assetTable.countryAccountsId, countryAccountIds));
}

export type HipTriplet = {
	typeId: string;
	clusterId: string;
	hazardId: string;
};

export async function insertHipTriplet(): Promise<HipTriplet> {
	const suffix = randomUUID().slice(0, 8);
	const ids = {
		typeId: `de-char-type-${suffix}`,
		clusterId: `de-char-cluster-${suffix}`,
		hazardId: `de-char-hazard-${suffix}`,
	};
	await dr.insert(hipTypeTable).values({ id: ids.typeId, name: { en: "T" } });
	await dr
		.insert(hipClusterTable)
		.values({ id: ids.clusterId, typeId: ids.typeId, name: { en: "C" } });
	await dr.insert(hipHazardTable).values({
		id: ids.hazardId,
		clusterId: ids.clusterId,
		name: { en: "H" },
		description: { en: "H" },
	});
	return ids;
}

// Run after the rows referencing these HIP ids are gone.
export async function deleteHipTriplet(ids: HipTriplet) {
	await dr.delete(hipHazardTable).where(eq(hipHazardTable.id, ids.hazardId));
	await dr.delete(hipClusterTable).where(eq(hipClusterTable.id, ids.clusterId));
	await dr.delete(hipTypeTable).where(eq(hipTypeTable.id, ids.typeId));
}

export function buildFormArgs(
	path: string,
	params: Record<string, string>,
	form: Record<string, string>,
): ActionFunctionArgs {
	const url = `${BASE_URL}${path}`;
	return {
		request: new Request(url, {
			method: "POST",
			body: new URLSearchParams(form),
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
		}),
		url: new URL(url),
		pattern: path,
		params: { lang: "en", ...params },
		context: new RouterContextProvider(),
	};
}

export function buildApiArgs(
	path: string,
	params: Record<string, string>,
	secret: string,
	init: { method: "GET" | "POST" | "PUT" | "DELETE"; json?: unknown },
): ActionFunctionArgs {
	const url = `${BASE_URL}${path}`;
	return {
		request: new Request(url, {
			method: init.method,
			headers: { "X-Auth": secret, "Content-Type": "application/json" },
			body: init.json === undefined ? undefined : JSON.stringify(init.json),
		}),
		url: new URL(url),
		pattern: path,
		params: { lang: "en", ...params },
		context: new RouterContextProvider(),
	};
}

export type LookupIds = {
	responseTypeId: string;
	responseType: string;
	assessmentTypeId: string;
	declarationStatusId: string;
};

// Lookup tables are empty on a fresh test DB; unique names keep parallel data apart.
export async function insertLookupRows(): Promise<LookupIds> {
	const suffix = randomUUID();
	const responseType = `de-char-response-${suffix}`;
	const [response] = await dr
		.insert(responseTypeTable)
		.values({ type: responseType })
		.returning({ id: responseTypeTable.id });
	const [assessment] = await dr
		.insert(assessmentTypeTable)
		.values({ type: `de-char-assessment-${suffix}` })
		.returning({ id: assessmentTypeTable.id });
	const [declaration] = await dr
		.insert(declarationStatusTable)
		.values({ status: `de-char-declaration-${suffix}` })
		.returning({ id: declarationStatusTable.id });
	return {
		responseTypeId: response.id,
		responseType,
		assessmentTypeId: assessment.id,
		declarationStatusId: declaration.id,
	};
}

// Run after the DEs are gone: the sub-entity FKs to these tables do not cascade.
export async function deleteLookupRows(ids: LookupIds) {
	await dr
		.delete(responseTypeTable)
		.where(eq(responseTypeTable.id, ids.responseTypeId));
	await dr
		.delete(assessmentTypeTable)
		.where(eq(assessmentTypeTable.id, ids.assessmentTypeId));
	await dr
		.delete(declarationStatusTable)
		.where(eq(declarationStatusTable.id, ids.declarationStatusId));
}

export async function insertDivision(
	countryAccountId: string,
	name: string,
): Promise<string> {
	const [row] = await dr
		.insert(divisionTable)
		.values({
			countryAccountsId: countryAccountId,
			name: { en: name },
			nationalId: `de-char-${randomUUID()}`,
			level: 1,
			geojson: { type: "Point", coordinates: [10, 20] },
		})
		.returning({ id: divisionTable.id });
	return row.id;
}

// division.country_accounts_id has no cascade; run after the DEs are gone.
export async function deleteDivisionsByCountryAccounts(
	countryAccountIds: string[],
) {
	if (countryAccountIds.length === 0) return;
	await dr
		.delete(divisionTable)
		.where(inArray(divisionTable.countryAccountsId, countryAccountIds));
}

export function uploadTenantRoot(countryAccountId: string): string {
	return path.resolve(process.cwd(), "uploads", `tenant-${countryAccountId}`);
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
		await deleteDisasterRecordChildren(tenantIds);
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
		await deleteDivisionsByCountryAccounts(tenantIds);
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
