# Proposal

## Why

Phase 1b (`#946`) implemented the pure domain layer (`EmailAddress`, `SuperAdmin`, `SafeRedirectPath`, `AuthCapabilities`, `SystemReadinessReport`) under `app/domains/platform-operations/domain/`. Before Phase 2b use cases (`GetSuperAdminLoginStateUseCase`, `AuthenticateSuperAdminUseCase`) and Phase 3a infrastructure adapters (`DrizzleSuperAdminRepository`, `BcryptPasswordHasher`, `EnvSystemConfigAdapter`) can be built independently, they need shared, framework-free application ports and safe DTO contracts under `app/domains/platform-operations/application/`.

This is roadmap step **2a** (`#929`).

## What Changes

- Add `ISuperAdminRepository` in `app/domains/platform-operations/application/ports/ISuperAdminRepository.ts` declaring a single platform-wide lookup method `findByEmail(email: EmailAddress): Promise<SuperAdmin | null>` (zero tenant parameter per ADR-010).
- Add `IPasswordHasher` in `app/domains/platform-operations/application/ports/IPasswordHasher.ts` declaring `compare(plaintext: string, passwordHash: string): Promise<boolean>` and `compareAgainstDummy(plaintext: string): Promise<void>` for email-enumeration timing mitigation.
- Add `ISystemConfigPort` in `app/domains/platform-operations/application/ports/ISystemConfigPort.ts` declaring `getConfigSnapshot(): SystemConfigSnapshot`, reusing Phase 1b's typed configuration snapshot without duplicating policy parsing.
- Add `SuperAdminLoginDto.ts` in `app/domains/platform-operations/application/dto/SuperAdminLoginDto.ts` exporting plain serializable `readonly` query, state, command, and result interfaces (`GetSuperAdminLoginStateQuery`, `SuperAdminLoginStateDto`, `AuthenticateSuperAdminCommand`, `AuthenticateSuperAdminResult`) that exclude secret values, env var names, diagnostics, and presentation-layer concerns (`csrfToken`).

Not in this change:

- Application use cases (`GetSuperAdminLoginStateUseCase`, `AuthenticateSuperAdminUseCase`) and their unit/Stryker tests (Phase 2b).
- Concrete infrastructure adapters, DI tokens, and `PlatformOperationsModule` wiring (Phase 3a).
- Route, UI, session cookie, and CSRF cookie adapter changes (Phase 4a).
- Any legacy-route/utils changes, roadmap markdown edits, or schema/migration changes. The two main OpenSpec specs are synced during archiving.

### Files Expected to Change

| File                                                                         | Reason                                                                                             |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `app/domains/platform-operations/application/ports/ISuperAdminRepository.ts` | Platform-wide read-only Super Admin lookup port (`findByEmail`).                                   |
| `app/domains/platform-operations/application/ports/IPasswordHasher.ts`       | Password verification port with `compareAgainstDummy` timing-oracle mitigation.                    |
| `app/domains/platform-operations/application/ports/ISystemConfigPort.ts`     | Synchronous environment snapshot port reusing Phase 1b `SystemConfigSnapshot`.                     |
| `app/domains/platform-operations/application/dto/SuperAdminLoginDto.ts`      | Plain serializable, non-secret login query, state, command, and result DTO interface declarations. |

## Capabilities

### New Capabilities

- `platform-operations/super-admin-login-ports`: Application port interfaces (`ISuperAdminRepository`, `IPasswordHasher`, `ISystemConfigPort`) isolating Super Admin persistence, password verification + timing-oracle dummy hashing, and environment snapshots from application use cases.
- `platform-operations/super-admin-login-dtos`: Plain serializable query, command, state, and result DTO interfaces (`GetSuperAdminLoginStateQuery`, `SuperAdminLoginStateDto`, `AuthenticateSuperAdminCommand`, `AuthenticateSuperAdminResult`) enforcing non-secret presentation boundaries.

### Modified Capabilities

<!-- None: purely additive type-only application layer contracts. -->

## Impact

- **Database migration required:** No. Zero Drizzle schema or migration changes (`super_admin_users` stays unchanged).
- **Test approach:** No new runtime test files — all four files are type-only interface declarations verified by `npx tsc --noEmit --watch false` and import-hygiene checks, plus full PGlite regression via `yarn test:run2` (per roadmap 2a and archived port precedent `2026-12-22-ca-de-event-cost-projection-port`). Runtime behavior of these contracts will be tested via in-memory fakes in Phase 2b and against PGlite/bcrypt/env in Phase 3a. No real DB (`test:run3`), DOM (`test:dom`), or E2E (`test:e2e`) tests are required for this step.
- **Security-sensitive callout:** Yes — defines the Super Admin authentication boundaries: platform-wide non-tenant repository lookup (ADR-010), constant-work dummy password verification (`IPasswordHasher.compareAgainstDummy`) to mitigate email-enumeration timing side channels, and strict non-secret DTO outputs (`SuperAdminLoginStateDto` never exposing env var names, readiness issues, `invalidEntries`, or secrets; `AuthenticateSuperAdminResult` never exposing `passwordHash`, entities, or credentials).
- **UI classification:** `non-visual`. Zero UI presentation or interaction changes.
- **Branch & target:** Branch `feature/ca-po-login-ports`, PR targets consolidation branch `feature/926-super-admin-login-refactoring` (part of `#926` / `#929`).
- **References:** `_docs/decisions/ADR-003-error-handling-architecture.md`, `_docs/decisions/ADR-004-logging-and-traceability.md`, `_docs/decisions/ADR-009-clean-architecture-module-structure.md`, `_docs/decisions/ADR-010-platform-operations-bounded-context.md`, `_docs/refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md`, `app/domains/platform-operations/domain/{EmailAddress,SuperAdmin,SystemReadinessReport}.ts`.
