# Proposal

## Why

Phase 1a (`#945`) established the `app/domains/platform-operations/` bounded-context scaffold and shared HTTP 401 `AuthenticationError`. Before Phase 2a ports/DTOs and Phase 2b use cases can be authored, the Super Admin login domain invariants — currently scattered across legacy `app/routes/$lang+/admin+/login.tsx`, `app/utils/config.ts`, `app/backend.server/models/user/auth.ts`, and `app/db/queries/superAdminUsers.ts` — must be encapsulated in pure, framework-free domain models under `app/domains/platform-operations/domain/`.

## What Changes

- Add `EmailAddress` immutable value object in `app/domains/platform-operations/domain/EmailAddress.ts` (reusing `assertNonEmptyString` from `~/domains/shared/domain/assertNonEmptyString`, trimming/lowercasing, enforcing 254-char DB limit and email syntax) with co-located unit tests.
- Add `SuperAdmin` aggregate entity (`create()` and `rehydrate()`) in `app/domains/platform-operations/domain/SuperAdmin.ts` modeling `super_admin_users` with zero `countryAccountsId` (ADR-010), reusing `assertNonEmptyString` and `EmailAddress`, enforcing single-record DB column invariants (`NOT NULL`, `varchar(150)` names, `varchar(100)` password hash), with co-located unit tests.
- Add `SafeRedirectPath` value object in `app/domains/platform-operations/domain/SafeRedirectPath.ts` strictly enforcing the `/:lang/admin/<subpath>` Super Admin redirect boundary (reusing `assertNonEmptyString` for `lang`, rejecting `//`, `\`, schemes, control characters, path traversal, non-admin routes, and `/admin/login`, `/admin/logout`, `/admin/login-preview` loops, defaulting to `/${lang}/admin/country-accounts`) with co-located unit tests.
- Add `AuthCapabilities` value object in `app/domains/platform-operations/domain/AuthCapabilities.ts` modeling `form` and `sso_azure_b2c` authentication methods, strict config parsing (`parseConfig`), and `assertAtLeastOneSupported()` / `assertFormAuthSupported()` invariants with co-located unit tests.
- Add `SystemReadinessReport` evaluator (`evaluate(snapshot)`) in `app/domains/platform-operations/domain/SystemReadinessReport.ts` replacing legacy `validateRequiredEnvVars()` + `configIsPublicUrlValid()` with a pure domain function over a typed `SystemConfigSnapshot` that fixes the `ftp://` `PUBLIC_URL` quirk and never stores or exposes secret values, with co-located unit tests.

### Files Expected to Change

- `app/domains/platform-operations/domain/EmailAddress.ts` — Pure value object for normalized, validated Super Admin email addresses (`<= 254` chars).
- `app/domains/platform-operations/domain/EmailAddress.test.ts` — Unit tests for `EmailAddress` normalization, validation, equality, and edge cases.
- `app/domains/platform-operations/domain/SuperAdmin.ts` — Pure `SuperAdmin` entity (`create()` / `rehydrate()`, `SuperAdminProps`) with zero tenant scope and `super_admin_users` single-record invariants.
- `app/domains/platform-operations/domain/SuperAdmin.test.ts` — Unit tests for `SuperAdmin` factories, defensive copying, immutability, and DB constraint checks.
- `app/domains/platform-operations/domain/SafeRedirectPath.ts` — Pure value object enforcing the `/:lang/admin/<subpath>` redirect boundary and loop prevention.
- `app/domains/platform-operations/domain/SafeRedirectPath.test.ts` — Unit tests for valid admin paths, query/hash preservation, open-redirect vectors, traversal, and loop rejection.
- `app/domains/platform-operations/domain/AuthCapabilities.ts` — Pure value object for `form` / `sso_azure_b2c` auth methods, strict parsing, and capability assertions.
- `app/domains/platform-operations/domain/AuthCapabilities.test.ts` — Unit tests for `AuthCapabilities.create()`, `fromMethods()`, `parseConfig()`, and assertion invariants.
- `app/domains/platform-operations/domain/SystemReadinessReport.ts` — Pure evaluator over `SystemConfigSnapshot` reporting structured non-secret readiness issues.
- `app/domains/platform-operations/domain/SystemReadinessReport.test.ts` — Unit tests covering all required/conditional environment checks, `PUBLIC_URL` scheme validation, and non-secret reporting guarantees.
- `tests/helpers/expectDomainError.ts` — Shared single-invocation domain error assertion helper reused across domain unit test suites.

## Capabilities

### New Capabilities

- `platform-operations/super-admin-entity`: Pure `SuperAdmin` domain entity (`create()`, `rehydrate()`) and `EmailAddress` value object enforcing `super_admin_users` single-record invariants with explicit non-tenant global operator scope (ADR-010).
- `platform-operations/super-admin-login-policies`: Pure Super Admin login domain policies and value objects — `SafeRedirectPath` (`/:lang/admin/<subpath>` redirect boundary and loop prevention), `AuthCapabilities` (`form` / `sso_azure_b2c` modes and invariants), and `SystemReadinessReport` (pure readiness evaluation over `SystemConfigSnapshot` with zero secret exposure).

### Modified Capabilities

<!-- None: purely additive domain layer in app/domains/platform-operations/domain/; existing routes, legacy utils, and shared specs remain unchanged until Phases 2–4. -->

## Impact

- **Database migration required:** No. Zero Drizzle schema or migration changes (`super_admin_users` stays unchanged).
- **Test approach:** Pure Vitest unit tests co-located under `app/domains/platform-operations/domain/*.test.ts` (Vitest node tier, zero DB/HTTP/env dependencies), plus **Stryker mutation testing** (`test-quality-auditor`) scoped to `app/domains/platform-operations/domain/*.ts`, plus full PGlite regression via `yarn test:run2`. No real DB (`test:run3`), DOM, or E2E tests required for this pure domain step.
- **Security-sensitive callout:** Yes — defines the core platform-operator identity entity (`SuperAdmin` / `EmailAddress`, zero tenant scope), the open-redirect / cross-surface boundary (`SafeRedirectPath`, restricting redirects strictly to `/:lang/admin/<subpath>`), authentication mode gating (`AuthCapabilities`), and non-secret system readiness diagnostics (`SystemReadinessReport`, which MUST never echo secret values in any issue field).
- **UI classification:** `non-visual`. Zero UI presentation or interaction changes; no feature prototype approval gate applies before `/openspec-apply-change`.
- **Branch & target:** Branch `feature/ca-po-login-domain`, PR targets consolidation branch `feature/926-super-admin-login-refactoring` (part of `#926` / `#928`).
- **References:** `_docs/decisions/ADR-003-error-handling-architecture.md`, `_docs/decisions/ADR-009-clean-architecture-module-structure.md`, `_docs/decisions/ADR-010-platform-operations-bounded-context.md`, `_docs/refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md`, `app/drizzle/schema/superAdminUsersTable.ts`, `app/domains/shared/domain/assertNonEmptyString.ts`.
