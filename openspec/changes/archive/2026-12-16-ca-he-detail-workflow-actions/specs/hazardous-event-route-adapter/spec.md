## MODIFIED Requirements

### Requirement: HE list and detail loaders return plain data on success, with no envelope

When the resolved use case's `execute()` resolves, the loader SHALL return that value directly,
with the route's own extra fields (the list loader's `taxonomyOptions` and `role`; the detail
loader's `canReview` and `returnAssignees`) added at the top level.
It MUST NOT wrap the result in a `{ success: true, data }` envelope or any other wrapper object
(ADR-007).

#### Scenario: Successful fetch from the list loader

- **WHEN** `ListHazardousEventsUseCase.execute()` resolves with `{ items, totalCount,
unfilteredTotalCount }`
- **AND** `GetHazardTaxonomyOptionsUseCase.execute()` resolves with a `HazardTaxonomyOptions` value
- **THEN** the list loader's return value MUST be `{ items, totalCount, unfilteredTotalCount,
taxonomyOptions, role }`, where `taxonomyOptions` is that same `HazardTaxonomyOptions` value and
  `role` is `requireViewDataPermission`'s own resolved role (string or `null`), included so
  `HazardousEventFilterBar` can receive it as a prop without a second permission/role lookup
- **AND** the return value MUST NOT have a `success` property

#### Scenario: Successful fetch from the detail loader

- **WHEN** `GetHazardousEventByIdUseCase.execute()` resolves with a `HazardousEventDetailDto`
- **THEN** the detail loader's return value MUST carry every field of that DTO, unchanged, at the
  top level, plus `canReview` and `returnAssignees` (see "HE detail loader resolves and returns
  the acting role")
- **AND** the return value MUST NOT have a `success` property

### Requirement: HE detail loader resolves and returns the acting role

The `loader` exported from `app/routes/$lang+/_authenticated+/he-preview+/$id.tsx` SHALL continue
to call `requireViewDataPermission({ request })` for its authorization side-effect (a real
`ViewData` gate, shared with the list loader). It SHALL NOT include the raw `role` in its return
value. It SHALL instead add two fields alongside the event, with no envelope:

- `canReview: boolean`: `true` only when the resolved role may run the reviewer actions
  (`data-validator` or `admin`, the same predicate `ProcessWorkflowActionUseCase` enforces);
- `returnAssignees: { id: string; name: string }[]`: the tenant's return assignees (verified,
  non-viewer users of the session tenant, excluding the acting user, ordered by first then last
  name, `name` being `` `${firstName} ${lastName}`.trim() ``). The list MUST be loaded only when
  `canReview` is `true` and the event's `workflowStatus` is `APPROVED` or `PUBLISHED` (the only
  case where the Return dialog shows), and MUST be `[]` otherwise. Legacy sent this list to every
  signed-in user; limiting it is a data-exposure fix. Email addresses MUST NOT be included.

The title is kept from the superseded requirement for delta continuity; the loader still does not
return the raw role.

#### Scenario: Detail loader returns the resolved role alongside the event

- **GIVEN** an authenticated session with `ViewData` permission and role `"data-collector"`
- **WHEN** the detail loader runs for an existing, tenant-scoped event
- **THEN** `requireViewDataPermission({ request })` SHALL still have resolved and authorized that
  role (its 403-on-missing-permission behavior is unchanged)
- **AND** the loader's return value SHALL NOT include a `role` field alongside the event
- **AND** it SHALL include `canReview: false` and `returnAssignees: []`

#### Scenario: A reviewer on a published event receives the assignee list

- **GIVEN** a session with role `"data-validator"` (user V) in tenant A, a `PUBLISHED` event in
  tenant A, and tenant A's verified users "Ann" (`data-collector`), "Dee" (`data-viewer`) and V
- **WHEN** the detail loader runs
- **THEN** it SHALL return `canReview: true` and `returnAssignees: [{ id: annId, name: "Ann ..." }]`
- **AND** no entry SHALL carry an `email` property

#### Scenario: A reviewer on a submitted event gets no assignee list

- **GIVEN** a session with role `"admin"` and a `SUBMITTED` event
- **WHEN** the detail loader runs
- **THEN** it SHALL return `canReview: true` and `returnAssignees: []`, without querying users

#### Scenario: A data-viewer never receives the assignee list

- **GIVEN** a session with role `"data-viewer"` and an `APPROVED` event
- **WHEN** the detail loader runs
- **THEN** it SHALL return `canReview: false` and `returnAssignees: []`

## ADDED Requirements

### Requirement: The HE detail route action processes a reviewer workflow action

The `action` exported from `app/routes/$lang+/_authenticated+/he-preview+/$id.tsx` SHALL accept a
POST with legacy's form fields: `action` (`submit-validate`, `submit-publish`, `submit-reject` or
`submit-return`), `rejection-comments`, and `assignedToUserIds` (comma-separated user ids). It
MUST:

1. require an authenticated session and a resolvable tenant (their redirects propagate);
2. refuse a role that may not review, before any read;
3. confirm the event `params.id` exists in the session tenant before any workflow call
   (`workflow_instance` has no tenant column);
4. for `submit-return`, keep only the posted assignee ids that are in the tenant's return-assignee
   list for the acting user, and refuse the request when none remain;
5. call `ProcessWorkflowActionUseCase` once, mapping `submit-validate` to `validate` with
   `alsoApprove: true`, `submit-publish` to `validate` with `alsoApprove` and `alsoPublish`,
   `submit-reject` to `return` with no assignees (the submitter is emailed), and `submit-return` to
   `return` with the kept assignee ids (only they are emailed).

On success it MUST respond `200` with `{ ok: true, action }`, where `action` is the posted action
name. An expected failure MUST be returned, not thrown, as `{ ok: false, messageKey }` with the
error's HTTP status, so the page can toast it without its error boundary replacing the page:

| Failure                                                                                                             | Status | `messageKey`                              |
| ------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------- |
| Role may not review (`AuthorizationError`)                                                                          | 403    | `workflow_actions.errors.forbidden`       |
| Event missing or in another tenant; no workflow instance (`NotFoundError`)                                          | 404    | `workflow_actions.errors.not_found`       |
| Status does not allow the action, or another user changed it first (`ConflictError`, `ConcurrentModificationError`) | 409    | `workflow_actions.errors.status_changed`  |
| Unknown action, empty or over-long comment, no valid assignee (`ValidationError`)                                   | 422    | `workflow_actions.errors.invalid_request` |
| A body that is not form data (`request.formData()` fails), checked before the `try`                                 | 400    | `workflow_actions.errors.invalid_request` |

Any other error (including a corrupt workflow instance) MUST go through
`throwHazardousEventLoaderError`, which logs it once. The response body MUST NOT echo the
event id, user ids or the comment.

#### Scenario: A data-validator validates a submitted event

- **GIVEN** a `SUBMITTED` event in tenant A submitted by user S, and a data-validator of tenant A
- **WHEN** the action receives `action=submit-validate`
- **THEN** it SHALL respond `200` with `{ ok: true, action: "submit-validate" }`
- **AND** the event's workflow status SHALL be `APPROVED`, with S still the submitter
- **AND** S SHALL be the only user emailed, with the "validated" email

#### Scenario: An admin validates and publishes a submitted event

- **WHEN** an admin posts `action=submit-publish` for a `SUBMITTED` event
- **THEN** the workflow status SHALL be `PUBLISHED` after one status write
- **AND** the submitter SHALL receive exactly one email, the "published" email

#### Scenario: A reviewer returns a submitted event to its submitter

- **WHEN** a data-validator posts `action=submit-reject` and `rejection-comments=Fix the dates` for
  a `SUBMITTED` event submitted by S
- **THEN** the workflow status SHALL be `REVISION_REQUESTED`
- **AND** S SHALL receive the needs-revision email containing "Fix the dates", and no one else
  SHALL be emailed

#### Scenario: A reviewer returns a published event to picked users

- **GIVEN** a `PUBLISHED` event in tenant A and tenant A's verified data-collector C
- **WHEN** an admin posts `action=submit-return`, `rejection-comments=Wrong area`,
  `assignedToUserIds=<C's id>`
- **THEN** the workflow status SHALL be `REVISION_REQUESTED` with null validated, approved and
  published attribution
- **AND** C SHALL receive the returned-record email naming the admin as "Returned by", and the
  submitter SHALL NOT be emailed
- **AND** the event SHALL then be editable through the he-preview edit route

#### Scenario: A reviewer returns an approved event

- **WHEN** a data-validator posts `action=submit-return` with a comment and one valid assignee for
  an `APPROVED` event
- **THEN** the workflow status SHALL be `REVISION_REQUESTED`

#### Scenario: A data-collector cannot run a reviewer action

- **WHEN** a data-collector posts any of the four actions, with otherwise valid fields, for an
  event in a status that allows it
- **THEN** the action SHALL respond `403` with `messageKey: "workflow_actions.errors.forbidden"`
- **AND** the workflow status SHALL be unchanged, and no email or audit row SHALL be written

#### Scenario: A data-viewer cannot run a reviewer action

- **WHEN** a data-viewer posts `action=submit-validate`
- **THEN** the action SHALL respond `403`, and nothing SHALL change

#### Scenario: An action the status does not allow is refused

- **WHEN** a data-validator posts `action=submit-validate` for an `APPROVED` event, or
  `action=submit-return` for a `DRAFT` event
- **THEN** the action SHALL respond `409` with `messageKey: "workflow_actions.errors.status_changed"`
- **AND** the workflow status SHALL be unchanged and no email sent

#### Scenario: Another tenant's event is not found and not changed

- **GIVEN** a `SUBMITTED` event in tenant B
- **WHEN** an admin whose session tenant is A posts `action=submit-validate` for that event's id
- **THEN** the action SHALL respond `404` with `messageKey: "workflow_actions.errors.not_found"`
- **AND** tenant B's event SHALL still be `SUBMITTED`, and no email or audit row SHALL be written

#### Scenario: An empty comment is refused before any status change

- **WHEN** a data-validator posts `action=submit-reject` with `rejection-comments` blank
- **THEN** the action SHALL respond `422` with `messageKey: "workflow_actions.errors.invalid_request"`
- **AND** the workflow status SHALL still be `SUBMITTED`

#### Scenario: Tampered assignee ids are filtered to the tenant's assignee list

- **GIVEN** an `APPROVED` event in tenant A, tenant A's verified data-collector C, tenant A's
  data-viewer V, and tenant B's validator X
- **WHEN** an admin posts `action=submit-return` with a comment and
  `assignedToUserIds=<C>,<V>,<X>,not-a-user`
- **THEN** the status SHALL become `REVISION_REQUESTED` and only C SHALL be emailed

#### Scenario: A return with no valid assignee is refused

- **WHEN** an admin posts `action=submit-return` with a comment and `assignedToUserIds` empty, or
  holding only ids outside the tenant's assignee list
- **THEN** the action SHALL respond `422` with `messageKey: "workflow_actions.errors.invalid_request"`
- **AND** the workflow status SHALL be unchanged

#### Scenario: A body that is not form data is refused with 400

- **WHEN** an admin posts a JSON body (`Content-Type: application/json`) to the action
- **THEN** the action SHALL respond `400` with `messageKey: "workflow_actions.errors.invalid_request"`
- **AND** nothing SHALL change

#### Scenario: An unknown action is refused

- **WHEN** an admin posts `action=direct-publish` (or any value outside the four)
- **THEN** the action SHALL respond `422` and nothing SHALL change

#### Scenario: Two reviewers act on the same submitted event at the same time

- **GIVEN** a `SUBMITTED` event and two reviewers who both loaded it as `SUBMITTED`
- **WHEN** one posts `action=submit-validate` and the other `action=submit-publish`, both
  requests in flight before either completes
- **THEN** exactly one request SHALL respond `200` and the other `409` with
  `messageKey: "workflow_actions.errors.status_changed"`, whichever order the two use cases read
  and write in (a shared stale read loses on the optimistic `updatedAt` check; a read after the
  winner's commit finds `APPROVED` or `PUBLISHED`, which `validate` does not accept)
- **AND** the final status SHALL be the winner's target status, exactly one email SHALL be sent
  and exactly one workflow audit row written

#### Scenario: An unauthenticated request is redirected

- **WHEN** the action receives a POST with no session
- **THEN** it SHALL redirect to login, as the loader does, and nothing SHALL change
