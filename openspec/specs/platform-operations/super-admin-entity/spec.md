# super-admin-entity Specification

## Purpose

Models the global platform `SuperAdmin` aggregate entity and its `EmailAddress` value object as framework-free domain types enforcing `super_admin_users` single-record invariants with explicit non-tenant scope (ADR-010).

## Requirements

### Requirement: EmailAddress normalizes and validates Super Admin email addresses

`EmailAddress` in `app/domains/platform-operations/domain/EmailAddress.ts` SHALL be constructed only via `EmailAddress.create(raw)`. It SHALL reuse `assertNonEmptyString`, trim whitespace, normalize to lowercase, reject values exceeding 254 characters, and reject malformed email syntax or ASCII control characters with `ValidationError`.

#### Scenario: Valid email is trimmed and lowercased

- **WHEN** `EmailAddress.create('  Admin.Ops+1@Sub.UN.ORG  ')` is called
- **THEN** `email.value` SHALL equal `'admin.ops+1@sub.un.org'`
- **AND** `email.toString()` SHALL equal `'admin.ops+1@sub.un.org'`
- **AND** `email.equals(EmailAddress.create('admin.ops+1@sub.un.org'))` SHALL be `true`
- **AND** `email.equals(EmailAddress.create('other@un.org'))` SHALL be `false`

#### Scenario: Empty, whitespace-only, or non-string email is rejected

- **WHEN** `EmailAddress.create(input)` is called with `''`, `'   '`, `null`, `undefined`, or `42`
- **THEN** it SHALL throw `ValidationError` with message `'email must not be empty'`

#### Scenario: Email longer than 254 characters is rejected

- **WHEN** `EmailAddress.create(input)` is called with a syntactically valid email whose trimmed length is `255` characters
- **THEN** it SHALL throw `ValidationError` naming `'email'` with `context.field === 'email'`
- **AND** an email of length `254` characters SHALL be accepted

#### Scenario: Malformed email or control characters are rejected

- **WHEN** `EmailAddress.create(input)` is called with `'not-an-email'`, `'@example.org'`, `'user@'`, `'a..b@example.org'`, `'.admin@example.org'`, `'admin.@example.org'`, `'user@localhost'`, `'user@.example.org'`, `'user@example..org'`, `'user@example.org.'`, `'admin@exa_mple.org'`, `'admin@example!.org'`, `'admin@-example.org'`, `'a b@example.org'`, `'a@@example.org'`, or `'user@example.org\n'`
- **THEN** it SHALL throw `ValidationError` with `context.field === 'email'`

### Requirement: SuperAdmin is constructed only via create or rehydrate with non-tenant invariants

`SuperAdmin` in `app/domains/platform-operations/domain/SuperAdmin.ts` SHALL be constructed only via `SuperAdmin.create(props)` or `SuperAdmin.rehydrate(props)`. It SHALL expose `id`, `email`, `passwordHash`, `firstName`, and `lastName`, carry zero tenant (`countryAccountsId`) field, and enforce `super_admin_users` single-record invariants.

#### Scenario: SuperAdmin.create succeeds with valid props and normalizes blank optional names

- **WHEN** `SuperAdmin.create({ id: 'sa-1', email: EmailAddress.create('ops@un.org'), passwordHash: '$2b$10$hashvalue', firstName: '  Ada  ', lastName: '   ' })` is called
- **THEN** `admin.id` SHALL equal `'sa-1'`
- **AND** `admin.email.value` SHALL equal `'ops@un.org'`
- **AND** `admin.passwordHash` SHALL equal `'$2b$10$hashvalue'`
- **AND** `admin.firstName` SHALL equal `'Ada'`
- **AND** `admin.lastName` SHALL be `null`
- **AND** `'countryAccountsId' in admin` SHALL be `false`

#### Scenario: SuperAdmin.create rejects blank or non-string id or passwordHash

- **WHEN** `SuperAdmin.create(props)` is called with `id` or `passwordHash` equal to `''`, `'   '`, `null`, `undefined`, or `42`
- **THEN** it SHALL throw `ValidationError` with message `'<field> must not be empty'`

#### Scenario: SuperAdmin.create rejects non-EmailAddress email

- **WHEN** `SuperAdmin.create(props)` is called with a raw string or `null` in `email` instead of an `EmailAddress` instance
- **THEN** it SHALL throw `ValidationError` naming `'email'`

#### Scenario: SuperAdmin.create enforces DB column type and length limits

- **WHEN** `SuperAdmin.create(props)` is called with `passwordHash` longer than `100` characters, `firstName` or `lastName` longer than `150` characters after trimming, or a non-string non-null `firstName`/`lastName`
- **THEN** it SHALL throw `ValidationError` naming the offending field
- **AND** values at exact boundary lengths (`100` for `passwordHash`, `150` for `firstName` and `lastName`) SHALL be accepted

#### Scenario: SuperAdmin.rehydrate loads legacy stored rows with structural checks only

- **WHEN** `SuperAdmin.rehydrate(props)` is called with valid `id`, `EmailAddress`, `passwordHash` (including a legacy hash exceeding 100 chars), and `string | null` names (including legacy names exceeding 150 chars or blank strings normalized to `null`)
- **THEN** it SHALL return a `SuperAdmin` exposing those values without applying `create()` length limits
- **AND** it SHALL still reject blank/non-string `id` or `passwordHash`, non-`EmailAddress` `email`, or non-string/non-null `firstName`/`lastName` with `ValidationError`

#### Scenario: SuperAdmin copies fields by name and resists caller mutation

- **WHEN** `SuperAdmin.create(props)` or `SuperAdmin.rehydrate(props)` is called with an object carrying extra unknown properties and the caller later mutates the input object
- **THEN** extra properties SHALL NOT exist on the constructed `SuperAdmin` or its serialized representation
- **AND** subsequent getter reads on the `SuperAdmin` SHALL remain unchanged

#### Scenario: SuperAdmin JSON serialization omits passwordHash

- **WHEN** `admin.toJSON()` or `JSON.stringify(admin)` is called on a `SuperAdmin`
- **THEN** the serialized object SHALL contain only `{ id, email, firstName, lastName }` with `email` as its string value
- **AND** `JSON.stringify(admin)` SHALL NOT contain `'passwordHash'` or the password hash value

### Requirement: Super Admin entity modules have zero framework or infrastructure dependencies

`EmailAddress.ts` and `SuperAdmin.ts` SHALL NOT import any module from `drizzle-orm`, `@nestjs`, `react-router`, `express`, `~/backend.server`, `~/utils`, or read `process.env`.

#### Scenario: Static import check on entity and email value object

- **WHEN** `EmailAddress.ts` and `SuperAdmin.ts` are inspected for imports
- **THEN** they SHALL import only from `~/shared/errors`, `~/domains/shared/domain/assertNonEmptyString`, and sibling files under `app/domains/platform-operations/domain/`
