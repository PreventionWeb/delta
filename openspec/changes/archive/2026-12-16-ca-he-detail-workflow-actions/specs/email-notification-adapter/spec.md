## ADDED Requirements

### Requirement: validate that ends in PUBLISHED sends the published email to the submitter

When `notification.action === "validate"` and `notification.toStatus === "PUBLISHED"` (a
`validate` with `alsoPublish: true`), `EmailNotificationAdapter.notify()` MUST send exactly one
email, the "published" template, to `notification.submittedByUserId`'s resolved address. It MUST
NOT also send the "validated" email. This matches legacy's "Validate and publish record", which
sends one "published" email. When `submittedByUserId` is `null` or does not resolve to an email,
it MUST send nothing and resolve normally, as for `publish`.

#### Scenario: validate with toStatus PUBLISHED sends only the published email

- **GIVEN** a notification with `action: "validate"`, `fromStatus: "SUBMITTED"`, `toStatus:
"PUBLISHED"`, `submittedByUserId: "submitter-1"`
- **AND** `"submitter-1"` resolves to a user with a valid email
- **WHEN** `notify(notification)` is called
- **THEN** `sendEmail` SHALL have been called exactly once, to that submitter's email, with the
  same subject and body the `publish` action produces for that record

#### Scenario: validate with toStatus PUBLISHED and no submitter sends nothing

- **GIVEN** a notification with `action: "validate"`, `toStatus: "PUBLISHED"`,
  `submittedByUserId: null`
- **WHEN** `notify(notification)` is called
- **THEN** `sendEmail` SHALL NOT have been called, and the call MUST resolve

### Requirement: The returned-record email names the user who returned the record

When `notification.action === "return"` and the assignees are emailed, the "Returned by" line of
each email (text and HTML) MUST show the display name of `notification.actingUserId`, the user who
returned the record. Legacy's `emailAssigneesNotificationService` uses `returnedByUserId`, the
acting user, for this line; the current adapter shows the record's submitter instead. If the
acting user cannot be resolved, or the lookup throws, the line MUST show an empty name and every
assignee MUST still be emailed. The value MUST be HTML-escaped in the HTML body.

#### Scenario: Assignee email shows the returner, not the submitter

- **GIVEN** a notification with `action: "return"`, `actingUserId: "admin-1"`,
  `submittedByUserId: "submitter-1"`, `assigneeUserIds: ["a1"]`, `rejectionComments: "Fix"`
- **AND** `"admin-1"` resolves to "Ada Admin" and `"submitter-1"` to "Sam Submitter"
- **WHEN** `notify(notification)` is called
- **THEN** the email to `"a1"` SHALL contain `Returned by: Ada Admin`
- **AND** it SHALL NOT contain `Sam Submitter`

#### Scenario: Assignee email for a record with no submitter still names the returner

- **GIVEN** a notification with `action: "return"`, `actingUserId: "validator-1"`,
  `submittedByUserId: null`, `assigneeUserIds: ["a1"]`
- **AND** `"validator-1"` resolves to "Val Validator"
- **WHEN** `notify(notification)` is called
- **THEN** the email to `"a1"` SHALL contain `Returned by: Val Validator`

#### Scenario: An unresolvable returner leaves the name empty but still emails every assignee

- **GIVEN** a notification with `action: "return"`, `assigneeUserIds: ["a1", "a2"]`, and a user
  lookup for `actingUserId` that rejects
- **WHEN** `notify(notification)` is called
- **THEN** `sendEmail` SHALL have been called once for `"a1"` and once for `"a2"`, each with an
  empty name after `Returned by:`
