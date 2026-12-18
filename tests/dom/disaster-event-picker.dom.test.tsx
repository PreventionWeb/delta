import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import type { ReactNode } from "react";

// Server-only loader and auth modules are irrelevant to the click handler.
vi.mock("~/backend.server/handlers/events/disasterevent", () => ({
	disasterEventsLoader: vi.fn(),
}));
vi.mock("~/utils/auth", () => ({
	authLoaderPublicOrWithPerm: (_perm: string, fn: unknown) => fn,
}));
vi.mock("~/frontend/context", () => ({
	ViewContext: class {
		lang = "en";
		t(message: { msg: string }) {
			return message.msg;
		}
	},
}));
// Renders the row actions for one item, as the real list does per row.
vi.mock("~/frontend/events/disastereventlist", () => ({
	ListView: (props: { actions: (item: { id: string }) => ReactNode }) => (
		<div>{props.actions({ id: "de-1" })}</div>
	),
}));

import Picker from "~/routes/$lang+/disaster-event+/picker";

describe("legacy disaster-event picker (§10.8)", () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("posts the selected event to window.opener with target origin '*' (insecure, current behaviour; §10.8, open)", async () => {
		const postMessage = vi.fn();
		Object.defineProperty(window, "opener", {
			value: { postMessage },
			configurable: true,
		});
		const close = vi.spyOn(window, "close").mockImplementation(() => {});

		render(
			<MemoryRouter>
				<Picker />
			</MemoryRouter>,
		);
		await userEvent.click(screen.getByText("Select"));

		expect(postMessage).toHaveBeenCalledWith(
			{ selected: { id: "de-1" }, type: "select_disaster" },
			"*",
		);
		expect(close).toHaveBeenCalled();
	});
});
