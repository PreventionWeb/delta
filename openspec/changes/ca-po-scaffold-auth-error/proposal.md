# Proposal

## Why

The Super Admin login migration (`#926`, phase `#928`, step `1a`) separates global platform operations (`super_admin_users`, `__super_admin_session`, and future country-account/fictitious-country lifecycle and orchestrated tenant recovery) from regular tenant-user authentication (`userTable`, `__session`) under a dedicated capability-named bounded context: `app/domains/platform-operations/` (ADR-010).

Two foundational gaps block Phase 1b and Phase 2b:

1. `app/shared/errors/DomainError.ts` has no HTTP 401 `AuthenticationError` subclass — only 403 `AuthorizationError`, 404 `NotFoundError`, 409 `ConflictError` (plus `ConcurrentModificationError`), and 422 `ValidationError`. Authentication failures (invalid credentials) are distinct from authorization (insufficient permissions) and validation (malformed input) per ADR-003.
2. The `app/domains/platform-operations/` bounded-context directory tree does not exist yet on `feature/926-super-admin-login-refactoring`.

## What Changes

- Add `AuthenticationError` (`code = "UNAUTHENTICATED"`, `statusHint = 401`) extending `DomainError` in `app/shared/errors/DomainError.ts`.
- Re-export `AuthenticationError` from the shared barrel `app/shared/errors/index.ts`.
- Add unit tests covering `AuthenticationError` properties, optional `context`/`i18nKey`/`cause`, `instanceof` relationships, barrel export, and `toErrorResponseDetails` context/field stripping in `tests/unit/shared/errors/DomainError.test.ts` and `tests/unit/shared/errors/toErrorResponseDetails.test.ts`.
- Add a NestJS `DomainErrorFilter` integration test confirming `AuthenticationError` maps to HTTP 401 with `code: "UNAUTHENTICATED"`, no 5xx error log, and no leaked `cause`, `field`, or internal context in `tests/integration/nestjs/DomainErrorFilter.test.ts`.
- Scaffold the ADR-009 / ADR-010 directory layout under `app/domains/platform-operations/` using `.gitkeep` placeholders.
- Carry the bounded-context rename from `super-admin` to `platform-operations` in `_docs/decisions/ADR-010-platform-operations-bounded-context.md`, `_docs/decisions/README.md`, and `_docs/refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md`.

### Files Expected to Change

- `app/shared/errors/DomainError.ts` — Add `AuthenticationError` subclass (`code = "UNAUTHENTICATED"`, `statusHint = 401`).
- `app/shared/errors/index.ts` — Re-export `AuthenticationError` from the `~/shared/errors` barrel.
- `tests/unit/shared/errors/DomainError.test.ts` — Add unit tests for `AuthenticationError` and barrel export.
- `tests/unit/shared/errors/toErrorResponseDetails.test.ts` — Verify `toErrorResponseDetails` returns `undefined` for `AuthenticationError` even when `field` is present in `context`.
- `tests/integration/nestjs/DomainErrorFilter.test.ts` — Add HTTP 401 mapping, context/cause non-leak, and 4xx non-logging regression tests for `AuthenticationError`.
- `app/domains/platform-operations/domain/.gitkeep` — Track the Domain layer directory (Layer 1).
- `app/domains/platform-operations/application/use-cases/.gitkeep` — Track the Application use-cases directory (Layer 2).
- `app/domains/platform-operations/application/ports/.gitkeep` — Track the Application ports directory (Layer 2).
- `app/domains/platform-operations/application/dto/.gitkeep` — Track the Application DTOs directory (Layer 2).
- `app/domains/platform-operations/infrastructure/.gitkeep` — Track the Infrastructure layer directory (Layer 3).
- `app/domains/platform-operations/presentation/web/.gitkeep` — Track the Web Presentation layer directory (Layer 4).
- `_docs/decisions/ADR-010-platform-operations-bounded-context.md` (renamed from `_docs/decisions/ADR-010-super-admin-bounded-context.md`) — Record capability-based `platform-operations` bounded-context naming and cross-context orchestration rule.
- `_docs/decisions/README.md` — Update ADR-010 index entry to match renamed file and title.
- `_docs/refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md` (renamed from `_docs/refactoring-plan/super-admin/super-admin-login-refactoring-roadmap.md`) — Align roadmap context paths, module/boundary names, and Step 1a test files with `platform-operations`.

## Capabilities

### New Capabilities

- `platform-operations/platform-operations-domain-scaffold`: Establishes the empty ADR-009 / ADR-010 bounded-context directory layout under `app/domains/platform-operations/` with zero framework or runtime code.

### Modified Capabilities

- `shared/domain-error-hierarchy`: Adds `AuthenticationError` (`code = "UNAUTHENTICATED"`, `statusHint = 401`), verifies `toErrorResponseDetails` drops its context, and includes it in the `~/shared/errors` barrel export.
- `platform/domain-error-filter`: Adds HTTP 401 `AuthenticationError` status/envelope mapping, context/field/cause non-leak verification, and includes `401` in 4xx non-logging coverage.

## Impact

- **Database migration required:** No. Zero Drizzle schema or migration changes.
- **Test approach:** Vitest node tier (unit tests in `tests/unit/shared/errors/DomainError.test.ts` and `tests/unit/shared/errors/toErrorResponseDetails.test.ts`, NestJS HTTP filter integration test in `tests/integration/nestjs/DomainErrorFilter.test.ts`, and full PGlite regression via `yarn test:run2`). No real DB, DOM, or E2E tests required for this step.
- **Security-sensitive callout:** Yes — introduces the shared 401 `AuthenticationError` class that upcoming Super Admin (and future tenant-user) authentication use cases will throw. Error `context` (including any `field` key) and `cause` MUST remain server-side and never leak into HTTP client responses (`toErrorResponseDetails` + `DomainErrorFilter` enforce this).
- **UI classification:** `non-visual`. Zero UI presentation or interaction changes; no feature prototype approval gate applies before `/openspec-apply-change`.
- **Branch & target:** Branch `feature/ca-po-scaffold-auth-error`, PR targets consolidation branch `feature/926-super-admin-login-refactoring` (part of `#926` / `#928`).
- **References:** `_docs/decisions/ADR-003-error-handling-architecture.md`, `_docs/decisions/ADR-009-clean-architecture-module-structure.md`, `_docs/decisions/ADR-010-platform-operations-bounded-context.md`, `_docs/refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md`.
