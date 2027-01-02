# Proposal

## Why

Phase 2a (`#947`) defined the framework-free application ports (`ISuperAdminRepository`, `IPasswordHasher`, `ISystemConfigPort`) and non-secret DTOs under `app/domains/platform-operations/application/`. Before Phase 3a wires concrete infrastructure adapters and `PlatformOperationsModule`, the two Super Admin login use cases must be implemented and proven independently of React Router, NestJS, Drizzle, or `process.env`.

This is roadmap step **2b** (`#929`).

## What Changes

- Add `GetSuperAdminLoginStateUseCase` in `app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.ts` (synchronous `execute()` returning `SuperAdminLoginStateDto`, fail-fast `ValidationError` on invalid `lang` or zero configured auth methods, one non-secret `ILogger` boundary audit line) with co-located unit tests.
- Add `AuthenticateSuperAdminUseCase` in `app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.ts` (auth-method gating, pre-lookup uniform `AuthenticationError` for blank/malformed inputs, `compareAgainstDummy` timing-oracle mitigation on unknown email, password whitespace preserved intact, one non-secret `ILogger` audit line per credential outcome) with co-located unit tests.

Not in this change:

- Concrete infrastructure adapters, DI tokens, and `PlatformOperationsModule` wiring (Phase 3a).
- Route, cookie, CSRF adapter, and HTTP error mapping changes (Phase 4a).
- UI redesign, i18next namespace, or `PasswordField` primitive (Phase 5).
- Any edits to Phase 1b domain modules, Phase 2a ports/DTOs, legacy routes/utils, or `openspec/specs/`.

### Files Expected to Change

| File                                                                                    | Reason                                                                                                    |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.ts`      | Synchronous use case evaluating safe redirect, auth capabilities, readiness state, and boundary log line. |
| `app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.test.ts` | Fast unit tests covering happy, fallback, error, non-secret DTO, and structured logging paths.            |
| `app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.ts`       | Async use case enforcing auth gates, timing-oracle mitigation, uniform 401 errors, and audit logging.     |
| `app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.test.ts`  | Fast unit tests covering auth success/failure, dummy hashing, pre-lookup rejection, and secret-free logs. |

## Capabilities

### New Capabilities

- `platform-operations/get-super-admin-login-state`: `GetSuperAdminLoginStateUseCase` evaluating redirect target, auth capabilities, and non-secret readiness state with one structured `ILogger` audit line.
- `platform-operations/authenticate-super-admin`: `AuthenticateSuperAdminUseCase` enforcing auth-method gating, timing-oracle mitigation via `compareAgainstDummy`, uniform `AuthenticationError` on bad/blank/malformed credentials, and one non-secret `ILogger` audit line per credential outcome.

### Modified Capabilities

<!-- None: purely additive application use cases under app/domains/platform-operations/application/use-cases/. -->

## Impact

- **Database migration required:** No. Zero Drizzle schema or migration changes (`super_admin_users` stays unchanged).
- **Test approach:** Fast pure Vitest unit tests (`<100ms` with in-memory fakes and `NoOpLogger`) co-located under `app/domains/platform-operations/application/use-cases/*.test.ts`, plus **Stryker mutation testing** (`test-quality-auditor`) scoped to `app/domains/platform-operations/application/use-cases/{GetSuperAdminLoginState,AuthenticateSuperAdmin}.ts`, plus full PGlite regression via `yarn test:run2` (sharded). No real DB (`test:run3`), DOM (`test:dom`), or E2E (`test:e2e`) tests are required for this pure application step.
- **Security-sensitive callout:** Yes — implements platform-operator authentication orchestration, auth-method gating (`ValidationError` / `AuthorizationError`), email-enumeration timing-oracle mitigation (`compareAgainstDummy` plus pre-lookup empty/malformed rejection), uniform `AuthenticationError` (401) responses, and secret/PII-free boundary audit logging (ADR-004, ADR-010, AP-P0-12).
- **UI classification:** `non-visual`. Zero UI presentation or interaction changes.
- **Branch & target:** Branch `feature/ca-po-login-use-cases`, PR targets consolidation branch `feature/926-super-admin-login-refactoring` (part of `#926` / `#929`).
- **References:** `_docs/decisions/ADR-003-error-handling-architecture.md`, `_docs/decisions/ADR-004-logging-and-traceability.md`, `_docs/decisions/ADR-009-clean-architecture-module-structure.md`, `_docs/decisions/ADR-010-platform-operations-bounded-context.md`, `_docs/refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md`, `app/domains/platform-operations/domain/{AuthCapabilities,EmailAddress,SafeRedirectPath,SuperAdmin,SystemReadinessReport}.ts`, `app/domains/platform-operations/application/ports/{IPasswordHasher,ISuperAdminRepository,ISystemConfigPort}.ts`, `app/domains/platform-operations/application/dto/SuperAdminLoginDto.ts`.
