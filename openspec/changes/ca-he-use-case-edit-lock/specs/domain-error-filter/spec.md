## ADDED Requirements

### Requirement: DomainErrorFilter logs a DomainError only when its status hint is 500 or above

For a `DomainError` whose `statusHint` is 500 or above, `DomainErrorFilter` SHALL log exactly one
`error` line through the application logger, with the error under `err` and the same `traceId` as the
response body. It SHALL NOT log a `DomainError` with a lower status hint. Its handling of every other
exception is unchanged.

#### Scenario: A 500 DomainError is logged once

- **WHEN** a controller throws `WorkflowInstanceCorruptedError` with a `cause`
- **THEN** exactly one line is logged, at `error`, with the cause's message and the body's `traceId`
- **AND** the body contains no `details`, no entity id and no cause text

#### Scenario: A 4xx DomainError is not logged

- **WHEN** a controller throws a `DomainError` with status hint 403, 404, 409 or 422
- **THEN** the filter logs nothing

#### Scenario: Concurrent 500 errors keep their own trace ids

- **WHEN** two requests throw `WorkflowInstanceCorruptedError` at the same time
- **THEN** two lines are logged, and each line's `traceId` equals its own response's
