# Design

```yaml
ui-classification: non-visual
feature-prototype:
  status: not-required
  exception-reason: "Backend-only shared error class and empty directory scaffolding with no UI presentation or interaction changes."
```

## Context

`app/shared/errors/DomainError.ts` defines the abstract `DomainError` base class and five concrete subclasses (`NotFoundError` 404, `ValidationError` 422, `AuthorizationError` 403, `ConflictError` 409, and `ConcurrentModificationError` extending `ConflictError`). `app/infrastructure/DomainErrorFilter.server.ts` already handles any `DomainError` subclass dynamically via `exception.statusHint`, `exception.code`, and `exception.i18nKey`, skipping `error`-level logging whenever `statusHint < 500`, and stripping internal `context`/`cause` via `toErrorResponseDetails`.

`app/domains/` currently contains `disaster-events/`, `divisions/`, `event-causality/`, `hazardous-events/`, `notices/`, `shared/`, and `validation-workflow/`. Per ADR-010, global platform operations get their own capability-named bounded context at `app/domains/platform-operations/` following ADR-009's context-first, layers-nested-inside layout.

## Goals / Non-Goals

**Goals:**

- Add `AuthenticationError` (`code = "UNAUTHENTICATED"`, `statusHint = 401`) to `app/shared/errors/DomainError.ts` and export it from `app/shared/errors/index.ts`.
- Verify `toErrorResponseDetails` drops all `AuthenticationError` context (including `{ field }`) and verify end-to-end ADR-003 envelope mapping for HTTP 401 in `tests/integration/nestjs/DomainErrorFilter.test.ts` without modifying `DomainErrorFilter.server.ts`.
- Create the six ADR-009 / ADR-010 layer directories under `app/domains/platform-operations/` using `.gitkeep` placeholders.
- Carry the `super-admin` → `platform-operations` bounded-context rename in `_docs/decisions/ADR-010-platform-operations-bounded-context.md`, `_docs/decisions/README.md`, and `_docs/refactoring-plan/platform-operations/super-admin-login-refactoring-roadmap.md`.

**Non-Goals:**

- No domain entities, value objects, ports, use cases, adapters, or route changes (those land in Phases 1b–6a).
- No changes to `DomainErrorFilter.server.ts`, `CoreModule.server.ts`, or any legacy auth helper in `app/utils/auth.ts`.
- No Drizzle schema changes or migrations.
- No impact on the Form-CSV-API `fieldsDef` pipeline.

## Decisions

### Decision 1: Inherit `DomainError` constructor directly for `AuthenticationError`

Add the minimal subclass in `app/shared/errors/DomainError.ts`, matching `ValidationError`, `AuthorizationError`, and `ConflictError`:

```ts
export class AuthenticationError extends DomainError {
	readonly code = "UNAUTHENTICATED";
	readonly statusHint = 401;
}
```

- **Rationale:** Matches every existing sibling subclass in `DomainError.ts` — automatically supports `(message, context?, i18nKey?, options?)`, preserves optional `cause` without adding an own `cause` property when omitted, keeps zero framework imports, and avoids introducing a redundant custom constructor.
- **Alternative considered:** Reusing `AuthorizationError` (403) — rejected because HTTP 401 (`UNAUTHENTICATED`) distinguishes missing/invalid credentials from HTTP 403 (`FORBIDDEN`) insufficient permissions.

### Decision 2: No production edit to `DomainErrorFilter.server.ts`

`DomainErrorFilter.catch` already branches on `exception instanceof DomainError` and reads `statusHint`, `code`, and `i18nKey` generically, logging only when `exception.statusHint >= 500`. Adding regression tests in `tests/unit/shared/errors/toErrorResponseDetails.test.ts` and `tests/integration/nestjs/DomainErrorFilter.test.ts` proves HTTP 401 behavior and `{ field }` stripping without duplicating logic in the filter.

### Decision 3: Empty `.gitkeep` scaffold using `app/domains/platform-operations/presentation/web/`

Create:

- `app/domains/platform-operations/domain/.gitkeep`
- `app/domains/platform-operations/application/use-cases/.gitkeep`
- `app/domains/platform-operations/application/ports/.gitkeep`
- `app/domains/platform-operations/application/dto/.gitkeep`
- `app/domains/platform-operations/infrastructure/.gitkeep`
- `app/domains/platform-operations/presentation/web/.gitkeep`

`presentation/web/` mirrors `hazardous-events/presentation/web/` and ADR-009's adapter-subfolder convention, preparing directly for Phase 4a/5b web adapters without a later move.

## TypeScript & Schema Surface

- **Added class:** `AuthenticationError` in `app/shared/errors/DomainError.ts` (`readonly code: "UNAUTHENTICATED"`, `readonly statusHint: 401`).
- **Updated export:** `app/shared/errors/index.ts` re-exports `AuthenticationError`.
- **Drizzle schema changes:** None.
- **Form-CSV-API `fieldsDef` impact:** None.

## Test Infrastructure

- **Unit tests:** `tests/unit/shared/errors/DomainError.test.ts` and `tests/unit/shared/errors/toErrorResponseDetails.test.ts` (Vitest node project — pure TypeScript, no DB required).
- **Integration test:** `tests/integration/nestjs/DomainErrorFilter.test.ts` (Vitest node project + NestJS `Test.createTestingModule` + `supertest` — no DB required).
- **Regression suite:** `yarn test:run2` (Vitest node + dom projects, PGlite in-memory where used by unrelated existing tests).

## Risks / Trade-offs

- **Low risk:** Adding a new concrete `DomainError` subclass is strictly additive and cannot break existing callers or exhaustive switches over existing error classes.
- **Minor trade-off:** Empty `.gitkeep` directories briefly exist until Phase 1b–4a populate them; this keeps PRs strictly scoped per ADR-009 and the roadmap.
