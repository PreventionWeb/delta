## MODIFIED Requirements

### Requirement: MultiSelectCombobox primitive supports filtering, multiple selection, and removable chips

The `MultiSelectCombobox` component SHALL filter its options by a case-insensitive substring match
as the user types, SHALL let the user select more than one option, and SHALL render each
currently-selected option as its own chip with a control to remove it — matching the PrimeReact
`MultiSelect` (`filter`, `display="chip"`) behavior it replaces (design.md Decision 12).

Its input SHALL be a `combobox` with an open/closed option list, as legacy's `MultiSelect` opens
a panel:

- A click, typing or ArrowDown SHALL open the list, showing every option not yet selected; typing
  narrows it. A second ArrowDown SHALL move focus into the list. A disabled component SHALL never
  open.
- `aria-expanded` SHALL be true, and `aria-controls` SHALL name the list, only while the list shows.
- After a pick, focus SHALL return to the input and the list SHALL stay open with the remaining
  options.
- Escape SHALL close a showing list only, return focus to the input, and not reach an enclosing
  handler (such as a dialog); with no list showing, Escape SHALL pass through.
- Tab, or a click outside the component once it completes, SHALL close the list. The list SHALL
  NOT close on blur, so content below it never moves between mouse-down and mouse-up.
- A pick within 500 ms of the click that opened the list SHALL be ignored, so a double-click cannot
  pick an option; typing clears this guard.

#### Scenario: Typing filters the option list case-insensitively

- **GIVEN** `MultiSelectCombobox` is rendered with options including one named `"Jane Doe"`
- **WHEN** the user types `"jane"` into the input
- **THEN** the displayed option list MUST include `"Jane Doe"`

#### Scenario: Selecting multiple options renders one chip per selection

- **WHEN** the user selects two different options
- **THEN** two chips are rendered, one per selected option, each showing that option's display
  text

#### Scenario: Removing a chip deselects that option

- **WHEN** the user activates a selected option's chip removal control
- **THEN** that option's chip is removed
- **AND** that option's id is no longer present in the component's selected-ids value

#### Scenario: A click opens the full list without typing

- **WHEN** the user clicks the input
- **THEN** every unselected option MUST be listed and `aria-expanded` MUST be `"true"`

#### Scenario: A keyboard pick keeps focus on the input

- **WHEN** the user presses ArrowDown twice and then Enter
- **THEN** the first option MUST be selected, focus MUST be on the input, and the remaining
  options MUST still be listed

#### Scenario: Escape closes only a showing list

- **GIVEN** the component is inside an element with its own Escape handler
- **WHEN** the user presses Escape with the list showing
- **THEN** the list MUST close, focus MUST be on the input, and the outer handler MUST NOT receive
  the key
- **AND** a second Escape, with no list showing, MUST reach the outer handler

#### Scenario: Tab or a completed outside click closes the list

- **WHEN** the user presses Tab with the list showing
- **THEN** the list MUST close and focus MUST move to the next control, not into the list
- **AND** a mouse press outside MUST leave the list in place until the press is released

#### Scenario: A double-click on the input picks nothing

- **WHEN** the user clicks the input and clicks an option within 500 ms
- **THEN** no option MUST be selected
