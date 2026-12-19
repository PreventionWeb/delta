import { test, expect } from "@playwright/test";
import bcrypt from "bcryptjs";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { dr, initDB } from "~/db.server";
import { superAdminUsersTable } from "~/drizzle/schema/superAdminUsersTable";

const testEmail = `e2e_sa_${Date.now()}@test.com`;
const testPassword = "Password123!";
const superAdminId = randomUUID();

test.beforeAll(async () => {
	initDB();
	const passwordHash = bcrypt.hashSync(testPassword, 10);

	await dr.insert(superAdminUsersTable).values({
		id: superAdminId,
		firstName: "E2E",
		lastName: "SuperAdmin",
		email: testEmail,
		password: passwordHash,
	});
});

test.afterAll(async () => {
	await dr
		.delete(superAdminUsersTable)
		.where(eq(superAdminUsersTable.id, superAdminId));
});

test.describe("Super Admin login page", () => {
	test("loads /en/admin/login with expected title, heading, and form fields", async ({
		page,
	}) => {
		await page.goto("/en/admin/login");

		await expect(page).toHaveTitle(/Sign-in - Super Admin/i);
		await expect(
			page.getByRole("heading", { name: /sign in - admin management/i }),
		).toBeVisible();
		await expect(page.locator('input[name="email"]')).toBeVisible();
		await expect(page.locator('input[name="password"]')).toBeVisible();
		await expect(page.locator('button[type="submit"]')).toBeVisible();
	});

	test("shows a generic error on invalid credentials and stays on login page", async ({
		page,
	}) => {
		await page.goto("/en/admin/login");

		await page.fill('input[name="email"]', "wrong@test.com");
		await page.fill('input[name="password"]', "wrongpassword");
		await page.click('button[type="submit"]');

		await expect(
			page.getByText(/email or password do not match/i),
		).toBeVisible();
		await expect(page).toHaveURL(/\/en\/admin\/login/);
	});

	test("authenticates valid Super Admin credentials and redirects to country accounts", async ({
		page,
	}) => {
		await page.goto("/en/admin/login");

		await page.fill('input[name="email"]', testEmail);
		await page.fill('input[name="password"]', testPassword);

		await Promise.all([
			page.waitForURL("**/en/admin/country-accounts"),
			page.click('button[type="submit"]'),
		]);

		await expect(page).toHaveURL("/en/admin/country-accounts");
	});

	test("redirects an already-authenticated Super Admin away from /en/admin/login and honors redirectTo", async ({
		page,
	}) => {
		await page.goto("/en/admin/login");

		await page.fill('input[name="email"]', testEmail);
		await page.fill('input[name="password"]', testPassword);

		await Promise.all([
			page.waitForURL("**/en/admin/country-accounts"),
			page.click('button[type="submit"]'),
		]);

		await page.goto("/en/admin/login");
		await expect(page).toHaveURL("/en/admin/country-accounts");

		await page.goto(
			"/en/admin/login?redirectTo=%2Fen%2Fadmin%2Ffictitious-country-mgmt",
		);
		await expect(page).toHaveURL("/en/admin/fictitious-country-mgmt");
	});
});
