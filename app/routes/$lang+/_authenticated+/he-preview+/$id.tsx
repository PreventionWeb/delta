import { data, useLoaderData } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useTranslation } from "react-i18next";

import { getAppContext } from "~/init.server";
import { requireUser } from "~/utils/auth";
import { getUserRoleFromSession } from "~/utils/session";
import { getLanguageAllowDefault } from "~/utils/lang.backend";
import {
	AuthorizationError,
	DomainError,
	ValidationError,
} from "~/shared/errors";
import { GetHazardousEventByIdUseCase } from "~/domains/hazardous-events/application/use-cases/GetHazardousEventById";
import { ProcessWorkflowActionUseCase } from "~/domains/validation-workflow/application/use-cases/ProcessWorkflowAction";
import { FindReturnAssigneesUseCase } from "~/domains/validation-workflow/application/use-cases/FindReturnAssignees";
import { isWorkflowActionAuthorized } from "~/domains/validation-workflow/application/isWorkflowActionAuthorized";
import { HazardousEventDetailPage } from "~/domains/hazardous-events/presentation/web/HazardousEventDetailPage";
import { resolveTenantId } from "~/domains/hazardous-events/presentation/web/resolveTenantId.server";
import { throwHazardousEventLoaderError } from "~/domains/hazardous-events/presentation/web/throwHazardousEventLoaderError.server";
import { HazardousEventErrorBoundary } from "~/domains/hazardous-events/presentation/web/HazardousEventErrorBoundary";
import { requireViewDataPermission } from "~/domains/hazardous-events/presentation/web/requireViewDataPermission.server";
import { requireValidReturnAssigneeIds } from "~/domains/hazardous-events/presentation/web/requestAuthorizationGuards.server";
import {
	mapDetailWorkflowActionError,
	processDetailWorkflowAction,
} from "~/domains/hazardous-events/presentation/web/composeWorkflowAction.server";
import {
	parseDetailWorkflowActionForm,
	type DetailWorkflowActionResult,
} from "~/domains/hazardous-events/presentation/web/formDataMappers";
import { MainContainer } from "~/frontend/container";
import { getInstance } from "~/middleware/i18next.server";

async function findReturnAssignees(tenantId: string, actingUserId: string) {
	return getAppContext()
		.get(FindReturnAssigneesUseCase)
		.execute({ tenantId, excludingUserId: actingUserId });
}

export async function loader({ request, params, context }: LoaderFunctionArgs) {
	// Loaded first so an error boundary for any failure below is translated.
	await getInstance(context).loadNamespaces(["hazardous-events", "common"]);

	// Order matters: requireUser, then resolveTenantId, then requireViewDataPermission --
	// swapping the last two mis-fires a 403 (see requireViewDataPermission.server.ts).
	const session = await requireUser({ request, params });
	const tenantId = await resolveTenantId(request, params.lang ?? "en");
	// Only canReview is derived from it; the raw role is never returned (design.md D6).
	const role = await requireViewDataPermission({ request });

	const getHazardousEventByIdUseCase = getAppContext().get(
		GetHazardousEventByIdUseCase,
	);

	try {
		const dto = await getHazardousEventByIdUseCase.execute({
			id: params.id ?? "",
			tenantId,
		});
		const canReview = isWorkflowActionAuthorized("return", role);
		// Only the Return dialog needs the list; legacy sent it to every signed-in user.
		const needsAssignees =
			canReview &&
			(dto.workflowStatus === "APPROVED" || dto.workflowStatus === "PUBLISHED");
		const returnAssignees = needsAssignees
			? (await findReturnAssignees(tenantId, session.user.id)).map((user) => ({
					id: user.id,
					name: `${user.firstName} ${user.lastName}`.trim(),
				}))
			: [];
		return { ...dto, canReview, returnAssignees };
	} catch (err) {
		throwHazardousEventLoaderError(err, {
			logMsg: "Unhandled error in hazardous-event detail loader",
			url: request.url,
		});
	}
}

/** Expected failures are returned, not thrown: a thrown Response from a fetcher action replaces
 * the page with its error boundary. */
function workflowActionFailure(err: unknown, url: string) {
	const messageKey = mapDetailWorkflowActionError(err);
	if (messageKey === null || !(err instanceof DomainError)) {
		throwHazardousEventLoaderError(err, {
			logMsg: "Unhandled error in hazardous-event workflow action",
			url,
		});
	}
	return data<DetailWorkflowActionResult>(
		{ ok: false, messageKey },
		{ status: err.statusHint },
	);
}

export async function action({ request, params }: ActionFunctionArgs) {
	const lang = getLanguageAllowDefault({ params });
	// Outside the try: their redirects (login, select-instance) must propagate.
	const session = await requireUser({ request, params });
	const tenantId = await resolveTenantId(request, lang);
	const role = await getUserRoleFromSession(request);
	const id = params.id ?? "";
	// A body that is not form data is a bad request, not an unexpected server error.
	const formData = await request.formData().catch(() => null);
	if (formData === null) {
		return data<DetailWorkflowActionResult>(
			{ ok: false, messageKey: "workflow_actions.errors.invalid_request" },
			{ status: 400 },
		);
	}

	try {
		const form = parseDetailWorkflowActionForm(formData);
		const formAction = form.action;
		if (formAction === null) {
			throw new ValidationError("Unknown workflow action");
		}
		// Fail fast before any read; the use case enforces the same predicate.
		const useCaseAction =
			formAction === "submit-validate" || formAction === "submit-publish"
				? "validate"
				: "return";
		if (!isWorkflowActionAuthorized(useCaseAction, role)) {
			throw new AuthorizationError(
				`${useCaseAction} requires the data-validator or admin role`,
			);
		}
		// workflow_instance has no tenant column: NotFoundError for a foreign or missing event.
		await getAppContext()
			.get(GetHazardousEventByIdUseCase)
			.execute({ id, tenantId });
		const assigneeUserIds =
			formAction === "submit-return"
				? await requireValidReturnAssigneeIds({
						postedIds: form.assigneeUserIds,
						getValidAssigneeIds: async () =>
							(await findReturnAssignees(tenantId, session.user.id)).map(
								(user) => user.id,
							),
					})
				: [];
		await processDetailWorkflowAction({
			processWorkflowActionUseCase: getAppContext().get(
				ProcessWorkflowActionUseCase,
			),
			action: formAction,
			entityId: id,
			tenantId,
			actingUserId: session.user.id,
			actingUserRole: role,
			rejectionComments: form.rejectionComments,
			assigneeUserIds,
		});
		return data<DetailWorkflowActionResult>({ ok: true, action: formAction });
	} catch (err) {
		return workflowActionFailure(err, request.url);
	}
}

export { HazardousEventErrorBoundary as ErrorBoundary };

export default function HazardousEventDetailRoute() {
	const loaderData = useLoaderData<typeof loader>();
	const { t } = useTranslation("hazardous-events");
	return (
		<MainContainer title={t("title")}>
			<HazardousEventDetailPage data={loaderData} />
		</MainContainer>
	);
}
