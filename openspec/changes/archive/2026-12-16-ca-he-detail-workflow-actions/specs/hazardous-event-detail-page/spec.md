## ADDED Requirements

### Requirement: The detail page shows legacy's reviewer button for the record's status, to reviewers only

`HazardousEventDetailPage` SHALL render, in a right-aligned action row above the "Back to
Hazardous events" link (legacy `View.tsx` order: action row, then the back link, then the
content):

- a primary "Validate or Return" button when `canReview` is `true` and `workflowStatus` is
  `SUBMITTED`;
- a primary "Return" button when `canReview` is `true` and `workflowStatus` is `APPROVED` or
  `PUBLISHED`;
- neither button in every other case: `canReview` `false`; status `DRAFT`, `REVISION_REQUESTED`,
  `REJECTED`; or no workflow status (`null`, including a corrupt workflow row).

No Publish button is added for an `APPROVED` record (legacy has none on this page), and the page
still renders no Edit link.

#### Scenario: A reviewer sees "Validate or Return" on a submitted record

- **GIVEN** `canReview: true` and `workflowStatus: "SUBMITTED"`
- **WHEN** the page renders
- **THEN** exactly one button named "Validate or Return" SHALL render, and no "Return" button

#### Scenario: A reviewer sees "Return" on an approved or published record

- **GIVEN** `canReview: true` and `workflowStatus` `"APPROVED"` or `"PUBLISHED"`
- **WHEN** the page renders
- **THEN** exactly one button named "Return" SHALL render, and no "Validate or Return" button

#### Scenario: No reviewer button for any other status or for a non-reviewer

- **GIVEN** either `canReview: false` with any `workflowStatus`, or `canReview: true` with
  `workflowStatus` `"DRAFT"`, `"REVISION_REQUESTED"`, `"REJECTED"` or `null`
- **WHEN** the page renders
- **THEN** neither a "Validate or Return" nor a "Return" button SHALL render
- **AND** the page's sections SHALL render unchanged

### Requirement: The "Validate or Return" dialog matches legacy's choices and rules

Activating "Validate or Return" SHALL open a modal dialog titled "Validate or Return", with
legacy's instruction text and two options, as radio choices:

1. "Validate", selected by default, with the description "This indicates that the event has been
   checked for accuracy." and, under it, a "Publish to UNDRR instance" checkbox (unchecked by
   default) described "Data from this event will be made publicly available.";
2. "Return with comments", described "This event will be returned to the submitter to make changes
   and re-submit for approval.", with a comment box (placeholder "Provide comments for changes
   needed to this record", at most 500 characters) that is disabled unless this option is
   selected, and a live counter that reads "{n}/500characters", with no space as in legacy
   (design.md O1), and turns red above 450 characters.

The submit button's label SHALL follow the choice: "Validate record", "Validate and publish
record" (Validate with the checkbox checked) or "Return record". It SHALL be disabled while a
request is in flight, and while "Return with comments" is selected with a blank comment.
Submitting SHALL post `submit-validate`, `submit-publish` or `submit-reject` (with the comment) to
the detail route.

#### Scenario: Validate is the default and posts submit-validate

- **WHEN** a reviewer opens the dialog and activates the submit button without changing anything
- **THEN** the button label SHALL have been "Validate record"
- **AND** the page SHALL post `action=submit-validate`

#### Scenario: Checking Publish posts submit-publish

- **WHEN** the reviewer checks "Publish to UNDRR instance" and submits
- **THEN** the button label SHALL have been "Validate and publish record", and the page SHALL post
  `action=submit-publish`

#### Scenario: Return with comments needs a comment

- **WHEN** the reviewer selects "Return with comments"
- **THEN** the Publish checkbox SHALL be cleared, the comment box SHALL be enabled, and the submit
  button SHALL read "Return record" and be disabled
- **AND** after typing "Fix the dates" the button SHALL be enabled, and submitting SHALL post
  `action=submit-reject` with `rejection-comments=Fix the dates`

#### Scenario: The comment box is disabled while Validate is selected

- **WHEN** the dialog is open with "Validate" selected
- **THEN** the comment box SHALL be disabled

### Requirement: The "Return" dialog requires a comment and at least one user to notify

Activating "Return" SHALL open a modal dialog titled "Return" with one pre-selected "Return with
comments" option described "This will be returned with a comment to make changes and re-submit for
approval.", a required comment box (same placeholder, 500-character limit and counter as above),
and a "Notify" multi-select listing `returnAssignees` by name (legacy's "Select users" placeholder
is an accepted deviation, design.md "Accepted deviations"). As in legacy, opening the multi-select
(a click, typing or ArrowDown) SHALL list every user not yet picked, without typing; after a pick,
focus SHALL stay on the multi-select; Escape SHALL close an open list without closing the dialog.
When `returnAssignees` is empty the multi-select SHALL be disabled and the hint "No users are
available for assignment." SHALL show. The "Return record" submit button SHALL be disabled while a
request is in flight, while the comment is blank, and while no user is selected. Submitting SHALL
post `action=submit-return`, the comment and the selected ids as comma-separated
`assignedToUserIds`.

#### Scenario: Return needs both a comment and a user

- **GIVEN** `returnAssignees` holds "Ann Collector" and "Bob Validator"
- **WHEN** the reviewer opens "Return"
- **THEN** "Return record" SHALL be disabled
- **AND** it SHALL stay disabled after typing a comment only, or after picking a user only
- **AND** after both, submitting SHALL post `action=submit-return` with the comment and the picked
  user's id

#### Scenario: Notify lists the users on open

- **GIVEN** `returnAssignees` holds "Ann Collector" and "Bob Validator"
- **WHEN** the reviewer clicks the "Notify" control without typing
- **THEN** both users SHALL be listed
- **AND** after picking one by keyboard, focus SHALL be on the "Notify" control and the other user
  SHALL still be listed

#### Scenario: No assignable users

- **GIVEN** `returnAssignees` is empty
- **WHEN** the reviewer opens "Return"
- **THEN** the "Notify" multi-select SHALL be disabled, "No users are available for assignment."
  SHALL show, and "Return record" SHALL stay disabled

### Requirement: A completed reviewer action shows legacy's confirmation; a failed one shows an error toast

When the route action responds `{ ok: true }`, the open dialog SHALL close and a confirmation
dialog SHALL open:

- for `submit-validate` and `submit-publish`: header "Successfully validated", text "The event
  below has been validated and is ready to be published" (legacy copy, kept for both);
- for `submit-reject` and `submit-return`: header "Returned with comments", text "The event below
  has been returned to the submitter for changes". Legacy shows the validated copy after
  `submit-return`; this change shows the return copy for both returns (open decision, design.md).

The confirmation SHALL show the record's status line ("Status:", the status indicator and its
label) for the status after the action, and two buttons: "View this event", which closes the
dialog, and "View all events", which goes to the he-preview list. The page data SHALL refresh, so
the reviewer buttons follow the new status.

When the action responds `{ ok: false, messageKey }`, the page SHALL show an error toast whose
first line is legacy's summary "Error", followed by that key's translated message (or "Something
went wrong." for an unknown key). For `workflow_actions.errors.status_changed` the open dialog SHALL
close, because it no longer matches the record; for any other key the dialog SHALL stay open with
what the reviewer entered. A network failure or an unexpected server error is not a
response with a message key: it renders the route's error boundary, as legacy's fetcher and the 6l
delete route do. When the refreshed page no longer offers a picked user, the Return dialog drops
that user, as legacy does.

#### Scenario: Validating shows the validated confirmation and the new status

- **WHEN** a reviewer validates a submitted record and the action succeeds
- **THEN** the "Validate or Return" dialog SHALL close
- **AND** a dialog headed "Successfully validated" SHALL show the record's new status
- **AND** the page SHALL then show the "Return" button instead of "Validate or Return"

#### Scenario: Returning a published record shows the return confirmation

- **WHEN** a reviewer returns a published record and the action succeeds
- **THEN** a dialog headed "Returned with comments" SHALL open
- **AND** after "View this event" closes it, no reviewer button SHALL show (the record is now
  `REVISION_REQUESTED`)

#### Scenario: A refused action shows a toast and keeps the dialog

- **WHEN** the action responds `422` with `messageKey: "workflow_actions.errors.invalid_request"`
- **THEN** an error toast SHALL show "Error" and then that key's message
- **AND** the dialog SHALL stay open with the comment still entered

#### Scenario: A status change by someone else closes the stale dialog

- **WHEN** the action responds `409` with `messageKey: "workflow_actions.errors.status_changed"`
- **THEN** an error toast SHALL show "Error" and then that key's message
- **AND** the dialog SHALL close, and no confirmation SHALL open

#### Scenario: A second activation before the submit disables posts nothing

- **WHEN** the reviewer activates the submit button twice before it renders disabled
- **THEN** exactly one request SHALL be posted

### Requirement: Reviewer dialogs close only on purpose and never carry state to another event

The "Validate or Return", "Return" and confirmation dialogs SHALL close on Escape or their close
control, and SHALL NOT close on a click outside the dialog (legacy's dialogs have no dismissable
mask). The reviewer state (choice, Publish, comment, picked users, an in-flight result) SHALL
belong to one event: after moving to another event's detail page, the dialogs SHALL open in their
initial state.

#### Scenario: An outside click keeps the dialog

- **GIVEN** the "Validate or Return" or "Return" dialog is open
- **WHEN** the reviewer clicks outside it
- **THEN** the dialog SHALL stay open
- **AND** Escape, or the close control, SHALL then close it

#### Scenario: Moving to another event starts fresh

- **GIVEN** a reviewer chose "Return with comments" and typed a comment on one event's dialog, then
  closed it
- **WHEN** they move to another submitted event's detail page and open "Validate or Return"
- **THEN** "Validate" SHALL be selected and the comment box SHALL be empty
