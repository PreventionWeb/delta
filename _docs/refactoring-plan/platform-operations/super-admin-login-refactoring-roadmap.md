# Super Admin Login Refactoring Roadmap — Clean Architecture Migration

## Purpose

This roadmap migrates `/en/admin/login` (`app/routes/$lang+/admin+/login.tsx`) from a monolithic legacy route into DELTA's four-layer **Clean Architecture + DDD + NestJS DI** architecture using the **Strangler Fig** methodology proven by the [Notices pilot](../notices/notices-pilot-roadmap.md), [Hazardous Events](../hazardous-events/hazardous-events-refactoring-roadmap.md), and [Disaster Events + Disaster Records](../disaster-events/disaster-events-records-refactoring-roadmap.md) roadmaps.

Unlike regular tenant-user authentication (`/en/user/login` for `admin`, `data-validator`, `data-collector`, and `data-viewer` roles scoped to a `country_accounts` tenant), `/en/admin/login` is dedicated **exclusively to global platform Super Admins** (`super_admin_users`, `__super_admin_session` cookie, zero tenant scope). Following **ADR-010** (capability-based naming), this migration establishes a dedicated bounded context at **`app/domains/platform-operations/`** so platform-operator concerns stay strictly isolated from tenant-user Identity & Tenancy and future cohesive capabilities (Super Admin session management, country account lifecycle, fictitious country management, and cross-context orchestrated tenant compromise recovery) share one boundary.

Shared Clean Architecture infrastructure is already merged on `dev` and reused as-is: `CoreModule.server.ts`, `DrizzleProvider.server.ts`, `DomainError` hierarchy, `ILogger` + `PinoLogger`, `RequestContextMiddleware`, and `i18nextMiddleware`. **Zero database schema changes** are required — `superAdminUsersTable` remains in `app/drizzle/schema/` expand-only because `azure-b2c.callback.tsx` and `setup/admin-account*.tsx` still consume it.

Planning only — no production code changes start until Phase 0 completes and each intent is proposed and approved.

---

## Reading This Document

Same conventions as the Notices, Hazardous Events, and Disaster Events roadmaps:

| Symbol                   | Meaning                                                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 🔷 **OpenSpec Intent**   | Invoke `/openspec-propose "<text>"` to generate spec artifacts; review; implement via `/openspec-apply-change`; review diff & evidence; archive via `/openspec-archive-change` (1 PR per intent) |
| ⬜ **Non-OpenSpec task** | Mechanical / docs / characterization-only work against unchanged behavior; create files or run commands directly on its own branch                                                               |
| 🏁 **Phase gate**        | Explicit "done" criteria before the next phase begins                                                                                                                                            |

Each OpenSpec Intent (and non-OpenSpec task) lives on its own small branch and PR targeting the consolidation branch **`feature/926-super-admin-login-refactoring`** (branched from `dev`, tracking parent issue `#926`), kept small enough for one reviewer. Consolidate back into `dev` in two clean waves (or once at completion if preferred):

- **Wave 1 (Phases 0–4):** Backend Clean Architecture, cookie/redirect hardening, and characterization tests (no UI changes).
- **Wave 2 (Phases 5–6):** React Aria / DELTA Design System v0.7.5 UI, i18n, final cutover, and dead-code cleanup.

Because `design-system-check.yml` and `i18n-key-check.yml` only auto-trigger on PRs targeting `dev` or `main`, run `yarn test:design`, `yarn i18n:check-missing-keys`, and `yarn check:design-system --base feature/926-super-admin-login-refactoring` locally on sub-PRs, and periodically sync `origin/dev` into `feature/926-super-admin-login-refactoring` to avoid drift on shared files (`CoreModule.server.ts`, `DomainError.ts`, `app/design-system/components/index.ts`).

- OpenSpec branch naming: `feature/ca-po-<intent-slug>`
- Non-OpenSpec branch naming: `feature/ca-sa-phase0-baseline` and `test/ca-sa-phase0-review-fixes` (historical completed Phase 0a/0b branches), `refactor/ca-po-login-cleanup`

---

## Decisions Shaping This Plan & Invariants

### 1. Dedicated Bounded Context (`app/domains/platform-operations/`) — Capability-Based Naming

- Global platform operations (`super_admin_users`, session management, `country_accounts` lifecycle, `fictitious-country-mgmt`, and future cross-context orchestrated tenant compromise recovery per ADR-010) have a different table, cookie, lifecycle, and zero tenant scope compared to tenant-user roles (`admin`, `data-validator`, `data-collector`, `data-viewer` on `userTable`, `userCountryAccountsTable`, `sessionTable`, `__session`). Naming the context `platform-operations` rather than `super-admin` names the business capability rather than one actor/role.
- Per **ubiquitous language**, every new domain entity, use case, DTO, component, and i18n key uses **`PlatformOperations` / `platform-operations`** for the context/module/boundary/i18n namespace and **`SuperAdmin` / `super_admin_login.*`** for the platform-operator actor, entities, use cases, and login UI — never ambiguous `Admin`, which collides with the tenant `admin` role.
- Per [ADR-009](../../decisions/ADR-009-clean-architecture-module-structure.md), layers nest inside the bounded context (`app/domains/platform-operations/{domain,application/{use-cases,ports,dto},infrastructure,presentation/web}/`), DI tokens omit `.server.ts`, `.server.ts` is reserved for files transitively importing DB/crypto/`process.env`, and integration tests live under `tests/integration/domains/platform-operations/`.

### 2. Characterization-First

- Before modifying any production code, current `/en/admin/login` behavior — GET/POST flows, CSRF checks, `redirectTo` handling, config-error concealment, auth modes, `loginOrigin` cookie behavior, and full browser lifecycle — is pinned by PGlite integration tests and Playwright E2E tests (Phase 0b).
- Per the P1-8 lesson in the Notices roadmap, route and cookie orchestration changes MUST be verified with Playwright E2E tests in addition to Vitest integration tests.

### 3. Strict Cookie Isolation (`__super_admin_session` vs. `__session`)

- Legacy `app/routes/$lang+/admin+/login.tsx:280` calls `sessionCookie().getSession()` **without** `request.headers.get("Cookie")`, wiping any active regular-user `__session` cookie whenever someone opens `/en/admin/login`. It also stores Super Admin form CSRF tokens in the regular users' `__session` cookie.
- **Approved fix (Phase 4a):**
  - Move Super Admin form CSRF tokens onto **`superAdminSessionCookie()` (`__super_admin_session`)** so Super Admin form login is completely isolated from regular tenant users' `__session` cookie and cannot collide with `/en/user/login` CSRF.
  - While legacy Azure B2C SSO routes (`azure-b2c.login.tsx`, `azure-b2c.callback.tsx`) remain unmigrated: only when `isSSOAuthSupported` is `true`, if transitional `loginOrigin = "admin"` is still written on `__session`, always read the existing `Cookie` header first (`sessionCookie().getSession(request.headers.get("Cookie") || "")`) so active tenant-user sessions are never clobbered. When SSO is disabled, do **not** touch `__session` at all.

### 4. Super Admin Redirect Boundary (`SafeRedirectPath`)

- Every caller redirecting to `/admin/login` in `app/utils/auth.ts` is already gated by `isAdminRoute(request)` (`/:lang/admin/...`).
- **Approved fix (Phase 1b & 4a):**
  - Restrict `SafeRedirectPath` strictly to `/:lang/admin/...` paths, rejecting protocol-relative URLs (`//`), backslash variants (`/\`), absolute scheme URLs, control characters, and `/admin/login` or `/admin/logout` (preventing redirect loops), defaulting to `/${lang}/admin/country-accounts`.
  - Honor `redirectTo` from both the POST form body (`<input type="hidden" name="redirectTo">`) and the URL query string (fixing the legacy mismatch where `action()` ignored the hidden form field).

### 5. Security & Observability Hardening

- **Timing-oracle mitigation**: Execute `IPasswordHasher.compareAgainstDummy(password)` when a Super Admin email is not found so response timing does not enumerate valid accounts.
- **ADR-003 error handling**: Add `AuthenticationError` (`code = "UNAUTHENTICATED"`, `statusHint = 401`) to `app/shared/errors/DomainError.ts`; return consistent ADR-003 error envelopes; add `PlatformOperationsErrorBoundary` with localized status-keyed copy and a copyable `traceId`.
- **ADR-004 structured logging**: Zero `console.*` calls in `app/domains/platform-operations/` or `admin/login.tsx`. Use injected `ILogger` (`getPinoLogger()`): one structured `info` outcome line per authentication attempt (never logging emails, passwords, tokens, or secrets) and structured `warn` with missing variable names only (never values, never sent to the client) for configuration errors.

### 6. Decoupled Strangler Fig Cutover

- **Cutover Step 1 (Phase 4a — Server)**: Swap `loader`/`action` in `app/routes/$lang+/admin+/login.tsx` onto Clean Architecture use cases while keeping the existing PrimeReact JSX untouched (`ui-classification: legacy-exempt`, `feature-prototype.status: not-required`). Ships backend, security, and logging improvements immediately without waiting on UI work.
- **Cutover Step 2 (Phase 5b — Hidden Preview UI)**: Build the React Aria + DELTA Design System v0.7.5 + `react-i18next` UI behind the hidden route `app/routes/$lang+/admin+/login-preview.tsx` (`handle = { useDesignSystemCanvas: true }`). Using the `/admin/login-preview` prefix ensures `isAdminRoute(request)` returns `true` (`root.tsx` renders `SuperAdminMenuBar` identically) and `SuperAdminMenuBar`'s `location.pathname.includes(ctx.url("admin/login"))` check hides the redundant Sign-in button.
- **Final Cutover & Cleanup (Phase 6a & 6b)**: Switch `/$lang/admin/login` to the new UI, delete `login-preview.tsx`, and retire dead legacy `superAdminLogin()` in a separate cleanup PR.

### 7. UI Design System & Feature Prototype Governance

Pinned immutable references for Phase 5 `design.md`:

```yaml
design-system:
  repository: https://github.com/unisdr/delta-design
  version-or-tag: v0.7.5
  commit: 6a4628c

feature-prototype:
  repository: https://github.com/unisdr/delta-feature-prototypes
  path: features/login
  commit: 239cd12e413fd096aa69a0a715333c09cfc8341a
  status: approved # record human sign-off on adapted Super Admin scope during Phase 5b proposal
```

- **Reference note**: `features/login` was last updated at commit `239cd12e413fd096aa69a0a715333c09cfc8341a` (also present on `main` at `b695b54e8d79e68bfbe406ffb400745c44dc44df`) and was authored on design system v0.7.2. Production implementation uses synced **v0.7.5** semantic tokens (`_docs/design/tokens.css`).
- **Look and feel**: Adopt the `features/login` split-screen layout — beige (`bg-inset`) left panel featuring the two-line DELTA Resilience logo and platform context, off-white (`bg-bg`) right form panel (on mobile, logo + form only).
- **Explicit Super Admin identity**: Clearly distinguish this screen from regular tenant login (`/en/user/login`) using a dedicated Super Admin overline/badge, `<h1>` `"Sign in - Super Admin"` (sentence case, `.t-page-title`), and left-panel copy stating that this portal is restricted to platform Super Administrators managing country accounts.
- **Planned Gate 9c material deviations** (to document and approve in Phase 5b `design.md` and `evidence/gate-9-report.md`):
  1. Omit tenant-only screens from `features/login`: Forgot Password, Check Your Email, Enter Your Code (TOTP), Select an Instance, Loading Instance, Reset Password, and Password Changed.
  2. Add Super Admin–specific states not drawn in `features/login`: `SuperAdminConfigErrorView` (`hasConfigErrors`), Form + SSO / Form-only / SSO-only modes, and `PlatformOperationsErrorBoundary`.
  3. Apply DELTA Design System **v0.7.5** semantic tokens and writing rules (prototype was authored on v0.7.2).

### 8. Known Cross-Cutting Dependency (`DEF-051`)

- CA i18next namespaces currently exist only under `locales/en/` and `locales/fr/`. The other 7 `VALID_LANGUAGES` render raw i18next keys until `DEF-051` is resolved ([`deferred-items-register.md`](../deferred-items-register.md)).
- Before Phase 6a cutover, either resolve `DEF-051` globally or provide English fallback `locales/<lang>/platform-operations.json` files for all 9 `VALID_LANGUAGES`.

### 9. Out of Scope / Non-Goals

- No database schema changes or migrations (`super_admin_users` stays unchanged).
- `__super_admin_session` remains cookie-only for this roadmap; DB-backed Super Admin session revocation / idle timeout is a separate future ADR/roadmap item.
- [ADR-006](../../decisions/ADR-006-session-revocation-and-idp-trust.md) applies to **regular tenant users** (`userTable`, `countryAccountsTable.ssoProviderType`, `sessionTable`), **not** `super_admin_users`.
- Regular user login (`/en/user/login`), `/en/admin/logout`, `/en/sso/azure-b2c/*`, `/en/admin/country-accounts`, and `/en/admin/fictitious-country-mgmt` remain untouched in this roadmap (future Strangler Fig waves can extend `app/domains/platform-operations/`).

---

## Phase 0 — Governance & Characterization Baseline

### ⬜ 0a — ADR-010: Platform Operations Bounded Context

**Branch:** `feature/ca-sa-phase0-baseline` (completed in PR #934; renamed to `platform-operations` in Step 1a)

**Scope:** Write `_docs/decisions/ADR-010-platform-operations-bounded-context.md` in MADR format and add it to the index in `_docs/decisions/README.md`.

**Key content:**

- Bounded context path (`app/domains/platform-operations/`), ubiquitous language (`PlatformOperations` context/module/boundary/i18n namespace; `SuperAdmin`, `EmailAddress`, `AuthCapabilities`, `SystemReadinessReport`, `SafeRedirectPath`).
- Explicit separation from tenant-user Identity & Tenancy (different table, cookie, zero tenant scope, ADR-006 non-applicability).
- Cookie isolation decision (`__super_admin_session` for CSRF) and redirect boundary (`/:lang/admin/...`).
- Explicit non-goals for this migration wave.

**Test tier:** Docs/architecture review and maintainer sign-off (per `ARCHITECTURE.md` requirement before introducing a new bounded context).

---

### ⬜ 0b — Current-Behavior Characterization Tests

**Branch:** `feature/ca-sa-phase0-baseline` and `test/ca-sa-phase0-review-fixes` (completed in PRs #934 and #935)

**Scope:** Pin all current `/en/admin/login` behaviors against PGlite and a real browser before touching any production file.

**Files touched:**

- `tests/integration/routes/admin-login.characterization.test.ts` (new)
  - `GET /en/admin/login`: authenticated Super Admin redirects to `/en/admin/country-accounts` (or safe `redirectTo`); unauthenticated sets CSRF + `loginOrigin = "admin"` cookie and returns expected flags; missing env vars yield `hasConfigErrors: true` with zero secret/variable-name leakage (complementing `api-access-control.test.ts`); empty or wholly invalid `AUTHENTICATION_SUPPORTED` falls back to `["form"]` via `config.ts` (empty sets `hasConfigErrors: true`; non-empty wholly invalid leaves `hasConfigErrors: false` — the loader's "no authentication methods" throw is unreachable under current `config.ts`); unsafe `redirectTo` (`https://evil.com`, `//evil.com`) falls back to `/${lang}/admin/country-accounts`.
  - `POST /en/admin/login`: form auth disabled returns 400; missing/mismatched CSRF returns 400; invalid email or wrong password returns 400 with generic credentials error; valid credentials set `__super_admin_session` and redirect (302); unsafe `redirectTo` query values on POST fall back to `/${lang}/admin/country-accounts`.
  - Tag legacy quirks (e.g., `sessionCookie().getSession()` wiping `__session`, ignored hidden `redirectTo` form input) explicitly so Phase 4a's intentional fixes show clearly in the diff.
- `tests/e2e/login/admin-login.spec.ts` (new — Playwright, mirroring `tests/e2e/login/login.spec.ts`)
  - Renders `/en/admin/login`, displays error on invalid credentials, logs in a seeded `super_admin_users` account and lands on `/en/admin/country-accounts`, redirects authenticated Super Admin away from `/en/admin/login`, preserves `redirectTo` query flow.

**Test tier:** PGlite integration + Playwright E2E.

---

### 🏁 Phase 0 Gate

- [ ] `ADR-010` reviewed and signed off by maintainer
- [ ] `tests/integration/routes/admin-login.characterization.test.ts` and `tests/e2e/login/admin-login.spec.ts` green on `feature/926-super-admin-login-refactoring`
- [ ] Zero production code files modified

---

## Phase 1 — Scaffolding & Pure Domain Layer

### 🔷 1a — Scaffold `app/domains/platform-operations/` + `AuthenticationError`

**Branch:** `feature/ca-po-scaffold-auth-error`
**Depends on:** 0a

**Intent for `/openspec-propose`:**

```
Add AuthenticationError (code = "UNAUTHENTICATED", statusHint = 401) to
app/shared/errors/DomainError.ts (exported from app/shared/errors/index.ts,
covered by DomainError.test.ts) and scaffold the app/domains/platform-operations/
Clean Architecture directory tree per ADR-009: domain/,
application/{use-cases,ports,dto}/, infrastructure/, and presentation/web/.
```

**Files touched:**

- `app/shared/errors/DomainError.ts` (update)
- `app/shared/errors/index.ts` (update)
- `tests/unit/shared/errors/DomainError.test.ts` (update)
- `tests/unit/shared/errors/toErrorResponseDetails.test.ts` (update)
- `tests/integration/nestjs/DomainErrorFilter.test.ts` (update)
- `app/domains/platform-operations/domain/.gitkeep` (new)
- `app/domains/platform-operations/application/use-cases/.gitkeep` (new)
- `app/domains/platform-operations/application/ports/.gitkeep` (new)
- `app/domains/platform-operations/application/dto/.gitkeep` (new)
- `app/domains/platform-operations/infrastructure/.gitkeep` (new)
- `app/domains/platform-operations/presentation/web/.gitkeep` (new)
- `_docs/decisions/ADR-010-platform-operations-bounded-context.md` (renamed from `_docs/decisions/ADR-010-super-admin-bounded-context.md`)
- `_docs/decisions/README.md` (update)
- `_docs/refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md` (renamed from `_docs/refactoring-plan/super-admin/super-admin-login-refactoring-roadmap.md`)

**Test tier:** Unit + NestJS filter integration — verify `AuthenticationError` has `code === "UNAUTHENTICATED"`, `statusHint === 401`, proper `name`, `message`, `context`, and `i18nKey`; verify `toErrorResponseDetails` strips context (including `field`) and `DomainErrorFilter.server.ts` maps it cleanly without 5xx logging.

**Why now:** Credential failures are HTTP 401, distinct from 403 `AuthorizationError` and 422 `ValidationError`. Every downstream layer builds inside `app/domains/platform-operations/`.

---

### 🔷 1b — Pure Domain Models (`SuperAdmin`, VOs, `SystemReadinessReport`)

**Branch:** `feature/ca-po-login-domain`
**Depends on:** 1a

**Intent for `/openspec-propose`:**

```
Implement pure domain models for Super Admin login in
app/domains/platform-operations/domain/: SuperAdmin entity, EmailAddress value object,
SafeRedirectPath value object (restricted strictly to /:lang/admin/... paths,
rejecting //, /\, absolute schemes, control characters, and /admin/login or
/admin/logout loops), AuthCapabilities value object (form/sso_azure_b2c modes
with assertAtLeastOneSupported invariant), and SystemReadinessReport evaluator
(pure function over a typed SystemConfigSnapshot). Zero framework, DB, logger,
or process.env imports.
```

**Files touched:**

- `app/domains/platform-operations/domain/SuperAdmin.ts` + `SuperAdmin.test.ts` (new)
- `app/domains/platform-operations/domain/EmailAddress.ts` + `EmailAddress.test.ts` (new)
- `app/domains/platform-operations/domain/SafeRedirectPath.ts` + `SafeRedirectPath.test.ts` (new)
- `app/domains/platform-operations/domain/AuthCapabilities.ts` + `AuthCapabilities.test.ts` (new)
- `app/domains/platform-operations/domain/SystemReadinessReport.ts` + `SystemReadinessReport.test.ts` (new)

**Test tier:** Unit (zero DB/env) + **Stryker mutation testing** scoped to `app/domains/platform-operations/domain/*.ts`.

**Why now:** Encapsulates every business invariant (including the `/:lang/admin/...` open-redirect hardening and all readiness rules currently inline in `login.tsx:126-250`) before ports or use cases depend on them.

---

### 🏁 Phase 1 Gate

- [ ] Zero framework, Drizzle, NestJS, logger, or `process.env` imports under `app/domains/platform-operations/domain/`
- [ ] Unit tests green, `yarn tsc` clean, Stryker mutation audit reviewed
- [ ] `AuthenticationError` available from `~/shared/errors`

---

## Phase 2 — Application Layer (Ports, DTOs, Use Cases)

### 🔷 2a — Application Ports & DTOs

**Branch:** `feature/ca-po-login-ports`
**Depends on:** 1b

**Intent for `/openspec-propose`:**

```
Define Super Admin application ports (ISuperAdminRepository, IPasswordHasher
with compare and compareAgainstDummy, ISystemConfigPort) and DTOs
(GetSuperAdminLoginStateQuery, SuperAdminLoginStateDto,
AuthenticateSuperAdminCommand, AuthenticateSuperAdminResult) under
app/domains/platform-operations/application/. SuperAdminLoginStateDto must never
expose environment variable names or secret values.
```

**Files touched:**

- `app/domains/platform-operations/application/ports/ISuperAdminRepository.ts` (new)
- `app/domains/platform-operations/application/ports/IPasswordHasher.ts` (new)
- `app/domains/platform-operations/application/ports/ISystemConfigPort.ts` (new)
- `app/domains/platform-operations/application/dto/SuperAdminLoginDto.ts` (new)

**Test tier:** `yarn tsc` only — interface and DTO contracts.

**Why now:** Establishes the ports both use cases (2b) and infrastructure adapters (3a) program against.

---

### 🔷 2b — Application Use Cases

**Branch:** `feature/ca-po-login-use-cases`
**Depends on:** 2a

**Intent for `/openspec-propose`:**

```
Implement GetSuperAdminLoginStateUseCase and AuthenticateSuperAdminUseCase in
app/domains/platform-operations/application/use-cases/ using ILogger boundary audit
logging (ADR-004: one outcome line, zero emails/passwords/secrets logged) and
typed DomainError throws (ADR-003: AuthenticationError on bad credentials,
AuthorizationError when form auth disabled, ValidationError when no auth
methods configured). Mitigate email-enumeration timing oracle via
IPasswordHasher.compareAgainstDummy on unknown email.
```

**Files touched:**

- `app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.ts` + `GetSuperAdminLoginState.test.ts` (new)
- `app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.ts` + `AuthenticateSuperAdmin.test.ts` (new)

**Test tier:** Unit (<100ms in-memory fakes + `NoOpLogger`) + **Stryker mutation testing** scoped to `app/domains/platform-operations/application/use-cases/*.ts`.

**Why now:** Proves the complete Super Admin login logic independently of React Router, NestJS, Drizzle, or `process.env`.

---

### 🏁 Phase 2 Gate

- [ ] Both use cases unit-tested in <100ms with fakes and `NoOpLogger`
- [ ] Zero framework/DB/`process.env` imports in `app/domains/platform-operations/application/`
- [ ] Stryker mutation audit reviewed; `yarn tsc` clean

---

## Phase 3 — Infrastructure Adapters & NestJS Module Wiring

### 🔷 3a — Concrete Adapters + `PlatformOperationsModule`

**Branch:** `feature/ca-po-login-infra`
**Depends on:** 2b

**Intent for `/openspec-propose`:**

```
Implement DI tokens (SuperAdminRepositoryToken, PasswordHasherToken,
SystemConfigPortToken — no .server.ts suffix per ADR-009), concrete .server.ts
adapters (DrizzleSuperAdminRepository querying existing superAdminUsersTable,
BcryptPasswordHasher wrapping bcryptjs with a dummy hash for timing-oracle
mitigation, EnvSystemConfigAdapter reading process.env with zero console.log),
and PlatformOperationsModule.server.ts (exporting only the two use cases). Register
PlatformOperationsModule in app/infrastructure/CoreModule.server.ts and add PGlite
integration tests under tests/integration/domains/platform-operations/.
```

**Files touched:**

- `app/domains/platform-operations/infrastructure/SuperAdminRepositoryToken.ts` (new)
- `app/domains/platform-operations/infrastructure/PasswordHasherToken.ts` (new)
- `app/domains/platform-operations/infrastructure/SystemConfigPortToken.ts` (new)
- `app/domains/platform-operations/infrastructure/DrizzleSuperAdminRepository.server.ts` (new)
- `app/domains/platform-operations/infrastructure/BcryptPasswordHasher.server.ts` (new)
- `app/domains/platform-operations/infrastructure/EnvSystemConfigAdapter.server.ts` (new)
- `app/domains/platform-operations/infrastructure/PlatformOperationsModule.server.ts` (new)
- `app/infrastructure/CoreModule.server.ts` (update — import `PlatformOperationsModule`, not re-exported)
- `tests/integration/domains/platform-operations/DrizzleSuperAdminRepository.test.ts` (new)
- `tests/integration/domains/platform-operations/PlatformOperationsModule.test.ts` (new)

**Test tier:** PGlite integration + NestJS `Test.createTestingModule` DI wiring test (verifying both use cases resolve and repository/hasher/config tokens remain encapsulated).

**Why now:** Wires the full Clean Architecture stack into `CoreModule` before any live route points to it (zero user-facing risk).

---

### 🏁 Phase 3 Gate

- [ ] `yarn test:run2` (including `tests/integration/domains/platform-operations/`) green
- [ ] `yarn tsc` clean; `npx prettier --check` clean on touched files
- [ ] Zero live route changes yet

---

## Phase 4 — Strangler Cutover Step 1: Server-Side Route Adapter

### 🔷 4a — Repoint `/en/admin/login` `loader` & `action` to Use Cases

**Branch:** `feature/ca-po-login-route-server`
**Depends on:** 0b, 3a
**UI classification:** `legacy-exempt`, `feature-prototype.status: not-required` (server-side Clean Architecture Strangler Fig swap only; existing PrimeReact JSX untouched until Phase 5/6)

**Intent for `/openspec-propose`:**

```
Extract HTTP/cookie/CSRF helpers into app/domains/platform-operations/presentation/web/
(superAdminSessionCookieAdapter.server.ts storing form CSRF on
superAdminSessionCookie() __super_admin_session and reading existing Cookie
header if writing transitional loginOrigin="admin" on __session when SSO is
enabled; throwPlatformOperationsLoaderError.server.ts using ADR-003 envelope and
traceId; parseSuperAdminLoginFormData.ts honoring redirectTo from both form
body and query string; superAdminLoginRouteHandlers.server.ts). Repoint
app/routes/$lang+/admin+/login.tsx loader and action to
GetSuperAdminLoginStateUseCase and AuthenticateSuperAdminUseCase via
getAppContext(), removing inline validateRequiredEnvVars, console.warn, direct
superAdminLogin import, and ad-hoc getSafeRedirectTo. Keep existing JSX
unchanged.
```

**Files touched:**

- `app/domains/platform-operations/presentation/web/superAdminSessionCookieAdapter.server.ts` + unit test (new)
- `app/domains/platform-operations/presentation/web/throwPlatformOperationsLoaderError.server.ts` + unit test (new)
- `app/domains/platform-operations/presentation/web/parseSuperAdminLoginFormData.ts` + unit test (new)
- `app/domains/platform-operations/presentation/web/superAdminLoginRouteHandlers.server.ts` (new)
- `app/routes/$lang+/admin+/login.tsx` (update — thin `loader`/`action` delegation; existing JSX unchanged; keep thin `getSafeRedirectTo` re-export only if external callers/tests still import it until 6b)
- `tests/integration/routes/admin-login.characterization.test.ts` (update tagged quirk assertions for intentional cookie-isolation, `redirectTo` form-field, and `/:lang/admin/...` boundary fixes)

**Test tier:** PGlite integration (`admin-login.characterization.test.ts`, `api-access-control.test.ts`, `select-instance.test.ts`) + Playwright E2E (`tests/e2e/login/admin-login.spec.ts`, verifying regular user `__session` is preserved when visiting `/en/admin/login`).

**Why now:** Delivers Clean Architecture layering, cookie isolation, timing-oracle protection, and ADR-003/004 error/logging discipline to production immediately without blocking on UI work.

---

### 🏁 Phase 4 Gate

- [ ] Characterization, `api-access-control`, `select-instance`, and Playwright `admin-login.spec.ts` tests green
- [ ] Zero `console.*` calls in `app/routes/$lang+/admin+/login.tsx` or `app/domains/platform-operations/`
- [ ] Regular tenant user `__session` survives visiting `/en/admin/login` (verified in test)

---

## Phase 5 — Strangler Cutover Step 2: DELTA Design System UI (Hidden Preview Route)

### 🔷 5a — `platform-operations` i18next Namespace & `PasswordField` Primitive

**Branch:** `feature/ca-po-ui-primitives-i18n`
**Depends on:** 4a
**UI classification:** `react-aria`, pinned `unisdr/delta-design` `v0.7.5` (`6a4628c`)

**Intent for `/openspec-propose`:**

```
Add the platform-operations i18next namespace (locales/en/platform-operations.json,
locales/fr/platform-operations.json, plus DEF-051 fallback handling for the remaining
7 VALID_LANGUAGES) covering all Super Admin login copy, errors, config-error
copy, SSO copy, and ErrorBoundary strings in sentence case, UK English with
"organization", hyphens only (no em-dashes). Add a reusable accessible
PasswordField primitive to app/design-system/components/PasswordField.tsx
(React Aria TextField + Lucide Eye/EyeOff 32x32 toggle, semantic tokens only,
autoComplete="current-password", paste-friendly per DESIGN.md) and export it
from app/design-system/components/index.ts.
```

**Files touched:**

- `locales/en/platform-operations.json` (new)
- `locales/fr/platform-operations.json` (new; plus fallback files for remaining `VALID_LANGUAGES` if `DEF-051` is not yet resolved globally)
- `app/design-system/components/PasswordField.tsx` (new)
- `app/design-system/components/PasswordField.dom.test.tsx` (new)
- `app/design-system/components/index.ts` (update — export `PasswordField`)

**Test tier:** jsdom (`PasswordField.dom.test.tsx`) + `yarn i18n:extract:new` + `yarn i18n:check-missing-keys` + Gate 9a (`yarn check:design-system`).

**Why now:** `app/design-system/components/TextField.tsx` currently supports only `text | email | search`, and `locales/` has no `platform-operations` namespace yet. Both are prerequisites for 5b.

---

### 🔷 5b — Super Admin React Aria UI on Hidden Preview Route (`/$lang/admin/login-preview`)

**Branch:** `feature/ca-po-login-preview-ui`
**Depends on:** 5a
**UI classification:** `react-aria`, pinned `unisdr/delta-design` `v0.7.5` (`6a4628c`), pinned `unisdr/delta-feature-prototypes` `features/login` (`239cd12e413fd096aa69a0a715333c09cfc8341a`)

**Intent for `/openspec-propose`:**

```
Build props-down React Aria presentation components in
app/domains/platform-operations/presentation/web/ (SuperAdminLoginPage implementing
PageProps<T>, SuperAdminConfigErrorView using Callout, and
PlatformOperationsErrorBoundary with copyable traceId and aria-live announcement)
using react-i18next ("platform-operations" namespace) and ~/design-system/components.
Adopt the split-screen look and feel from
unisdr/delta-feature-prototypes/features/login (commit
239cd12e413fd096aa69a0a715333c09cfc8341a) with prominent Super Admin identity
(badge/overline, h1 "Sign in - Super Admin", platform-administration left-panel
copy). Fix nested <Link><Button/> interactive elements, invalid
autoComplete="true", skipped h1, and email clearing on failed login. Expose on
hidden preview route app/routes/$lang+/admin+/login-preview.tsx with
handle = { useDesignSystemCanvas: true }, reusing
superAdminLoginRouteHandlers.server.ts. Record planned Gate 9c deviations in
design.md and evidence/gate-9-report.md.
```

**Files touched:**

- `app/domains/platform-operations/presentation/web/SuperAdminLoginPage.tsx` + `SuperAdminLoginPage.dom.test.tsx` (new)
- `app/domains/platform-operations/presentation/web/SuperAdminConfigErrorView.tsx` (new)
- `app/domains/platform-operations/presentation/web/PlatformOperationsErrorBoundary.tsx` + `PlatformOperationsErrorBoundary.dom.test.tsx` (new)
- `app/routes/$lang+/admin+/login-preview.tsx` (new)
- `tests/e2e/login/admin-login-preview.spec.ts` (new — a11y, keyboard, responsive screenshots)
- `openspec/changes/<change>/evidence/gate-9-report.md` (new — Gate 9a/9b/9c evidence)

**Test tier:** jsdom component tests + Playwright E2E + **Gate 9a** (`yarn check:design-system --verify-spec` & `--change`) + **Gate 9b** (`@axe-core/playwright` WCAG 2.2 AA + keyboard walk-through) + **Gate 9c** (375px / 768px / 1280px screenshots across default, invalid-credentials, config-error, SSO-only, and FR/RTL states + itemized parity report vs. `features/login` `239cd12e413fd096aa69a0a715333c09cfc8341a`).

**Why now:** Validates the new UI, accessibility, localization, and split-screen Super Admin branding end-to-end without affecting live `/en/admin/login`.

---

### 🏁 Phase 5 Gate

- [ ] `yarn check:design-system --verify-spec --change <name>` and `--change <name>` pass (Gate 9a)
- [ ] Playwright + axe-core WCAG 2.2 AA + keyboard tests pass across all states (Gate 9b)
- [ ] Responsive & state screenshots + `evidence/gate-9-report.md` approved by human maintainer, including the documented `features/login` deviations (Gate 9c)
- [ ] `DEF-051` resolved or fallback `platform-operations.json` files confirmed for all 9 `VALID_LANGUAGES`

---

## Phase 6 — Final Cutover & Legacy Cleanup

### 🔷 6a — Cut Over `/$lang/admin/login` UI & Remove Preview Route

**Branch:** `feature/ca-po-login-cutover`
**Depends on:** 5b
**UI classification:** `react-aria`, pinned `unisdr/delta-design` `v0.7.5` (`6a4628c`), pinned `unisdr/delta-feature-prototypes` `features/login` (`239cd12e413fd096aa69a0a715333c09cfc8341a`)

**Intent for `/openspec-propose`:**

```
Switch app/routes/$lang+/admin+/login.tsx to a thin ~55-line route adapter
exporting handle = { useDesignSystemCanvas: true }, loading ["platform-operations",
"common"] namespaces, delegating loader/action to
superAdminLoginRouteHandlers.server.ts, exporting PlatformOperationsErrorBoundary as
ErrorBoundary, updating meta off deprecated new ViewContext(), and rendering
SuperAdminLoginPage. Delete the temporary
app/routes/$lang+/admin+/login-preview.tsx route and update Playwright E2E
tests to target /en/admin/login.
```

**Files touched:**

- `app/routes/$lang+/admin+/login.tsx` (update — ~55 lines, down from 629)
- `app/routes/$lang+/admin+/login-preview.tsx` (delete)
- `tests/e2e/login/admin-login.spec.ts` (update — cover new UI + a11y + keyboard)
- `tests/e2e/login/admin-login-preview.spec.ts` (delete/fold into `admin-login.spec.ts`)

**Test tier:** Full Vitest (`yarn test:run2`), Playwright (`admin-login.spec.ts`), Gate 9a/9b/9c, `yarn tsc`, `yarn i18n:check-missing-keys`.

**Why now:** Promotes the approved Phase 5b UI to the live `/en/admin/login` URL in a tiny, easily reversible diff.

---

### ⬜ 6b — Dead-Code Cleanup

**Branch:** `refactor/ca-po-login-cleanup`
**Depends on:** 6a (merged and verified in staging/production)

**Scope:**

- Confirm zero remaining callers via `rg "superAdminLogin"` across the entire repo, then delete `superAdminLogin()` (and `SuperAdminLoginResult` if unused) from `app/backend.server/models/user/auth.ts`.
- Remove any temporary `getSafeRedirectTo` re-export from `app/routes/$lang+/admin+/login.tsx` if unused.
- **Do not** delete or move `checkSuperAdminByEmail`, `loginSuperAdminAzureB2C`, `app/db/queries/superAdminUsers.ts`, or `app/drizzle/schema/superAdminUsersTable.ts` — they are still consumed by `azure-b2c.callback.tsx` and `setup/admin-account*.tsx`.

**Test tier:** Full regression (`yarn test:run2`, `yarn tsc`, scoped `npx prettier --check`, `tests/e2e/login/admin-login.spec.ts`).

---

### 🏁 Phase 6 Gate — Refactor Complete

- [ ] `/en/admin/login` is served end-to-end by `app/domains/platform-operations/` (thin ~55-line route)
- [ ] `login-preview.tsx` and dead `superAdminLogin()` removed
- [ ] Zero PrimeReact, `react-icons`, `dts-*`, hardcoded hex, deprecated `ViewContext`, or `console.*` in `/en/admin/login` or `app/domains/platform-operations/`
- [ ] `yarn test:run2`, `yarn test:e2e tests/e2e/login/admin-login.spec.ts`, `yarn tsc`, `yarn i18n:check-missing-keys`, `yarn check:design-system`, and scoped `npx prettier --check` all green
- [ ] Regular tenant user `__session` and `/en/user/login` unaffected

---

## Dependency Graph

```text
Phase 0:  0a (ADR-010) ────────────────────────────────────────┐
          0b (characterization tests) ─────────────────────────┼─► 4a
                                                               │
Phase 1:  0a ──► 1a (scaffold + AuthenticationError) ──► 1b (domain entity & VOs)
                                                               │
Phase 2:                                            1b ──► 2a (ports & DTOs) ──► 2b (use cases)
                                                                                     │
Phase 3:                                                                        2b ──► 3a (infra + PlatformOperationsModule)
                                                                                          │
Phase 4:                                                                        0b + 3a ──► 4a (server cutover; legacy UI)
                                                                                               │
Phase 5:                                                                                  4a ──► 5a (i18n + PasswordField) ──► 5b (login-preview UI + Gate 9)
                                                                                                                                    │
Phase 6:                                                                                                                       5b ──► 6a (cutover /admin/login) ──► 6b (cleanup)
```

---

## All OpenSpec Intents at a Glance

| #   | Intent                                                 | Branch                              | UI Classification | Test Tier                             |
| --- | ------------------------------------------------------ | ----------------------------------- | ----------------- | ------------------------------------- |
| 1a  | Scaffold `platform-operations` + `AuthenticationError` | `feature/ca-po-scaffold-auth-error` | `non-visual`      | Unit + NestJS filter integration      |
| 1b  | Pure domain models (`SuperAdmin`, VOs, checks)         | `feature/ca-po-login-domain`        | `non-visual`      | Unit + Stryker                        |
| 2a  | Application ports & DTOs                               | `feature/ca-po-login-ports`         | `non-visual`      | `yarn tsc`                            |
| 2b  | `GetSuperAdminLoginState` & `Authenticate` UCs         | `feature/ca-po-login-use-cases`     | `non-visual`      | Unit + Stryker                        |
| 3a  | Infra adapters & `PlatformOperationsModule`            | `feature/ca-po-login-infra`         | `non-visual`      | PGlite + NestJS DI                    |
| 4a  | Server cutover (`loader`/`action` → use cases)         | `feature/ca-po-login-route-server`  | `legacy-exempt`   | PGlite + Playwright                   |
| 5a  | `platform-operations` i18n namespace + `PasswordField` | `feature/ca-po-ui-primitives-i18n`  | `react-aria`      | jsdom + i18n check + Gate 9a          |
| 5b  | React Aria split-screen UI on `/login-preview`         | `feature/ca-po-login-preview-ui`    | `react-aria`      | jsdom + Playwright + Gate 9a/9b/9c    |
| 6a  | Final UI cutover `/admin/login` & drop preview         | `feature/ca-po-login-cutover`       | `react-aria`      | Full regression + Playwright + Gate 9 |

---

## Non-OpenSpec Tasks

| Task                             | Branch                                                            | Action                                                                                                         |
| -------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 0a — ADR-010 bounded context     | `feature/ca-sa-phase0-baseline` (PR #934)                         | Author `_docs/decisions/ADR-010-platform-operations-bounded-context.md` and update `_docs/decisions/README.md` |
| 0b — Characterization test suite | `feature/ca-sa-phase0-baseline`, `test/ca-sa-phase0-review-fixes` | Add `admin-login.characterization.test.ts` (PGlite) and `admin-login.spec.ts` (Playwright)                     |
| 6b — Dead-code cleanup           | `refactor/ca-po-login-cleanup`                                    | Remove dead `superAdminLogin()` from `auth.ts` after verifying zero callers remain                             |

---

## Architectural Decisions Informing This Plan

| ADR                                                                       | Decision most relevant here                                                                                                                                              |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [ADR-001](../../decisions/ADR-001-multilingual-strategy.md)               | `react-i18next` + `remix-i18next` namespace `locales/<lang>/platform-operations.json`; `i18next-cli` extraction                                                          |
| [ADR-003](../../decisions/ADR-003-error-handling-architecture.md)         | Typed `DomainError` (`401 AuthenticationError`); standard error envelope; per-domain `PlatformOperationsErrorBoundary` with `traceId`                                    |
| [ADR-004](../../decisions/ADR-004-logging-and-traceability.md)            | Injected `ILogger` (`PinoLogger`); zero `console.*`; single outcome `info` line; zero emails/passwords/secrets logged                                                    |
| [ADR-006](../../decisions/ADR-006-session-revocation-and-idp-trust.md)    | **Not applicable** — governs regular tenant users (`userTable`, `countryAccountsTable.ssoProviderType`, `sessionTable`), not `super_admin_users`                         |
| [ADR-009](../../decisions/ADR-009-clean-architecture-module-structure.md) | Context-first module layout `app/domains/platform-operations/`; token `.server.ts` suffix rule; integration tests under `tests/integration/domains/platform-operations/` |
| [ADR-010](../../decisions/ADR-010-platform-operations-bounded-context.md) | Establishes `app/domains/platform-operations/` bounded context, ubiquitous language, cookie isolation, and redirect boundary                                             |
