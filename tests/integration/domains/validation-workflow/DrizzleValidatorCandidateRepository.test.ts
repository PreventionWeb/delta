import "../../db/setup";
import { describe, expect, it } from "vitest";
import { dr } from "~/db.server";
import { userTable } from "~/drizzle/schema/userTable";
import { userCountryAccountsTable } from "~/drizzle/schema/userCountryAccountsTable";
import { DrizzleValidatorCandidateRepository } from "~/domains/validation-workflow/infrastructure/DrizzleValidatorCandidateRepository.server";
import { seedCountryAccount } from "../../db/models/hazardousEventTestHelpers";

async function seedUserWithRole(
	countryAccountsId: string,
	role: "data-validator" | "admin" | "data-collector" | "data-viewer",
	options: { emailVerified?: boolean; firstName?: string } = {},
): Promise<string> {
	const [user] = await dr
		.insert(userTable)
		.values({
			email: `${role}-${crypto.randomUUID()}@test.com`,
			emailVerified: options.emailVerified ?? true,
			firstName: options.firstName ?? "",
		})
		.returning();
	await dr
		.insert(userCountryAccountsTable)
		.values({ userId: user.id, countryAccountsId, role });
	return user.id;
}

// Mechanical findByRole() query only -- the admin-fallback policy moved to
// FindValidatorCandidatesUseCase (SOLID review, DIP finding), covered by its own unit test.
describe("DrizzleValidatorCandidateRepository against PGlite", () => {
	it("resolves tenant-scoped candidates with the given role, excluding the acting user", async () => {
		const tenantId = (await seedCountryAccount()) as string;
		const v1 = await seedUserWithRole(tenantId, "data-validator");
		const v2 = await seedUserWithRole(tenantId, "data-validator");
		const actingUser = await seedUserWithRole(tenantId, "data-validator");
		const repository = new DrizzleValidatorCandidateRepository(dr);

		const result = await repository.findByRole(
			tenantId,
			"data-validator",
			actingUser,
		);

		expect(result.map((c) => c.id).sort()).toEqual([v1, v2].sort());
	});

	it("never returns a candidate belonging to a different tenant", async () => {
		const tenantId = (await seedCountryAccount()) as string;
		const otherTenantId = (await seedCountryAccount()) as string;
		const v1 = await seedUserWithRole(tenantId, "data-validator");
		await seedUserWithRole(otherTenantId, "data-validator");
		const repository = new DrizzleValidatorCandidateRepository(dr);

		const result = await repository.findByRole(
			tenantId,
			"data-validator",
			crypto.randomUUID(),
		);

		expect(result.map((c) => c.id)).toEqual([v1]);
	});

	it("never returns a candidate with a different role", async () => {
		const tenantId = (await seedCountryAccount()) as string;
		await seedUserWithRole(tenantId, "data-validator");
		const admin1 = await seedUserWithRole(tenantId, "admin");
		const repository = new DrizzleValidatorCandidateRepository(dr);

		const result = await repository.findByRole(
			tenantId,
			"admin",
			crypto.randomUUID(),
		);

		expect(result.map((c) => c.id)).toEqual([admin1]);
	});

	it("resolves an empty array, not a rejection, when no candidate matches", async () => {
		const tenantId = (await seedCountryAccount()) as string;
		const repository = new DrizzleValidatorCandidateRepository(dr);

		await expect(
			repository.findByRole(tenantId, "data-validator", crypto.randomUUID()),
		).resolves.toEqual([]);
	});
});

// Legacy getReturnAssigneeUsers parity (6m): the Return dialog's "Notify" list.
describe("DrizzleValidatorCandidateRepository.findReturnAssignees against PGlite", () => {
	it("returns the tenant's collectors, validators and admins ordered by name, not its viewers", async () => {
		const tenantId = (await seedCountryAccount()) as string;
		const cy = await seedUserWithRole(tenantId, "admin", { firstName: "Cy" });
		const ann = await seedUserWithRole(tenantId, "data-collector", {
			firstName: "Ann",
		});
		const bob = await seedUserWithRole(tenantId, "data-validator", {
			firstName: "Bob",
		});
		await seedUserWithRole(tenantId, "data-viewer", { firstName: "Dee" });
		const repository = new DrizzleValidatorCandidateRepository(dr);

		const result = await repository.findReturnAssignees(
			tenantId,
			crypto.randomUUID(),
		);

		expect(result.map((c) => c.id)).toEqual([ann, bob, cy]);
		expect(Object.keys(result[0]).sort()).toEqual([
			"email",
			"firstName",
			"id",
			"lastName",
		]);
	});

	it("excludes the acting user, unverified users and other tenants' users", async () => {
		const tenantId = (await seedCountryAccount()) as string;
		const otherTenantId = (await seedCountryAccount()) as string;
		const cy = await seedUserWithRole(tenantId, "admin", { firstName: "Cy" });
		await seedUserWithRole(tenantId, "data-collector", {
			firstName: "Eve",
			emailVerified: false,
		});
		await seedUserWithRole(otherTenantId, "data-validator", {
			firstName: "Fay",
		});
		const repository = new DrizzleValidatorCandidateRepository(dr);

		await expect(repository.findReturnAssignees(tenantId, cy)).resolves.toEqual(
			[],
		);
	});

	it("resolves an empty array when the tenant's only other users are viewers", async () => {
		const tenantId = (await seedCountryAccount()) as string;
		const acting = await seedUserWithRole(tenantId, "admin");
		await seedUserWithRole(tenantId, "data-viewer");
		const repository = new DrizzleValidatorCandidateRepository(dr);

		await expect(
			repository.findReturnAssignees(tenantId, acting),
		).resolves.toEqual([]);
	});
});
