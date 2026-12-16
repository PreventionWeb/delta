import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
	MultiSelectCombobox,
	type MultiSelectComboboxOption,
} from "./MultiSelectCombobox";

// jsdom tier only -- real interaction needed (typing, selecting, removing a chip). No node-tier
// sibling file for this component (design.md Decision 12, tasks.md 9a.4).

const OPTIONS: MultiSelectComboboxOption[] = [
	{ id: "1", name: "Jane Doe" },
	{ id: "2", name: "John Smith" },
];

// Controlled component (selectedIds/onSelectionChange), same convention as this design system's
// other controlled primitives (Checkbox.tsx's own checked/onChange note) -- the harness owns the
// state a real caller would own.
function ControlledHarness({
	initialSelectedIds = [],
	onSelectionChange,
	disabled,
}: {
	initialSelectedIds?: readonly string[];
	onSelectionChange?: (ids: readonly string[]) => void;
	disabled?: boolean;
}) {
	const [selectedIds, setSelectedIds] =
		useState<readonly string[]>(initialSelectedIds);
	return (
		<MultiSelectCombobox
			name="validators"
			label="Validators"
			options={OPTIONS}
			selectedIds={selectedIds}
			disabled={disabled}
			onSelectionChange={(ids) => {
				setSelectedIds(ids);
				onSelectionChange?.(ids);
			}}
			removeLabel={(name) => `Remove ${name}`}
		/>
	);
}

describe("MultiSelectCombobox", () => {
	it('typing "jane" filters the displayed option list to include "Jane Doe" (case-insensitive)', async () => {
		const user = userEvent.setup();
		render(<ControlledHarness />);

		await user.type(screen.getByLabelText("Validators"), "jane");

		const option = await screen.findByRole("option", { name: "Jane Doe" });
		expect(option).toBeTruthy();
		expect(screen.queryByRole("option", { name: "John Smith" })).toBeNull();
	});

	it("selecting two different options renders one chip per selection, each showing its name", async () => {
		const user = userEvent.setup();
		render(<ControlledHarness />);
		const input = screen.getByLabelText("Validators");

		await user.type(input, "jane");
		await user.click(await screen.findByRole("option", { name: "Jane Doe" }));

		await user.clear(input);
		await user.type(input, "john");
		await user.click(await screen.findByRole("option", { name: "John Smith" }));

		// Each chip's removal control is named "Remove <option name>" -- the one concrete,
		// accessible-name contract this test imposes on the implementation (query by role/name,
		// not CSS classes, per this family's own test-authoring convention).
		expect(
			screen.getByRole("button", { name: "Remove Jane Doe" }),
		).toBeTruthy();
		expect(
			screen.getByRole("button", { name: "Remove John Smith" }),
		).toBeTruthy();
	});

	it("removing a selected chip removes it from the DOM and drops its id from onSelectionChange's value", async () => {
		const user = userEvent.setup();
		const onSelectionChange = vi.fn();
		render(
			<ControlledHarness
				initialSelectedIds={["1", "2"]}
				onSelectionChange={onSelectionChange}
			/>,
		);

		await user.click(screen.getByRole("button", { name: "Remove Jane Doe" }));

		expect(
			screen.queryByRole("button", { name: "Remove Jane Doe" }),
		).toBeNull();
		expect(onSelectionChange).toHaveBeenCalled();
		const lastCallIds = onSelectionChange.mock.calls.at(-1)?.[0] as string[];
		expect(lastCallIds).not.toContain("1");
	});

	it("a hidden input named `name` carries the real comma-joined selection, not the transient filter text", () => {
		render(<ControlledHarness initialSelectedIds={["1", "2"]} />);

		const hidden = document.querySelector(
			'input[type="hidden"][name="validators"]',
		) as HTMLInputElement;
		expect(hidden).toBeTruthy();
		expect(hidden.value).toBe("1,2");
		// The visible filter input must not carry `name` -- it is transient text, not the value.
		expect(screen.getByLabelText("Validators")).not.toHaveProperty(
			"name",
			"validators",
		);
	});

	it("disabled prevents the filter input from being typed into", async () => {
		const user = userEvent.setup();
		render(<ControlledHarness disabled />);

		const input = screen.getByLabelText("Validators") as HTMLInputElement;
		expect(input.disabled).toBe(true);

		await user.type(input, "jane");
		expect(input.value).toBe("");
	});

	it("doesn't self-wrap in .dts-form-component -- that class's display:grid stacked this component's own children into overlapping, click-intercepting cells with no real grid parent here", () => {
		render(<ControlledHarness />);

		const root = screen.getByLabelText("Validators").closest("div");
		expect(root?.className).not.toContain("dts-form-component");
	});

	describe("open/closed list (legacy MultiSelect)", () => {
		it("opens the full list on click, without typing, and reports it via aria-expanded", async () => {
			const user = userEvent.setup();
			render(<ControlledHarness />);
			const input = screen.getByRole("combobox", { name: "Validators" });
			expect(input.getAttribute("aria-expanded")).toBe("false");

			await user.click(input);

			expect(input.getAttribute("aria-expanded")).toBe("true");
			expect(
				screen.getAllByRole("option").map((option) => option.textContent),
			).toEqual(["Jane Doe", "John Smith"]);
		});

		it("opens on ArrowDown, and a second ArrowDown moves focus into the list", async () => {
			const user = userEvent.setup();
			render(<ControlledHarness />);
			const input = screen.getByRole("combobox", { name: "Validators" });
			input.focus();

			await user.keyboard("{ArrowDown}");
			expect(screen.getAllByRole("option")).toHaveLength(2);
			await user.keyboard("{ArrowDown}");

			expect(document.activeElement?.getAttribute("role")).toBe("option");
		});

		it("keeps focus on the input, and the list open, after a keyboard pick", async () => {
			const user = userEvent.setup();
			const onSelectionChange = vi.fn();
			render(<ControlledHarness onSelectionChange={onSelectionChange} />);
			const input = screen.getByRole("combobox", { name: "Validators" });
			input.focus();

			await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

			expect(onSelectionChange).toHaveBeenLastCalledWith(["1"]);
			expect(document.activeElement).toBe(input);
			expect(
				screen.getAllByRole("option").map((option) => option.textContent),
			).toEqual(["John Smith"]);
		});

		it("ignores a pick landing within a double-click of the click that opened the list", async () => {
			const user = userEvent.setup();
			const onSelectionChange = vi.fn();
			render(<ControlledHarness onSelectionChange={onSelectionChange} />);

			await user.click(screen.getByRole("combobox", { name: "Validators" }));
			await user.click(screen.getByRole("option", { name: "Jane Doe" }));
			expect(onSelectionChange).not.toHaveBeenCalled();

			await new Promise((resolve) => setTimeout(resolve, 600));
			await user.click(screen.getByRole("option", { name: "Jane Doe" }));
			expect(onSelectionChange).toHaveBeenLastCalledWith(["1"]);
		});

		it("picks an option by mouse", async () => {
			const user = userEvent.setup();
			const onSelectionChange = vi.fn();
			render(<ControlledHarness onSelectionChange={onSelectionChange} />);

			screen.getByRole("combobox", { name: "Validators" }).focus();
			await user.keyboard("{ArrowDown}");
			await user.click(screen.getByRole("option", { name: "John Smith" }));

			expect(onSelectionChange).toHaveBeenLastCalledWith(["2"]);
			expect(
				screen.getByRole("button", { name: "Remove John Smith" }),
			).toBeTruthy();
		});

		it("Escape closes an open list without reaching an enclosing handler; a closed list lets it through", async () => {
			const user = userEvent.setup();
			const outerKeyDown = vi.fn();
			render(
				<div onKeyDown={(e) => outerKeyDown(e.key)}>
					<ControlledHarness />
				</div>,
			);
			const input = screen.getByRole("combobox", { name: "Validators" });

			await user.click(input);
			await user.keyboard("{Escape}");

			expect(screen.queryByRole("listbox")).toBeNull();
			expect(outerKeyDown).not.toHaveBeenCalledWith("Escape");

			await user.keyboard("{Escape}");
			expect(outerKeyDown).toHaveBeenCalledWith("Escape");
		});

		it("closes when focus leaves the control", async () => {
			const user = userEvent.setup();
			render(
				<>
					<ControlledHarness />
					<button type="button">Elsewhere</button>
				</>,
			);

			await user.click(screen.getByRole("combobox", { name: "Validators" }));
			expect(screen.getByRole("listbox")).toBeTruthy();
			await user.click(screen.getByRole("button", { name: "Elsewhere" }));

			expect(screen.queryByRole("listbox")).toBeNull();
		});

		it("lets Escape through when no list is showing, even after a click opened it with nothing left to pick", async () => {
			const user = userEvent.setup();
			const outerKeyDown = vi.fn();
			render(
				<div onKeyDown={(e) => outerKeyDown(e.key)}>
					<ControlledHarness initialSelectedIds={["1", "2"]} />
				</div>,
			);

			await user.click(screen.getByRole("combobox", { name: "Validators" }));
			await user.keyboard("{Escape}");

			expect(outerKeyDown).toHaveBeenCalledWith("Escape");
		});

		it("keeps the list until a press outside completes, so nothing below it moves mid-click", async () => {
			const user = userEvent.setup();
			render(
				<>
					<ControlledHarness />
					<button type="button">Elsewhere</button>
				</>,
			);
			await user.click(screen.getByRole("combobox", { name: "Validators" }));
			const elsewhere = screen.getByRole("button", { name: "Elsewhere" });

			await user.pointer({ keys: "[MouseLeft>]", target: elsewhere });
			expect(screen.getByRole("listbox")).toBeTruthy();
			await user.pointer({ keys: "[/MouseLeft]", target: elsewhere });

			expect(screen.queryByRole("listbox")).toBeNull();
		});

		it("closes on Tab, which moves on to the next control rather than into the list", async () => {
			const user = userEvent.setup();
			render(
				<>
					<ControlledHarness />
					<button type="button">Elsewhere</button>
				</>,
			);
			await user.click(screen.getByRole("combobox", { name: "Validators" }));

			await user.tab();

			expect(screen.queryByRole("listbox")).toBeNull();
			expect(document.activeElement).toBe(
				screen.getByRole("button", { name: "Elsewhere" }),
			);
		});

		it("never opens from a key event that still reaches a disabled input", () => {
			render(<ControlledHarness disabled />);

			// React still dispatches keyboard events to a disabled input, so open() must refuse.
			fireEvent.keyDown(screen.getByRole("combobox", { name: "Validators" }), {
				key: "ArrowDown",
			});

			expect(screen.queryByRole("listbox")).toBeNull();
		});

		it("returns focus to the input when Escape closes the list from a focused option", async () => {
			const user = userEvent.setup();
			render(<ControlledHarness />);
			const input = screen.getByRole("combobox", { name: "Validators" });
			input.focus();

			await user.keyboard("{ArrowDown}{ArrowDown}");
			expect(document.activeElement?.getAttribute("role")).toBe("option");
			await user.keyboard("{Escape}");

			expect(screen.queryByRole("listbox")).toBeNull();
			expect(document.activeElement).toBe(input);
		});

		it("points aria-controls at the listbox only while it shows", async () => {
			const user = userEvent.setup();
			render(<ControlledHarness />);
			const input = screen.getByRole("combobox", { name: "Validators" });
			expect(input.hasAttribute("aria-controls")).toBe(false);

			await user.click(input);

			expect(input.getAttribute("aria-controls")).toBe(
				screen.getByRole("listbox").id,
			);
		});

		it("never opens while disabled", async () => {
			const user = userEvent.setup();
			render(<ControlledHarness disabled />);

			await user.click(screen.getByRole("combobox", { name: "Validators" }));

			expect(screen.queryByRole("listbox")).toBeNull();
		});
	});

	describe("chip row", () => {
		// The row has no role; its margin is what must not show while nothing is picked.
		function chipRow(): Element | null {
			return document.querySelector(".dts-multiselect-chips");
		}

		it("renders no chip row while nothing is picked, as legacy reserves no space", () => {
			render(<ControlledHarness />);

			expect(chipRow()).toBeNull();
		});

		it("renders the chip row once an option is picked, and drops it with the last chip", async () => {
			const user = userEvent.setup();
			render(<ControlledHarness />);
			const input = screen.getByRole("combobox", { name: "Validators" });

			await user.type(input, "jane");
			await user.click(screen.getByRole("option", { name: "Jane Doe" }));
			expect(chipRow()).not.toBeNull();

			await user.click(screen.getByRole("button", { name: "Remove Jane Doe" }));
			expect(chipRow()).toBeNull();
		});

		it("sits one column gap below the input, without the row's own top margin stacked on it", () => {
			render(<ControlledHarness initialSelectedIds={["1"]} />);

			const row = chipRow() as HTMLElement;
			// Important modifier: the shared row rule is unlayered and would beat a plain mt-0.
			expect(row.classList.contains("mt-0!")).toBe(true);
			expect(row.getAttribute("style")).toBeNull();
		});
	});
});
