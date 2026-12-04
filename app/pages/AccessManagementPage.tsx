import { format } from "date-fns";
import { useEffect, useState } from "react";
import { MainContainer } from "~/frontend/container";
import { NavSettings } from "~/frontend/components/NavSettings";
import { ViewContext } from "~/frontend/context";
import { getCountryRole, getCountryRoles } from "~/frontend/user/roles";
import { Form, useLoaderData, useLocation, useNavigate } from "react-router";
import type { loader } from "../routes/$lang+/settings+/access-mgmnt+/_layout";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Paginator } from "primereact/paginator";
import { Dropdown, DropdownChangeEvent } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";

export default function AccessManagementPage() {
	const ld = useLoaderData<typeof loader>();
	const ctx = new ViewContext();
	const navigate = useNavigate();
	const location = useLocation();
	const { items, pagination } = ld;

	const [isClient, setIsClient] = useState(false);

	const [organizationFilter, setOrganizationFilter] = useState(
		() => new URLSearchParams(location.search).get("organization") || "",
	);
	const [roleFilter, setRoleFilter] = useState(
		() => new URLSearchParams(location.search).get("role") || "all",
	);

	const pageSizeOptions = [10, 20, 30, 40, 50];

	const updatePaginationParams = (nextPage: number, nextPageSize: number) => {
		const params = new URLSearchParams(location.search);
		params.set("page", String(nextPage));
		params.set("pageSize", String(nextPageSize));
		navigate(`${location.pathname}?${params.toString()}`);
	};

	const updateFilterParams = (
		nextOrganizationFilter: string,
		nextRoleFilter: string,
	) => {
		const params = new URLSearchParams(location.search);

		if (nextOrganizationFilter.trim()) {
			params.set("organization", nextOrganizationFilter);
		} else {
			params.delete("organization");
		}

		if (nextRoleFilter !== "all") {
			params.set("role", nextRoleFilter);
		} else {
			params.delete("role");
		}

		params.set("page", "1");
		navigate(`${location.pathname}?${params.toString()}`);
	};

	// Ensure client-specific rendering only occurs after the component mounts
	useEffect(() => {
		setIsClient(true);
		const params = new URLSearchParams(location.search);
		const nextOrganizationFilter = params.get("organization") || "";
		const nextRoleFilter = params.get("role") || "all";

		setOrganizationFilter(nextOrganizationFilter);
		setRoleFilter(nextRoleFilter);
	}, [location.search]);

	const handleOrganizationFilter = (e: React.ChangeEvent<HTMLInputElement>) => {
		const value = e.target.value;
		setOrganizationFilter(value);
		updateFilterParams(value, roleFilter);
	};

	const handleRoleFilter = (e: DropdownChangeEvent) => {
		const selectedRole = (e.value as string | null) ?? "all";
		setRoleFilter(selectedRole);
		updateFilterParams(organizationFilter, selectedRole);
	};

	// Calculate user stats
	const totalUsers = pagination.total;

	// Handle different formats for `emailVerified`
	const activatedUsers = items.filter((item) => {
		return item.user.emailVerified === true;
	}).length;

	const pendingUsers = items.filter((item) => !item.user.emailVerified).length;

	const navSettings = <NavSettings ctx={ctx} userRole={ld.userRole} />;

	const statusBodyTemplate = (item: (typeof items)[number]) => (
		<span
			className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${
				item.user.emailVerified
					? "bg-emerald-100 text-emerald-700"
					: "bg-amber-100 text-amber-700"
			}`}
		>
			<span
				className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${
					item.user.emailVerified ? "bg-emerald-600" : "bg-amber-600"
				}`}
			/>
			{item.user.emailVerified
				? ctx.t({
						code: "common.activated",
						msg: "Activated",
					})
				: ctx.t({ code: "common.pending", msg: "Pending" })}
		</span>
	);

	const nameBodyTemplate = (item: (typeof items)[number]) => (
		<Button
			type="button"
			link
			label={`${item.user.firstName} ${item.user.lastName}`}
			onClick={() =>
				navigate(ctx.url(`/settings/access-mgmnt/edit/${item.user.id}`))
			}
		/>
	);

	const roleBodyTemplate = (item: (typeof items)[number]) => {
		const roleObj = getCountryRole(ctx, item.role);
		return (
			<span>
				{roleObj ? roleObj.label : item.role}{" "}
				{item.isPrimaryAdmin ? "(Primary Admin)" : ""}
			</span>
		);
	};

	const addedAtBodyTemplate = (item: (typeof items)[number]) =>
		item.addedAt ? format(item.addedAt, "dd-MM-yyyy") : "";

	const actionsBodyTemplate = (item: (typeof items)[number]) => (
		<div className="grid grid-cols-3 items-center justify-items-center gap-1">
			<span className="inline-flex h-9 w-9 items-center justify-center">
				<Button
					type="button"
					text
					aria-label={ctx.t({
						code: "common.edit",
						msg: "Edit",
					})}
					onClick={() =>
						navigate(ctx.url(`/settings/access-mgmnt/edit/${item.user.id}`))
					}
				>
					<i className="pi pi-pencil" aria-hidden="true" />
				</Button>
			</span>
			<span className="inline-flex h-9 w-9 items-center justify-center">
				<Button
					type="button"
					text
					severity="danger"
					aria-label={ctx.t({
						code: "settings.access_mgmnt.delete_user",
						msg: "Delete User",
					})}
					onClick={() =>
						navigate(ctx.url(`/settings/access-mgmnt/delete/${item.user.id}`))
					}
				>
					<i className="pi pi-trash" aria-hidden="true" />
				</Button>
			</span>
			<span className="inline-flex h-9 w-9 items-center justify-center">
				{!item.user.emailVerified ? (
					<Button
						type="button"
						text
						severity="help"
						aria-label={ctx.t({
							code: "access_management.resend_email",
							msg: "Resend invitation email",
						})}
						title={ctx.t({
							code: "access_management.resend_email",
							msg: "Resend invitation email",
						})}
						onClick={() =>
							navigate(
								ctx.url(
									`/settings/access-mgmnt/resend-invitation/${item.user.id}`,
								),
							)
						}
					>
						<i className="pi pi-envelope" aria-hidden="true" />
					</Button>
				) : (
					<span aria-hidden="true" className="inline-flex h-9 w-9" />
				)}
			</span>
		</div>
	);

	return (
		<MainContainer
			title={ctx.t({ code: "nav.access_management", msg: "Access management" })}
			headerExtra={navSettings}
		>
			<div className="dts-page-intro">
				<div className="flex justify-end">
					<Button
						type="button"
						label={ctx.t({
							code: "settings.access_mgmnt.add_user",
							msg: "Add user",
						})}
						icon="pi pi-plus"
						onClick={() => navigate(ctx.url("/settings/access-mgmnt/new"))}
					/>
				</div>
			</div>

			<section className="dts-page-section">
				<div className="dts-element-summary">
					<h2 className="dts-element-summary__title">
						<span>
							{ctx.t(
								{
									code: "settings.access_mgmnt.current_user_count",
									msg: "Currently there are [{totalUsers}] users in the system.",
								},
								{ totalUsers: totalUsers },
							)}
						</span>
					</h2>
				</div>

				<Form method="get" className="mb-6">
					<div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:max-w-3xl">
						<div className="flex flex-col gap-2">
							<label
								htmlFor="organization-filter"
								className="text-sm font-semibold text-gray-800"
							>
								{ctx.t({ code: "common.organization", msg: "Organization" })}
							</label>
							<InputText
								id="organization-filter"
								name="organization"
								type="search"
								value={organizationFilter}
								onChange={handleOrganizationFilter}
								autoComplete="organization"
								placeholder={ctx.t({
									code: "common.search_organization",
									msg: "Type organization name",
								})}
								className="w-full p-inputtext-sm"
							/>
						</div>

						<div className="flex flex-col gap-2">
							<label
								htmlFor="role-filter"
								className="text-sm font-semibold text-gray-800"
							>
								{ctx.t({ code: "common.role", msg: "Role" })}
							</label>
							<Dropdown
								inputId="role-filter"
								name="role"
								value={roleFilter}
								onChange={handleRoleFilter}
								options={[
									{
										id: "all",
										label: ctx.t({
											code: "access_management.all_roles",
											msg: "All Roles",
										}),
									},
									...getCountryRoles(ctx).map((role) => ({
										id: role.id,
										label: role.label,
									})),
								]}
								optionLabel="label"
								optionValue="id"
								className="w-full p-inputtext-sm"
							/>
						</div>
					</div>
				</Form>
			</section>

			<section className="dts-page-section">
				<div>
					<strong className="dts-body-label">
						{items.length} of {totalUsers} Users
					</strong>
				</div>

				{/* Status Legend */}
				<div className="dts-legend">
					<span className="dts-body-label">
						{ctx.t({ code: "common.status_legend", msg: "Status legend" })}
					</span>

					<div className="dts-legend__item">
						<span
							className="dts-status dts-status--activated"
							aria-labelledby="legend7"
						></span>
						<span id="legend7">
							{ctx.t({
								code: "settings.access_mgmnt.account_activated",
								msg: "Account activated",
							})}
							: {activatedUsers}
						</span>
					</div>

					<div className="dts-legend__item">
						<span aria-labelledby="legend8"></span>
						<span id="legend8">
							{ctx.t({
								code: "settings.access_mgmnt.account_activation_pending",
								msg: "Account activation pending",
							})}
							: {pendingUsers}
						</span>
					</div>
				</div>
			</section>

			{/* Users Table */}
			{isClient && (
				<section className="dts-page-section">
					<DataTable
						value={items}
						dataKey="id"
						emptyMessage={ctx.t({
							code: "common.no_data_found",
							msg: "No data found",
						})}
					>
						<Column
							header={ctx.t({ code: "common.status", msg: "Status" })}
							body={statusBodyTemplate}
						/>
						<Column
							header={ctx.t({ code: "common.name", msg: "Name" })}
							body={nameBodyTemplate}
						/>
						<Column
							header={ctx.t({ code: "common.email", msg: "Email" })}
							body={(item) => item.user.email}
						/>
						<Column
							header={ctx.t({
								code: "common.organization",
								msg: "Organization",
							})}
							body={(item) => item.organization?.name || ""}
						/>
						<Column
							header={ctx.t({ code: "common.role", msg: "Role" })}
							body={roleBodyTemplate}
						/>
						<Column
							header={ctx.t({ code: "common.addedAt", msg: "Added At" })}
							body={addedAtBodyTemplate}
						/>
						<Column
							header={ctx.t({ code: "common.actions", msg: "Actions" })}
							body={actionsBodyTemplate}
						/>
					</DataTable>
				</section>
			)}
			{pagination.total > 0 && (
				<section className="dts-page-section">
					<Paginator
						first={(pagination.pageNumber - 1) * pagination.pageSize}
						rows={pagination.pageSize}
						totalRecords={pagination.total}
						rowsPerPageOptions={pageSizeOptions}
						onPageChange={(event) => {
							updatePaginationParams(event.page + 1, event.rows);
						}}
						className="mt-4 !justify-end"
					/>
				</section>
			)}
		</MainContainer>
	);
}
