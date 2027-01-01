## MODIFIED Requirements

### Requirement: DomainErrorFilter maps each DomainError subtype to the correct HTTP status code

`DomainErrorFilter` in `app/infrastructure/DomainErrorFilter.server.ts` SHALL be a NestJS
`ExceptionFilter` decorated with `@Catch()` (catch-all, not `@Catch(DomainError)`). When a
`DomainError` is thrown by a controller or its dependencies, the filter MUST write an HTTP
response with the status code equal to `err.statusHint` and the `ErrorResponse` body shape
defined in ADR-003. The filter MUST NOT re-throw the exception after writing the response.

#### Scenario: AuthenticationError maps to 401

- **GIVEN** a controller action throws `new AuthenticationError('Invalid credentials', { field: 'email', reason: 'bad_password' }, undefined, { cause: secretErr })`
- **WHEN** the HTTP request is processed by the NestJS HTTP app
- **THEN** the response status SHALL be 401
- **AND** the response body SHALL match `{ success: false, error: { code: "UNAUTHENTICATED", message: "Invalid credentials", traceId: <string>, timestamp: <iso8601> } }`
- **AND** the response body SHALL NOT contain an `error.details` field
- **AND** the response body SHALL NOT contain `email`, `bad_password`, or `secretErr`

#### Scenario: NotFoundError maps to 404

- **GIVEN** a controller action throws `new NotFoundError('Notice', 'abc-123')`
- **WHEN** the HTTP request is processed by the NestJS HTTP app
- **THEN** the response status SHALL be 404
- **AND** the response body SHALL match `{ success: false, error: { code: "NOT_FOUND", message: "Notice not found", traceId: <string>, timestamp: <iso8601> } }`

#### Scenario: ValidationError maps to 422

- **GIVEN** a controller action throws `new ValidationError('Title must not be empty')`
- **WHEN** the HTTP request is processed by the NestJS HTTP app
- **THEN** the response status SHALL be 422
- **AND** the response body SHALL match `{ success: false, error: { code: "VALIDATION_ERROR", message: "Title must not be empty", traceId: <string>, timestamp: <iso8601> } }`

#### Scenario: AuthorizationError maps to 403

- **GIVEN** a controller action throws `new AuthorizationError('Insufficient permissions')`
- **WHEN** the HTTP request is processed by the NestJS HTTP app
- **THEN** the response status SHALL be 403
- **AND** the response body SHALL match `{ success: false, error: { code: "FORBIDDEN", message: "Insufficient permissions", traceId: <string>, timestamp: <iso8601> } }`

#### Scenario: ConflictError maps to 409

- **GIVEN** a controller action throws `new ConflictError('Notice already exists')`
- **WHEN** the HTTP request is processed by the NestJS HTTP app
- **THEN** the response status SHALL be 409
- **AND** the response body SHALL match `{ success: false, error: { code: "CONFLICT", message: "Notice already exists", traceId: <string>, timestamp: <iso8601> } }`

#### Scenario: One catch-all filter intercepts both DomainErrors and unknown exceptions

- **GIVEN** `DomainErrorFilter` is decorated with `@Catch()` (catch-all, not `@Catch(DomainError)`)
- **WHEN** a controller throws either a `DomainError` subtype or an unknown exception
- **THEN** the filter intercepts both `DomainError` subtypes and unknown exceptions from a single filter

### Requirement: DomainErrorFilter logs a DomainError only when its status hint is 500 or above

For a `DomainError` whose `statusHint` is 500 or above, `DomainErrorFilter` SHALL log exactly one
`error` line through the application logger, with the error under `err` and the same `traceId` as the
response body. It SHALL NOT log a `DomainError` with a lower status hint. Its logging of every other
exception is unchanged.

#### Scenario: A 500 DomainError is logged once

- **WHEN** a controller throws `WorkflowInstanceCorruptedError` with a `cause`
- **THEN** exactly one line is logged, at `error`, with the cause's message and the body's `traceId`
- **AND** the body contains no `details`, no entity id and no cause text

#### Scenario: A 4xx DomainError is not logged

- **WHEN** a controller throws a `DomainError` with status hint 401, 403, 404, 409 or 422
- **THEN** the filter logs nothing

#### Scenario: Concurrent 500 errors keep their own trace ids

- **WHEN** two requests throw `WorkflowInstanceCorruptedError` at the same time
- **THEN** two lines are logged, and each line's `traceId` equals its own response's
