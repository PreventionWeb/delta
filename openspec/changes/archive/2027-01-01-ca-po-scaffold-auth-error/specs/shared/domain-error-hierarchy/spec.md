## ADDED Requirements

### Requirement: AuthenticationError

`AuthenticationError` SHALL extend `DomainError` with `code = 'UNAUTHENTICATED'` and `statusHint = 401`. It SHALL accept the standard `DomainError` constructor arguments (`message`, optional `context`, optional `i18nKey`, optional `ErrorOptions`).

#### Scenario: Correct code, statusHint, message, and name

- **WHEN** `new AuthenticationError('Invalid credentials')` is constructed
- **THEN** `err.code` SHALL equal `'UNAUTHENTICATED'`
- **AND** `err.statusHint` SHALL equal `401`
- **AND** `err.message` SHALL equal `'Invalid credentials'`
- **AND** `err.name` SHALL equal `'AuthenticationError'`

#### Scenario: instanceof checks hold for base and subclass

- **WHEN** `new AuthenticationError('Invalid credentials')` is constructed
- **THEN** `err instanceof DomainError` SHALL be `true`
- **AND** `err instanceof Error` SHALL be `true`
- **AND** `err instanceof AuthenticationError` SHALL be `true`

#### Scenario: Optional context, i18nKey, and cause preserved when provided

- **WHEN** `new AuthenticationError('Invalid credentials', { reason: 'mismatch' }, 'super_admin_login.invalid_credentials', { cause: original })` is constructed
- **THEN** `err.context` SHALL deep-equal `{ reason: 'mismatch' }`
- **AND** `err.i18nKey` SHALL equal `'super_admin_login.invalid_credentials'`
- **AND** `err.cause` SHALL be `original`

#### Scenario: Optional fields absent by default

- **WHEN** `new AuthenticationError('Invalid credentials')` is constructed without optional arguments
- **THEN** `err.context` SHALL be `undefined`
- **AND** `err.i18nKey` SHALL be `undefined`
- **AND** `err` MUST NOT have an own `cause` property

#### Scenario: toErrorResponseDetails omits details for AuthenticationError even with field in context

- **WHEN** `toErrorResponseDetails(new AuthenticationError('Invalid credentials', { field: 'email', reason: 'bad_password' }))` is called
- **THEN** it SHALL return `undefined` so no `context` key (including `field`) reaches clients

## MODIFIED Requirements

### Requirement: Barrel export

The module `app/shared/errors/index.ts` SHALL re-export `DomainError`, `NotFoundError`, `ValidationError`, `AuthorizationError`, `AuthenticationError`, `ConflictError`, and `ConcurrentModificationError` so consumers import from `~/shared/errors` in one statement.

#### Scenario: All five names importable from the barrel

- **WHEN** a consumer imports `{ DomainError, NotFoundError, ValidationError, AuthorizationError, ConflictError }` from `~/shared/errors`
- **THEN** all five names SHALL resolve to the correct classes without TypeScript errors

#### Scenario: Barrel import preserves instanceof relationship

- **WHEN** an instance is created via a class imported from the barrel
- **THEN** `err instanceof DomainError` SHALL be `true` when tested with `DomainError` also imported from the same barrel

#### Scenario: AuthenticationError and ConcurrentModificationError importable from the barrel

- **WHEN** a consumer imports `{ AuthenticationError, ConcurrentModificationError }` from `~/shared/errors`
- **THEN** both names SHALL resolve to the correct classes without TypeScript errors

#### Scenario: Barrel import preserves instanceof relationship for AuthenticationError

- **WHEN** an `AuthenticationError` instance is created via the class imported from `~/shared/errors`
- **THEN** `err instanceof DomainError` SHALL be `true` when tested against `DomainError` imported from the same barrel
