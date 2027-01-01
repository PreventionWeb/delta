# ADR-010: Platform Operations Bounded Context — Operator Isolation & Multi-Tenant Governance

## Status

Proposed

## Date

2026-12-19

## Context

DELTA distinguishes two fundamentally separate classes of authenticated actors:

1. **Tenant users** (`admin`, `data-validator`, `data-collector`, `data-viewer`) — stored in `userTable` and linked to one or more `countryAccountsTable` rows via `userCountryAccountsTable`. They authenticate at `/:lang/user/login`, maintain DB-backed sessions in `sessionTable` referenced by the `__session` cookie, and fall under [ADR-006](ADR-006-session-revocation-and-idp-trust.md) (account status and per-tenant IdP re-validation).
2. **Platform Super Admins** (`super_admin`) — stored in `superAdminUsersTable` with zero `countryAccountsId` scope. They authenticate exclusively at `/:lang/admin/login`, operate on platform-level routes (`/:lang/admin/country-accounts`, `/:lang/admin/fictitious-country-mgmt`, `/:lang/admin/logout`), and use a separate `__super_admin_session` cookie.

In the target blueprint ([`ARCHITECTURE.md`](../../ARCHITECTURE.md)), authentication and tenancy were sketched as a single "Identity & Tenancy" box. Putting global platform-operator flows inside the same bounded context as tenant-user identity creates concrete coupling and correctness risks already visible in the legacy code:

- **Ubiquitous-language collision**: `admin` is one of the four tenant-user roles, while `/admin/login` is exclusively for `super_admin`. Reusing unqualified `Admin*` names obscures which actor and security boundary a class serves.
- **Session-cookie bleed**: Legacy `app/routes/$lang+/admin+/login.tsx:280` calls `sessionCookie().getSession()` without `request.headers.get("Cookie")` and stores Super Admin form CSRF tokens in the tenant-user `__session` cookie — wiping an active regular-user session whenever someone opens `/en/admin/login`.
- **Unscoped redirect target**: Legacy `getSafeRedirectTo()` accepts any path starting with `/`, allowing `/en/admin/login?redirectTo=/en/hazardous-event` to send a Super Admin onto a tenant-user route (and failing to reject `/\` backslash variants or control characters).
- **Domain/framework boundary leak**: Tenant-scoped use cases require a compiler-enforced `TenantContext` (`countryAccountsId`), whereas platform-operator operations are inherently platform-wide and have no tenant.

**Why `platform-operations` instead of `super-admin`?** In DDD, a bounded context should name **what business capability it owns**, not **which actor/role uses it** — matching every existing domain under `app/domains/` (`disaster-events`, `hazardous-events`, `validation-workflow`, `event-causality`, `notices`, `divisions`). Super Admin login is the first slice, but future cohesive platform capabilities belong in the same boundary: Super Admin session management, country account lifecycle, fictitious country management, and incident-response tenant recovery after a compromise. Naming the context `platform-operations` also future-proofs it if additional platform roles (e.g. support operator, security responder, auditor) are introduced later.

Before migrating `/en/admin/login` to Clean Architecture + DDD, the repository needs this bounded-context decision (per [`ARCHITECTURE.md`](../../ARCHITECTURE.md#contributing-to-the-architecture), introducing a new bounded context requires an ADR).

## Decision

### 1. Dedicated Bounded Context: `app/domains/platform-operations/`

Create a dedicated bounded context for global platform operations at `app/domains/platform-operations/`, nested by architectural layer per [ADR-009](ADR-009-clean-architecture-module-structure.md):

```text
app/domains/platform-operations/
  domain/
  application/
    use-cases/
    ports/
    dto/
  infrastructure/
  presentation/
    web/
```

Integration tests for this bounded context live under `tests/integration/domains/platform-operations/`. Pure DI tokens omit the `.server.ts` suffix; adapters that transitively import Drizzle, `bcryptjs`, or `process.env` carry `.server.ts`.

### 2. Ubiquitous Language

- **Bounded-context, module, boundary, and namespace names** use **`PlatformOperations` / `platform-operations`**:
  - Module: `PlatformOperationsModule`
  - Error boundary: `PlatformOperationsErrorBoundary`
  - Loader error helper: `throwPlatformOperationsLoaderError`
  - i18next namespace: `locales/<lang>/platform-operations.json`
- **Actor, entity, use-case, and login-screen names** inside the context use **`SuperAdmin` / `super_admin_login.*`** (never unqualified `Admin`, which collides with the tenant `admin` role):
  - Domain: `SuperAdmin`, `EmailAddress`, `SafeRedirectPath`, `AuthCapabilities`, `SystemReadinessReport`
  - Application: `GetSuperAdminLoginStateUseCase`, `AuthenticateSuperAdminUseCase`, `ISuperAdminRepository`, `IPasswordHasher`, `ISystemConfigPort`, `SuperAdminLoginStateDto`
  - Infrastructure: `DrizzleSuperAdminRepository`, `BcryptPasswordHasher`, `EnvSystemConfigAdapter`
  - Presentation: `SuperAdminLoginPage`, `SuperAdminConfigErrorView`
  - i18next keys: `super_admin_login.*` inside `platform-operations.json`

### 3. Explicit Non-Tenant (Platform-Wide) Scope

Use cases and repository ports inside `app/domains/platform-operations/` operate on platform-owned tables (`superAdminUsersTable`, and later platform lifecycle records) and **do not** accept `countryAccountsId` as a tenant-isolation filter.

### 4. Cross-Context Orchestration Rule (Future Tenant Compromise Recovery)

Future operator workflows such as recovering a compromised tenant — ending user sessions, revoking API keys, and restoring a primary admin — belong in `app/domains/platform-operations/application/use-cases/`. However, per [`ARCHITECTURE.md`](../../ARCHITECTURE.md#what-to-avoid), `platform-operations` **MUST** orchestrate those actions through **public ports/use cases exported by the owning bounded contexts** (tenant Identity/Sessions, API Keys, Membership). It **MUST NOT** import `sessionTable`, `apiKeyTable`, or `userTable` directly via Drizzle inside `app/domains/platform-operations/infrastructure/`.

### 5. Strict Cookie Isolation

- Super Admin form CSRF tokens move onto **`superAdminSessionCookie()` (`__super_admin_session`)** so Super Admin form login is completely isolated from regular tenant users' `__session` cookie and cannot collide with `/:lang/user/login` CSRF state.
- While legacy Azure B2C SSO routes (`app/routes/$lang+/sso+/azure-b2c.login.tsx`, `app/routes/sso+/azure-b2c.callback.tsx`) remain unmigrated: only when SSO is enabled, if transitional `loginOrigin = "admin"` is still written on `__session`, the adapter MUST read the existing `request.headers.get("Cookie")` first so active tenant-user sessions are never overwritten. When SSO is disabled, `/admin/login` must not touch `__session` at all.

### 6. Super Admin Redirect Boundary (`SafeRedirectPath`)

Post-login redirects for Super Admin are strictly restricted to **`/:lang/admin/...`** paths:

- Reject protocol-relative (`//`), backslash (`/\\`), absolute scheme URLs, and control characters (`\r`, `\n`, `\t`, `\0`).
- Reject `/:lang/admin/login` and `/:lang/admin/logout` to prevent redirect loops.
- Fall back to `/${lang}/admin/country-accounts`.
- Honor `redirectTo` from both the POST form body and the URL query string.

### 7. Explicit Non-Goals for This Wave

- **No DB schema changes**: `superAdminUsersTable` remains in `app/drizzle/schema/` expand-only because `azure-b2c.callback.tsx` and `setup/admin-account*.tsx` still read it.
- **No DB-backed Super Admin session table yet**: `__super_admin_session` remains cookie-only for the `/en/admin/login` migration wave; server-side revocation and idle timeout for Super Admins are tracked separately.
- **ADR-006 stays tenant-user-only**: `userTable.status`, `countryAccountsTable.ssoProviderType`, and `sessionTable` refresh-token re-validation do **not** apply to `superAdminUsersTable`.
- **Sibling routes stay untouched**: `/en/user/login`, `/en/admin/logout`, `/en/sso/azure-b2c/*`, `/en/admin/country-accounts`, and `/en/admin/fictitious-country-mgmt` remain out of scope for this wave and may migrate into `app/domains/platform-operations/` in future Strangler Fig waves.

## Consequences

**Positive:**

- Capability-based bounded context name (`platform-operations`) matches DELTA's DDD convention and cleanly hosts future platform capabilities without renaming or fragmenting.
- Hard architectural boundary between global platform operations and tenant-scoped users — zero risk of leaking tenant assumptions or role names into Super Admin logic (or vice versa), and explicit orchestration rules prevent future tenant-recovery features from bypassing owning-context invariants.
- Fixes the `__session` overwrite bug and eliminates cross-surface CSRF collisions between `/en/admin/login` and `/en/user/login`.
- Hardens post-login redirects to stay within `/:lang/admin/...` and prevents open-redirect and loop edge cases.
- Keeps the Strangler Fig migration small, reversible, and zero-schema-change.

**Trade-offs:**

- Introduces one more top-level domain folder under `app/domains/` compared to merging platform operations into a single `identity` context.
- Keeps a narrow transitional `loginOrigin = "admin"` bridge on `__session` when SSO is enabled until the Azure B2C SSO routes migrate.
- `superAdminUsersTable` stays in the legacy `app/drizzle/schema/` directory until its remaining SSO and setup consumers migrate.
- Cookie-only Super Admin sessions remain without immediate server-side revocation or idle timeout until a dedicated follow-up ADR/roadmap addresses them.

**Follow-on work:**

- Execute Phases 1–6 of [super-admin-login-refactoring-roadmap.md](../refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md).
- Later Strangler Fig waves can migrate Super Admin session management (`/admin/logout`), country account lifecycle (`/admin/country-accounts`), fictitious country management (`/admin/fictitious-country-mgmt`), Super Admin SSO initiation/callback, and orchestrated tenant-compromise recovery into `app/domains/platform-operations/`.

## References

- [ADR-001: Multi-lingual Strategy](ADR-001-multilingual-strategy.md)
- [ADR-003: Error Handling Architecture](ADR-003-error-handling-architecture.md)
- [ADR-004: Logging and Traceability](ADR-004-logging-and-traceability.md)
- [ADR-006: Session Revocation and Identity Provider Trust Boundary](ADR-006-session-revocation-and-idp-trust.md) (tenant users only — non-applicable to `super_admin_users`)
- [ADR-009: Clean Architecture Module Structure](ADR-009-clean-architecture-module-structure.md)
- [System Architecture Blueprint](../../ARCHITECTURE.md)
- [Super Admin Login Refactoring Roadmap](../refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md)
