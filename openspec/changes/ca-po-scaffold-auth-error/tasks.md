# Tasks

## 1. Red Phase — Failing Tests

- [x] 1.1 Add failing unit tests for `AuthenticationError` (`code === "UNAUTHENTICATED"`, `statusHint === 401`, `message`, `name`, `instanceof` checks, optional `context`/`i18nKey`/`cause`, absent by default, barrel re-export from `~/shared/errors`, and `toErrorResponseDetails` stripping `{ field }`) in `tests/unit/shared/errors/DomainError.test.ts` and `tests/unit/shared/errors/toErrorResponseDetails.test.ts`
- [x] 1.2 Add a failing NestJS `DomainErrorFilter` integration test throwing `AuthenticationError` (asserting HTTP `401`, `success: false`, `error.code === "UNAUTHENTICATED"`, no `cause`, `field`, or internal context leaked, and no `error`-level log emitted) in `tests/integration/nestjs/DomainErrorFilter.test.ts`
- [x] 1.3 Run `yarn vitest run tests/unit/shared/errors/DomainError.test.ts tests/unit/shared/errors/toErrorResponseDetails.test.ts tests/integration/nestjs/DomainErrorFilter.test.ts` and confirm failures occur specifically because `AuthenticationError` does not exist yet

## 2. Green Phase — Minimal Implementation

- [x] 2.1 Add `export class AuthenticationError extends DomainError` (`readonly code = "UNAUTHENTICATED"; readonly statusHint = 401;`) in `app/shared/errors/DomainError.ts`
- [x] 2.2 Re-export `AuthenticationError` in `app/shared/errors/index.ts`
- [x] 2.3 Create the six ADR-009 / ADR-010 `.gitkeep` placeholder files under `app/domains/platform-operations/`:
  - `app/domains/platform-operations/domain/.gitkeep`
  - `app/domains/platform-operations/application/use-cases/.gitkeep`
  - `app/domains/platform-operations/application/ports/.gitkeep`
  - `app/domains/platform-operations/application/dto/.gitkeep`
  - `app/domains/platform-operations/infrastructure/.gitkeep`
  - `app/domains/platform-operations/presentation/web/.gitkeep`
- [x] 2.4 Verify zero `.ts`/`.tsx` files exist under `app/domains/platform-operations/` and re-run `yarn vitest run tests/unit/shared/errors/DomainError.test.ts tests/unit/shared/errors/toErrorResponseDetails.test.ts tests/integration/nestjs/DomainErrorFilter.test.ts` until green

## 3. Refactor & Quality Gates (1–10)

- [x] 3.1 Gate 1 of 10: `yarn vitest run tests/unit/shared/errors/DomainError.test.ts tests/unit/shared/errors/toErrorResponseDetails.test.ts tests/integration/nestjs/DomainErrorFilter.test.ts` — tests still green after refactor
- [x] 3.2 Gate 2 of 10: `npx tsc --noEmit --watch false` (or `yarn tsc`) — zero TypeScript errors
- [x] 3.3 Gate 3 of 10: `npx prettier --check app/shared/errors/DomainError.ts app/shared/errors/index.ts tests/unit/shared/errors/DomainError.test.ts tests/unit/shared/errors/toErrorResponseDetails.test.ts tests/integration/nestjs/DomainErrorFilter.test.ts` — Prettier clean
- [x] 3.4 Gate 4 of 10: Anti-pattern review — check `.github/skills/anti-pattern-check/SKILL.md`
- [x] 3.5 Gate 5 of 10: SOLID review — invoke `solid-reviewer` agent
- [x] 3.6 Gate 6 of 10: Documentation review — comments explain WHY not WHAT, compacted where possible without losing meaning; one full-diff sweep via a fresh subagent
- [x] 3.7 Gate 7 of 10: Project conventions review — check `.github/copilot-instructions.md`
- [x] 3.8 Gate 8 of 10: Code review — run `.github/skills/code-review/SKILL.md` in full via a fresh subagent
- [x] 3.9 Gate 9 of 10: Design system, accessibility & prototype parity review — **skipped** (`ui-classification: non-visual`; zero UI or rendered-output changes — only an empty `.gitkeep` placeholder under `app/domains/platform-operations/presentation/web/`; `yarn check:design-system` passed)
- [x] 3.10 Gate 10 of 10: Independent second-opinion review (Claude Code only — skip if unavailable in this environment)
- [x] 3.11 Test quality check (`test-quality-auditor` / Stryker): **N/A** for `app/domains/platform-operations/` (`.gitkeep` placeholders only, no implementation logic); `AuthenticationError` is a 2-property `DomainError` subclass covered directly by unit + filter integration tests

## 4. Regression

- [x] 4.1 Run full PGlite regression suite (`yarn test:run2`) and confirm zero new failures (verified across 3 shards `--shard=1/3..3/3`: 334/334 files, 6,493 passed, 1 todo, 0 failed)

## Workflow follow-up

- Present the final state to the human and get approval to archive.
- Run `/openspec-archive-change` for `ca-po-scaffold-auth-error` on branch `feature/ca-po-scaffold-auth-error` before raising the PR targeting `feature/926-super-admin-login-refactoring`.
