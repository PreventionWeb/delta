# Tasks

No runtime test file is written in this change: all four files are type-only interface declarations (`design.md` D5). Contracts are checked by `npx tsc --noEmit --watch false`, while runtime scenarios are tested via in-memory fakes in Phase 2b and concrete adapters in Phase 3a.

## 1. Application Ports & DTOs

- [x] 1.1 Create `app/domains/platform-operations/application/ports/ISuperAdminRepository.ts` declaring `findByEmail(email: EmailAddress): Promise<SuperAdmin | null>` with `import type` only for `EmailAddress` and `SuperAdmin`, plus a concise WHY doc comment noting platform-wide non-tenant lookup (ADR-010), case-insensitive matching, and returning `null` instead of throwing `NotFoundError`. **Verify:** `npx tsc --noEmit --watch false` reports zero errors.
- [x] 1.2 Create `app/domains/platform-operations/application/ports/IPasswordHasher.ts` declaring `compare(plaintext: string, passwordHash: string): Promise<boolean>` and `compareAgainstDummy(plaintext: string): Promise<void>` with zero imports and a concise WHY doc comment covering empty/mismatch behavior and timing-oracle mitigation. **Verify:** `npx tsc --noEmit --watch false` reports zero errors.
- [x] 1.3 Create `app/domains/platform-operations/application/ports/ISystemConfigPort.ts` declaring `getConfigSnapshot(): SystemConfigSnapshot` with `import type` only for `SystemConfigSnapshot`, plus a concise WHY doc comment explaining why policy parsing stays in Layer 1/2. **Verify:** `npx tsc --noEmit --watch false` reports zero errors.
- [x] 1.4 Create `app/domains/platform-operations/application/dto/SuperAdminLoginDto.ts` exporting `readonly` interfaces `GetSuperAdminLoginStateQuery`, `SuperAdminLoginStateDto`, `AuthenticateSuperAdminCommand`, and `AuthenticateSuperAdminResult` with zero imports and concise WHY doc comments noting secret, diagnostic, and `csrfToken` exclusion. **Verify:** `npx tsc --noEmit --watch false` reports zero errors.
- [x] 1.5 Verify import hygiene and `.gitkeep` preservation under `app/domains/platform-operations/application/`. **Verify:** zero framework, Drizzle, NestJS, React Router, Express, `~/backend.server`, `~/utils`, logger, or `process.env` references exist, and `ports/.gitkeep` and `dto/.gitkeep` remain intact.

## 2. Quality Gates

- [x] 2.1 Gate 1 of 10: N/A — this change adds only type-only interface files and no `*.test.ts` (`design.md` D5). **Verify:** changed files list contains no `*.test.ts`.
- [x] 2.2 Gate 2 of 10: `npx tsc --noEmit --watch false` — zero TypeScript errors.
- [x] 2.3 Gate 3 of 10: `npx prettier --check <changed files>` — Prettier clean (fix only with scoped `npx prettier --write <changed files>`, never bulk `yarn format`).
- [x] 2.4 Gate 4 of 10: Anti-pattern review — check `.github/skills/anti-pattern-check/SKILL.md` with no open finding.
- [x] 2.5 Gate 5 of 10: SOLID review — invoke `solid-reviewer` / fresh subagent and report every finding with a recommendation.
- [x] 2.6 Gate 6 of 10: Documentation review — one full-diff sweep by a fresh subagent confirming comments explain WHY, not WHAT.
- [x] 2.7 Gate 7 of 10: Project conventions review — check `.github/copilot-instructions.md` with no open finding.
- [x] 2.8 Gate 8 of 10: Code review — run `.github/skills/code-review/SKILL.md` in full via a fresh subagent and report every finding with a recommendation.
- [x] 2.9 Gate 9 of 10: Skipped — `ui-classification: non-visual`; change touches no `presentation/`, `routes/`, `components/`, `design-system/`, or style files. **Verify:** `yarn check:design-system --verify-spec --change "ca-po-login-ports" --base feature/926-super-admin-login-refactoring` passes cleanly.
- [x] 2.10 Gate 10 of 10: Skipped — Claude Code-only gate (not applicable in this environment).
- [x] 2.11 Test quality audit (`test-quality-auditor` / Stryker): N/A — all four files are type-only port/DTO interface declarations with zero runtime logic (`openspec/config.yaml`, `design.md` D5).

## 3. Mandatory Regression

- [x] 3.1 Run the full PGlite suite (`yarn test:run2` — execute in 3 Vitest shards `--shard=1/3`, `--shard=2/3`, `--shard=3/3` on this VM to avoid 10-minute command timeout). **Verify:** zero new failures; any failure is confirmed as pre-existing on `feature/926-super-admin-login-refactoring`, not assumed.

## 4. OpenSpec Validation

- [x] 4.1 Run `openspec validate "ca-po-login-ports" --strict`. **Verify:** exits 0 with zero errors or warnings.

## Workflow follow-up

- Present final state and quality gate results to the human and obtain approval to archive.
- Archive `ca-po-login-ports` via `openspec-archive-change` on `feature/ca-po-login-ports` before opening the PR to `feature/926-super-admin-login-refactoring`.
- Commit (without any AI co-author trailer), push, and open a PR targeting `feature/926-super-admin-login-refactoring`.
