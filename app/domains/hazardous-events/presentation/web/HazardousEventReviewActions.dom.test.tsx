import {
	describe,
	it,
	expect,
	beforeAll,
	afterAll,
	afterEach,
	vi,
} from "vitest";
import {
	act,
	render,
	screen,
	fireEvent,
	cleanup,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
	createMemoryRouter,
	data,
	RouterProvider,
	useLoaderData,
} from "react-router";
import i18n, { type i18n as I18n } from "i18next";
import { initReactI18next, I18nextProvider } from "react-i18next";
import enHazardousEvents from "../../../../../locales/en/hazardous-events.json";
import type { Status } from "~/domains/validation-workflow/domain/WorkflowInstance";
import {
	HazardousEventReviewActions,
	type HazardousEventReviewActionsProps,
	type ReturnAssignee,
} from "./HazardousEventReviewActions";
import {
	HazardousEventDetailPage,
	type HazardousEventDetailPageData,
} from "./HazardousEventDetailPage";
import type { TranslationGetter } from "~/utils/translator";

const DETAIL_PATH = "/en/he-preview/he-1";
const LIST_PATH = "/en/he-preview";

let testI18n: I18n;
const missingKeys: string[] = [];

beforeAll(async () => {
	testI18n = i18n.createInstance();
	await testI18n.use(initReactI18next).init({
		lng: "en",
		fallbackLng: false,
		ns: ["hazardous-events"],
		defaultNS: "hazardous-events",
		resources: { en: { "hazardous-events": enHazardousEvents } },
		saveMissing: true,
		missingKeyHandler: (_lngs, _ns, key) => {
			missingKeys.push(key);
		},
	});
}, 60000);

afterEach(() => {
	cleanup();
	expect(missingKeys).toEqual([]);
});

const ASSIGNEES: readonly ReturnAssignee[] = [
	{ id: "u-ann", name: "Ann Collector" },
	{ id: "u-bob", name: "Bob Validator" },
];

type ActionResult = ReturnType<typeof data> | Record<string, unknown>;

function DetailRoute() {
	return (
		<HazardousEventReviewActions
			{...useLoaderData<HazardousEventReviewActionsProps>()}
		/>
	);
}

/** Mounts the component on a data route like the detail page's own; the action records each post. */
function renderActions(
	initial: Partial<HazardousEventReviewActionsProps> = {},
	respond: (form: FormData) => ActionResult | Promise<ActionResult> = (
		form,
	) => ({
		ok: true,
		action: form.get("action"),
	}),
	statusAfterAction?: Status,
	propsAfterAction: Partial<HazardousEventReviewActionsProps> = {},
) {
	let props: HazardousEventReviewActionsProps = {
		canReview: true,
		workflowStatus: "SUBMITTED",
		returnAssignees: ASSIGNEES,
		...initial,
	};
	const posted: FormData[] = [];
	const router = createMemoryRouter(
		[
			{
				id: "detail",
				path: DETAIL_PATH,
				loader: () => props,
				action: async ({ request }) => {
					const form = await request.formData();
					posted.push(form);
					if (statusAfterAction) {
						props = { ...props, workflowStatus: statusAfterAction };
					}
					props = { ...props, ...propsAfterAction };
					return respond(form);
				},
				Component: DetailRoute,
			},
			{ path: LIST_PATH, element: <p>List page</p> },
		],
		{
			initialEntries: [DETAIL_PATH],
			hydrationData: { loaderData: { detail: props } },
		},
	);
	render(
		<I18nextProvider i18n={testI18n}>
			<RouterProvider router={router} />
		</I18nextProvider>,
	);
	return { posted, router };
}

function failure(messageKey: string, status: number) {
	return data({ ok: false, messageKey }, { status });
}

function button(name: string): HTMLElement {
	return screen.getByRole("button", { name });
}

function dialog(name: string): HTMLElement {
	return screen.getByRole("dialog", { name });
}

function isDisabled(element: HTMLElement): boolean {
	return element.hasAttribute("disabled");
}

function commentBox(within_: HTMLElement): HTMLTextAreaElement {
	return within(within_).getByRole("textbox", {
		name: "Provide comments for changes needed to this record",
	}) as HTMLTextAreaElement;
}

function openValidateOrReturn(): HTMLElement {
	fireEvent.click(button("Validate or Return"));
	return dialog("Validate or Return");
}

function openReturn(): HTMLElement {
	fireEvent.click(button("Return"));
	return dialog("Return");
}

async function pickAssignee(name: string) {
	const user = userEvent.setup();
	await user.type(
		screen.getByRole("combobox", { name: "Notify" }),
		name.slice(0, 3),
	);
	await user.click(await screen.findByRole("option", { name }));
}

describe("HazardousEventReviewActions — buttons", () => {
	it("renders a native type=button 'Validate or Return' with legacy's primary classes for a SUBMITTED record", () => {
		renderActions();

		const trigger = button("Validate or Return");
		expect(trigger.tagName).toBe("BUTTON");
		expect(trigger.getAttribute("type")).toBe("button");
		expect(trigger.className).toContain("mg-button mg-button-primary");
		expect(screen.queryByRole("button", { name: "Return" })).toBeNull();
	});

	it.each(["APPROVED", "PUBLISHED"] as const)(
		"renders only 'Return' for a %s record",
		(workflowStatus) => {
			renderActions({ workflowStatus });

			expect(button("Return").getAttribute("type")).toBe("button");
			expect(
				screen.queryByRole("button", { name: "Validate or Return" }),
			).toBeNull();
		},
	);

	it.each([
		[false, "SUBMITTED"],
		[false, "PUBLISHED"],
		[true, "DRAFT"],
		[true, "REVISION_REQUESTED"],
		[true, "REJECTED"],
		[true, null],
	] as const)(
		"renders no reviewer button for canReview %s and status %s",
		(canReview, workflowStatus) => {
			renderActions({ canReview, workflowStatus });

			expect(screen.queryAllByRole("button")).toHaveLength(0);
		},
	);
});

describe("HazardousEventReviewActions — Validate or Return dialog", () => {
	it("opens with legacy's instructions, Validate selected, Publish unchecked and the comment box disabled", () => {
		renderActions();

		const vr = openValidateOrReturn();

		expect(vr.textContent).toContain(
			"Select an option below to either validate or reject the data record.",
		);
		expect(within(vr).getByRole("radio", { name: "Validate" })).toHaveProperty(
			"checked",
			true,
		);
		expect(
			within(vr).getByRole("radio", { name: "Return with comments" }),
		).toHaveProperty("checked", false);
		expect(
			within(vr).getByRole("checkbox", { name: /Publish to UNDRR instance/ }),
		).toHaveProperty("checked", false);
		expect(vr.textContent).toContain(
			"This indicates that the event has been checked for accuracy.",
		);
		expect(vr.textContent).toContain(
			"Data from this event will be made publicly available.",
		);
		expect(vr.textContent).toContain(
			"This event will be returned to the submitter to make changes and re-submit for approval.",
		);
		expect(commentBox(vr).disabled).toBe(true);
		// Legacy's .p-disabled dims a disabled comment box to 0.6 opacity.
		expect(commentBox(vr).className).toContain("disabled:opacity-60");
		expect(commentBox(vr).maxLength).toBe(500);
		expect(
			within(vr).getByRole("button", { name: "Validate record" }).className,
		).toContain("mg-button-primary");
	});

	it("posts submit-validate by default", async () => {
		const { posted } = renderActions();
		const vr = openValidateOrReturn();

		fireEvent.click(
			within(vr).getByRole("button", { name: "Validate record" }),
		);

		await waitFor(() => expect(posted).toHaveLength(1));
		expect(posted[0].get("action")).toBe("submit-validate");
	});

	it("switches the label to 'Validate and publish record' and posts submit-publish when Publish is checked", async () => {
		const { posted } = renderActions();
		const vr = openValidateOrReturn();

		fireEvent.click(
			within(vr).getByRole("checkbox", { name: /Publish to UNDRR instance/ }),
		);
		fireEvent.click(
			within(vr).getByRole("button", { name: "Validate and publish record" }),
		);

		await waitFor(() => expect(posted).toHaveLength(1));
		expect(posted[0].get("action")).toBe("submit-publish");
	});

	it("clears Publish, enables the comment box and disables 'Return record' until a comment is typed", async () => {
		const { posted } = renderActions();
		const vr = openValidateOrReturn();
		fireEvent.click(
			within(vr).getByRole("checkbox", { name: /Publish to UNDRR instance/ }),
		);

		fireEvent.click(
			within(vr).getByRole("radio", { name: "Return with comments" }),
		);

		expect(
			within(vr).getByRole("checkbox", { name: /Publish to UNDRR instance/ }),
		).toHaveProperty("checked", false);
		expect(commentBox(vr).disabled).toBe(false);
		const submit = within(vr).getByRole("button", { name: "Return record" });
		expect(isDisabled(submit)).toBe(true);

		fireEvent.change(commentBox(vr), { target: { value: "   " } });
		expect(isDisabled(submit)).toBe(true);

		fireEvent.change(commentBox(vr), { target: { value: "Fix the dates" } });
		expect(isDisabled(submit)).toBe(false);
		fireEvent.click(submit);

		await waitFor(() => expect(posted).toHaveLength(1));
		expect(posted[0].get("action")).toBe("submit-reject");
		expect(posted[0].get("rejection-comments")).toBe("Fix the dates");
	});

	it("shows a live n/500 counter that turns red above 450 characters", () => {
		renderActions();
		const vr = openValidateOrReturn();
		fireEvent.click(
			within(vr).getByRole("radio", { name: "Return with comments" }),
		);

		fireEvent.change(commentBox(vr), { target: { value: "x".repeat(450) } });
		const counter = within(vr).getByText(/^450\/500/);
		// No space before the unit: legacy parity (design.md O1).
		expect(counter.textContent).toBe("450/500characters");
		expect(counter.className).not.toContain("text-red-600");

		fireEvent.change(commentBox(vr), { target: { value: "x".repeat(451) } });
		expect(within(vr).getByText(/^451\/500/).className).toContain(
			"text-red-600",
		);
	});
});

describe("HazardousEventReviewActions — Return dialog", () => {
	it("needs both a comment and a user before 'Return record' is enabled, then posts submit-return", async () => {
		const { posted } = renderActions({ workflowStatus: "PUBLISHED" });
		const rd = openReturn();

		expect(rd.textContent).toContain(
			"This will be returned with a comment to make changes and re-submit for approval.",
		);
		expect(
			within(rd).getByRole("radio", { name: "Return with comments" }),
		).toHaveProperty("checked", true);
		const submit = within(rd).getByRole("button", { name: "Return record" });
		expect(isDisabled(submit)).toBe(true);

		fireEvent.change(commentBox(rd), { target: { value: "Wrong area" } });
		expect(isDisabled(submit)).toBe(true);

		await pickAssignee("Bob Validator");
		await pickAssignee("Ann Collector");
		expect(isDisabled(submit)).toBe(false);

		fireEvent.change(commentBox(rd), { target: { value: "" } });
		expect(isDisabled(submit)).toBe(true);
		fireEvent.change(commentBox(rd), { target: { value: "Wrong area" } });

		fireEvent.click(submit);

		await waitFor(() => expect(posted).toHaveLength(1));
		expect(posted[0].get("action")).toBe("submit-return");
		expect(posted[0].get("rejection-comments")).toBe("Wrong area");
		expect(posted[0].get("assignedToUserIds")).toBe("u-bob,u-ann");
	});

	it("lists every user to notify as soon as the Notify control is clicked, without typing", async () => {
		renderActions({ workflowStatus: "PUBLISHED" });
		const rd = openReturn();

		await userEvent
			.setup()
			.click(within(rd).getByRole("combobox", { name: "Notify" }));

		expect(
			within(rd)
				.getAllByRole("option")
				.map((option) => option.textContent),
		).toEqual(["Ann Collector", "Bob Validator"]);
	});

	it("disables the picker and shows legacy's hint when no user can be notified", () => {
		renderActions({ workflowStatus: "APPROVED", returnAssignees: [] });
		const rd = openReturn();

		expect(
			(within(rd).getByRole("combobox", { name: "Notify" }) as HTMLInputElement)
				.disabled,
		).toBe(true);
		expect(rd.textContent).toContain("No users are available for assignment.");
		fireEvent.change(commentBox(rd), { target: { value: "Wrong area" } });
		expect(
			isDisabled(within(rd).getByRole("button", { name: "Return record" })),
		).toBe(true);
	});
});

describe("HazardousEventReviewActions — result", () => {
	it("drops a picked user that the refreshed list no longer offers", async () => {
		renderActions(
			{ workflowStatus: "PUBLISHED" },
			() => failure("workflow_actions.errors.invalid_request", 422),
			undefined,
			{ returnAssignees: [ASSIGNEES[1]] },
		);
		const rd = openReturn();
		fireEvent.change(commentBox(rd), { target: { value: "Wrong area" } });
		await pickAssignee("Ann Collector");
		const submit = within(rd).getByRole("button", { name: "Return record" });
		expect(isDisabled(submit)).toBe(false);

		fireEvent.click(submit);

		// The refusal revalidates the page; Ann is no longer offered.
		await screen.findByRole("alertdialog");
		await waitFor(() => expect(isDisabled(submit)).toBe(true));
		expect(
			within(rd).queryByRole("button", { name: "Remove Ann Collector" }),
		).toBeNull();
	});

	it("shows the validated confirmation with the refreshed status after a validate", async () => {
		renderActions({}, undefined, "APPROVED");
		const vr = openValidateOrReturn();

		fireEvent.click(
			within(vr).getByRole("button", { name: "Validate record" }),
		);

		const confirmation = await screen.findByRole("dialog", {
			name: "Successfully validated",
		});
		expect(confirmation.textContent).toContain(
			"The event below has been validated and is ready to be published",
		);
		await waitFor(() =>
			expect(confirmation.textContent).toContain("Validated"),
		);
		expect(confirmation.textContent).toContain("Status:");
		expect(
			confirmation.querySelector(".dts-status.dts-status--validated"),
		).not.toBeNull();
		expect(
			screen.queryByRole("dialog", { name: "Validate or Return" }),
		).toBeNull();

		fireEvent.click(
			within(confirmation).getByRole("button", { name: "View this event" }),
		);

		// The page now offers Return instead.
		expect(await screen.findByRole("button", { name: "Return" })).toBeTruthy();
		expect(
			screen.queryByRole("button", { name: "Validate or Return" }),
		).toBeNull();
	});

	it("shows the validated copy after a validate-and-publish too", async () => {
		renderActions({}, undefined, "PUBLISHED");
		const vr = openValidateOrReturn();
		fireEvent.click(
			within(vr).getByRole("checkbox", { name: /Publish to UNDRR instance/ }),
		);
		fireEvent.click(
			within(vr).getByRole("button", { name: "Validate and publish record" }),
		);

		expect(
			await screen.findByRole("dialog", { name: "Successfully validated" }),
		).toBeTruthy();
	});

	it("shows the return confirmation after a return, and no reviewer button once it closes", async () => {
		renderActions(
			{ workflowStatus: "PUBLISHED" },
			undefined,
			"REVISION_REQUESTED",
		);
		const rd = openReturn();
		fireEvent.change(commentBox(rd), { target: { value: "Wrong area" } });
		await pickAssignee("Ann Collector");
		fireEvent.click(within(rd).getByRole("button", { name: "Return record" }));

		const confirmation = await screen.findByRole("dialog", {
			name: "Returned with comments",
		});
		expect(confirmation.textContent).toContain(
			"The event below has been returned to the submitter for changes",
		);
		await waitFor(() =>
			expect(confirmation.textContent).toContain("Needs revision"),
		);

		fireEvent.click(
			within(confirmation).getByRole("button", { name: "View this event" }),
		);

		await waitFor(() =>
			expect(
				screen.queryByRole("dialog", { name: "Returned with comments" }),
			).toBeNull(),
		);
		expect(screen.queryAllByRole("button")).toHaveLength(0);
	});

	it("shows the return copy after a submit-reject too", async () => {
		renderActions({}, undefined, "REVISION_REQUESTED");
		const vr = openValidateOrReturn();
		fireEvent.click(
			within(vr).getByRole("radio", { name: "Return with comments" }),
		);
		fireEvent.change(commentBox(vr), { target: { value: "Fix" } });
		fireEvent.click(within(vr).getByRole("button", { name: "Return record" }));

		expect(
			await screen.findByRole("dialog", { name: "Returned with comments" }),
		).toBeTruthy();
	});

	it("links 'View all events' to the he-preview list", async () => {
		renderActions({}, undefined, "APPROVED");
		fireEvent.click(
			within(openValidateOrReturn()).getByRole("button", {
				name: "Validate record",
			}),
		);

		const confirmation = await screen.findByRole("dialog", {
			name: "Successfully validated",
		});
		expect(
			within(confirmation)
				.getByRole("link", { name: "View all events" })
				.getAttribute("href"),
		).toBe(LIST_PATH);
	});

	it("toasts a refused action under legacy's 'Error' summary and keeps the dialog open with its comment", async () => {
		renderActions({}, () =>
			failure("workflow_actions.errors.invalid_request", 422),
		);
		const vr = openValidateOrReturn();
		fireEvent.click(
			within(vr).getByRole("radio", { name: "Return with comments" }),
		);
		fireEvent.change(commentBox(vr), { target: { value: "Fix the dates" } });
		fireEvent.click(within(vr).getByRole("button", { name: "Return record" }));

		const toast = await screen.findByRole("alertdialog");
		expect(toast.getAttribute("data-variant")).toBe("error");
		expect(toast.textContent).toContain(
			"Error\nThe request is not valid. Check the comment and the selected users.",
		);
		const stillOpen = dialog("Validate or Return");
		expect(commentBox(stillOpen).value).toBe("Fix the dates");
		expect(
			screen.queryByRole("dialog", { name: "Returned with comments" }),
		).toBeNull();
	});

	it("closes the stale dialog and toasts the message when the status changed (409)", async () => {
		renderActions({}, () =>
			failure("workflow_actions.errors.status_changed", 409),
		);
		fireEvent.click(
			within(openValidateOrReturn()).getByRole("button", {
				name: "Validate record",
			}),
		);

		const toast = await screen.findByRole("alertdialog");
		expect(toast.textContent).toContain(
			"Error\nThe status of this record has changed. Refresh the page and try again.",
		);
		await waitFor(() =>
			expect(
				screen.queryByRole("dialog", { name: "Validate or Return" }),
			).toBeNull(),
		);
		expect(
			screen.queryByRole("dialog", { name: "Successfully validated" }),
		).toBeNull();
	});

	it("falls back to 'Something went wrong.' for an unknown message key", async () => {
		renderActions({}, () => failure("workflow_actions.errors.unheard_of", 400));
		fireEvent.click(
			within(openValidateOrReturn()).getByRole("button", {
				name: "Validate record",
			}),
		);

		const toast = await screen.findByRole("alertdialog");
		expect(toast.textContent).toContain("Something went wrong.");
	});

	it("disables the submit button while a request is in flight, and a second activation before it disables posts nothing", async () => {
		let settle: (value: ActionResult) => void = () => {};
		const { posted } = renderActions(
			{},
			() =>
				new Promise<ActionResult>((resolve) => {
					settle = resolve;
				}),
		);
		const submit = within(openValidateOrReturn()).getByRole("button", {
			name: "Validate record",
		});

		// One act: React cannot re-render, so the second click meets an enabled button.
		act(() => {
			submit.click();
			submit.click();
		});
		await waitFor(() => expect(isDisabled(submit)).toBe(true));
		settle({ ok: true, action: "submit-validate" });
		await screen.findByRole("dialog", { name: "Successfully validated" });

		expect(posted).toHaveLength(1);
	});

	it("posts again after a refusal, so a corrected resubmit is sent", async () => {
		let calls = 0;
		const { posted } = renderActions({}, (form) =>
			++calls === 1
				? failure("workflow_actions.errors.invalid_request", 422)
				: { ok: true, action: form.get("action") },
		);
		const submit = within(openValidateOrReturn()).getByRole("button", {
			name: "Validate record",
		});

		fireEvent.click(submit);
		await screen.findByRole("alertdialog");
		await waitFor(() => expect(isDisabled(submit)).toBe(false));
		fireEvent.click(submit);

		await screen.findByRole("dialog", { name: "Successfully validated" });
		expect(posted).toHaveLength(2);
	});
});

describe("HazardousEventReviewActions — dismissal", () => {
	function overlay(): Element {
		const element = document.querySelector(".dts-dialog-overlay");
		if (element === null) throw new Error("no dialog overlay");
		return element;
	}

	it.each([
		["Validate or Return", "SUBMITTED"],
		["Return", "PUBLISHED"],
	] as const)(
		"keeps '%s' open on an outside click, as legacy does; Escape and Close still close it",
		async (title, workflowStatus) => {
			renderActions({ workflowStatus });
			const user = userEvent.setup();

			await user.click(button(title));
			await user.click(overlay());
			expect(dialog(title)).toBeTruthy();
			// The focus trap restores focus asynchronously; Escape on <body> would reach no dialog.
			await waitFor(() =>
				expect(dialog(title).contains(document.activeElement)).toBe(true),
			);

			await user.keyboard("{Escape}");
			await waitFor(() =>
				expect(screen.queryByRole("dialog", { name: title })).toBeNull(),
			);

			await user.click(button(title));
			await user.click(
				within(dialog(title)).getByRole("button", { name: "Close" }),
			);
			await waitFor(() =>
				expect(screen.queryByRole("dialog", { name: title })).toBeNull(),
			);
		},
	);

	it("keeps the confirmation open on an outside click", async () => {
		renderActions({}, undefined, "APPROVED");
		const user = userEvent.setup();
		await user.click(
			within(openValidateOrReturn()).getByRole("button", {
				name: "Validate record",
			}),
		);
		await screen.findByRole("dialog", { name: "Successfully validated" });

		await user.click(overlay());

		expect(dialog("Successfully validated")).toBeTruthy();
	});
});

describe("HazardousEventDetailPage — reviewer state per event", () => {
	beforeAll(() => {
		// useViewContext() builds the legacy .t from this global.
		const getter: TranslationGetter = (params) => ({
			msg: params.msg ?? params.code,
		});
		vi.stubGlobal("createTranslationGetter", () => getter);
	});

	afterAll(() => {
		vi.unstubAllGlobals();
	});

	function event(id: string): HazardousEventDetailPageData {
		return {
			id,
			tenantId: "tenant-1",
			specificHazardId: "hazard-1",
			startDate: "2026-01-01T00:00:00.000Z",
			endDate: "",
			nationalSpecification: "",
			description: `Description of ${id}`,
			chainsExplanation: "",
			magnitude: "",
			recordOriginator: "",
			dataSource: "",
			hazardousEventStatus: null,
			specificHazardLocalName: null,
			specificHazardNationalName: null,
			specificHazardName: null,
			hazardClusterName: null,
			hazardTypeName: null,
			specificHazardCode: null,
			apiImportId: null,
			createdByUserId: "user-1",
			updatedByUserId: null,
			submittedByUserId: null,
			submittedAt: null,
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-02T00:00:00.000Z",
			hazardDriverIds: [],
			attachments: [],
			fieldValues: [],
			customFieldValues: [],
			workflowStatus: "SUBMITTED",
			currentSpatialObservation: null,
			cause: null,
			effects: [],
			auditLog: [],
			canReview: true,
			returnAssignees: [],
		};
	}

	function EventRoute() {
		return (
			<HazardousEventDetailPage
				data={useLoaderData<HazardousEventDetailPageData>()}
			/>
		);
	}

	it("opens a fresh Validate or Return dialog after moving to another event", async () => {
		const root = { common: { lang: "en", user: null } };
		const router = createMemoryRouter(
			[
				{
					id: "root",
					path: "/",
					loader: () => root,
					children: [
						{
							id: "event",
							path: "en/he-preview/:id",
							loader: ({ params }) => event(params.id ?? ""),
							Component: EventRoute,
						},
					],
				},
			],
			{
				initialEntries: ["/en/he-preview/he-1"],
				hydrationData: { loaderData: { root, event: event("he-1") } },
			},
		);
		render(
			<I18nextProvider i18n={testI18n}>
				<RouterProvider router={router} />
			</I18nextProvider>,
		);
		const first = openValidateOrReturn();
		fireEvent.click(
			within(first).getByRole("radio", { name: "Return with comments" }),
		);
		fireEvent.change(commentBox(first), {
			target: { value: "Meant for he-1" },
		});
		fireEvent.keyDown(first, { key: "Escape" });
		await waitFor(() =>
			expect(
				screen.queryByRole("dialog", { name: "Validate or Return" }),
			).toBeNull(),
		);

		await act(() => router.navigate("/en/he-preview/he-2"));
		await screen.findByText("Description of he-2");
		const second = openValidateOrReturn();

		expect(commentBox(second).value).toBe("");
		expect(
			within(second).getByRole("radio", { name: "Validate" }),
		).toHaveProperty("checked", true);
	});
});
