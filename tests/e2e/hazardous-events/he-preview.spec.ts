import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { userTable } from "~/drizzle/schema";
import { userCountryAccountsTable } from "~/drizzle/schema/userCountryAccountsTable";
import { eventTable } from "~/drizzle/schema/eventTable";
import { hazardousEventTable } from "~/drizzle/schema/hazardousEventTable";
import { workflowInstanceTable } from "~/domains/validation-workflow/infrastructure/workflowInstanceTable";
import { auditLogsTable } from "~/drizzle/schema/auditLogsTable";
import { dr, initDB } from "~/db.server";
import { runWcag22A11yCheck } from "../helpers/a11y";
// Plain Drizzle table inserts, not any application/infrastructure class -- Playwright's esbuild
// transform can't parse NestJS parameter decorators (notices.spec.ts's own precedent).
import {
	seedCountryAccount,
	seedSpecificHazard,
} from "../../integration/db/models/hazardousEventTestHelpers";

const testEmail = `e2e_he_preview_${Date.now()}@test.com`;
const userId = randomUUID();
let countryAccountId: string;
let specificHazardId: string;
const eventWithWorkflowId = randomUUID();
const eventWithoutWorkflowId = randomUUID();

// 6m reviewer journeys: their own users, so no existing role is ever changed.
const reviewSuffix = Date.now();
const adminEmail = `e2e_he_review_admin_${reviewSuffix}@test.com`;
const collectorEmail = `e2e_he_review_collector_${reviewSuffix}@test.com`;
const validatorEmail = `e2e_he_review_validator_${reviewSuffix}@test.com`;
const adminId = randomUUID();
const collectorId = randomUUID();
const validatorId = randomUUID();
const reviewEvents = {
	toPublish: randomUUID(),
	toReturn: randomUUID(),
	collectorView: randomUUID(),
};
const reviewEventIds = Object.values(reviewEvents);

test.beforeAll(async () => {
	initDB();
	const passwordHash = bcrypt.hashSync("Password123!", 10);

	countryAccountId = await seedCountryAccount();
	specificHazardId = await seedSpecificHazard();

	await dr.insert(userTable).values({
		id: userId,
		email: testEmail,
		password: passwordHash,
		emailVerified: true,
	});
	await dr.insert(userCountryAccountsTable).values({
		userId,
		countryAccountsId: countryAccountId,
		role: "data-viewer",
		isPrimaryAdmin: false,
	});

	// Event WITH a WorkflowInstance -- the normal, post-Phase-M state.
	await dr.insert(eventTable).values({ id: eventWithWorkflowId });
	await dr.insert(hazardousEventTable).values({
		id: eventWithWorkflowId,
		countryAccountsId: countryAccountId,
		specificHazardId,
		startDate: "2026-01-01",
		description: "E2E event with workflow",
		specificHazardLocalName: "E2E hazard with workflow",
	});
	await dr.insert(workflowInstanceTable).values({
		entityId: eventWithWorkflowId,
		entityType: "HE",
		status: "APPROVED",
	});

	for (const [id, email, role, firstName] of [
		[adminId, adminEmail, "admin", "Ada"],
		[collectorId, collectorEmail, "data-collector", "Cora"],
		// A second Notify candidate, so the suggestion list can hold several matches.
		[validatorId, validatorEmail, "data-validator", "Vic"],
	] as const) {
		await dr.insert(userTable).values({
			id,
			email,
			password: passwordHash,
			emailVerified: true,
			firstName,
			lastName: "Reviewer",
		});
		await dr.insert(userCountryAccountsTable).values({
			userId: id,
			countryAccountsId: countryAccountId,
			role,
			isPrimaryAdmin: false,
		});
	}
	const submitted = {
		submittedByUserId: collectorId,
		submittedAt: new Date("2026-01-02T00:00:00Z"),
	};
	const reviewed = new Date("2026-01-03T00:00:00Z");
	for (const [id, name, workflow] of [
		[
			reviewEvents.toPublish,
			"E2E review to publish",
			{ status: "SUBMITTED", ...submitted },
		],
		[
			reviewEvents.toReturn,
			"E2E review to return",
			{
				status: "PUBLISHED",
				...submitted,
				validatedByUserId: adminId,
				validatedAt: reviewed,
				approvedByUserId: adminId,
				approvedAt: reviewed,
				publishedByUserId: adminId,
				publishedAt: reviewed,
			},
		],
		[
			reviewEvents.collectorView,
			"E2E review collector view",
			{ status: "SUBMITTED", ...submitted },
		],
	] as const) {
		await dr.insert(eventTable).values({ id });
		await dr.insert(hazardousEventTable).values({
			id,
			countryAccountsId: countryAccountId,
			specificHazardId,
			startDate: "2026-01-01",
			description: name,
			specificHazardLocalName: name,
		});
		await dr
			.insert(workflowInstanceTable)
			.values({ entityId: id, entityType: "HE", ...workflow });
	}

	// Event WITHOUT a WorkflowInstance -- DEF-031's degraded state.
	await dr.insert(eventTable).values({ id: eventWithoutWorkflowId });
	await dr.insert(hazardousEventTable).values({
		id: eventWithoutWorkflowId,
		countryAccountsId: countryAccountId,
		specificHazardId,
		startDate: "2026-01-01",
		description: "E2E seeded event",
		specificHazardLocalName: "E2E hazard",
	});
});

test.afterAll(async () => {
	await dr.transaction(async (tx) => {
		await tx
			.delete(workflowInstanceTable)
			.where(
				inArray(workflowInstanceTable.entityId, [
					eventWithWorkflowId,
					...reviewEventIds,
				]),
			);
		await tx
			.delete(auditLogsTable)
			.where(inArray(auditLogsTable.userId, [adminId, collectorId]));
		await tx
			.delete(hazardousEventTable)
			.where(eq(hazardousEventTable.countryAccountsId, countryAccountId));
		await tx.delete(eventTable).where(eq(eventTable.id, eventWithWorkflowId));
		await tx
			.delete(eventTable)
			.where(eq(eventTable.id, eventWithoutWorkflowId));
		await tx.delete(eventTable).where(inArray(eventTable.id, reviewEventIds));
		await tx
			.delete(userCountryAccountsTable)
			.where(eq(userCountryAccountsTable.countryAccountsId, countryAccountId));
		await tx
			.delete(userTable)
			.where(
				inArray(userTable.id, [userId, adminId, collectorId, validatorId]),
			);
	});
});

async function login(page: Page, email = testEmail) {
	await page.goto("/en/user/login");
	await page.fill('input[name="email"]', email);
	await page.fill('input[name="password"]', "Password123!");
	await Promise.all([
		page.waitForURL((url) => !url.href.includes("/user/login"), {
			timeout: 30000,
		}),
		page.getByRole("button", { name: "Sign in" }).click(),
	]);
}

test.describe("Hazardous event preview routes (6a)", () => {
	test("list page shows a data viewer only the approved event, not the one with no workflow", async ({
		page,
	}) => {
		await login(page);
		await page.goto("/en/he-preview");

		// role="grid", not "table" -- React Aria's own pattern, see Table.tsx's comment.
		await expect(page.getByRole("grid")).toBeVisible();
		await expect(page.getByText("E2E hazard with workflow")).toBeVisible();
		// Viewers see APPROVED/PUBLISHED only (DATA_VIEWER_ALLOWED_STATUSES, 6h).
		await expect(page.getByText("E2E hazard", { exact: true })).toHaveCount(0);
	});

	test("detail page renders a known event id with a WorkflowInstance", async ({
		page,
	}) => {
		await login(page);
		await page.goto(`/en/he-preview/${eventWithWorkflowId}`);

		await expect(page.getByText("E2E event with workflow")).toBeVisible();
	});

	test("detail page renders a known event id with no WorkflowInstance, showing the DEF-031 missing-status indicator rather than failing", async ({
		page,
	}) => {
		await login(page);
		await page.goto(`/en/he-preview/${eventWithoutWorkflowId}`);

		await expect(page.getByText("E2E seeded event")).toBeVisible();
		await expect(page.getByText("Not yet determined")).toBeVisible();
	});

	test("unauthenticated request to the list route redirects to login", async ({
		page,
	}) => {
		await page.goto("/en/he-preview");

		await expect(page).toHaveURL(/\/en\/user\/login/);
	});

	test("list→detail link actually navigates to the correct event", async ({
		page,
	}) => {
		await login(page);
		await page.goto("/en/he-preview");
		await page.waitForLoadState("networkidle");

		await page.getByRole("link", { name: "View" }).first().click();

		await expect(page).toHaveURL(/\/en\/he-preview\/[0-9a-f-]+$/);
	});

	// Confirmed by observation (design.md Risk): Tab reaches the row, not the link directly;
	// ArrowRight moves cell-by-cell from there -- same cause as the accepted role="grid" finding.
	test("the row action link is reachable via the grid's own ArrowRight cell navigation and Enter-activatable", async ({
		page,
	}) => {
		await login(page);
		await page.goto("/en/he-preview");
		await page.waitForLoadState("networkidle");

		const viewLinks = page.getByRole("link", { name: "View" });
		expect(await viewLinks.count()).toBeGreaterThan(0);

		// Tab until the grid row itself gets focus (header nav has several stops first), then
		// ArrowRight cell-by-cell until the actions cell's own link is reached -- bounded by the
		// real column count rather than a hardcoded number, so a future column change doesn't
		// silently desync this test (11.2's own column-count change broke the previous hardcode).
		for (let i = 0; i < 20; i++) {
			await page.keyboard.press("Tab");
			if (
				(await page.evaluate(() =>
					document.activeElement?.getAttribute("role"),
				)) === "row"
			) {
				break;
			}
		}
		for (let i = 0; i < 10; i++) {
			if (
				await viewLinks.first().evaluate((el) => el === document.activeElement)
			) {
				break;
			}
			await page.keyboard.press("ArrowRight");
		}
		await expect(viewLinks.first()).toBeFocused();

		await Promise.all([
			page.waitForURL(/\/en\/he-preview\/[0-9a-f-]+$/),
			page.keyboard.press("Enter"),
		]);
	});
});

// axe can read a button mid colour transition and report a false contrast failure.
async function settleTransitions(page: Page) {
	await page.evaluate(() =>
		Promise.all(
			document.getAnimations().map((animation) => animation.finished),
		),
	);
}

// Retried: on a cold dev server a click can land before hydration attaches the handler.
async function openReviewDialog(page: Page, buttonName: string) {
	const dialog = page.getByRole("dialog", { name: buttonName });
	await expect(async () => {
		await page
			.getByRole("button", { name: buttonName, exact: true })
			.click({ timeout: 2000 });
		await expect(dialog).toBeVisible({ timeout: 2000 });
	}).toPass({ timeout: 30000 });
	return dialog;
}

test.describe("Hazardous event detail reviewer actions (6m)", () => {
	test("an admin validates and publishes a submitted event", async ({
		page,
	}) => {
		await login(page, adminEmail);
		await page.goto(`/en/he-preview/${reviewEvents.toPublish}`);
		await page.waitForLoadState("networkidle");

		const dialog = await openReviewDialog(page, "Validate or Return");
		await settleTransitions(page);
		await runWcag22A11yCheck(page, {
			scope: '[role="dialog"]',
			label: "Validate or Return dialog",
		});
		await dialog
			.getByRole("checkbox", { name: /Publish to UNDRR instance/ })
			.check();
		await dialog
			.getByRole("button", { name: "Validate and publish record" })
			.click();

		const confirmation = page.getByRole("dialog", {
			name: "Successfully validated",
		});
		await expect(confirmation).toBeVisible();
		await expect(confirmation).toContainText("Published");
		await settleTransitions(page);
		await runWcag22A11yCheck(page, {
			scope: '[role="dialog"]',
			label: "confirmation dialog",
		});
		await confirmation.getByRole("button", { name: "View this event" }).click();

		await expect(confirmation).toBeHidden();
		await expect(page.getByText("Published", { exact: true })).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Return", exact: true }),
		).toBeVisible();
	});

	test("an admin returns a published event to a picked user", async ({
		page,
	}) => {
		await login(page, adminEmail);
		await page.goto(`/en/he-preview/${reviewEvents.toReturn}`);
		await page.waitForLoadState("networkidle");

		const dialog = await openReviewDialog(page, "Return");
		await settleTransitions(page);
		await runWcag22A11yCheck(page, {
			scope: '[role="dialog"]',
			label: "Return dialog",
		});
		const submit = dialog.getByRole("button", { name: "Return record" });
		await expect(submit).toBeDisabled();
		await dialog
			.getByRole("textbox", {
				name: "Provide comments for changes needed to this record",
			})
			.fill("Wrong area");
		await expect(submit).toBeDisabled();
		const notify = dialog.getByRole("combobox", { name: "Notify" });
		await notify.fill("Reviewer");
		const suggestions = dialog.getByRole("listbox", { name: "Notify" });
		await expect(suggestions.getByRole("option")).toHaveCount(2);
		// Every match shows in full; the list is not squeezed into a clipped scroll box.
		await expect
			.poll(() =>
				suggestions.evaluate((list) => list.scrollHeight - list.clientHeight),
			)
			.toBeLessThanOrEqual(1);
		await notify.fill("Cor");
		await dialog.getByRole("option", { name: "Cora Reviewer" }).click();
		await expect(submit).toBeEnabled();
		await submit.click();

		const confirmation = page.getByRole("dialog", {
			name: "Returned with comments",
		});
		await expect(confirmation).toBeVisible();
		await confirmation.getByRole("button", { name: "View this event" }).click();

		await expect(confirmation).toBeHidden();
		await expect(
			page.getByText("Needs revision", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Return", exact: true }),
		).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Validate or Return" }),
		).toHaveCount(0);
	});

	test("an outside click keeps the Validate or Return dialog, and Escape closes it", async ({
		page,
	}) => {
		await login(page, adminEmail);
		await page.goto(`/en/he-preview/${reviewEvents.collectorView}`);
		await page.waitForLoadState("networkidle");

		const dialog = await openReviewDialog(page, "Validate or Return");
		await page.mouse.click(5, 5);
		await expect(dialog).toBeVisible();
		// The focus trap restores focus a frame later; Escape on <body> would reach no dialog.
		await expect
			.poll(() => dialog.evaluate((el) => el.contains(document.activeElement)))
			.toBe(true);
		await page.keyboard.press("Escape");

		await expect(dialog).toBeHidden();
	});

	test("a data-collector sees no reviewer button on a submitted event", async ({
		page,
	}) => {
		await login(page, collectorEmail);
		await page.goto(`/en/he-preview/${reviewEvents.collectorView}`);
		await page.waitForLoadState("networkidle");

		// The name shows as both the hazard and the description.
		await expect(
			page.getByText("E2E review collector view").first(),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Validate or Return" }),
		).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Return", exact: true }),
		).toHaveCount(0);
	});
});
