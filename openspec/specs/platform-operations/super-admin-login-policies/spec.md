# super-admin-login-policies Specification

## Purpose

Defines pure domain policies and value objects governing Super Admin login entry: post-login redirect boundary enforcement (`SafeRedirectPath`), authentication mode capabilities (`AuthCapabilities`), and non-secret system readiness evaluation (`SystemReadinessReport`).

## Requirements

### Requirement: SafeRedirectPath restricts post-login redirects strictly to /:lang/admin/<subpath>

`SafeRedirectPath.resolve(lang, rawRedirectTo)` in `app/domains/platform-operations/domain/SafeRedirectPath.ts` SHALL validate `lang` via `assertNonEmptyString` and safe single-segment syntax, accept only same-language `/:lang/admin/<subpath>` paths that cannot cause open redirects or auth loops, and otherwise fall back to `/${lang}/admin/country-accounts`.

#### Scenario: Valid Super Admin subpath with query string and hash is preserved

- **WHEN** `SafeRedirectPath.resolve('en', '/en/admin/fictitious-country-mgmt?page=2&sort=asc#list')` is called
- **THEN** `path.value` SHALL equal `'/en/admin/fictitious-country-mgmt?page=2&sort=asc#list'`
- **AND** `path.isFallback` SHALL be `false`
- **AND** `path.toString()` SHALL equal `path.value`
- **AND** `path.equals(SafeRedirectPath.resolve('en', '/en/admin/fictitious-country-mgmt?page=2&sort=asc#list'))` SHALL be `true`

#### Scenario: Missing, empty, or bare /:lang/admin redirect falls back to country-accounts

- **WHEN** `SafeRedirectPath.resolve('fr', input)` is called with `null`, `undefined`, `''`, `'   '`, `'/fr/admin'`, or `'/fr/admin/'`
- **THEN** `path.value` SHALL equal `'/fr/admin/country-accounts'`
- **AND** `path.isFallback` SHALL be `true`

#### Scenario: Open-redirect, backslash, scheme, control-character, interior-slash, and traversal vectors fall back

- **WHEN** `SafeRedirectPath.resolve('en', input)` is called with `'https://evil.com'`, `'http://evil.com/en/admin/country-accounts'`, `'javascript:alert(1)'`, `'//evil.com/en/admin/country-accounts'`, `'/\\evil.com'`, `'/en/admin/foo\\bar'`, `'/en/admin/foo%5cbar'`, `'/en/admin/country-accounts\r\nX-Test:1'`, `'/en/admin/country-accounts%09'`, `'/en/admin/country-accounts%0a'`, `'/en//admin/country-accounts'`, `'/en/admin/../user/login'`, `'/en/admin/%2e%2e/user/login'`, `'/en/admin/%252e%252e/user/login'`, `'/en/admin/foo%2fbar'`, `'/en/admin/%ZZ'`, or `' /en/admin/country-accounts'`
- **THEN** `path.value` SHALL equal `'/en/admin/country-accounts'`
- **AND** `path.isFallback` SHALL be `true`

#### Scenario: Non-admin routes and cross-language prefixes fall back

- **WHEN** `SafeRedirectPath.resolve('en', input)` is called with `'/en/hazardous-event'`, `'/en/user/login'`, `'/fr/admin/country-accounts'`, or `'/notalang/admin/country-accounts'`
- **THEN** `path.value` SHALL equal `'/en/admin/country-accounts'`
- **AND** `path.isFallback` SHALL be `true`

#### Scenario: Redirect-loop paths fall back to country-accounts

- **WHEN** `SafeRedirectPath.resolve('en', input)` is called with `'/en/admin/login'`, `'/en/admin/LOGIN?redirectTo=/en/admin/country-accounts'`, `'/en/admin/login/extra'`, `'/en/admin/logout'`, `'/en/admin/login-preview'`, `'/en/admin/%6cogin'`, or `'/en/admin/%256cogin'`
- **THEN** `path.value` SHALL equal `'/en/admin/country-accounts'`
- **AND** `path.isFallback` SHALL be `true`

#### Scenario: Invalid or unsafe lang argument throws ValidationError

- **WHEN** `SafeRedirectPath.resolve(lang, '/en/admin/country-accounts')` is called with `''`, `'   '`, `'EN'`, `'../evil'`, `'en/admin'`, or `'en?x=1'`
- **THEN** it SHALL throw `ValidationError` naming `'lang'`
- **AND** debug language tags such as `'en-debug'` SHALL be accepted and default to `'/en-debug/admin/country-accounts'`

### Requirement: AuthCapabilities models supported authentication modes and invariants

`AuthCapabilities` in `app/domains/platform-operations/domain/AuthCapabilities.ts` SHALL model `form` and `sso_azure_b2c` authentication methods via `create()`, `fromMethods()`, and strict `parseConfig()` without silent fallback, throwing `ValidationError` from `assertAtLeastOneSupported()` and `AuthorizationError` from `assertFormAuthSupported()`.

#### Scenario: create and fromMethods expose exact capability flags

- **WHEN** `AuthCapabilities.fromMethods(['form', 'sso_azure_b2c'])` is called
- **THEN** `caps.isFormAuthSupported` SHALL be `true`, `caps.isSsoAzureB2CSupported` SHALL be `true`, and `caps.hasAnySupported` SHALL be `true`
- **AND** `AuthCapabilities.create({ formEnabled: false, ssoAzureB2CEnabled: false }).hasAnySupported` SHALL be `false`
- **AND** `AuthCapabilities.fromMethods` with an unknown method or `AuthCapabilities.create` with a non-boolean flag SHALL throw `ValidationError`

#### Scenario: parseConfig parses comma-separated strings strictly without silent fallback

- **WHEN** `AuthCapabilities.parseConfig(' form , sso_azure_b2c ')` is called
- **THEN** `capabilities.isFormAuthSupported` SHALL be `true`, `capabilities.isSsoAzureB2CSupported` SHALL be `true`, `invalidEntries` SHALL equal `[]`, and `wasEmpty` SHALL be `false`
- **AND** `parseConfig('')`, `parseConfig(undefined)`, and `parseConfig(' , ')` SHALL produce `hasAnySupported === false`, `invalidEntries === []`, and `wasEmpty === true`
- **AND** `parseConfig('form, bogus, bogus')` SHALL enable `form` only, deduplicate `invalidEntries` to `['bogus']`, and set `wasEmpty` to `false`
- **AND** `parseConfig('bogus, unknown')` SHALL produce `hasAnySupported === false`, `invalidEntries` equal to `['bogus', 'unknown']`, and `wasEmpty === false`

#### Scenario: assertAtLeastOneSupported and assertFormAuthSupported enforce mode invariants

- **WHEN** `assertAtLeastOneSupported()` is called on `AuthCapabilities.create({ formEnabled: false, ssoAzureB2CEnabled: false })`
- **THEN** it SHALL throw `ValidationError`
- **AND** when `assertFormAuthSupported()` is called on `AuthCapabilities.fromMethods(['sso_azure_b2c'])`
- **THEN** it SHALL throw `AuthorizationError`
- **AND** neither assertion SHALL throw when its required capability is enabled

### Requirement: SystemReadinessReport evaluates Super Admin login configuration without leaking secrets

`SystemReadinessReport.evaluate(snapshot)` in `app/domains/platform-operations/domain/SystemReadinessReport.ts` SHALL evaluate a typed `SystemConfigSnapshot` for all required and conditional Super Admin login configuration checks and return immutable `isReady` and `issues` without storing or exposing any raw secret or environment variable value.

#### Scenario: Complete valid file-transport form configuration reports ready

- **WHEN** `SystemReadinessReport.evaluate(snapshot)` is called with a `postgresql://` `databaseUrl`, non-empty `sessionSecret`, `emailTransport: 'file'`, valid `emailFrom`, `authenticationSupported: 'form'`, and valid `http://` or `https://` `publicUrl`
- **THEN** `report.isReady` SHALL be `true`
- **AND** `report.hasErrors` SHALL be `false`
- **AND** `report.issues` SHALL equal `[]`

#### Scenario: Missing or non-PostgreSQL DATABASE_URL is reported

- **WHEN** `databaseUrl` is missing/blank or starts with `'mysql://'` instead of `'postgresql://'`
- **THEN** `report.isReady` SHALL be `false`
- **AND** `report.issues` SHALL include an issue for variable `'DATABASE_URL'` with code `'DATABASE_URL_MISSING'` or `'DATABASE_URL_INVALID'` respectively

#### Scenario: Missing SESSION_SECRET or default secret in production is reported

- **WHEN** `sessionSecret` is missing/blank
- **THEN** `report.issues` SHALL include `{ variable: 'SESSION_SECRET', code: 'SESSION_SECRET_MISSING' }`
- **AND** when `nodeEnv === 'production'` and `sessionSecret === 'not-random-dev-secret'`, `report.issues` SHALL include `{ variable: 'SESSION_SECRET', code: 'SESSION_SECRET_DEFAULT_IN_PRODUCTION' }`
- **AND** when `nodeEnv === 'development'` and `sessionSecret === 'not-random-dev-secret'`, no `SESSION_SECRET` issue SHALL be reported

#### Scenario: EMAIL_TRANSPORT and conditional SMTP settings are validated

- **WHEN** `emailTransport` is missing/blank
- **THEN** `report.issues` SHALL include `{ variable: 'EMAIL_TRANSPORT', code: 'EMAIL_TRANSPORT_MISSING' }`
- **AND** when trimmed `emailTransport` is neither `'file'` nor `'smtp'` (e.g. `'sendgrid'`), `report.issues` SHALL include `{ variable: 'EMAIL_TRANSPORT', code: 'EMAIL_TRANSPORT_INVALID' }`
- **AND** when trimmed `emailTransport === 'smtp'`, each missing or blank `smtpHost`, `smtpPort`, `smtpUser`, and `smtpPass` SHALL add its corresponding `SMTP_*_MISSING` issue
- **AND** when trimmed `emailTransport === 'file'`, absent SMTP settings SHALL NOT add any issue

#### Scenario: EMAIL_FROM validates missing and malformed addresses while preserving display-name format

- **WHEN** `emailFrom` is missing/blank or contains control characters or an invalid email address (such as `'@.'`, `'foo.bar@'`, `'a..b@example.org'`, `'admin@exa_mple.org'`, `'"Dr. Ops" <admin@localhost>'`, or `'a@b.org\r\nBcc:evil@evil.com'`)
- **THEN** `report.issues` SHALL include `EMAIL_FROM_MISSING` or `EMAIL_FROM_INVALID` respectively
- **AND** both `'noreply@example.org'` and `'"Example (from example.env file)" <no-reply@example.com>'` SHALL be accepted without error

#### Scenario: AUTHENTICATION_SUPPORTED and conditional Azure B2C SSO settings are validated

- **WHEN** `authenticationSupported` is missing/blank or contains zero valid auth methods (e.g. `'invalid_provider'`)
- **THEN** `report.issues` SHALL include `AUTHENTICATION_SUPPORTED_MISSING` or `AUTHENTICATION_SUPPORTED_INVALID` respectively
- **AND** when `authenticationSupported` enables `'sso_azure_b2c'`, each missing or blank `ssoAzureB2CTenant`, `ssoAzureB2CClientId`, `ssoAzureB2CClientSecret`, `ssoAzureB2CUserflowLogin`, and `ssoAzureB2CUserflowLoginRedirectUrl` SHALL add its corresponding `SSO_AZURE_B2C_*_MISSING` issue
- **AND** when `'sso_azure_b2c'` is not enabled, absent SSO settings SHALL NOT add any issue

#### Scenario: PUBLIC_URL rejects missing, non-HTTP(S) schemes, empty hosts, backslashes, control chars, and invalid DNS hostnames

- **WHEN** `publicUrl` is missing/blank
- **THEN** `report.issues` SHALL include `{ variable: 'PUBLIC_URL', code: 'PUBLIC_URL_MISSING' }`
- **AND** when `publicUrl` uses a non-HTTP(S) scheme (`'ftp://invalid.example.org'`, `'ftp:21'`, `'javascript:alert(1)'`, `'javascript:3000'`), embedded credentials/userinfo (`'https://user:password@example.org'`, `'https://@example.org'`), query or fragment (`'https://example.org?foo=bar'`, `'https://example.org#section'`), empty host (`'https:///path'`), leading slashes (`'/just/a/path'`, `'//evil.com'`), backslashes (`'https://\\evil.com'`), control chars (`'https://example.org/a\u0000b'`), or invalid DNS hostname labels (`'https://-example.org'`, `'https://example_.org'`, dot-only, or labels over 63 chars / hostnames over 253 chars), `report.issues` SHALL include `{ variable: 'PUBLIC_URL', code: 'PUBLIC_URL_INVALID' }`
- **AND** `'http://localhost:3000'`, `'http://127.0.0.1:3000'`, `'127.0.0.1:3000'`, `'https://delta.example.org'`, `'http://[::1]:3000'`, `'[::1]:3000'`, `'delta.example.org:8443/app'`, and bare hostnames such as `'delta.example.org'` SHALL be accepted without error

#### Scenario: Readiness issues never leak secret or raw environment values

- **WHEN** `SystemReadinessReport.evaluate(snapshot)` produces issues for a snapshot containing distinctive secret strings in `databaseUrl`, `sessionSecret`, `smtpPass`, and `ssoAzureB2CClientSecret`
- **THEN** `JSON.stringify(report.issues)` SHALL NOT contain any of those secret values
- **AND** mutating the returned `report.issues` array or any issue object inside it SHALL NOT affect subsequent reads on `report`

### Requirement: Super Admin login policy modules have zero framework or environment dependencies

`SafeRedirectPath.ts`, `AuthCapabilities.ts`, and `SystemReadinessReport.ts` SHALL NOT import any module from `drizzle-orm`, `@nestjs`, `react-router`, `express`, `~/backend.server`, `~/utils`, or read `process.env`.

#### Scenario: Static import and process.env check on login policy modules

- **WHEN** `SafeRedirectPath.ts`, `AuthCapabilities.ts`, and `SystemReadinessReport.ts` are inspected
- **THEN** zero forbidden framework/utility imports and zero references to `process.env` SHALL be present
