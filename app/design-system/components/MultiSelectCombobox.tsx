import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { ListBox, ListBoxItem } from "react-aria-components";

export interface MultiSelectComboboxOption {
	id: string;
	name: string;
}

export interface MultiSelectComboboxProps {
	name: string;
	label: ReactNode;
	options: readonly MultiSelectComboboxOption[];
	selectedIds: readonly string[];
	onSelectionChange: (ids: readonly string[]) => void;
	/** Builds each chip's remove-button aria-label from its option name (Decision 12: text as props). */
	removeLabel: (name: string) => string;
	disabled?: boolean;
}

// The opening list pushes a centred dialog up, so a double-click's second click lands on an option.
const DOUBLE_CLICK_GUARD_MS = 500;

/** Hand-composed filter input + ListBox + chip row (design.md Decision 12) -- RAC's ComboBox is
 * single-selection by construction, so this isn't a ComboBox wrapper like Combobox.tsx. */
export function MultiSelectCombobox({
	name,
	label,
	options,
	selectedIds,
	onSelectionChange,
	removeLabel,
	disabled = false,
}: MultiSelectComboboxProps) {
	const inputId = useId();
	const listId = useId();
	const rootRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const [filterText, setFilterText] = useState("");
	const [isOpen, setIsOpen] = useState(false);
	const clickOpenedAt = useRef<number | null>(null);

	// Legacy's MultiSelect lists every unpicked option on open; typing narrows it.
	const filtered = isOpen
		? options.filter(
				(o) =>
					!selectedIds.includes(o.id) &&
					o.name.toLowerCase().includes(filterText.toLowerCase()),
			)
		: [];
	const showList = filtered.length > 0;

	function open() {
		if (!disabled) setIsOpen(true);
	}

	function openOnClick() {
		if (isOpen || disabled) return;
		clickOpenedAt.current = performance.now();
		open();
	}

	function selectOption(id: string) {
		const openedAt = clickOpenedAt.current;
		if (
			openedAt !== null &&
			performance.now() - openedAt < DOUBLE_CLICK_GUARD_MS
		) {
			return;
		}
		if (!selectedIds.includes(id)) {
			onSelectionChange([...selectedIds, id]);
		}
		setFilterText("");
		// The picked option unmounts; without this, focus falls back to the dialog's first control.
		inputRef.current?.focus();
	}

	// Closed on a completed outside click, not on blur: the inline list vanishing at mouse-down
	// would move whatever sits below it before the mouse-up lands.
	useEffect(() => {
		if (!isOpen) return;
		function closeOnOutsideClick(e: MouseEvent) {
			// A picked option is already unmounted when its click arrives; it is not "outside".
			const target = e.target;
			if (
				target instanceof Node &&
				target.isConnected &&
				!rootRef.current?.contains(target)
			) {
				setIsOpen(false);
			}
		}
		document.addEventListener("click", closeOnOutsideClick);
		return () => document.removeEventListener("click", closeOnOutsideClick);
	}, [isOpen]);

	function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
		if (e.key === "Tab") {
			setIsOpen(false);
		} else if (e.key === "Escape" && isOpen) {
			setIsOpen(false);
			// Only a visible list consumes Escape; otherwise it still closes an enclosing dialog.
			if (showList) {
				e.stopPropagation();
				inputRef.current?.focus();
			}
		}
	}

	function handleInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
		if (e.key !== "ArrowDown") return;
		e.preventDefault();
		if (showList) listRef.current?.focus();
		else open();
	}

	function removeOption(id: string) {
		onSelectionChange(selectedIds.filter((selectedId) => selectedId !== id));
	}

	const selectedOptions = selectedIds
		.map((id) => options.find((o) => o.id === id))
		.filter((o): o is MultiSelectComboboxOption => o !== undefined);

	return (
		// Not .dts-form-component -- its display:grid with no real grid parent here stacked
		// children into overlapping cells, intercepting clicks on rendered options.
		<div
			ref={rootRef}
			className="flex flex-col gap-[0.57rem]"
			onKeyDown={handleKeyDown}
		>
			<label htmlFor={inputId} className="dts-form-component__label">
				{label}
			</label>
			<input
				ref={inputRef}
				id={inputId}
				role="combobox"
				aria-expanded={showList}
				aria-controls={showList ? listId : undefined}
				aria-autocomplete="list"
				className="dts-text-input"
				disabled={disabled}
				value={filterText}
				onClick={openOnClick}
				onKeyDown={handleInputKeyDown}
				onChange={(e) => {
					// Typing shows intent, so a quick pick after it is not a stray double-click.
					clickOpenedAt.current = null;
					setFilterText(e.target.value);
					open();
				}}
			/>
			{/* Carries the real value for native form submission -- the visible input above is
			 * transient filter text, not the selection (comma-joined, this app's existing
			 * multi-id hidden-field convention). */}
			<input type="hidden" name={name} value={selectedIds.join(",")} />
			{showList && (
				// Not RAC's <Popover> -- wrapping this in one breaks option filtering. Chrome
				// class applied directly to the inline ListBox instead.
				<ListBox
					ref={listRef}
					id={listId}
					aria-label={typeof label === "string" ? label : name}
					className="dts-select-popover"
				>
					{filtered.map((option) => (
						<ListBoxItem
							key={option.id}
							id={option.id}
							textValue={option.name}
							onAction={() => selectOption(option.id)}
						>
							{option.name}
						</ListBoxItem>
					))}
				</ListBox>
			)}
			{/* Only with a pick: an empty row's margin added a gap legacy doesn't have. */}
			{selectedOptions.length > 0 && (
				// mt-0!: the shared unlayered rule's margin-top would stack on the column gap and
				// beat a plain utility.
				<div className="dts-multiselect-chips mt-0!">
					{selectedOptions.map((option) => (
						<span key={option.id} className="dts-multiselect-chip">
							{option.name}
							<button
								type="button"
								aria-label={removeLabel(option.name)}
								onClick={() => removeOption(option.id)}
							>
								×
							</button>
						</span>
					))}
				</div>
			)}
		</div>
	);
}
